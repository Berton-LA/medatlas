import React, { useState } from 'react';
import {
  Cloud,
  CloudOff,
  Download,
  Upload,
  RefreshCw,
  Trash2,
  ShieldCheck,
  Globe,
  Laptop,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type {
  AppSettings,
  Material,
  PendingTutorQuestion,
  SyncConflict,
} from '../types/models';
import { getGoogleDriveSyncStatus } from '../engines/syncEngine';

interface Props {
  settings: AppSettings;
  materials: Material[];
  syncConflicts: SyncConflict[];
  pendingQuestions: PendingTutorQuestion[];
  isOnline: boolean;
  onExportJson: () => Promise<void>;
  onRestoreJson: (file: File) => Promise<void>;
  onResetToFixtures: () => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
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

export const SyncSettingsCenter: React.FC<Props> = ({
  settings,
  materials,
  syncConflicts,
  pendingQuestions,
  isOnline,
  onExportJson,
  onRestoreJson,
  onResetToFixtures,
  onUpdateSettings,
}) => {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const driveStatus = getGoogleDriveSyncStatus({
    oauthClientId: undefined,
    accessToken: undefined,
  });

  return (
    <div className="stack-lg">
      {/* Standalone Website & iPad PWA Deployment Guide */}
      <section className="card stack-md" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
        <h2 className="section-title" style={{ margin: 0 }}>
          <Globe size={18} />
          獨立網站啟用與 iPad「加入主畫面」指南（完全免費 NT$0）
        </h2>
        <p className="small muted" style={{ margin: 0 }}>
          本網站已建置為純靜態、離線優先 PWA（不含任何私有資料或憑證），您可任選以下零元方式獨立長期開啟：
        </p>
        <div className="grid-3">
          <div className="card-subtle stack-sm">
            <strong>方式 1｜GitHub Pages（推薦 iPad 長期用）</strong>
            <p className="small muted" style={{ margin: 0 }}>
              將本專案推送到您的 GitHub 儲存庫並啟用 Pages，內建 <code>.github/workflows/deploy-pages.yml</code> 會自動產生永久免費 HTTPS 網址。在 iPad Safari 開啟後點「分享 → 加入主畫面」，即可離線全螢幕使用。
            </p>
          </div>
          <div className="card-subtle stack-sm">
            <strong>方式 2｜Cloudflare Pages（免綁卡 NT$0）</strong>
            <p className="small muted" style={{ margin: 0 }}>
              直接將 <code>apps/web/dist</code> 拖曳上傳（Direct Upload），30 秒取得免費 HTTPS 網址，並可搭配 Cloudflare Access 免費個人信箱驗證鎖定僅自己可見。
            </p>
          </div>
          <div className="card-subtle stack-sm">
            <strong>方式 3｜單檔離線 HTML（零部署即開）</strong>
            <p className="small muted" style={{ margin: 0 }}>
              專案同時編譯出單一檔案 <code>MedAtlas_v2_Standalone.html</code>，直接下載至 Windows 或 iPad「檔案」即可離線開啟（註：Google OAuth 同步需 HTTPS 網址）。
            </p>
          </div>
        </div>
      </section>

      {/* Zero-Cost & Offline Readiness */}
      <section className="grid-2">
        <div className="card stack-md">
          <h3 className="section-title" style={{ margin: 0 }}>
            {driveStatus.connected ? <Cloud size={18} /> : <CloudOff size={18} />}
            Google Drive 私人同步（appDataFolder）
          </h3>
          <div className="notice-banner notice-warn small">{driveStatus.statusText}</div>
          <div className="small muted stack-sm">
            <span>• 權限範圍：<code>{driveStatus.scope}</code>（非敏感權限，與原教材資料夾唯讀權限完全分離）</span>
            <span>• 目前裝置 ID：<code>{settings.deviceId}</code></span>
            <span>• 最後同步時間：{settings.lastSyncAt ?? '尚未執行雲端同步（本機 IndexedDB 正常運作中）'}</span>
            <span>• 網路狀態：{isOnline ? '線上' : '離線（已快取教材與題庫可正常讀寫測驗）'}</span>
          </div>
          <div className="row">
            <span className="badge badge-ok">
              <ShieldCheck size={13} /> 額外費用：NT$0
            </span>
            <span className="badge">未解決同步衝突：{syncConflicts.filter((c) => !c.resolved).length} 筆</span>
          </div>
        </div>

        {/* Backup, Restore & Privacy Controls */}
        <div className="card stack-md">
          <h3 className="section-title" style={{ margin: 0 }}>
            <Download size={18} />
            可讀 JSON 備份、還原與隱私設定
          </h3>
          <div className="row">
            <button
              className="btn btn-primary btn-sm"
              onClick={async () => {
                await onExportJson();
                setStatusMsg('已匯出可讀 JSON 個人備份檔（含全部筆跡座標、題庫、作答與書籤）。');
              }}
            >
              <Download size={14} /> 匯出完整 JSON 備份
            </button>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> 從 JSON 還原
              <input
                type="file"
                accept="application/json"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  await onRestoreJson(file);
                  setStatusMsg(`已從「${file.name}」完成原子還原。`);
                }}
              />
            </label>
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
              checked={settings.cloudAiEnabled}
              onChange={(e) => onUpdateSettings({ cloudAiEnabled: e.target.checked })}
            />
            允許「經欄位預覽確認後」使用自備零元雲端 AI（預設關閉；受限簡報與手寫筆記一律禁止外送）
          </label>

          {statusMsg && <div className="notice-banner small">{statusMsg}</div>}
        </div>
      </section>

      {/* ee-class 8-State Sync Dashboard */}
      <section className="card stack-md">
        <div className="row-between">
          <h3 className="section-title" style={{ margin: 0 }}>
            <Laptop size={18} />
            ee-class 自動同步狀態看板（8 態追蹤 · 需 Windows 開機與 Chrome 擴充運行）
          </h3>
          <span className="badge badge-warn">
            <AlertTriangle size={13} /> 真實課程待授權（目前顯示 [測試資料] 管線狀態）
          </span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>科目</th>
                <th>教材名稱</th>
                <th>來源</th>
                <th>存取權限</th>
                <th>8 態同步狀態</th>
                <th>最後更新時間</th>
              </tr>
            </thead>
            <tbody>
              {materials.map((m) => {
                const st = SYNC_STATUS_BADGE[m.syncStatus];
                return (
                  <tr key={m.id}>
                    <td>
                      <strong>{m.subject}</strong>
                    </td>
                    <td>{m.title}</td>
                    <td>{m.sourceType}</td>
                    <td>{m.accessPolicy}</td>
                    <td>
                      <span className={st.cls}>{st.label}</span>
                    </td>
                    <td className="small muted">{m.updatedAt.slice(0, 16).replace('T', ' ')}</td>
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
            Windows 本機 AI 待問清單（離線收集，開機後批次檢索解答）
          </h3>
          <span className="badge">{pendingQuestions.length} 題待處理</span>
        </div>
        {pendingQuestions.length === 0 ? (
          <span className="small muted">目前無待問問題。在閱讀器中離線發問時可一鍵加入此佇列。</span>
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
