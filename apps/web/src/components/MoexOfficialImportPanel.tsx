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
  type MoexOfficialPaperImportPayload,
} from '../engines/moexExamEngine';

interface Props {
  examPapers: ExamPaper[];
  questions: Question[];
  knowledgePoints: KnowledgePoint[];
  onRefreshFromDb?: () => Promise<void>;
}

export const MoexOfficialImportPanel: React.FC<Props> = ({
  examPapers,
  questions,
  knowledgePoints,
  onRefreshFromDb,
}) => {
  const latestRocYear = useMemo(() => getCurrentTaipeiRocYear(), []);
  const [catalogRecords, setCatalogRecords] = useState<MoexCatalogRecord[]>([]);
  const [subjectFilter, setSubjectFilter] = useState<'ALL' | '醫學(一)' | '醫學(二)'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'missing' | 'imported'>('ALL');
  const [previewEntries, setPreviewEntries] = useState<MoexCatalogRecord[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const totalImportedQuestions = useMemo(
    () =>
      questions.filter(
        (q) => q.sourceCategory === 'moex_official' && !q.isTestFixture && q.reviewStatus === 'approved'
      ).length,
    [questions]
  );

  // Step 1: 檢查缺卷 (Sync catalog up to current dynamic Taipei ROC year & detect missing)
  const handleCheckMissingPapers = async () => {
    setErrorMsg(null);
    const fresh = buildMoexPhysicianStage1Catalog();
    const existingMap = new Map(catalogRecords.map((c) => [c.id, c]));
    const merged: MoexCatalogRecord[] = fresh.map((entry) => {
      const prev = existingMap.get(entry.id);
      const matchingPaper = examPapers.find(
        (p) =>
          p.category === 'moex' &&
          p.year === entry.rocYear &&
          p.termOrSession.includes(String(entry.sitting)) &&
          p.title.includes(entry.subject)
      );
      const paperQs = matchingPaper
        ? questions.filter((q) => q.examPaperId === matchingPaper.id && q.sourceCategory === 'moex_official')
        : [];
      const verifiedCount = paperQs.filter((q) => q.reviewStatus === 'approved' && !q.isTestFixture).length;
      return {
        ...entry,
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
      `已完成缺卷檢查（民國 ${MOEX_MIN_ROC_YEAR}–${latestRocYear} 年醫師一階 醫學(一)／醫學(二)）：共 ${merged.length} 份公告考次，已實質匯入 ${merged.length - missingList.length} 份，尚缺 ${missingList.length} 份。`
    );
  };

  // Step 2: Import local official MOEX JSON package(s)
  const handleImportJsonFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    cancelRef.current = false;
    setImporting(true);
    setErrorMsg(null);
    setStatusMsg(null);

    let totalAdded = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    let failedCount = 0;
    const errors: string[] = [];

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

      setImportProgress({ done: 0, total: payloads.length });

      for (let i = 0; i < payloads.length; i++) {
        if (cancelRef.current) {
          errors.push(`使用者已於第 ${i + 1} / ${payloads.length} 份取消匯入。`);
          break;
        }
        const payload = payloads[i];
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
        setImportProgress({ done: i + 1, total: payloads.length });
      }

      await loadCatalog();
      if (onRefreshFromDb) await onRefreshFromDb();

      setStatusMsg(
        `匯入完成：新增 ${totalAdded} 題、更新更正答案 ${totalUpdated} 題、待核對／略過 ${totalSkipped} 題${
          failedCount > 0 ? `、失敗 ${failedCount} 份` : ''
        }。所有既有歷史作答紀錄均已保留。`
      );
      if (errors.length > 0) {
        setErrorMsg(errors.slice(0, 5).join(' ｜ '));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'JSON 格式解析失敗');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const filteredRows = useMemo(() => {
    return coverage.byYear.filter((row) => {
      if (statusFilter === 'imported') {
        if (subjectFilter === '醫學(一)') return row.med1Imported > 0;
        if (subjectFilter === '醫學(二)') return row.med2Imported > 0;
        return row.med1Imported > 0 || row.med2Imported > 0;
      }
      if (statusFilter === 'missing') {
        if (subjectFilter === '醫學(一)') return row.med1Missing > 0 || row.med1Pending > 0;
        if (subjectFilter === '醫學(二)') return row.med2Missing > 0 || row.med2Pending > 0;
        return row.med1Missing > 0 || row.med2Missing > 0 || row.med1Pending > 0 || row.med2Pending > 0;
      }
      return true;
    });
  }, [coverage.byYear, subjectFilter, statusFilter]);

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

      {/* Summary KPI Bar */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">動態收錄年度範圍</div>
          <div className="kpi-value">
            民國 {coverage.startRocYear}–{coverage.endRocYear}
          </div>
          <div className="small muted">自動依台北時間更新，不寫死年度</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">已實質匯入官方試卷</div>
          <div className="kpi-value">
            {coverage.importedPapers} / {coverage.totalExpectedPapers}
          </div>
          <div className="small muted">僅計算已含已核對題目之考次</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">尚缺試卷數</div>
          <div className="kpi-value">{coverage.missingPapers + coverage.pendingPapers}</div>
          <div className="small muted">可逐年或分科補齊</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">已驗證國考官方總題數</div>
          <div className="kpi-value">{totalImportedQuestions} 題</div>
          <div className="small muted">更正答案優先，自動去重</div>
        </div>
      </div>

      {/* Action Bar: 檢查缺卷 → 預覽 → 匯入補缺 */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          id="btn-moex-check-missing"
          className="btn btn-primary btn-sm"
          onClick={() => void handleCheckMissingPapers()}
        >
          <Search size={14} /> 1. 檢查缺卷與更新清冊
        </button>
        <button
          id="btn-moex-import-json"
          className="btn btn-sm"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
        >
          <FileUp size={14} /> 2. 匯入官方試題／更正答案 (JSON)
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => void handleImportJsonFiles(e)}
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
        <button className="btn btn-sm" onClick={() => void loadCatalog()}>
          <RefreshCw size={14} /> 重新整理清冊
        </button>
      </div>

      {importProgress && importing && (
        <div className="small">
          匯入進度：{importProgress.done} / {importProgress.total} 份試卷...
        </div>
      )}
      {statusMsg && <div className="notice-banner notice-ok small">{statusMsg}</div>}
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
          <option value="missing">僅看尚缺年度</option>
          <option value="imported">僅看已收錄年度</option>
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
              const allDone = totalImported > 0 && totalMissing === 0 && totalPendingFail === 0;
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
                        <CheckCircle2 size={12} /> 該年完整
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
