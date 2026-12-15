import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileUp,
  RefreshCw,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { ExamPaper, KnowledgePoint, Question } from '../types/models';
import { db, type MoexCatalogRecord } from '../db/medatlasDb';
import {
  MOEX_MIN_ROC_YEAR,
  MOEX_OFFICIAL_SEARCH_URL,
  buildMoexPhysicianStage1Catalog,
  computeMoexCoverageReport,
  getCurrentTaipeiRocYear,
  importOfficialMoexPaper,
  previewMoexImportPayloads,
  type MoexImportPreviewSummary,
  type MoexOfficialPaperImportPayload,
} from '../engines/moexExamEngine';

interface Props {
  examPapers: ExamPaper[];
  questions: Question[];
  knowledgePoints: KnowledgePoint[];
  onRefreshFromDb?: () => Promise<void>;
  onStartQuickPractice?: () => void;
}

export const MoexOfficialImportPanel: React.FC<Props> = ({
  examPapers,
  questions,
  knowledgePoints,
  onRefreshFromDb,
  onStartQuickPractice,
}) => {
  const latestRocYear = useMemo(() => getCurrentTaipeiRocYear(), []);
  const [catalogRecords, setCatalogRecords] = useState<MoexCatalogRecord[]>([]);
  const [subjectFilter, setSubjectFilter] = useState<'ALL' | '醫學(一)' | '醫學(二)'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'missing' | 'imported'>('ALL');
  const [previewEntries, setPreviewEntries] = useState<MoexCatalogRecord[] | null>(null);
  const [pendingPayloads, setPendingPayloads] = useState<MoexOfficialPaperImportPayload[] | null>(null);
  const [pendingFileNames, setPendingFileNames] = useState<string[]>([]);
  const [importPreview, setImportPreview] = useState<MoexImportPreviewSummary | null>(null);
  const [showPendingReasons, setShowPendingReasons] = useState(false);
  const [lastImportSucceeded, setLastImportSucceeded] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingDetailsRef = useRef<HTMLDetailsElement | null>(null);

  const loadCatalog = async () => {
    const existing = await db.moexCatalogEntries.toArray();
    if (existing.length > 0) {
      setCatalogRecords(existing);
    } else {
      const built = buildMoexPhysicianStage1Catalog();
      await db.moexCatalogEntries.bulkPut(built);
      setCatalogRecords(built);
    }
  };

  useEffect(() => {
    void loadCatalog();
  }, []);

  const coverage = useMemo(
    () => computeMoexCoverageReport(catalogRecords),
    [catalogRecords]
  );

  const moexOfficialQuestions = useMemo(
    () => questions.filter((q) => q.sourceCategory === 'moex_official' && !q.isTestFixture),
    [questions]
  );

  const totalImportedQuestions = useMemo(
    () => moexOfficialQuestions.filter((q) => q.reviewStatus === 'approved').length,
    [moexOfficialQuestions]
  );

  const totalPendingQuestions = useMemo(
    () => moexOfficialQuestions.filter((q) => q.reviewStatus !== 'approved').length,
    [moexOfficialQuestions]
  );

  const kpMatchedQuestions = useMemo(
    () => moexOfficialQuestions.filter((q) => q.reviewStatus === 'approved' && q.knowledgePointIds.length > 0).length,
    [moexOfficialQuestions]
  );

  const actualYearsWithQuestions = useMemo(() => {
    const years = new Set<number>();
    for (const q of moexOfficialQuestions) {
      const m = /^moex_(\d+)_s/.exec(q.examInstanceId);
      if (m) years.add(Number(m[1]));
    }
    return [...years].sort((a, b) => a - b);
  }, [moexOfficialQuestions]);

  // Step 1: 檢查缺卷 (Sync catalog up to current dynamic Taipei ROC year & detect missing)
  const handleCheckMissingPapers = async () => {
    setErrorMsg(null);
    const fresh = buildMoexPhysicianStage1Catalog();
    const existingMap = new Map(catalogRecords.map((c) => [c.id, c]));
    const merged: MoexCatalogRecord[] = fresh.map((entry) => {
      const prev = existingMap.get(entry.id);
      const matchingPaper = examPapers.find(
        (p) =>
          p.category === 'moex' && !p.isTestFixture &&
          p.year === entry.rocYear &&
          p.termOrSession.includes(String(entry.sitting)) &&
          p.title.includes(entry.subject)
      );
      const paperQs = matchingPaper
        ? questions.filter((q) => !q.isTestFixture && q.examPaperId === matchingPaper.id && q.sourceCategory === 'moex_official')
        : [];
      const verifiedCount = paperQs.filter((q) => q.reviewStatus === 'approved' && !q.isTestFixture).length;
      return {
        ...entry,
        examCode: prev?.examCode ?? entry.examCode,
        officialSearchUrl: prev?.officialSearchUrl ?? entry.officialSearchUrl,
        status:
          verifiedCount > 0
            ? 'imported'
            : paperQs.length > 0
              ? 'pending_verification'
              : prev?.status === 'failed'
                ? 'failed'
                : 'missing',
        importedQuestionCount: paperQs.length,
        verifiedQuestionCount: verifiedCount,
        answerVersion: prev?.answerVersion ?? 0,
        lastError: prev?.lastError,
        lastCheckedAt: new Date().toISOString(),
      };
    });
    await db.moexCatalogEntries.bulkPut(merged);
    setCatalogRecords(merged);
    const missingList = merged.filter((m) => m.status !== 'imported');
    setPreviewEntries(missingList);
    setStatusMsg(
      `已完成缺卷檢查（民國 ${MOEX_MIN_ROC_YEAR}–${latestRocYear} 年醫師一階 醫學(一)／醫學(二)）：共 ${merged.length} 份預期科卷，有可練題 ${merged.length - missingList.length} 份，無可練題 ${missingList.length} 份。`
    );
  };

  // Step 2a: Select local JSON file(s) -> show dry-run preview BEFORE writing to IndexedDB!
  const handleSelectJsonFilesForPreview = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setLastImportSucceeded(false);

    try {
      const payloads: MoexOfficialPaperImportPayload[] = [];
      for (const file of files) {
        const text = await file.text();
        const parsed = JSON.parse(text) as unknown;
        if (Array.isArray(parsed)) {
          payloads.push(...(parsed as MoexOfficialPaperImportPayload[]));
        } else if (parsed && typeof parsed === 'object') {
          const obj = parsed as Record<string, unknown>;
          if (Array.isArray(obj.papers)) {
            payloads.push(...(obj.papers as MoexOfficialPaperImportPayload[]));
          } else {
            payloads.push(parsed as MoexOfficialPaperImportPayload);
          }
        }
      }
      const summary = previewMoexImportPayloads(payloads, questions);
      setPendingPayloads(payloads);
      setPendingFileNames(files.map((f) => f.name));
      setImportPreview(summary);
    } catch (err) {
      setPendingPayloads(null);
      setImportPreview(null);
      setErrorMsg(err instanceof Error ? err.message : 'JSON 格式解析失敗');
    } finally {
      e.target.value = '';
    }
  };

  // Step 2b: Confirm & write previewed official MOEX payloads to IndexedDB
  const handleConfirmImportPayloads = async () => {
    if (!pendingPayloads || pendingPayloads.length === 0) return;

    cancelRef.current = false;
    setImporting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setLastImportSucceeded(false);

    let totalAdded = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    let failedCount = 0;
    const errors: string[] = [];

    try {
      setImportProgress({ done: 0, total: pendingPayloads.length });

      for (let i = 0; i < pendingPayloads.length; i++) {
        if (cancelRef.current) {
          errors.push(`使用者已於第 ${i + 1} / ${pendingPayloads.length} 份取消匯入。`);
          break;
        }
        const payload = pendingPayloads[i];
        try {
          const res = await importOfficialMoexPaper({
            ...payload,
            profession: payload.profession || '醫師(一)',
            questions: (payload.questions ?? []).map((q) => ({
              ...q,
              knowledgePointIds:
                q.knowledgePointIds && q.knowledgePointIds.length > 0
                  ? q.knowledgePointIds
                  : knowledgePoints
                      .filter(
                        (kp) =>
                          q.stem.toLowerCase().includes(kp.titleZh.toLowerCase()) ||
                          (kp.titleEn && q.stem.toLowerCase().includes(kp.titleEn.toLowerCase()))
                      )
                      .map((kp) => kp.id),
            })),
          });
          if (!res.accepted) {
            failedCount += 1;
            errors.push(res.reason || `第 ${i + 1} 份遭拒收`);
          } else {
            totalAdded += res.createdCount;
            totalUpdated += res.updatedVersionCount;
            totalSkipped += res.skippedUnverifiedCount;
          }
        } catch (err) {
          failedCount += 1;
          errors.push(err instanceof Error ? err.message : `第 ${i + 1} 份匯入失敗`);
        }
        setImportProgress({ done: i + 1, total: pendingPayloads.length });
      }

      await loadCatalog();
      if (onRefreshFromDb) await onRefreshFromDb();

      setPendingPayloads(null);
      setImportPreview(null);
      setPendingFileNames([]);
      setLastImportSucceeded(true);
      setStatusMsg(
        `匯入完成：新增 ${totalAdded} 題、更新更正答案 ${totalUpdated} 題、待核對／略過 ${totalSkipped} 題${
          failedCount > 0 ? `、失敗 ${failedCount} 份` : ''
        }。所有既有歷史作答紀錄均已保留。`
      );
      if (errors.length > 0) {
        setErrorMsg(errors.slice(0, 5).join(' ｜ '));
      }
    } finally {
      setImporting(false);
    }
  };

  const completeness = useMemo(() => {
    const grouped = new Map<string, Set<number>>();
    for (const q of questions) {
      if (q.sourceCategory !== 'moex_official' || q.isTestFixture || q.reviewStatus !== 'approved' ||
          !Number.isInteger(q.originalNumber) || q.originalNumber < 1 || q.originalNumber > 100) continue;
      const set = grouped.get(q.examInstanceId) ?? new Set<number>();
      set.add(q.originalNumber);
      grouped.set(q.examInstanceId, set);
    }
    return buildMoexPhysicianStage1Catalog().map(e => {
      const id = 'moex_' + e.rocYear + '_s' + e.sitting + (e.subject === '醫學(一)' ? '_med1' : '_med2');
      return {...e, ready:grouped.get(id)?.size ?? 0};
    });
  }, [questions]);

  const filteredRows = useMemo(() => {
    return coverage.byYear.filter((row) => {
      if (statusFilter === 'imported') {
        if (subjectFilter === '醫學(一)') return row.med1Imported > 0;
        if (subjectFilter === '醫學(二)') return row.med2Imported > 0;
        return row.med1Imported > 0 || row.med2Imported > 0;
      }
      if (statusFilter === 'missing') {
        return completeness.some(e => e.rocYear === row.rocYear && e.ready < 100 &&
          (subjectFilter === 'ALL' || e.subject === subjectFilter));
      }
      return true;
    });
  }, [coverage.byYear, subjectFilter, statusFilter, completeness]);

  return (
    <section className="card stack-md" id="moex-official-import-panel">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="section-title" style={{ margin: 0 }}>
            醫師第一階段國考歷屆清冊與補缺（民國 {MOEX_MIN_ROC_YEAR} 年／2011 至今動態上限：民國 {latestRocYear} 年）
          </h2>
          <div className="small muted">
            僅收錄考選部「醫師（一）」第一階段 <strong>醫學(一)</strong> 與 <strong>醫學(二)</strong> 官方原題與更正答案；嚴格排除民國 99 年以前、未來未公告考次、學號屆別（如 M100）及 AI 生成偽造題。
          </div>
        </div>
        <a
          className="btn btn-sm"
          href={MOEX_OFFICIAL_SEARCH_URL}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink size={14} /> 前往考選部考畢試題查詢平台
        </a>
      </div>

      <div className="notice-banner notice-warn small">
        <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} />{' '}
        <strong>靜態網站誠實說明：</strong>本網站部署於 GitHub Pages（NT$0 純前端架構），瀏覽器受限於考選部網站 CORS 政策，無法由前端背景自動抓取外部 PDF。請先點擊「檢查缺卷」掌握缺漏考次，再透過本機匯入已下載並轉換之官方試題／更正答案 JSON 檔；僅具網址清單或匯入失敗之考次絕不計為已收錄。
      </div>

      {/* Summary KPI Bar (Data-driven: Year Coverage, Full 100 Papers, Playable/Pending, KP Matched separated) */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">已收錄年份覆蓋（依實檔計算）</div>
          <div className="kpi-value">
            {actualYearsWithQuestions.length > 0
              ? `民國 ${actualYearsWithQuestions[0]}–${actualYearsWithQuestions[actualYearsWithQuestions.length - 1]}（${actualYearsWithQuestions.length} 年）`
              : `0 年（目錄：${coverage.startRocYear}–${coverage.endRocYear}）`}
          </div>
          <div className="small muted">自動依台北時間更新上限，不寫死年度</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">科卷收錄與滿 100 卷數</div>
          <div className="kpi-value">
            {coverage.importedPapers} / {coverage.totalExpectedPapers} 卷
          </div>
          <div className="small muted">其中 {completeness.filter(e => e.ready === 100).length} 卷滿 100 題可練</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">可練題數 ／ 待核題數</div>
          <div className="kpi-value">
            {totalImportedQuestions} ／ {totalPendingQuestions} 題
          </div>
          <div className="small muted">更正答案優先，自動去重，待核不進正式計分</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">知識點配對題數</div>
          <div className="kpi-value">{kpMatchedQuestions} 題</div>
          <div className="small muted">未配對知識點之可練題仍可按年份／科目練習</div>
        </div>
      </div>

      {/* Empty-State Next Step Guidance */}
      {totalImportedQuestions === 0 && !importPreview && (
        <div className="card-subtle stack-xs small" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
          <strong>目前本機國考題庫為空（0 題可練）— 下一步操作：</strong>
          <div>1. 點擊「1. 檢查缺卷與更新清冊」查看目前應收錄的考次範圍。</div>
          <div>2. 點擊「2. 選擇官方試題／更正答案 (JSON)」預覽即將新增、保留、衝突與待核筆數，確認後再寫入本機 IndexedDB。</div>
        </div>
      )}

      <details className="small" ref={pendingDetailsRef} open={showPendingReasons} onToggle={(e) => setShowPendingReasons(e.currentTarget.open)}>
        <summary>逐卷核查與待核原因（題號 1–100，每卷有題不代表收齊）</summary>
        <p>依考選部民國 {coverage.startRocYear}–{coverage.endRocYear} 年一階試卷檢查。若後續題數有變，以最新公告為準。未配對知識點的題目仍可按年份練習。</p>
        {buildMoexPhysicianStage1Catalog().map(entry => {
          const id = 'moex_' + entry.rocYear + '_s' + entry.sitting + (entry.subject === '醫學(一)' ? '_med1' : '_med2');
          const matches = questions.filter(q => q.examInstanceId === id && !q.isTestFixture && q.sourceCategory === 'moex_official');
          const valid = new Set(matches.filter(q => q.reviewStatus === 'approved').map(q => q.originalNumber));
          const all = new Set(matches.map(q => q.originalNumber));
          const range = Array.from({length:100}, (_,n) => n+1);
          const absent = range.filter(n => !all.has(n));
          const hold = range.filter(n => all.has(n) && !valid.has(n));
          return <details key={entry.id}>
            <summary>{entry.rocYear} 年第 {entry.sitting} 次 {entry.subject} · 可練 {100-absent.length-hold.length} · 待核 {hold.length} · 缺 {absent.length}</summary>
            <div>待核題號 {hold.join('、') || '無'}　缺漏題號 {absent.join('、') || '無'}</div>
            {matches.filter(q => q.reviewStatus !== 'approved').map(q => <p key={q.id}>第 {q.originalNumber} 題　{q.options[0]?.explanation || '請對照原卷核對選項'}</p>)}
            <a href={catalogRecords.find(e => e.id === entry.id)?.officialSearchUrl?.startsWith('https://wwwq.moex.gov.tw/') ? catalogRecords.find(e => e.id === entry.id)?.officialSearchUrl : entry.officialSearchUrl} target="_blank" rel="noreferrer">考選部原卷與更正</a>
          </details>;
        })}
      </details>
      {/* Action Bar: 檢查缺卷 → 選檔預覽 → 確認寫入 */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          id="btn-moex-check-missing"
          className="btn btn-primary btn-sm"
          style={{ minHeight: 40 }}
          onClick={() => void handleCheckMissingPapers()}
        >
          <Search size={14} /> 1. 檢查缺卷與更新清冊
        </button>
        <button
          id="btn-moex-import-json"
          className="btn btn-sm"
          style={{ minHeight: 40 }}
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
        >
          <FileUp size={14} /> 2. 選擇官方試題／更正答案 (JSON) 預覽
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => void handleSelectJsonFilesForPreview(e)}
        />
        {importing && (
          <button
            className="btn btn-sm"
            onClick={() => {
              cancelRef.current = true;
            }}
          >
            <XCircle size={14} /> 取消匯入
          </button>
        )}
        <button className="btn btn-sm" style={{ minHeight: 40 }} onClick={() => void loadCatalog()}>
          <RefreshCw size={14} /> 重新整理清冊
        </button>
      </div>

      {/* Stage 11: Pre-Import Dry-Run Preview Card */}
      {importPreview && (
        <div
          id="moex-import-preview-card"
          className="card-subtle stack-sm small"
          style={{ border: '2px solid var(--brand-navy)', background: 'var(--bg-elevated)' }}
        >
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <strong>匯入前預覽（尚未寫入本機題庫）</strong>
            <span className="muted">
              檔案：{pendingFileNames.join('、')}（{importPreview.acceptedPapers} 份有效科卷
              {importPreview.rejectedPapers > 0 ? `，${importPreview.rejectedPapers} 份拒收` : ''}）
            </span>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-ok">即將新增：{importPreview.willAddCount} 題</span>
            <span className="badge">保留既有：{importPreview.willKeepCount} 題</span>
            <span className="badge badge-warn">衝突／更正更新：{importPreview.willConflictCount} 題</span>
            <span className="badge badge-navy">可練：{importPreview.willPlayableCount} 題</span>
            <span className="badge badge-warn">待核：{importPreview.willHoldPendingCount} 題</span>
            {importPreview.rocYears.length > 0 && (
              <span className="badge">
                年份範圍：民國 {importPreview.rocYears[0]}–{importPreview.rocYears[importPreview.rocYears.length - 1]} 年（{importPreview.rocYears.length} 年）
              </span>
            )}
          </div>
          {importPreview.rejectedReasons.length > 0 && (
            <div style={{ color: 'var(--med-danger)' }}>
              拒收項目：{importPreview.rejectedReasons.join(' ｜ ')}
            </div>
          )}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              id="btn-moex-confirm-import"
              className="btn btn-primary btn-sm"
              style={{ minHeight: 42 }}
              disabled={importing || importPreview.acceptedPapers === 0}
              onClick={() => void handleConfirmImportPayloads()}
            >
              確認寫入題庫（{importPreview.totalQuestions} 題）
            </button>
            <button
              className="btn btn-sm"
              style={{ minHeight: 42 }}
              disabled={importing}
              onClick={() => {
                setPendingPayloads(null);
                setImportPreview(null);
                setPendingFileNames([]);
              }}
            >
              取消預覽
            </button>
          </div>
        </div>
      )}

      {importProgress && importing && (
        <div className="small">
          匯入進度：{importProgress.done} / {importProgress.total} 份試卷...
        </div>
      )}
      {statusMsg && (
        <div className="notice-banner notice-ok stack-xs small">
          <div>{statusMsg}</div>
          {lastImportSucceeded && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              {onStartQuickPractice && totalImportedQuestions > 0 && (
                <button
                  id="btn-moex-start-10"
                  className="btn btn-primary btn-sm"
                  style={{ minHeight: 40 }}
                  onClick={onStartQuickPractice}
                >
                  開始 10 題國考練習
                </button>
              )}
              <button
                id="btn-moex-view-pending"
                className="btn btn-sm"
                style={{ minHeight: 40 }}
                onClick={() => {
                  setShowPendingReasons(true);
                  pendingDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              >
                查看待核原因（{totalPendingQuestions} 題）
              </button>
            </div>
          )}
        </div>
      )}
      {errorMsg && (
        <div className="notice-banner notice-danger small">
          <AlertTriangle size={14} style={{ verticalAlign: 'middle' }} /> {errorMsg}
        </div>
      )}

      {previewEntries && (
        <div className="card-subtle stack-xs small">
          <strong>缺卷預覽（前 12 筆待補考次，共 {previewEntries.length} 份）：</strong>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {previewEntries.slice(0, 12).map((item) => (
              <span key={item.id} className="badge badge-warn">
                民國 {item.rocYear} 第 {item.sitting} 次 · {item.subject}
              </span>
            ))}
            {previewEntries.length > 12 && (
              <span className="muted">...其餘 {previewEntries.length - 12} 份見下方逐年明細表</span>
            )}
          </div>
        </div>
      )}

      {/* Filter Controls */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <select
          className="select"
          style={{ width: 170 }}
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value as 'ALL' | '醫學(一)' | '醫學(二)')}
        >
          <option value="ALL">全部科目（醫學一＋二）</option>
          <option value="醫學(一)">僅看醫學(一)</option>
          <option value="醫學(二)">僅看醫學(二)</option>
        </select>
        <select
          className="select"
          style={{ width: 170 }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'missing' | 'imported')}
        >
          <option value="ALL">全部狀態</option>
          <option value="missing">未滿 100 題的年度</option>
          <option value="imported">已有題可練的年度</option>
        </select>
      </div>

      {/* Per-Year & Per-Subject Coverage Table */}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>民國／西元年度</th>
              <th>醫學(一) 已收／缺卷</th>
              <th>醫學(二) 已收／缺卷</th>
              <th>待核對／失敗</th>
              <th>狀態</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row) => {
              const totalImported = row.med1Imported + row.med2Imported;
              const totalMissing = row.med1Missing + row.med2Missing;
              const totalPendingFail = row.med1Pending + row.med2Pending + row.med1Failed + row.med2Failed;
              const annual = completeness.filter(e => e.rocYear === row.rocYear);
              const allDone = totalImported > 0 && totalMissing === 0 && totalPendingFail === 0 &&
                annual.length > 0 && annual.every(e => e.ready === 100);
              const partial = totalImported > 0 && !allDone;
              return (
                <tr key={row.rocYear}>
                  <td>
                    <strong>民國 {row.rocYear} 年</strong>（{row.gregorianYear}）
                  </td>
                  <td>
                    {row.med1Imported} 份已收 ／{' '}
                    <span className={row.med1Missing > 0 ? 'muted' : ''}>{row.med1Missing} 份缺</span>
                  </td>
                  <td>
                    {row.med2Imported} 份已收 ／{' '}
                    <span className={row.med2Missing > 0 ? 'muted' : ''}>{row.med2Missing} 份缺</span>
                  </td>
                  <td>{totalPendingFail} 份</td>
                  <td>
                    {allDone ? (
                      <span className="badge badge-ok">
                        <CheckCircle2 size={12} /> 各卷滿 100 題可練
                      </span>
                    ) : partial ? (
                      <span className="badge badge-warn">部分收錄（尚缺）</span>
                    ) : (
                      <span className="badge">尚未匯入</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
