import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  FolderSearch,
  GitBranch,
  Layers,
  Link2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  AnkiCardRecord,
  AttemptRecord,
  KnowledgePoint,
  Material,
  SrsState,
  SubjectCode,
} from '../types/models';
import {
  CORE_THREE_UNIT_GRAPHS,
  COURSE_HOMEPAGE_PROFILES,
  CREDIBILITY_TIER_META,
  DRIVE_MATERIAL_SCOPE_FILE,
  DRIVE_MATERIAL_SCOPE_METADATA_RO,
  MATERIAL_CATEGORY_LABELS,
  parseGoogleDriveFolderId,
  requestDriveMaterialReadToken,
  scanDriveFolderRecursive,
  scanLocalFolderFileList,
  type DriveCourseBucket,
  type DriveInventoryReport,
} from '../engines/driveMaterialLibrary';
import { getConfiguredGoogleClientId } from '../engines/googleDriveSync';

interface Props {
  materials: Material[];
  knowledgePoints: KnowledgePoint[];
  attempts: AttemptRecord[];
  srsStates: SrsState[];
  ankiCards: AnkiCardRecord[];
  onOpenMaterial: (materialId: string, pageNum: number) => void;
  onOpenQbank: (mode: 'study' | 'mock_exam' | 'wrong_review' | 'analytics') => void;
  onOpen3dLab: (subject: 'mus' | 'int' | 'immuno') => void;
}

const LOCAL_FOLDER_URL_STORAGE_KEY = 'medatlas_private_drive_folder_id_local_only';
const INVENTORY_CACHE_KEY = 'medatlas_drive_inventory_report_v1';

export const CourseKnowledgeBase: React.FC<Props> = ({
  materials,
  knowledgePoints,
  attempts,
  srsStates,
  ankiCards,
  onOpenMaterial,
  onOpenQbank,
  onOpen3dLab,
}) => {
  const [selectedCourse, setSelectedCourse] = useState<DriveCourseBucket>('IMMUNO_MICRO');
  const [activeSubView, setActiveSubView] = useState<'course_home' | 'unit_graph' | 'drive_inventory'>('unit_graph');

  // Active Recall state inside the 3 core units
  const [recallAnswers, setRecallAnswers] = useState<Record<string, string>>({});
  const [recallRevealed, setRecallRevealed] = useState<Record<string, boolean>>({});

  // Independent Google Drive Material Library Scanner state (strictly separate from drive.appdata!)
  const [driveFolderInput, setDriveFolderInput] = useState<string>(() => {
    try {
      return window.localStorage.getItem(LOCAL_FOLDER_URL_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [inventoryReport, setInventoryReport] = useState<DriveInventoryReport | null>(() => {
    try {
      const saved = window.localStorage.getItem(INVENTORY_CACHE_KEY);
      return saved ? (JSON.parse(saved) as DriveInventoryReport) : null;
    } catch {
      return null;
    }
  });
  const [scanBusy, setScanBusy] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const clientId = getConfiguredGoogleClientId();
  const profile =
    COURSE_HOMEPAGE_PROFILES.find((p) => p.courseCode === selectedCourse) ?? COURSE_HOMEPAGE_PROFILES[0];

  const courseUnits = useMemo(
    () => CORE_THREE_UNIT_GRAPHS.filter((u) => u.course === selectedCourse),
    [selectedCourse]
  );

  // Compute live personal learning progress for the selected course
  const courseProgress = useMemo(() => {
    const isSubj = selectedCourse === 'INT' || selectedCourse === 'MUS' || selectedCourse === 'IMMUNO_MICRO';
    if (!isSubj) {
      return { materialCount: 0, kpCount: 0, dueSrs: 0, attemptCount: 0, accuracyPct: null as number | null, ankiCount: 0 };
    }
    const subj = selectedCourse as SubjectCode;
    const subjMats = materials.filter((m) => m.subject === subj);
    const subjKps = knowledgePoints.filter((k) => k.subject === subj);
    const kpIdSet = new Set(subjKps.map((k) => k.id));
    const matIdSet = new Set(subjMats.map((m) => m.id));
    const nowIso = new Date().toISOString();
    const dueSrs = srsStates.filter((s) => kpIdSet.has(s.knowledgePointId) && s.dueAt <= nowIso).length;
    const subjAttempts = attempts.filter((a) => a.knowledgePointIds.some((id) => kpIdSet.has(id)));
    const correctCount = subjAttempts.filter((a) => a.isCorrect).length;
    const ankiCount = ankiCards.filter((c) => c.materialId && matIdSet.has(c.materialId)).length;
    return {
      materialCount: subjMats.length,
      kpCount: subjKps.length,
      dueSrs,
      attemptCount: subjAttempts.length,
      accuracyPct: subjAttempts.length > 0 ? Math.round((correctCount / subjAttempts.length) * 100) : null,
      ankiCount,
    };
  }, [selectedCourse, materials, knowledgePoints, srsStates, attempts, ankiCards]);

  const inventoryItemsForCourse = useMemo(
    () => (inventoryReport?.items ?? []).filter((item) => item.courseBucket === selectedCourse),
    [inventoryReport, selectedCourse]
  );

  const persistInventory = (report: DriveInventoryReport) => {
    setInventoryReport(report);
    try {
      window.localStorage.setItem(INVENTORY_CACHE_KEY, JSON.stringify(report));
    } catch {
      // ignore quota
    }
  };

  const handleRunDriveScan = async (scopeMode: 'drive_file_picker' | 'drive_metadata_readonly') => {
    setScanError(null);
    const folderId = parseGoogleDriveFolderId(driveFolderInput);
    if (!folderId) {
      setScanError('請先貼上您的私人 Google Drive「考古共筆彙整」資料夾連結或 Folder ID（僅存本機瀏覽器，絕不上傳 GitHub）。');
      return;
    }
    try {
      window.localStorage.setItem(LOCAL_FOLDER_URL_STORAGE_KEY, driveFolderInput.trim());
    } catch {
      // ignore
    }

    setScanBusy(true);
    setScanMessage('正在請求獨立最小權限 Google Drive 教材讀取授權（不影響私人 appDataFolder 同步）...');
    try {
      const scope =
        scopeMode === 'drive_file_picker' ? DRIVE_MATERIAL_SCOPE_FILE : DRIVE_MATERIAL_SCOPE_METADATA_RO;
      const { accessToken } = await requestDriveMaterialReadToken(clientId, scope);
      const report = await scanDriveFolderRecursive({
        accessToken,
        rootFolderId: folderId,
        rootFolderLabel: '考古共筆彙整',
        authMode: scopeMode,
        onProgress: (msg) => setScanMessage(msg),
      });
      persistInventory(report);
      setScanMessage(
        `盤點完成（零批次下載）：共索引 ${report.totalItems} 筆教材、解析 ${report.resolvedShortcutCount}/${report.shortcutCount} 個捷徑、標記 ${report.viewOnlyCount} 筆僅供檢視受限檔。`
      );
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanBusy(false);
    }
  };

  const handleLocalFolderInventory = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setScanError(null);
    const arr = Array.from(fileList).map((f) => ({
      name: f.name,
      webkitRelativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      size: f.size,
      type: f.type,
      lastModified: f.lastModified,
    }));
    const report = scanLocalFolderFileList(arr, 'Windows／本機同步教材資料夾');
    persistInventory(report);
    setScanMessage(
      `本機資料夾遞迴盤點完成（零雲端外送）：共索引 ${report.totalItems} 筆教材，其中 INT ${report.byCourse.INT}、MUS ${report.byCourse.MUS}、微免 ${report.byCourse.IMMUNO_MICRO} 筆。`
    );
  };

  return (
    <div className="stack-lg">
      {/* Top Banner & Course Selector */}
      <section className="card stack-md">
        <div className="row-between">
          <div>
            <h1 className="section-title" style={{ margin: 0 }}>
              課程知識庫與歷屆醫學教材整合中心
            </h1>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              以 Knowledge Point 為核心串聯簡報、共筆、筆記、考古、國考與間隔複習；嚴格落實 A–F 來源可信度分級與零偽造頁碼原則。
            </p>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button
              className={`btn btn-sm ${activeSubView === 'unit_graph' ? 'btn-active' : ''}`}
              onClick={() => setActiveSubView('unit_graph')}
            >
              <GitBranch size={15} /> 三大單元跨教材串聯
            </button>
            <button
              className={`btn btn-sm ${activeSubView === 'course_home' ? 'btn-active' : ''}`}
              onClick={() => setActiveSubView('course_home')}
            >
              <BookOpen size={15} /> 課程首頁（12 欄）
            </button>
            <button
              className={`btn btn-sm ${activeSubView === 'drive_inventory' ? 'btn-active' : ''}`}
              onClick={() => setActiveSubView('drive_inventory')}
            >
              <FolderSearch size={15} /> Google Drive 清冊與捷徑盤點
            </button>
          </div>
        </div>

        {/* Course Selector Pills */}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {COURSE_HOMEPAGE_PROFILES.map((c) => (
            <button
              key={c.courseCode}
              className={`btn btn-sm ${selectedCourse === c.courseCode ? 'btn-primary' : ''}`}
              onClick={() => setSelectedCourse(c.courseCode)}
            >
              {c.courseCode === 'IMMUNO_MICRO' ? '微免' : c.courseCode} · {c.titleZh.split('（')[0]}
              {c.isStage1Priority ? ' ★' : ''}
            </button>
          ))}
        </div>

        {/* A-F Credibility Legend Strip */}
        <div className="card-subtle stack-sm">
          <strong className="small">資料來源可信度分級（A–F）：嚴禁以歷屆範圍冒充本學期官方範圍，或以學長姊經驗冒充官方規定</strong>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(['A', 'B', 'C', 'D', 'E', 'F'] as const).map((tier) => (
              <span key={tier} className={`badge ${CREDIBILITY_TIER_META[tier].badgeClass}`} title={CREDIBILITY_TIER_META[tier].description}>
                {CREDIBILITY_TIER_META[tier].label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* VIEW 1: 3 Core Cross-Material Knowledge Point Graphs */}
      {activeSubView === 'unit_graph' && (
        <section className="stack-md">
          {(courseUnits.length > 0 ? courseUnits : CORE_THREE_UNIT_GRAPHS).map((unit) => (
            <div key={unit.unitId} className="card stack-md" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
              <div className="row-between">
                <div>
                  <h2 className="section-title" style={{ margin: 0 }}>
                    {unit.unitTitleZh}
                  </h2>
                  <div className="small muted">{unit.unitTitleEn}</div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      const firstMat = unit.nodes.find((n) => n.targetMaterialId);
                      if (firstMat?.targetMaterialId) {
                        onOpenMaterial(firstMat.targetMaterialId, firstMat.targetPageNum ?? 1);
                      }
                    }}
                  >
                    <BookOpen size={14} /> 開啟對應教材與 AI 家教
                  </button>
                  <button className="btn btn-sm" onClick={() => onOpenQbank('study')}>
                    <ClipboardCheck size={14} /> 刷單元考古
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      onOpen3dLab(unit.course === 'MUS' ? 'mus' : unit.course === 'INT' ? 'int' : 'immuno')
                    }
                  >
                    <Layers size={14} /> 開啟互動機轉／3D
                  </button>
                </div>
              </div>

              <div className="notice-banner small">
                <strong>核心貫穿問題：</strong>
                {unit.coreQuestion}
              </div>

              {/* 7-Stage Knowledge Point Chain */}
              <div className="grid-2">
                {unit.nodes.map((node, idx) => (
                  <div key={idx} className="card-subtle stack-sm">
                    <div className="row-between">
                      <span className="small">
                        <strong>
                          {idx + 1}. {node.stageLabel}
                        </strong>
                      </span>
                      <span className={`badge ${CREDIBILITY_TIER_META[node.credibilityTier].badgeClass}`}>
                        可信度 {node.credibilityTier}
                      </span>
                    </div>
                    <div className="small">
                      <strong>{node.title}</strong>
                    </div>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge">{node.cohortOrYear}</span>
                      <span className={`badge ${node.contentVerified ? 'badge-ok' : 'badge-warn'}`}>
                        {node.contentVerified ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                        {node.contentVerified ? `內容已核對：${node.verifiedLocation}` : `待實檔驗證：${node.verifiedLocation}`}
                      </span>
                    </div>
                    <p className="small muted" style={{ margin: 0 }}>
                      {node.summary}
                    </p>
                    {node.missingFromDriveNotice && (
                      <div className="small" style={{ color: 'var(--med-warn)' }}>
                        ⚠ {node.missingFromDriveNotice}
                      </div>
                    )}
                    {node.targetMaterialId && (
                      <div>
                        <button
                          className="btn btn-sm"
                          onClick={() => onOpenMaterial(node.targetMaterialId!, node.targetPageNum ?? 1)}
                        >
                          <Link2 size={13} /> 跳至原頁（p.{node.targetPageNum ?? 1}）
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Side-by-Side Source Conflict Comparison */}
              {unit.conflicts.map((conf) => (
                <div key={conf.id} className="card-subtle stack-sm" style={{ borderColor: 'var(--med-warn)' }}>
                  <div className="row-between">
                    <strong className="small">
                      <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} /> 來源差異並列對照：{conf.topic}
                    </strong>
                    <span className="badge badge-warn">待確認事項</span>
                  </div>
                  <div className="grid-2">
                    <div className="card stack-sm">
                      <span className={`badge ${CREDIBILITY_TIER_META[conf.leftSource.tier].badgeClass}`}>
                        可信度 {conf.leftSource.tier} · {conf.leftSource.year} · {conf.leftSource.version}
                      </span>
                      <strong className="small">{conf.leftSource.label}</strong>
                      <p className="small" style={{ margin: 0 }}>{conf.leftSource.claim}</p>
                    </div>
                    <div className="card stack-sm">
                      <span className={`badge ${CREDIBILITY_TIER_META[conf.rightSource.tier].badgeClass}`}>
                        可信度 {conf.rightSource.tier} · {conf.rightSource.year} · {conf.rightSource.version}
                      </span>
                      <strong className="small">{conf.rightSource.label}</strong>
                      <p className="small" style={{ margin: 0 }}>{conf.rightSource.claim}</p>
                    </div>
                  </div>
                  <div className="small" style={{ color: 'var(--med-warn)' }}>
                    <strong>待確認：</strong>
                    {conf.pendingVerificationNote}
                  </div>
                </div>
              ))}

              {/* Built-in Unit Active Recall Check */}
              <div className="card-subtle stack-sm" style={{ borderLeft: '3px solid var(--med-ok)' }}>
                <strong className="small">
                  <Sparkles size={14} style={{ verticalAlign: 'middle' }} /> 單元閉卷主動回憶（Active Recall 驗收）
                </strong>
                <p className="small" style={{ margin: 0 }}>{unit.activeRecallPrompt}</p>
                <textarea
                  className="textarea"
                  rows={2}
                  placeholder="先不看答案，輸入您的推理思路..."
                  value={recallAnswers[unit.unitId] ?? ''}
                  onChange={(e) =>
                    setRecallAnswers((prev) => ({ ...prev, [unit.unitId]: e.target.value }))
                  }
                />
                <div className="row" style={{ gap: 8 }}>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      setRecallRevealed((prev) => ({ ...prev, [unit.unitId]: !prev[unit.unitId] }))
                    }
                  >
                    {recallRevealed[unit.unitId] ? '隱藏標準評分要點' : '核對標準評分要點'}
                  </button>
                </div>
                {recallRevealed[unit.unitId] && (
                  <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {unit.activeRecallKeyPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* VIEW 2: 12-Section Course Homepage */}
      {activeSubView === 'course_home' && (
        <section className="stack-md">
          <div className="card stack-md">
            <div className="row-between">
              <div>
                <h2 className="section-title" style={{ margin: 0 }}>
                  {profile.titleZh}（{profile.titleEn}）
                </h2>
                <span className="badge badge-navy">{profile.semesterTag}</span>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <span className="badge">已收錄教材：{courseProgress.materialCount + inventoryItemsForCourse.length}</span>
                <span className="badge">知識點：{courseProgress.kpCount}</span>
                <span className="badge">到期複習：{courseProgress.dueSrs}</span>
                <span className="badge">Anki 卡：{courseProgress.ankiCount}</span>
                <span className="badge">
                  作答正確率：{courseProgress.accuracyPct !== null ? `${courseProgress.accuracyPct}%` : '尚無作答'}
                </span>
              </div>
            </div>

            <div className="grid-2">
              <div className="card-subtle stack-sm">
                <strong className="small">1. 課程介紹</strong>
                <p className="small" style={{ margin: 0 }}>{profile.introduction}</p>
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">2. 本學期教師與課表（可信度 A）</strong>
                <div className="badge badge-warn">狀態：待本人匯入本學期官方課表</div>
                <p className="small" style={{ margin: 0 }}>{profile.currentTermInstructorAndSchedule.notice}</p>
                <p className="small muted" style={{ margin: 0 }}>
                  歷屆結構參考（可信度 C）：{profile.currentTermInstructorAndSchedule.historicalReferenceNote}
                </p>
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">3. 考試範圍（嚴格區分本學期 A vs 歷屆 C）</strong>
                <div className="badge badge-warn">本學期正式範圍：待 ee-class 官方公告</div>
                <p className="small" style={{ margin: 0 }}>{profile.examScope.notice}</p>
                {profile.examScope.historicalTopics.length > 0 && (
                  <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {profile.examScope.historicalTopics.map((t, i) => (
                      <li key={i}>[歷屆參考 C] {t}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">4. 成績計算方式（官方規則 B）</strong>
                <div className="badge badge-warn">待匯入本學期正式課程須知</div>
                <p className="small" style={{ margin: 0 }}>{profile.gradingPolicy.notice}</p>
                <p className="small muted" style={{ margin: 0 }}>{profile.gradingPolicy.historicalReference}</p>
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">5. 學長姊修課心得（可信度 E｜非官方規定）</strong>
                {profile.seniorReflections.length === 0 ? (
                  <p className="small muted" style={{ margin: 0 }}>尚無匯入心得（可透過 Drive 清冊盤點 Notion／長頸鹿心得後連結）。</p>
                ) : (
                  profile.seniorReflections.map((r, i) => (
                    <div key={i} className="stack-sm">
                      <span className="badge badge-warn">{r.source} · {r.cohort}</span>
                      <p className="small" style={{ margin: 0 }}>{r.summary}</p>
                      <span className="small muted">{r.disclaimer}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">6. 推薦讀書方法 & 11. 實驗課與跑台</strong>
                <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {profile.recommendedStudyMethods.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
                {profile.labAndSpotterGuide.length > 0 && (
                  <>
                    <strong className="small">實驗課與跑台要點：</strong>
                    <ul className="small" style={{ margin: '2px 0 0', paddingLeft: 18 }}>
                      {profile.labAndSpotterGuide.map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>

            {/* Sections 7–10: Indexed Materials by Resource Category */}
            <div className="card-subtle stack-sm">
              <strong className="small">
                7–10. 教師簡報／歷屆共筆／精華筆記／考古及國考清冊（目前該科索引：{inventoryItemsForCourse.length} 筆 Drive 盤點＋{courseProgress.materialCount} 筆本機已載入）
              </strong>
              {inventoryItemsForCourse.length === 0 ? (
                <div className="small muted">
                  尚未對此課程執行真實 Google Drive「考古共筆彙整」授權盤點或本機資料夾掃描。請切換至「Google Drive 清冊與捷徑盤點」頁籤執行唯讀索引（絕不預先大批下載或以假清單充數）。
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>分類</th>
                        <th>可信度</th>
                        <th>檔名</th>
                        <th>路徑／年度</th>
                        <th>捷徑／權限</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventoryItemsForCourse.slice(0, 50).map((it) => (
                        <tr key={`${it.id}_${it.folderPath}`}>
                          <td>{MATERIAL_CATEGORY_LABELS[it.category]}</td>
                          <td>
                            <span className={`badge ${CREDIBILITY_TIER_META[it.credibilityTier].badgeClass}`}>
                              {it.credibilityTier}
                            </span>
                          </td>
                          <td>{it.name}</td>
                          <td className="small muted">
                            {it.folderPath} {it.cohortYear ? `(${it.cohortYear})` : ''}
                          </td>
                          <td className="small">
                            {it.isShortcut ? `捷徑:${it.shortcutResolutionStatus}` : '原檔'} ·{' '}
                            {it.viewOnlyRestricted ? '僅供檢視(不下載)' : '可讀取'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* VIEW 3: Independent Least-Privilege Google Drive Material Inventory Scanner */}
      {activeSubView === 'drive_inventory' && (
        <section className="card stack-md">
          <div className="stack-sm">
            <h2 className="section-title" style={{ margin: 0 }}>
              Google Drive「考古共筆彙整」獨立最小權限教材清冊盤點
            </h2>
            <p className="small muted" style={{ margin: 0 }}>
              與私人學習同步（<code>drive.appdata</code>）完全隔離：僅建立唯讀清冊與解析 Google Drive Shortcut 真實目標，<strong>絕不批次下載、絕不修改原檔、絕不變更共享權限、絕不繞過僅供檢視限制</strong>。
            </p>
          </div>

          <div className="notice-banner small stack-sm">
            <strong>技術權限實測評估（Google Picker + drive.file vs drive.metadata.readonly）：</strong>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              <li>
                <code>drive.file</code>（最小權限）：僅涵蓋透過 Picker 單獨點選的檔案／該層項目，<strong>Google Drive API 不會將 drive.file 權限自動遞迴繼承至多層子資料夾或指向外部資料夾的 Shortcut 目標</strong>。
              </li>
              <li>
                <code>drive.metadata.readonly</code>（獨立唯讀清冊權限）：完全無法修改、刪除或下載原檔，但可遞迴掃描深層子資料夾並透過 <code>shortcutDetails.targetId</code> 解析捷徑真實目標 MIME 與 <code>canDownload</code> 權限。
              </li>
              <li>
                <strong>零雲端替代方案</strong>：若電腦已安裝 Google Drive for Desktop，可直接點選下方「本機同步資料夾盤點」，免 OAuth 即完成遞迴清冊建立。
              </li>
            </ul>
          </div>

          <div className="stack-sm">
            <label className="small">
              <strong>私人 Google Drive 資料夾連結或 Folder ID（僅保存在您的本機瀏覽器，絕不寫入公開 GitHub）：</strong>
            </label>
            <input
              className="input"
              placeholder="貼上 https://drive.google.com/drive/folders/... 或 Folder ID"
              value={driveFolderInput}
              onChange={(e) => setDriveFolderInput(e.target.value)}
            />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm"
                disabled={scanBusy || !clientId}
                onClick={() => handleRunDriveScan('drive_file_picker')}
              >
                最小權限盤點（drive.file）
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={scanBusy || !clientId}
                onClick={() => handleRunDriveScan('drive_metadata_readonly')}
              >
                唯讀遞迴清冊＋捷徑解析（drive.metadata.readonly）
              </button>
              <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                <FolderSearch size={14} /> 本機同步資料夾遞迴盤點（免 OAuth）
                <input
                  type="file"
                  multiple
                  {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                  style={{ display: 'none' }}
                  onChange={handleLocalFolderInventory}
                />
              </label>
            </div>
          </div>

          {scanMessage && <div className="notice-banner small">{scanMessage}</div>}
          {scanError && <div className="notice-banner notice-warn small">⚠ {scanError}</div>}

          {inventoryReport && (
            <div className="stack-md">
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="badge badge-ok">總清冊項目：{inventoryReport.totalItems}</span>
                <span className="badge badge-navy">批次下載數：{inventoryReport.downloadedCount}（嚴守先清冊後按需讀取）</span>
                <span className="badge">捷徑解析：{inventoryReport.resolvedShortcutCount} / {inventoryReport.shortcutCount}</span>
                <span className="badge badge-warn">僅供檢視受限：{inventoryReport.viewOnlyCount}</span>
                <span className="badge">INT：{inventoryReport.byCourse.INT}</span>
                <span className="badge">MUS：{inventoryReport.byCourse.MUS}</span>
                <span className="badge">微免：{inventoryReport.byCourse.IMMUNO_MICRO}</span>
              </div>

              {inventoryReport.gapsAndWarnings.length > 0 && (
                <div className="card-subtle stack-sm">
                  <strong className="small">缺漏、受限與捷徑警告清單（{inventoryReport.gapsAndWarnings.length} 項）：</strong>
                  <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {inventoryReport.gapsAndWarnings.slice(0, 15).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>課程</th>
                      <th>11 類教材分類</th>
                      <th>可信度</th>
                      <th>檔名</th>
                      <th>捷徑解析</th>
                      <th>權限</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventoryReport.items.slice(0, 60).map((it) => (
                      <tr key={`${it.id}_${it.name}`}>
                        <td>{it.courseBucket}</td>
                        <td>{MATERIAL_CATEGORY_LABELS[it.category]}</td>
                        <td>
                          <span className={`badge ${CREDIBILITY_TIER_META[it.credibilityTier].badgeClass}`}>
                            {it.credibilityTier}
                          </span>
                        </td>
                        <td>{it.name}</td>
                        <td className="small">
                          {it.isShortcut
                            ? `${it.shortcutResolutionStatus} (${it.resolvedTargetMimeType ?? 'unknown'})`
                            : '原檔'}
                        </td>
                        <td className="small">
                          {it.viewOnlyRestricted ? '僅供檢視（禁止下載與外送）' : it.classification}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
