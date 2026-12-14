import React, { useEffect, useState } from 'react';
import {
  Cloud,
  CloudOff,
  RefreshCw,
  LogOut,
  ShieldCheck,
  AlertTriangle,
  Download,
  Upload,
  CheckCircle2,
  Copy,
} from 'lucide-react';
import {
  ALLOWED_DRIVE_SCOPE,
  formatBytes,
  getConfiguredGoogleClientId,
  getPreFirstSyncAutoBackup,
  requestGoogleAppDataToken,
  revokeGoogleAppDataToken,
  saveRuntimeGoogleClientId,
  syncWithGoogleDriveAppData,
  type DriveSyncState,
} from '../engines/googleDriveSync';
import { syncMaterialBlobsWithAppData } from '../engines/materialBlobSync';
import type { AppSettings, SyncConflict } from '../types/models';
import { db } from '../db/medatlasDb';

interface Props {
  settings: AppSettings;
  syncConflicts: SyncConflict[];
  isOnline: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onExportJson: () => Promise<void>;
  onRestoreJson: (file: File) => Promise<void>;
  onRefreshFromDb: () => Promise<void>;
}

const AUTHORIZED_ORIGINS = [
  'https://berton-la.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

export const GoogleDriveSyncPanel: React.FC<Props> = ({
  settings,
  syncConflicts,
  isOnline,
  onUpdateSettings,
  onExportJson,
  onRestoreJson,
  onRefreshFromDb,
}) => {
  const [clientId, setClientId] = useState<string>(() => getConfiguredGoogleClientId());
  const [accessToken, setAccessToken] = useState<string>('');
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number>(0);
  const [syncState, setSyncState] = useState<DriveSyncState>(() =>
    getConfiguredGoogleClientId() ? 'disconnected' : 'unconfigured'
  );
  const [cloudSizeBytes, setCloudSizeBytes] = useState<number | undefined>(undefined);
  const [cloudRevision, setCloudRevision] = useState<number>(settings.lastCloudRevision ?? 0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [hasAutoBackup, setHasAutoBackup] = useState<boolean>(() => Boolean(getPreFirstSyncAutoBackup()));

  const unresolvedConflicts = syncConflicts.filter((c) => !c.resolved);

  useEffect(() => {
    if (isOnline && syncState === 'offline_queued' && accessToken) {
      handleSyncNow();
    }
  }, [isOnline]);

  const handleSaveClientId = () => {
    saveRuntimeGoogleClientId(clientId);
    setSyncState(clientId.trim() ? 'disconnected' : 'unconfigured');
    setFeedback(
      clientId.trim()
        ? '已儲存公開 Google OAuth Client ID（僅存於本機瀏覽器，絕不含 Client Secret）。請點擊「連結 Google 帳號」進行真實授權。'
        : '已清除 Client ID。'
    );
  };

  const handleConnectGoogle = async () => {
    if (!clientId.trim()) {
      setSyncState('unconfigured');
      setFeedback('尚未填入 Google OAuth Client ID（VITE_GOOGLE_CLIENT_ID），無法連線；本系統絕不以模擬成功取代真實授權。');
      return;
    }
    try {
      setSyncState('syncing');
      const tokenInfo = await requestGoogleAppDataToken(clientId.trim(), 'consent');
      setAccessToken(tokenInfo.accessToken);
      setTokenExpiresAt(tokenInfo.expiresAtMs);
      setSyncState('connected_idle');
      onUpdateSettings({ driveConnected: true });
      setFeedback(
        `已完成 Google Identity Services 授權（已實測核對回傳權限：${tokenInfo.grantedScope}）。現在可點擊「立即同步」。`
      );
    } catch (err) {
      setSyncState('disconnected');
      setFeedback(`Google 授權未完成：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSyncNow = async () => {
    if (!accessToken || Date.now() >= tokenExpiresAt) {
      setSyncState('reauth_required');
      setFeedback('尚未取得有效授權或 Access Token 已過期，請點擊「連結／重新授權 Google 帳號」。');
      return;
    }
    if (!isOnline) {
      setSyncState('offline_queued');
      setFeedback('目前處於離線狀態，已保留本機 IndexedDB 資料，將於恢復連線後自動重試同步。');
      return;
    }

    setSyncState('syncing');
    const isFirstSync = !settings.lastSyncAt;
    const res = await syncWithGoogleDriveAppData({
      accessToken,
      deviceId: settings.deviceId,
      isFirstSync,
      database: db,
    });

    if (res.autoBackupCreated) setHasAutoBackup(true);

    if (res.ok) {
      // Run independent cross-device Material Blob Sync for eligible downloadable PDFs
      const blobRes = await syncMaterialBlobsWithAppData({
        accessToken,
        database: db,
      });

      if (blobRes.authExpired) {
        setAccessToken('');
        setSyncState('reauth_required');
        setFeedback('教材檔案同步時授權過期（HTTP 401），請重新授權。');
        return;
      }

      const totalBytes = (res.cloudSizeBytes ?? 0) + blobRes.totalCloudBlobBytes;
      setSyncState('connected_idle');
      setCloudSizeBytes(totalBytes);
      setCloudRevision(res.revision);
      onUpdateSettings({
        driveConnected: true,
        lastSyncAt: res.syncedAt ?? new Date().toISOString(),
        lastCloudRevision: res.revision,
        lastCloudModifiedTime: res.cloudModifiedTime,
      });
      await onRefreshFromDb();

      const blobSummary =
        blobRes.uploadedCount + blobRes.downloadedCount + blobRes.dedupedSkippedCount > 0
          ? `｜教材檔同步：上傳 ${blobRes.uploadedCount}、下載 ${blobRes.downloadedCount}、雜湊去重跳過 ${blobRes.dedupedSkippedCount}`
          : '';
      const warnSuffix = res.autoBackupWarning ? `（注意：${res.autoBackupWarning}）` : '';
      setFeedback(`${res.message}${blobSummary}${warnSuffix}`);
    } else if (res.action === 'reauth_required') {
      setAccessToken('');
      setSyncState('reauth_required');
      setFeedback(res.message);
    } else if (res.action === 'offline_retry_scheduled') {
      setSyncState('offline_queued');
      setFeedback(res.message);
    } else {
      setSyncState('error');
      setFeedback(res.message);
    }
  };

  const handleDisconnect = async () => {
    await revokeGoogleAppDataToken(accessToken);
    setAccessToken('');
    setTokenExpiresAt(0);
    setCloudSizeBytes(undefined);
    setSyncState(clientId.trim() ? 'disconnected' : 'unconfigured');
    onUpdateSettings({ driveConnected: false });
    setFeedback('已中斷 Google Drive 連結並撤銷本次 Access Token；本機離線學習資料完整保留。');
  };

  const handleResolveConflict = async (conflict: SyncConflict, choice: 'local' | 'remote') => {
    if (choice === 'remote' && conflict.entityType === 'ink_layer' && conflict.remoteVersion) {
      await db.inkLayers.put(conflict.remoteVersion as never);
    } else if (choice === 'remote' && conflict.entityType === 'srs_state' && conflict.remoteVersion) {
      await db.srsStates.put(conflict.remoteVersion as never);
    }
    await db.syncConflicts.put({ ...conflict, resolved: true });
    await onRefreshFromDb();
    setFeedback(`已依您的選擇（${choice === 'local' ? '保留本機' : '採用雲端'}）解決衝突。`);
  };

  const handleDownloadAutoBackup = () => {
    const snap = getPreFirstSyncAutoBackup();
    if (!snap) return;
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MedAtlas_PreFirstSync_AutoBackup_${snap.exportedAt.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stateLabelMap: Record<DriveSyncState, { text: string; cls: string }> = {
    unconfigured: { text: '未設定 Client ID', cls: 'badge badge-warn' },
    disconnected: { text: '未連結 Google 帳號', cls: 'badge' },
    connected_idle: { text: `已連線（版本 v${cloudRevision || 1}）`, cls: 'badge badge-ok' },
    syncing: { text: '同步中...', cls: 'badge badge-navy' },
    reauth_required: { text: '授權已過期，需重新授權', cls: 'badge badge-danger' },
    offline_queued: { text: '離線佇列待重試', cls: 'badge badge-warn' },
    error: { text: '同步錯誤', cls: 'badge badge-danger' },
  };

  const badge = stateLabelMap[syncState];

  return (
    <section className="card stack-md" style={{ borderLeft: '4px solid var(--brand-mist)' }}>
      <div className="row-between">
        <div>
          <h3 className="section-title" style={{ margin: 0 }}>
            {accessToken ? <Cloud size={18} /> : <CloudOff size={18} />}
            Google Drive 私人同步（appDataFolder · GIS OAuth）
          </h3>
          <span className="small muted">
            僅申請非敏感權限 <code>{ALLOWED_DRIVE_SCOPE}</code>，絕不存取您的個人 Drive 檔案，亦不含 Client Secret。
          </span>
        </div>
        <span className={badge.cls}>{badge.text}</span>
      </div>

      {/* Sync Metrics Row */}
      <div className="grid-4">
        <div className="card-subtle">
          <div className="small muted">同步狀態</div>
          <strong className="small">{badge.text}</strong>
        </div>
        <div className="card-subtle">
          <div className="small muted">最後同步時間</div>
          <strong className="small">
            {settings.lastSyncAt ? settings.lastSyncAt.slice(0, 19).replace('T', ' ') : '尚未同步'}
          </strong>
        </div>
        <div className="card-subtle">
          <div className="small muted">雲端資料大小</div>
          <strong className="small">{formatBytes(cloudSizeBytes)}</strong>
        </div>
        <div className="card-subtle">
          <div className="small muted">待處理跨裝置衝突</div>
          <strong
            className="small"
            style={{ color: unresolvedConflicts.length > 0 ? 'var(--med-artery)' : 'var(--med-ok)' }}
          >
            {unresolvedConflicts.length} 筆
          </strong>
        </div>
      </div>

      {/* Client ID Setup (Vite VITE_GOOGLE_CLIENT_ID or local runtime entry) */}
      <div className="card-subtle stack-sm">
        <strong className="small">
          Google OAuth Web Client ID（對應 <code>apps/web/.env.example</code> 的 <code>VITE_GOOGLE_CLIENT_ID</code>）
        </strong>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 260 }}
            placeholder="貼上 xxxxx.apps.googleusercontent.com（僅填公開 Client ID，禁止填 Client Secret）"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
          />
          <button className="btn btn-sm" onClick={handleSaveClientId}>
            儲存 Client ID
          </button>
        </div>
        <div className="small muted">
          Google Cloud Console「已授權的 JavaScript 來源（Authorized JavaScript Origins）」請填入（<strong>不可含尾端斜線或 /medatlas 路徑</strong>）：
          <div className="row" style={{ marginTop: 6, gap: 6 }}>
            {AUTHORIZED_ORIGINS.map((origin) => (
              <button
                key={origin}
                className="btn btn-sm"
                style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}
                onClick={() => {
                  navigator.clipboard?.writeText(origin).catch(() => {});
                  setFeedback(`已複製 Origin：${origin}`);
                }}
              >
                <Copy size={12} /> {origin}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Primary Action Controls */}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary btn-sm" onClick={handleConnectGoogle}>
          <Cloud size={14} /> {accessToken ? '重新授權 Google 帳號' : '連結 Google 帳號'}
        </button>
        <button
          className="btn btn-sm"
          disabled={!accessToken || syncState === 'syncing'}
          onClick={handleSyncNow}
        >
          <RefreshCw size={14} /> 立即同步
        </button>
        <button className="btn btn-sm" onClick={onExportJson}>
          <Download size={14} /> 匯出備份
        </button>
        <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
          <Upload size={14} /> 還原備份
          <input
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onRestoreJson(f);
            }}
          />
        </label>
        {hasAutoBackup && (
          <button className="btn btn-sm" onClick={handleDownloadAutoBackup}>
            <ShieldCheck size={14} /> 下載首次同步前自動備份
          </button>
        )}
        <button className="btn btn-sm" disabled={!accessToken} onClick={handleDisconnect}>
          <LogOut size={14} /> 中斷連結
        </button>
      </div>

      {feedback && (
        <div className={`notice-banner small ${syncState === 'reauth_required' || syncState === 'error' ? 'notice-warn' : ''}`}>
          {feedback}
        </div>
      )}

      {/* Conflict Resolution List */}
      {unresolvedConflicts.length > 0 && (
        <div className="card-subtle stack-sm" style={{ borderColor: 'var(--med-artery)' }}>
          <strong className="small" style={{ color: 'var(--med-artery)' }}>
            <AlertTriangle size={14} style={{ verticalAlign: 'middle' }} /> 偵測到跨裝置同步衝突（禁止靜默覆蓋，請擇一保留）
          </strong>
          {unresolvedConflicts.map((c) => (
            <div key={c.id} className="row-between small" style={{ paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
              <span>
                [{c.entityType}] <code>{c.entityId}</code>（偵測於 {c.detectedAt.slice(0, 19).replace('T', ' ')}）
              </span>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-sm" onClick={() => handleResolveConflict(c, 'local')}>
                  保留本機
                </button>
                <button className="btn btn-sm btn-primary" onClick={() => handleResolveConflict(c, 'remote')}>
                  採用雲端
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="small muted">
        <CheckCircle2 size={13} style={{ verticalAlign: 'middle' }} />{' '}
        保護機制已啟用：首次同步前自動建立本機安全備份；雲端為空時絕不覆蓋既有本機學習紀錄；離線時 IndexedDB 照常運作。
      </div>
    </section>
  );
};
