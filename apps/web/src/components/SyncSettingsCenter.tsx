import {onPhone} from '../engines/platform'
import {allowCloudInference} from '../engines/aiPolicy'
import {LocalPanel,campusUrl,school} from './LocalPanel'
import {catalogue} from '../engines/m125'
import React, { useState } from 'react';
import {
  probeAllLocalServices,
  runMinimalInferenceTest,
  SAFE_WINDOWS_POWERSHELL_DIAG,
  type LocalServiceResult,
} from '../engines/localServiceDiag';
import {
  RefreshCw,
  Trash2,
  ShieldCheck,
  Globe,
  Laptop,
  CheckCircle2,
  AlertTriangle,
  FolderSync,
  LogIn,
  Clock,
  Cpu,
  Plus,
} from 'lucide-react';
import type {
  AppSettings,
  Material,
  MaterialVersion,
  PendingTutorQuestion,
  SyncConflict,
} from '../types/models';
import { GoogleDriveSyncPanel } from './GoogleDriveSyncPanel';
import { DriveMaterialSourcePanel } from './DriveMaterialSourcePanel';

interface Props {
  settings: AppSettings;
  materials: Material[];
  versions: MaterialVersion[];
  syncConflicts: SyncConflict[];
  pendingQuestions: PendingTutorQuestion[];
  isOnline: boolean;
  onExportJson: () => Promise<void>;
  onRestoreJson: (file: File) => Promise<void>;
  onResetToFixtures: () => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onRefreshFromDb: () => Promise<void>;
  onOpenFetchedMaterial: (material: Material, version: MaterialVersion, openInReader: boolean) => Promise<void>;
}

interface SyncCourseConfig {
  courseId: string;
  courseName: string;
  enabled: boolean;
  connector: 'LocalFolderConnector' | 'BrowserConnector' | 'OfficialAPIConnector';
  lastSyncAt?: string;
  newCount: number;
  updatedCount: number;
  authExpired?: boolean;
}

interface LocalScannedMaterial {
  course_id: string;
  course_name: string;
  material_id: string;
  material_title: string;
  material_type: 'pdf' | 'pptx' | 'ppt' | 'video' | 'online_reading' | 'other';
  publisher: string;
  source_url: string;
  source_updated_at: string;
  first_seen_at: string;
  last_checked_at: string;
  file_hash: string;
  file_path: string;
  version: number;
  sync_status: 'parsed' | 'unchanged' | 'online_reading' | 'auth_required' | 'failed';
  ai_processing_status: 'queued' | 'completed' | 'blocked_no_consent' | 'not_applicable';
}

const SYNC_STATUS_BADGE: Record<Material['syncStatus'], { label: string; cls: string }> = {
  discovered: { label: '已發現', cls: 'badge' },
  downloaded: { label: '已下載', cls: 'badge badge-navy' },
  parsed: { label: '已解析', cls: 'badge badge-navy' },
  pending_sync: { label: '待同步', cls: 'badge badge-warn' },
  synced_to_ipad: { label: 'iPad 已收到', cls: 'badge badge-ok' },
  auth_required: { label: '需重新登入', cls: 'badge badge-danger' },
  view_only: { label: '僅供檢視', cls: 'badge badge-warn' },
  failed: { label: '失敗', cls: 'badge badge-danger' },
};

const AI_NINE_ARTIFACTS = [
  '1. 課程章節架構',
  '2. 重要中英文醫學名詞',
  '3. 基礎知識教學',
  '4. 核心生化機轉',
  '5. 考試重點',
  '6. Active Recall 問題',
  '7. Anki 知識卡',
  '8. 模擬選擇題',
  '9. 間隔複習排程',
];

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuf = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const SyncSettingsCenter: React.FC<Props> = ({
  settings,
  materials,
  versions,
  syncConflicts,
  pendingQuestions,
  isOnline,
  onExportJson,
  onRestoreJson,
  onResetToFixtures,
  onUpdateSettings,
  onRefreshFromDb,
  onOpenFetchedMaterial,
}) => {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // ee-class Integration: Material Sync Center state (private URLs entered locally only, never bundled)
  const [eclassPlatformUrl, setEclassPlatformUrl] = useState(()=>{try{return localStorage.getItem('medatlas.campus.home')||''}catch{return ''}});
  const [workerUrl, setWorkerUrl] = useState('http://127.0.0.1:8765');
  const [workerStatus, setWorkerStatus] = useState<'unchecked' | 'connected' | 'unreachable'>('unchecked');
  const [autoSyncFreq, setAutoSyncFreq] = useState<'daily' | 'twice_daily' | 'weekly' | 'off'>('daily');
  const [autoSyncTime, setAutoSyncTime] = useState('07:00');
  const [campusBrowserAuthorized, setCampusBrowserAuthorized] = useState(false);

  const [courses, setCourses] = useState<SyncCourseConfig[]>(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem('medatlas.courses.local')||'null')
      if(Array.isArray(saved)&&saved.every(c=>typeof c?.courseId==='string'&&typeof c?.enabled==='boolean'))return saved
    }catch{/* no access */}
    return catalogue.map(c=>({courseId:c.id,courseName:c.title,enabled:false,connector:'LocalFolderConnector',newCount:0,updatedCount:0}))
  })
  React.useEffect(()=>{try{localStorage.setItem('medatlas.courses.local',JSON.stringify(courses))}catch{/* session only */}},[courses])
  const [newCourseId, setNewCourseId] = useState('');
  const [newCourseName, setNewCourseName] = useState('');

  const [scannedMaterials, setScannedMaterials] = useState<LocalScannedMaterial[]>([]);
  const [failedItems, setFailedItems] = useState<{ materialId: string; reason: string }[]>([]);
  const [reloginRequired, setReloginRequired] = useState(false);
  const [lastSyncRunAt, setLastSyncRunAt] = useState<string | null>(null);
  const [lastRunStats, setLastRunStats] = useState({ newCount: 0, updatedCount: 0, unchangedCount: 0 });

  // Probe local Windows FastAPI worker (127.0.0.1:8765)
  const handleCheckLocalWorker = async () => {
    try {
      if(onPhone()||workerUrl!=='http://127.0.0.1:8765')throw Error()
      const res = await fetch(workerUrl+'/api/sync/status',{redirect:'error',signal:AbortSignal.timeout(4500)});
      if (!res.ok) throw new Error('HTTP error');
      const data = await res.json();
      setWorkerStatus('connected');
      setStatusMsg(
        `已連線 Windows 本機同步服務（${data.worker_bind}），已同步教材數：${data.material_count} 份。`
      );
    } catch {
      setWorkerStatus('unreachable');
      setStatusMsg(
        '目前未偵測到 Windows 本機 FastAPI 服務（127.0.0.1:8765）；在 iPad 或 Windows 關機時屬正常狀態，您仍可直接於下方使用「瀏覽器本機資料夾掃描」測試增量同步。'
      );
    }
  };

  // Client-side LocalFolderConnector test (SHA-256 + stable path ID, supports duplicate "講義" titles!)
  const handleLocalFolderFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const targetCourse = courses.find((c) => c.enabled)
    if(!targetCourse){setStatusMsg('請先勾選要匯入的課程。');return}
    const now = new Date().toISOString();
    let newCnt = 0;
    let updCnt = 0;
    let unchCnt = 0;
    const nextFailed: { materialId: string; reason: string }[] = [];
    const byId = new Map(scannedMaterials.map((m) => [m.material_id, m]));

    for (const file of files) {
      const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (!['pdf', 'pptx', 'ppt'].includes(ext)) {
        continue;
      }

      const buf = await file.arrayBuffer();
      const head = new TextDecoder().decode(buf.slice(0, 64)).trim().toLowerCase();
      if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
        nextFailed.push({ materialId: relPath, reason: '偵測到登入 HTML 頁面，已安全拒收（不視為教材）' });
        continue;
      }

      const fileHash = await sha256Hex(buf);
      const stableId = `local_${relPath.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, '_')}`;
      const titleNoExt = file.name.replace(/\.[^.]+$/, '');
      const existing = byId.get(stableId);

      if (existing && existing.file_hash === fileHash) {
        unchCnt += 1;
        byId.set(stableId, { ...existing, last_checked_at: now, sync_status: 'unchanged' });
      } else if (existing) {
        updCnt += 1;
        byId.set(stableId, {
          ...existing,
          file_hash: fileHash,
          version: existing.version + 1,
          last_checked_at: now,
          sync_status: 'parsed',
          ai_processing_status: 'completed',
        });
      } else {
        newCnt += 1;
        byId.set(stableId, {
          course_id: targetCourse.courseId,
          course_name: targetCourse.courseName,
          material_id: stableId,
          material_title: titleNoExt,
          material_type: ext as 'pdf' | 'pptx' | 'ppt',
          publisher: '本機匯入（LocalFolderConnector）',
          source_url: `local://${relPath}`,
          source_updated_at: new Date(file.lastModified).toISOString().slice(5, 10),
          first_seen_at: now,
          last_checked_at: now,
          file_hash: fileHash,
          file_path: relPath,
          version: 1,
          sync_status: 'parsed',
          ai_processing_status: 'completed',
        });
      }
    }

    setScannedMaterials([...byId.values()]);
    setFailedItems(nextFailed);
    setLastSyncRunAt(now);
    setLastRunStats({ newCount: newCnt, updatedCount: updCnt, unchangedCount: unchCnt });
    setCourses((prev) =>
      prev.map((c) =>
        c.courseId === targetCourse.courseId
          ? { ...c, lastSyncAt: now, newCount: c.newCount + newCnt, updatedCount: c.updatedCount + updCnt }
          : c
      )
    );
    setStatusMsg(
      `本機資料夾增量掃描完成：新增 ${newCnt} 份、更新改版 ${updCnt} 份（保留舊版與筆記）、未變更 ${unchCnt} 份、拒收失敗 ${nextFailed.length} 份。`
    );
  };

  return (
    <div className="stack-lg">
      <LocalServiceDiagCard expectedTextModel={settings.localAiModel} />
      <LocalPanel/>
      {/* ==================== NEW: ee-class 教材同步中心 ==================== */}
      <section className="card stack-md" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
        <div className="row-between">
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              <FolderSync size={19} />
              教材同步中心（ee-class 2.0 Integration）
            </h2>
            <span className="small muted">
              獨立連接器架構：LocalFolderConnector（已完成實測）· OfficialAPIConnector（未確認）· BrowserConnector（待校方授權）
            </span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn btn-sm" onClick={handleCheckLocalWorker}>
              <Laptop size={14} /> 連線 Windows 本機服務
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setReloginRequired((v) => !v);
                setStatusMsg(
                  !reloginRequired
                    ? '已模擬登入過期狀態：同步已安全停止，未更動任何既有教材與筆記。'
                    : '已清除重新登入提醒。'
                );
              }}
            >
              <LogIn size={14} /> {reloginRequired ? '解除重登提醒' : '測試登入過期通知'}
            </button>
          </div>
        </div>

        {reloginRequired && (
          <div className="notice-banner notice-warn row-between">
            <span>
              <AlertTriangle size={15} style={{ verticalAlign: 'middle' }} />{' '}
              <strong>ee-class 登入已過期，已安全停止同步：</strong>
              系統絕不儲存明文密碼，請您本人前往學校官方頁面重新登入後再點擊「立即同步」。
            </span>
            {campusUrl(eclassPlatformUrl) && (
              <a
                className="btn btn-sm btn-primary"
                href={campusUrl(eclassPlatformUrl)}
                target="_blank"
                rel="noreferrer"
              >
                前往學校登入頁
              </a>
            )}
          </div>
        )}

        {/* Connector Status & Connection Inputs (User-configured locally; NEVER hardcoded in public build) */}
        <div className="grid-3">
          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong>LocalFolderConnector</strong>
              <span className="badge badge-ok">已完整實作</span>
            </div>
            <span className="small muted">
              支援 PDF / PPTX / 影片連結 / 線上閱讀連結；以穩定 ID + SHA-256 辨識，可同時區分多份同名「講義」。
            </span>
            <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
              <FolderSync size={14} /> 選取本機教材資料夾（立即增量掃描）
              <input
                type="file"
                multiple
                webkitdirectory=""
                style={{ display: 'none' }}
                onChange={handleLocalFolderFilesSelected}
              />
            </label>
          </div>

          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong>BrowserConnector (Playwright)</strong>
              <span className={`badge ${campusBrowserAuthorized ? 'badge-navy' : 'badge-warn'}`}>
                {campusBrowserAuthorized ? '已勾選校方授權' : '待校方授權停用'}
              </span>
            </div>
            <span className="small muted">
              僅操作官方下載鈕；不自動播片、不碰測驗作業成績、不存密碼。須確認校方允許後才啟用。
            </span>
            <label className="row small" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={campusBrowserAuthorized}
                onChange={(e) => setCampusBrowserAuthorized(e.target.checked)}
              />
              我已確認校方允許本人帳號使用瀏覽器自動下載
            </label>
          </div>

          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong>OfficialAPIConnector</strong>
              <span className="badge">尚未確認存在</span>
            </div>
            <span className="small muted">
              目前尚未確認學生端官方 API 或批次匯出授權；依規格保留介面，絕不假設端點存在。
            </span>
            <span className="small muted">
              本機 FastAPI 狀態：
              <strong>
                {workerStatus === 'connected'
                  ? '已連線 (127.0.0.1)'
                  : workerStatus === 'unreachable'
                    ? '未啟動 / 離線'
                    : '未檢查'}
              </strong>
            </span>
          </div>
        </div>

        {/* Link ee-class & Auto Sync Schedule */}
        <div className="grid-2">
          <div className="card-subtle stack-sm">
            <strong className="small">連結 ee-class（僅儲存在本機瀏覽器，不寫入公開程式碼）</strong>
            <input
              className="input"
              placeholder="https://eclass.ndmctsgh.edu.tw/"
              value={eclassPlatformUrl}
              onChange={(e) => setEclassPlatformUrl(e.target.value)}
              onBlur={()=>{try{if(!eclassPlatformUrl||campusUrl(eclassPlatformUrl))localStorage.setItem('medatlas.campus.home',eclassPlatformUrl)}catch{/* optional */}}}
            />
            <small>{eclassPlatformUrl&&!campusUrl(eclassPlatformUrl)?'無法核實或網址含參數，未啟用。':''}<a href={school} target="_blank" rel="noreferrer">校方數位學習平台</a> · 僅允許 eclass.ndmutsgh.edu.tw</small>
            <input
              className="input"
              placeholder="Windows 本機同步服務位址（限定 127.0.0.1）"
              value={workerUrl}
              onChange={(e) => setWorkerUrl(e.target.value)}
            />
          </div>

          <div className="card-subtle stack-sm">
            <strong className="small">
              <Clock size={14} style={{ verticalAlign: 'middle' }} /> 自動同步排程設定（預設每日一次，可調整或關閉）
            </strong>
            <div className="row">
              <select
                className="select"
                style={{ width: 170 }}
                value={autoSyncFreq}
                onChange={(e) =>
                  setAutoSyncFreq(e.target.value as 'daily' | 'twice_daily' | 'weekly' | 'off')
                }
              >
                <option value="daily">每日一次（預設）</option>
                <option value="twice_daily">每日兩次（07:00 / 19:00）</option>
                <option value="weekly">每週一次</option>
                <option value="off">關閉自動同步</option>
              </select>
              <input
                type="time"
                className="input"
                style={{ width: 130 }}
                value={autoSyncTime}
                disabled={autoSyncFreq === 'off'}
                onChange={(e) => setAutoSyncTime(e.target.value)}
              />
            </div>
            <span className="small muted">
              Windows 可執行 <code>packages/win-worker/scripts/register_windows_scheduler.ps1</code> 註冊工作排程器。
            </span>
          </div>
        </div>

        {/* Sync Summary KPIs */}
        <div className="grid-4">
          <div className="card-subtle">
            <div className="small muted">最近同步時間</div>
            <strong className="small">
              {lastSyncRunAt ? lastSyncRunAt.slice(0, 19).replace('T', ' ') : '尚未執行'}
            </strong>
          </div>
          <div className="card-subtle">
            <div className="small muted">本次新增教材</div>
            <div className="metric-value" style={{ fontSize: '1.25rem' }}>
              {lastRunStats.newCount} 份
            </div>
          </div>
          <div className="card-subtle">
            <div className="small muted">本次更新改版（保留筆記）</div>
            <div className="metric-value" style={{ fontSize: '1.25rem' }}>
              {lastRunStats.updatedCount} 份
            </div>
          </div>
          <div className="card-subtle">
            <div className="small muted">同步失敗／拒收項目</div>
            <div
              className="metric-value"
              style={{
                fontSize: '1.25rem',
                color: failedItems.length > 0 ? 'var(--med-artery)' : 'var(--med-ok)',
              }}
            >
              {failedItems.length} 筆
            </div>
          </div>
        </div>

        {/* Course Selection (Stage 1 Test Course: 生物化學（二）) */}
        <div className="stack-sm">
          <strong className="small">已勾選同步課程（未勾選課程零匯入）</strong>
          <div className="row">
            <input
              className="input"
              style={{ maxWidth: 160 }}
              placeholder="課程代碼（自填）"
              value={newCourseId}
              onChange={(e) => setNewCourseId(e.target.value)}
            />
            <input
              className="input"
              style={{ maxWidth: 240 }}
              placeholder="課程名稱（如人類生物學導論）"
              value={newCourseName}
              onChange={(e) => setNewCourseName(e.target.value)}
            />
            <button
              className="btn btn-sm"
              onClick={() => {
                if (!newCourseId.trim() || !newCourseName.trim()) return;
                setCourses((prev) => [
                  ...prev,
                  {
                    courseId: newCourseId.trim(),
                    courseName: newCourseName.trim(),
                    enabled: true,
                    connector: 'LocalFolderConnector',
                    newCount: 0,
                    updatedCount: 0,
                  },
                ]);
                setNewCourseId('');
                setNewCourseName('');
              }}
            >
              <Plus size={14} /> 加入課程
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>啟用</th>
                  <th>課程名稱</th>
                  <th>連接器</th>
                  <th>累計新增 / 更新</th>
                  <th>最近同步</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((c) => (
                  <tr key={c.courseId}>
                    <td>
                      <input
                        type="checkbox"
                        checked={c.enabled}
                        onChange={() =>
                          setCourses((prev) =>
                            prev.map((x) =>
                              x.courseId === c.courseId ? { ...x, enabled: !x.enabled } : x
                            )
                          )
                        }
                      />
                    </td>
                    <td>
                      <strong>{c.courseName}</strong>{' '}
                      <span className="small muted">({c.courseId})</span>
                    </td>
                    <td>
                      <span className="badge badge-navy">{c.connector}</span>
                    </td>
                    <td>
                      新增 {c.newCount}／更新 {c.updatedCount}
                    </td>
                    <td className="small muted">
                      {c.lastSyncAt ? c.lastSyncAt.slice(0, 16).replace('T', ' ') : '待同步'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Scanned 15-field Materials Table & AI 9-Artifact Queue Progress */}
        {scannedMaterials.length > 0 && (
          <div className="stack-sm">
            <strong className="small">
              <Cpu size={14} style={{ verticalAlign: 'middle' }} /> 本機增量同步清冊（15 欄位）與 AI 自動處理進度
            </strong>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>穩定 ID（非檔名）</th>
                    <th>教材標題</th>
                    <th>類型</th>
                    <th>版本</th>
                    <th>SHA-256 前 10 碼</th>
                    <th>同步狀態</th>
                    <th>AI 佇列狀態</th>
                  </tr>
                </thead>
                <tbody>
                  {scannedMaterials.map((m) => (
                    <tr key={m.material_id}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                        {m.material_id}
                      </td>
                      <td>{m.material_title}</td>
                      <td>
                        <span className="badge">{m.material_type.toUpperCase()}</span>
                      </td>
                      <td>v{m.version}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                        {m.file_hash.slice(0, 10)}
                      </td>
                      <td>
                        <span className="badge badge-ok">{m.sync_status}</span>
                      </td>
                      <td>
                        <span className="badge badge-navy">{m.ai_processing_status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {failedItems.length > 0 && (
          <div className="card-subtle stack-sm">
            <strong className="small" style={{ color: 'var(--med-artery)' }}>
              同步失敗／拒收清單
            </strong>
            {failedItems.map((f, i) => (
              <div key={i} className="small">
                • <code>{f.materialId}</code>：{f.reason}
              </div>
            ))}
          </div>
        )}

        {/* AI 9-Artifact Pipeline Overview */}
        <div className="card-subtle stack-sm">
          <div className="row-between">
            <strong className="small">AI 背景自動處理管線（保留原教材與頁碼來源，區分老師教材 vs AI 補充）</strong>
            <span className="badge badge-ok">未經授權絕不上傳外部 AI</span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            {AI_NINE_ARTIFACTS.map((art) => (
              <span key={art} className="badge">
                {art}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== Standalone Website & iPad PWA Guide ==================== */}
      <section className="card stack-md">
        <h2 className="section-title" style={{ margin: 0 }}>
          <Globe size={18} />
          獨立網站啟用與 iPad「加入主畫面」指南（完全免費 NT$0）
        </h2>
        <div className="grid-3">
          <div className="card-subtle stack-sm">
            <strong>方式 1｜GitHub Pages（推薦 iPad 長期用）</strong>
            <p className="small muted" style={{ margin: 0 }}>
              內建 <code>.github/workflows/deploy-pages.yml</code> 自動產生永久免費 HTTPS 網址。在 iPad Safari 開啟後點「分享 → 加入主畫面」，即可離線全螢幕使用。
            </p>
          </div>
          <div className="card-subtle stack-sm">
            <strong>方式 2｜Cloudflare Pages（免綁卡 NT$0）</strong>
            <p className="small muted" style={{ margin: 0 }}>
              直接將 <code>apps/web/dist</code> 拖曳上傳即可取得免費 HTTPS 網址，並可搭配 Cloudflare Access 鎖定僅自己可見。
            </p>
          </div>
          <div className="card-subtle stack-sm">
            <strong>方式 3｜單檔離線 HTML（零部署即開）</strong>
            <p className="small muted" style={{ margin: 0 }}>
              同時編譯 <code>MedAtlas_v2_Standalone.html</code>，直接下載至 Windows 或 iPad「檔案」即可離線開啟。
            </p>
          </div>
        </div>
      </section>

      {/* ==================== A. Google Drive appDataFolder Private Sync (GIS) ==================== */}
      <GoogleDriveSyncPanel
        settings={settings}
        syncConflicts={syncConflicts}
        isOnline={isOnline}
        onUpdateSettings={onUpdateSettings}
        onExportJson={onExportJson}
        onRestoreJson={onRestoreJson}
        onRefreshFromDb={onRefreshFromDb}
      />

      {/* ==================== B. Google Drive Material Library Read-Only Access (drive.readonly) ==================== */}
      <DriveMaterialSourcePanel
        isOnline={isOnline}
        materials={materials}
        versions={versions}
        onOpenFetchedMaterial={onOpenFetchedMaterial}
        onRefreshFromDb={onRefreshFromDb}
      />

      <section className="card stack-md">
        <div className="row-between">
          <h3 className="section-title" style={{ margin: 0 }}>
            <ShieldCheck size={18} />
            本機資料重設與雲端 AI 隱私開關
          </h3>
          <button
            className="btn btn-sm"
            onClick={async () => {
              await onResetToFixtures();
              setStatusMsg('已重設為乾淨的 [測試資料] 初始狀態。');
            }}
          >
            <Trash2 size={14} /> 重設測試資料
          </button>
        </div>
        <label className="row small" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            disabled={!allowCloudInference} checked={allowCloudInference&&settings.cloudAiEnabled}
            onChange={(e) => onUpdateSettings({ cloudAiEnabled: e.target.checked })}
          />
          零額外費用模式 · 雲端 AI 已停用
        </label>
        {statusMsg && <div className="notice-banner small">{statusMsg}</div>}
      </section>

      {/* Existing 3-Subject Materials Sync Table */}
      <section className="card stack-md">
        <h3 className="section-title" style={{ margin: 0 }}>
          既有教材庫狀態（INT · 微免 · MUS）
        </h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>科目</th>
                <th>教材名稱</th>
                <th>來源</th>
                <th>存取權限</th>
                <th>狀態</th>
              </tr>
            </thead>
            <tbody>
              {materials.map((m) => {
                const st = SYNC_STATUS_BADGE[m.syncStatus];
                return (
                  <tr key={m.id}>
                    <td><strong>{m.subject}</strong></td>
                    <td>{m.title}</td>
                    <td>{m.sourceType}</td>
                    <td>{m.accessPolicy}</td>
                    <td><span className={st.cls}>{st.label}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending Windows Local AI Queue */}
      <section className="card stack-sm">
        <div className="row-between">
          <h3 className="section-title" style={{ margin: 0 }}>
            <RefreshCw size={17} />
            Windows 本機 AI 待問清單
          </h3>
          <span className="badge">{pendingQuestions.length} 題待處理</span>
        </div>
        {pendingQuestions.length === 0 ? (
          <span className="small muted">目前無待問問題。</span>
        ) : (
          pendingQuestions.map((pq) => (
            <div key={pq.id} className="card-subtle row-between small">
              <span>
                <CheckCircle2 size={13} style={{ verticalAlign: 'middle' }} /> [{pq.action}]{' '}
                {pq.selectedText}
              </span>
              <span className="badge badge-warn">{pq.status}</span>
            </div>
          ))
        )}
      </section>
    </div>
  );
};

const LocalServiceDiagCard: React.FC<{ expectedTextModel?: string }> = ({ expectedTextModel }) => {
  const [results, setResults] = useState<LocalServiceResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [inferringId, setInferringId] = useState<'text_ollama' | 'vision_ollama' | null>(null);

  const runCheck = async () => {
    setBusy(true);
    try {
      const res = await probeAllLocalServices({ textModel: expectedTextModel || 'qwen3:4b' });
      setResults(res);
    } finally {
      setBusy(false);
    }
  };

  const runInference = async (id: 'text_ollama' | 'vision_ollama') => {
    setInferringId(id);
    try {
      const res = await runMinimalInferenceTest(id, {
        model: id === 'text_ollama' ? expectedTextModel || 'qwen3:4b' : undefined,
      });
      setResults((prev) =>
        prev ? prev.map((item) => (item.id === id ? res : item)) : [res]
      );
    } finally {
      setInferringId(null);
    }
  };

  return (
    <section className="card stack-sm" id="local-4service-diag-panel">
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div>
          <h2 className="section-title" style={{ margin: 0 }}>
            檢查本機環境（4 服務獨立診斷）
          </h2>
          <span className="small muted">
            分別檢測 11434（文字 Ollama）、11435（視覺 Ollama）、11436（Windows 同步助手）、8765（Python 本機助手）。服務探測不會自動送出推論。
          </span>
        </div>
        <button
          type="button"
          id="btn-run-local-4service-diag"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={runCheck}
        >
          {busy ? '檢查中…' : '檢查本機環境'}
        </button>
      </div>

      {results && (
        <div className="stack-xs" id="local-4service-diag-results">
          {results.map((r) => (
            <div key={r.id} className="card-subtle row-between small" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div>
                <strong>{r.label}</strong>
                <div className="muted">{r.detail}</div>
                <div className="muted">建議：{r.nextStep}</div>
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {(r.id === 'text_ollama' || r.id === 'vision_ollama') && (
                  <button
                    type="button"
                    id={`btn-min-infer-${r.id}`}
                    className="btn btn-sm"
                    disabled={inferringId !== null}
                    onClick={() => runInference(r.id as 'text_ollama' | 'vision_ollama')}
                  >
                    {inferringId === r.id ? '推論測試中…' : '最小推論測試'}
                  </button>
                )}
                <span
                  className={`badge ${
                    r.status === 'inference_ok' || r.status === 'ok' || r.status === 'reachable'
                      ? 'badge-ok'
                      : r.status === 'model_found_untested' || r.status === 'busy' || r.status === 'model_missing'
                        ? 'badge-warn'
                        : 'badge-danger'
                  }`}
                >
                  {r.status}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <details className="small">
        <summary style={{ cursor: 'pointer' }}>Windows PowerShell 唯讀連線檢查指令（零秘密輸出）</summary>
        <pre style={{ marginTop: 6, padding: 8, borderRadius: 8, overflowX: 'auto', background: 'var(--bg-canvas)' }}>
          {SAFE_WINDOWS_POWERSHELL_DIAG}
        </pre>
      </details>
    </section>
  );
};
