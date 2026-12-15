import React, { useEffect, useState } from 'react';
import {
  Cloud,
  CloudOff,
  RefreshCw,
  LogOut,
  ShieldCheck,
  ShieldOff,
  AlertTriangle,
  Download,
  Upload,
  CheckCircle2,
  Copy,
} from 'lucide-react';
import {
  ALLOWED_DRIVE_SCOPE,
  ensureGisLoaded,
  formatBytes,
  getConfiguredGoogleClientId,
  getPreFirstSyncAutoBackup,
  saveRuntimeGoogleClientId,
  syncWithGoogleDriveAppData,
  type DriveSyncState,
} from '../engines/googleDriveSync';
import {
  AUTH_STATE_LABELS,
  googleAuthManager,
  type AuthChannelSnapshot,
} from '../engines/googleAuthManager';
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
  const [authSnap, setAuthSnap] = useState<AuthChannelSnapshot>(
    () => googleAuthManager.getSnapshot().appdata
  );
  const [syncState, setSyncState] = useState<DriveSyncState>(() => {
    if (!getConfiguredGoogleClientId()) return 'unconfigured';
    return googleAuthManager.getValidToken('appdata') ? 'connected_idle' : 'disconnected';
  });
  const [cloudSizeBytes, setCloudSizeBytes] = useState<number | undefined>(undefined);
  const [cloudRevision, setCloudRevision] = useState<number>(settings.lastCloudRevision ?? 0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [hasAutoBackup, setHasAutoBackup] = useState<boolean>(() => Boolean(getPreFirstSyncAutoBackup()));

  const unresolvedConflicts = syncConflicts.filter((c) => !c.resolved);

  useEffect(() => {
    const unsub = googleAuthManager.subscribe((snap) => {
      setAuthSnap(snap.appdata);
      if (snap.appdata.hasValidToken && syncState !== 'syncing') {
        setSyncState('connected_idle');
      }
    });
    googleAuthManager.setOnlineStatus(isOnline);
    return unsub;
  }, [isOnline]);

  useEffect(() => {
    if (isOnline && syncState === 'offline_queued' && googleAuthManager.getValidToken('appdata')) {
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

  const handleConnectGoogle = async (forceConsent = false) => {
    if (!clientId.trim()) {
      setSyncState('unconfigured');
      setFeedback('尚未填入 Google OAuth Client ID（VITE_GOOGLE_CLIENT_ID），無法連線；本系統絕不以模擬成功取代真實授權。');
      return;
    }
    try {
      setSyncState('syncing');
      await ensureGisLoaded();
      const promptUsed = googleAuthManager.resolvePromptMode('appdata', forceConsent);
      await googleAuthManager.acquireAccessToken({
        channel: 'appdata',
        clientId: clientId.trim(),
        forceConsent,
        forceRefresh: true,
      });
      const snap = googleAuthManager.getSnapshot().appdata;
      setSyncState('connected_idle');
      onUpdateSettings({ driveConnected: true });
      setFeedback(
        `已完成 Google Identity Services 授權（prompt: '${promptUsed}'，核對回傳權限：${snap.grantedScope}；Token 存於全域記憶體，切換閱讀器與 3D 解剖不遺失）。`
      );
    } catch (err) {
      setSyncState(authSnap.everAuthorized ? 'reauth_required' : 'disconnected');
      setFeedback(`Google 授權未完成：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSyncNow = async () => {
    if (!isOnline) {
      setSyncState('offline_queued');
      setFeedback('目前處於離線狀態，已保留所有本機 IndexedDB 資料，將於恢復連線後重試同步。');
      return;
    }

    let token = googleAuthManager.getValidToken('appdata');
    if (!token) {
      if (!clientId.trim()) {
        setSyncState('unconfigured');
        return;
      }
      // Re-acquire smoothly with prompt: '' when previously authorized (no forced repeat consent!)
      try {
        setSyncState('syncing');
        await ensureGisLoaded();
        token = await googleAuthManager.acquireAccessToken({
          channel: 'appdata',
          clientId: clientId.trim(),
          forceConsent: false,
        });
      } catch (err) {
        setSyncState('reauth_required');
        setFeedback(`Access Token 過期且需重新驗證（已保留所有未同步本機資料）：${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    setSyncState('syncing');
    const isFirstSync = !settings.lastSyncAt;
    const res = await syncWithGoogleDriveAppData({
      accessToken: token,
      deviceId: settings.deviceId,
      isFirstSync,
      database: db,
    });

    if (res.autoBackupCreated) setHasAutoBackup(true);

    if (res.ok) {
      const blobRes = await syncMaterialBlobsWithAppData({
        accessToken: token,
        database: db,
      });

      if (blobRes.authExpired) {
        googleAuthManager.markTokenExpired('appdata', '教材檔案同步時 Access Token 過期（HTTP 401）');
        setSyncState('reauth_required');
        setFeedback('教材檔案同步時授權過期（HTTP 401），已保留所有本機資料，請再點一次「立即同步」。');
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
      googleAuthManager.markTokenExpired('appdata', res.message);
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

  /** Normal Sign-Out: clears local memory token ONLY without revoking Google grant! */
  const handleSignOutLocal = () => {
    googleAuthManager.signOutLocalSession('appdata');
    setSyncState('disconnected');
    setFeedback('已登出本裝置同步工作階段（未撤銷 Google 授權；下次可直接點「立即同步」）。');
  };

  /** Explicit Revoke Grant: permanently revokes Google OAuth grant for drive.appdata */
  const handleRevokeGrant = async () => {
    await googleAuthManager.revokeGoogleGrant('appdata');
    setCloudSizeBytes(undefined);
    setSyncState(clientId.trim() ? 'disconnected' : 'unconfigured');
    onUpdateSettings({ driveConnected: false });
    setFeedback('已正式撤銷 Google Drive 私人同步授權（本機離線學習資料完整保留）。');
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

  const remainingMin =
    authSnap.expiresAtMs && authSnap.hasValidToken
      ? Math.max(1, Math.round((authSnap.expiresAtMs - Date.now()) / 60_000))
      : null;

  const badgeClass =
    authSnap.state === 'token_valid'
      ? 'badge badge-ok'
      : authSnap.state === 'needs_token_refresh' || authSnap.state === 'network_offline'
        ? 'badge badge-warn'
        : authSnap.state === 'revoked_by_user' || authSnap.state === 'insufficient_scope'
          ? 'badge badge-danger'
          : 'badge';

  return (
    <section className="card stack-md" style={{ borderLeft: '4px solid var(--brand-mist)' }}>
      <div className="row-between">
        <div>
          <h3 className="section-title" style={{ margin: 0 }}>
            {authSnap.hasValidToken ? <Cloud size={18} /> : <CloudOff size={18} />}
            A. Google Drive 私人學習資料同步（appDataFolder · 全域 Auth Manager）
          </h3>
          <span className="small muted">
            僅申請非敏感權限 <code>{ALLOWED_DRIVE_SCOPE}</code>（<code>include_granted_scopes: false</code>），Token 存於全域記憶體不隨換頁消失，正常重取採 <code>prompt: &apos;&apos;</code> 免重複同意。
          </span>
        </div>
        <span className={badgeClass}>
          {AUTH_STATE_LABELS[authSnap.state]}
          {remainingMin ? `（約剩 ${remainingMin} 分）` : ''}
        </span>
      </div>

      <div className="small muted" style={{ padding: '0.5rem 0.75rem', borderRadius: 8, background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
        <strong style={{ color: 'var(--text-primary)' }}>通道 A（私人同步）帳號核對邊界說明：</strong>
        <code>drive.appdata</code> 權限嚴格與通道 B（<code>drive.readonly</code>）分離，<strong>不擴充權限讀取您的 Email 或 Google 帳號身分</strong>，因此通道 B 的帳號核對不代表通道 A 已確認同一帳號。為保護本機資料，首次同步前會自動備份本機 IndexedDB、拒絕以空白雲端覆蓋本機資料，並於版本衝突時停止自動合併。
      </div>

      {/* Sync Metrics Row */}
      <div className="grid-4">
        <div className="card-subtle">
          <div className="small muted">授權生命週期狀態</div>
          <strong className="small">{AUTH_STATE_LABELS[authSnap.state]}</strong>
        </div>
        <div className="card-subtle">
          <div className="small muted">最後同步時間</div>
          <strong className="small">
            {settings.lastSyncAt ? settings.lastSyncAt.slice(0, 19).replace('T', ' ') : '尚未同步'}
          </strong>
        </div>
        <div className="card-subtle">
          <div className="small muted">雲端資料大小</div>
          <strong className="small">
            {formatBytes(cloudSizeBytes)} {cloudRevision ? `(v${cloudRevision})` : ''}
          </strong>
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

      {/* Client ID Setup */}
      <div className="card-subtle stack-sm">
        <strong className="small">
          Google OAuth Web Client ID（對應 <code>apps/web/.env.example</code> 的 <code>VITE_GOOGLE_CLIENT_ID</code>，絕不含 Client Secret）
        </strong>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 260 }}
            placeholder="貼上 xxxxx.apps.googleusercontent.com"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
          />
          <button className="btn btn-sm" onClick={handleSaveClientId}>
            儲存 Client ID
          </button>
        </div>
        <div className="small muted">
          Authorized JavaScript Origins（不可含尾端斜線）：
          <div className="row" style={{ marginTop: 6, gap: 6, flexWrap: 'wrap' }}>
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

      {/* User actions only */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {!authSnap.everAuthorized && <button className="btn btn-primary btn-sm"
          disabled={authSnap.inFlight || !isOnline} onClick={() => handleConnectGoogle(false)}>
          <Cloud size={14} /> 首次連結 Google 帳號
        </button>}
        <button
          className="btn btn-sm"
          disabled={authSnap.inFlight || syncState === 'syncing' || !isOnline}
          onClick={handleSyncNow}
        >
          <RefreshCw size={14} /> 立即同步
        </button>
        <button
          className="btn btn-sm"
          disabled={authSnap.inFlight || !isOnline}
          onClick={() => handleConnectGoogle(true)}
          title="僅於需要重新確認同意或切換帳號時使用"
        >
          重新同意權限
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
            <ShieldCheck size={14} /> 下載首次同步前備份
          </button>
        )}
        <button
          className="btn btn-sm"
          disabled={!authSnap.hasValidToken}
          onClick={handleSignOutLocal}
          title="僅清除本裝置記憶體 Token，不撤銷 Google 授權"
        >
          <LogOut size={14} /> 一般登出
        </button>
        <button
          className="btn btn-sm"
          disabled={!authSnap.hasValidToken && !authSnap.everAuthorized}
          onClick={handleRevokeGrant}
          title="正式向 Google 撤銷 appDataFolder 存取授權"
        >
          <ShieldOff size={14} /> 撤銷授權
        </button>
      </div>

      {(feedback || authSnap.lastError) && (
        <div
          className={`notice-banner small ${
            syncState === 'reauth_required' || syncState === 'error' || authSnap.lastError ? 'notice-warn' : ''
          }`}
        >
          {feedback ?? authSnap.lastError}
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
        直接點「立即同步」即可。短期憑證只保留在記憶體，必要時 Google 會要求選擇帳號或登入。只讀本機教材不需要連線。
      </div>
    </section>
  );
};
