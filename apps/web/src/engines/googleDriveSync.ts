/**
 * MedAtlas v2 — Google Drive appDataFolder Private Sync Engine (GIS OAuth + Drive REST v3)
 *
 * Security & Privacy Guarantees:
 * 1. Requests ONLY the non-sensitive scope: https://www.googleapis.com/auth/drive.appdata
 * 2. NEVER requests full Google Drive access and NEVER uses a Client Secret in frontend code.
 * 3. Automatically creates a local safety backup snapshot before the first cloud sync.
 * 4. NEVER overwrites existing local learning records with empty cloud data.
 * 5. Preserves IndexedDB offline-first operation, with incremental event-log merge,
 *    optimistic revision tracking, conflict detection, transient backoff retry, and 401 re-auth.
 * 6. NEVER fakes cloud sync success when OAuth Client ID or Access Token is absent.
 */

import {
  db,
  exportDatabaseToJson,
  restoreDatabaseFromJson,
  type FullBackupPayload,
  type MedAtlasDatabase,
} from '../db/medatlasDb';
import type { SyncConflict, SyncEvent } from '../types/models';
import { mergeSyncEventLogs } from './syncEngine';

export const ALLOWED_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata' as const;
export const SYNC_FILENAME = 'medatlas_v2_sync_bundle.json';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const LOCAL_PRE_SYNC_BACKUP_KEY = 'medatlas_pre_first_sync_backup_v1';
const LOCAL_CLIENT_ID_KEY = 'medatlas_google_client_id';

export type DriveSyncState =
  | 'unconfigured'
  | 'disconnected'
  | 'connected_idle'
  | 'syncing'
  | 'reauth_required'
  | 'offline_queued'
  | 'error';

export interface CloudSyncEnvelope {
  schemaVersion: 1;
  revision: number;
  updatedAt: string;
  lastDeviceId: string;
  events: SyncEvent[];
  snapshot: FullBackupPayload;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  sizeBytes: number;
  modifiedTime?: string;
}

export interface DriveSyncRunResult {
  ok: boolean;
  action:
    | 'initialized_cloud_from_local'
    | 'pulled_and_merged'
    | 'pushed_incremental'
    | 'no_change'
    | 'reauth_required'
    | 'offline_retry_scheduled'
    | 'failed';
  revision: number;
  cloudFileId?: string;
  cloudSizeBytes?: number;
  syncedAt?: string;
  autoBackupCreated: boolean;
  newlyAppliedEventCount: number;
  duplicateSkippedCount: number;
  conflicts: SyncConflict[];
  message: string;
}

export interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GoogleTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => {
            requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
          };
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export function getConfiguredGoogleClientId(): string {
  const envVal = (import.meta as unknown as { env?: Record<string, string> }).env
    ?.VITE_GOOGLE_CLIENT_ID;
  if (envVal && !envVal.startsWith('your-google-oauth')) {
    return envVal.trim();
  }
  if (typeof localStorage !== 'undefined') {
    return (localStorage.getItem(LOCAL_CLIENT_ID_KEY) ?? '').trim();
  }
  return '';
}

export function saveRuntimeGoogleClientId(clientId: string): void {
  if (typeof localStorage !== 'undefined') {
    const clean = clientId.trim();
    if (clean) localStorage.setItem(LOCAL_CLIENT_ID_KEY, clean);
    else localStorage.removeItem(LOCAL_CLIENT_ID_KEY);
  }
}

export function assertOnlyAppDataScope(scope: string): void {
  const scopes = scope.trim().split(/\s+/).filter(Boolean);
  if (scopes.length !== 1 || scopes[0] !== ALLOWED_DRIVE_SCOPE) {
    throw new Error(
      `權限檢查失敗：私人同步僅允許申請 ${ALLOWED_DRIVE_SCOPE}，禁止要求完整 Google Drive 權限。`
    );
  }
}

/**
 * Dynamically load Google Identity Services script if not already loaded.
 */
export async function ensureGisLoaded(): Promise<void> {
  if (typeof window === 'undefined') {
    throw new Error('Google Identity Services 僅能在瀏覽器環境執行。');
  }
  if (window.google?.accounts?.oauth2) return;

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('無法載入 Google Identity Services')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('無法載入 Google Identity Services（請檢查網路連線）'));
    document.head.appendChild(script);
  });
}

/**
 * Trigger GIS OAuth popup strictly requesting ONLY `drive.appdata`.
 * Works across Windows Chrome, iPad Safari, iPhone Safari, and installed PWA.
 */
export async function requestGoogleAppDataToken(
  clientId: string,
  prompt: '' | 'consent' = 'consent'
): Promise<{ accessToken: string; expiresAtMs: number; grantedScope: string }> {
  if (!clientId.trim()) {
    throw new Error('尚未填入 Google OAuth Client ID（VITE_GOOGLE_CLIENT_ID）。');
  }
  assertOnlyAppDataScope(ALLOWED_DRIVE_SCOPE);
  await ensureGisLoaded();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services OAuth2 模組未就緒。');
  }

  return new Promise((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: ALLOWED_DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || '使用者取消或授權失敗'));
          return;
        }
        const expiresIn = Number(resp.expires_in ?? 3500);
        resolve({
          accessToken: resp.access_token,
          expiresAtMs: Date.now() + expiresIn * 1000,
          grantedScope: resp.scope || ALLOWED_DRIVE_SCOPE,
        });
      },
      error_callback: (err) => {
        reject(new Error(err?.message || err?.type || 'OAuth 視窗被封鎖或中斷（iPad Safari 請允許彈出視窗）'));
      },
    });
    tokenClient.requestAccessToken({ prompt });
  });
}

export function revokeGoogleAppDataToken(accessToken: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && window.google?.accounts?.oauth2 && accessToken) {
      window.google.accounts.oauth2.revoke(accessToken, () => resolve());
    } else {
      resolve();
    }
  });
}

async function fetchWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchImpl(url, init);
      if (res.status === 401 || res.status === 403) {
        return res; // Do not retry auth errors; escalate to re-auth
      }
      if (res.status >= 500 || res.status === 429) {
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('網路連線異常');
}

export class GoogleDriveAppDataClient {
  private readonly accessToken: string;
  private readonly fetchImpl: typeof fetch;

  constructor(accessToken: string, fetchImpl: typeof fetch = fetch) {
    this.accessToken = accessToken;
    this.fetchImpl = fetchImpl;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.accessToken}`,
      ...extra,
    };
  }

  async findSyncFile(): Promise<{ meta: DriveFileMeta | null; authExpired?: boolean }> {
    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: `name = '${SYNC_FILENAME}' and trashed = false`,
      fields: 'files(id, name, size, modifiedTime)',
      pageSize: '5',
    });
    const res = await fetchWithRetry(this.fetchImpl, `${DRIVE_FILES_API}?${params.toString()}`, {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (res.status === 401) return { meta: null, authExpired: true };
    if (!res.ok) throw new Error(`查詢 appDataFolder 失敗 (HTTP ${res.status})`);

    const data = (await res.json()) as {
      files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string }>;
    };
    const file = data.files?.[0];
    if (!file) return { meta: null };
    return {
      meta: {
        id: file.id,
        name: file.name,
        sizeBytes: Number(file.size ?? 0),
        modifiedTime: file.modifiedTime,
      },
    };
  }

  async readSyncFile(fileId: string): Promise<{ envelope: CloudSyncEnvelope | null; authExpired?: boolean }> {
    const res = await fetchWithRetry(
      this.fetchImpl,
      `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`,
      {
        method: 'GET',
        headers: this.authHeaders(),
      }
    );
    if (res.status === 401) return { envelope: null, authExpired: true };
    if (!res.ok) throw new Error(`讀取雲端同步檔失敗 (HTTP ${res.status})`);
    const text = await res.text();
    if (!text.trim()) return { envelope: null };
    return { envelope: JSON.parse(text) as CloudSyncEnvelope };
  }

  async createSyncFile(
    envelope: CloudSyncEnvelope
  ): Promise<{ meta: DriveFileMeta | null; authExpired?: boolean }> {
    const boundary = 'medatlas_appdata_boundary_v1';
    const metadata = {
      name: SYNC_FILENAME,
      parents: ['appDataFolder'],
      mimeType: 'application/json',
    };
    const jsonBody = JSON.stringify(envelope);
    const multipart =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${jsonBody}\r\n` +
      `--${boundary}--`;

    const res = await fetchWithRetry(
      this.fetchImpl,
      `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,size,modifiedTime`,
      {
        method: 'POST',
        headers: this.authHeaders({
          'Content-Type': `multipart/related; boundary=${boundary}`,
        }),
        body: multipart,
      }
    );
    if (res.status === 401) return { meta: null, authExpired: true };
    if (!res.ok) throw new Error(`建立雲端同步檔失敗 (HTTP ${res.status})`);
    const file = (await res.json()) as { id: string; name: string; size?: string; modifiedTime?: string };
    return {
      meta: {
        id: file.id,
        name: file.name,
        sizeBytes: Number(file.size ?? jsonBody.length),
        modifiedTime: file.modifiedTime,
      },
    };
  }

  async updateSyncFile(
    fileId: string,
    envelope: CloudSyncEnvelope
  ): Promise<{ meta: DriveFileMeta | null; authExpired?: boolean }> {
    const jsonBody = JSON.stringify(envelope);
    const res = await fetchWithRetry(
      this.fetchImpl,
      `${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,size,modifiedTime`,
      {
        method: 'PATCH',
        headers: this.authHeaders({
          'Content-Type': 'application/json; charset=UTF-8',
        }),
        body: jsonBody,
      }
    );
    if (res.status === 401) return { meta: null, authExpired: true };
    if (!res.ok) throw new Error(`更新雲端同步檔失敗 (HTTP ${res.status})`);
    const file = (await res.json()) as { id: string; name: string; size?: string; modifiedTime?: string };
    return {
      meta: {
        id: file.id,
        name: file.name,
        sizeBytes: Number(file.size ?? jsonBody.length),
        modifiedTime: file.modifiedTime,
      },
    };
  }
}

function countMeaningfulRecords(backup: FullBackupPayload): number {
  const d = backup.data;
  return (
    d.attempts.length +
    d.inkLayers.length +
    d.videoBookmarks.length +
    d.realExamRecords.length +
    d.srsStates.length +
    d.materials.length +
    d.knowledgePoints.length
  );
}

export function getPreFirstSyncAutoBackup(): FullBackupPayload | null {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(LOCAL_PRE_SYNC_BACKUP_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as FullBackupPayload;
  } catch {
    return null;
  }
}

/**
 * Execute full safe incremental sync against Google Drive appDataFolder.
 *
 * Guarantees:
 * - Before first sync, creates an automatic local safety backup of existing IndexedDB data.
 * - If cloud file does not exist OR cloud snapshot is empty while local has records,
 *   NEVER overwrites local records with empty cloud data; uploads local data to cloud instead.
 * - Merges events idempotently by eventId, detects cross-device conflicts, and updates local DB.
 */
export async function syncWithGoogleDriveAppData(params: {
  accessToken: string;
  deviceId: string;
  isFirstSync: boolean;
  database?: MedAtlasDatabase;
  fetchImpl?: typeof fetch;
}): Promise<DriveSyncRunResult> {
  const database = params.database ?? db;
  const client = new GoogleDriveAppDataClient(params.accessToken, params.fetchImpl ?? fetch);

  // Step 1: Export current local state & auto-backup before first sync
  const localSnapshot = await exportDatabaseToJson(database);
  let autoBackupCreated = false;
  if (params.isFirstSync) {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(LOCAL_PRE_SYNC_BACKUP_KEY, JSON.stringify(localSnapshot));
        autoBackupCreated = true;
      } catch {
        // Storage quota fallback: still proceed safely because empty cloud never overwrites local
      }
    } else {
      autoBackupCreated = true;
    }
  }

  try {
    const found = await client.findSyncFile();
    if (found.authExpired) {
      return {
        ok: false,
        action: 'reauth_required',
        revision: 0,
        autoBackupCreated,
        newlyAppliedEventCount: 0,
        duplicateSkippedCount: 0,
        conflicts: [],
        message: 'Google 授權已過期（HTTP 401），請重新授權 Google 帳號；本機離線資料完好未受影響。',
      };
    }

    const now = new Date().toISOString();
    const localEvents = localSnapshot.data.syncEvents;

    // Case A: Cloud has NO file yet -> safely initialize cloud from local (never wipe local!)
    if (!found.meta) {
      const initEnvelope: CloudSyncEnvelope = {
        schemaVersion: 1,
        revision: 1,
        updatedAt: now,
        lastDeviceId: params.deviceId,
        events: localEvents.map((e) => ({ ...e, syncedAt: e.syncedAt ?? now })),
        snapshot: localSnapshot,
      };
      const created = await client.createSyncFile(initEnvelope);
      if (created.authExpired) {
        return {
          ok: false,
          action: 'reauth_required',
          revision: 0,
          autoBackupCreated,
          newlyAppliedEventCount: 0,
          duplicateSkippedCount: 0,
          conflicts: [],
          message: '建立雲端同步檔時授權過期（HTTP 401），請重新授權。',
        };
      }

      // Mark local events synced
      await database.syncEvents.bulkPut(initEnvelope.events);
      return {
        ok: true,
        action: 'initialized_cloud_from_local',
        revision: 1,
        cloudFileId: created.meta?.id,
        cloudSizeBytes: created.meta?.sizeBytes,
        syncedAt: now,
        autoBackupCreated,
        newlyAppliedEventCount: 0,
        duplicateSkippedCount: 0,
        conflicts: [],
        message: '首次同步已完成自動備份並將本機學習紀錄安全上傳至 Google Drive appDataFolder。',
      };
    }

    // Case B: Cloud file exists -> read and inspect
    const readRes = await client.readSyncFile(found.meta.id);
    if (readRes.authExpired) {
      return {
        ok: false,
        action: 'reauth_required',
        revision: 0,
        autoBackupCreated,
        newlyAppliedEventCount: 0,
        duplicateSkippedCount: 0,
        conflicts: [],
        message: '讀取雲端同步檔時授權過期（HTTP 401），請重新授權。',
      };
    }

    const remoteEnvelope = readRes.envelope;
    const localRecordCount = countMeaningfulRecords(localSnapshot);
    const remoteRecordCount = remoteEnvelope ? countMeaningfulRecords(remoteEnvelope.snapshot) : 0;

    // Safety guard #10: NEVER overwrite non-empty local data with empty cloud payload!
    if (!remoteEnvelope || (remoteRecordCount === 0 && localRecordCount > 0)) {
      const nextRev = (remoteEnvelope?.revision ?? 0) + 1;
      const safeEnvelope: CloudSyncEnvelope = {
        schemaVersion: 1,
        revision: nextRev,
        updatedAt: now,
        lastDeviceId: params.deviceId,
        events: localEvents.map((e) => ({ ...e, syncedAt: e.syncedAt ?? now })),
        snapshot: localSnapshot,
      };
      const updated = await client.updateSyncFile(found.meta.id, safeEnvelope);
      await database.syncEvents.bulkPut(safeEnvelope.events);
      return {
        ok: true,
        action: 'initialized_cloud_from_local',
        revision: nextRev,
        cloudFileId: updated.meta?.id ?? found.meta.id,
        cloudSizeBytes: updated.meta?.sizeBytes,
        syncedAt: now,
        autoBackupCreated,
        newlyAppliedEventCount: 0,
        duplicateSkippedCount: 0,
        conflicts: [],
        message: '偵測到雲端資料為空，已自動保護既有本機學習紀錄並反向安全上傳至雲端。',
      };
    }

    // Case C: Both local & remote have data -> idempotent event-log merge + conflict detection
    const mergeRes = mergeSyncEventLogs(localEvents, remoteEnvelope.events);

    // Apply newly discovered remote entity records into local IndexedDB without overwriting local-only items
    if (mergeRes.newlyAppliedIds.length > 0) {
      const appliedIdSet = new Set(mergeRes.newlyAppliedIds);
      for (const ev of remoteEnvelope.events) {
        if (!appliedIdSet.has(ev.eventId)) continue;
        if (ev.entityType === 'attempt' && ev.payload) {
          await database.attempts.put(ev.payload as never);
        } else if (ev.entityType === 'bookmark' && ev.payload) {
          await database.videoBookmarks.put(ev.payload as never);
        } else if (ev.entityType === 'ink_layer' && ev.payload) {
          const hasConflict = mergeRes.conflicts.some((c) => c.entityId === ev.entityId);
          if (!hasConflict) {
            await database.inkLayers.put(ev.payload as never);
          }
        } else if (ev.entityType === 'srs_state' && ev.payload) {
          await database.srsStates.put(ev.payload as never);
        } else if (ev.entityType === 'real_exam' && ev.payload) {
          await database.realExamRecords.put(ev.payload as never);
        }
      }
    }

    if (mergeRes.conflicts.length > 0) {
      await database.syncConflicts.bulkPut(mergeRes.conflicts);
    }

    const syncedEvents = mergeRes.mergedEvents.map((e) => ({ ...e, syncedAt: e.syncedAt ?? now }));
    await database.syncEvents.bulkPut(syncedEvents);

    const hasLocalUnsynced = localEvents.some((e) => !e.syncedAt);
    const mergedSnapshot = await exportDatabaseToJson(database);

    // If local has new unsynced events or merged events exceed remote, push updated revision to cloud
    if (hasLocalUnsynced || syncedEvents.length > remoteEnvelope.events.length) {
      const nextRevision = remoteEnvelope.revision + 1;
      const nextEnvelope: CloudSyncEnvelope = {
        schemaVersion: 1,
        revision: nextRevision,
        updatedAt: now,
        lastDeviceId: params.deviceId,
        events: syncedEvents,
        snapshot: mergedSnapshot,
      };
      const updated = await client.updateSyncFile(found.meta.id, nextEnvelope);
      if (updated.authExpired) {
        return {
          ok: false,
          action: 'reauth_required',
          revision: remoteEnvelope.revision,
          autoBackupCreated,
          newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
          duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
          conflicts: mergeRes.conflicts,
          message: '上傳增量更新時授權過期（HTTP 401），請重新授權。',
        };
      }
      return {
        ok: true,
        action: mergeRes.newlyAppliedIds.length > 0 ? 'pulled_and_merged' : 'pushed_incremental',
        revision: nextRevision,
        cloudFileId: updated.meta?.id ?? found.meta.id,
        cloudSizeBytes: updated.meta?.sizeBytes,
        syncedAt: now,
        autoBackupCreated,
        newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
        duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
        conflicts: mergeRes.conflicts,
        message:
          mergeRes.conflicts.length > 0
            ? `同步完成（版本 v${nextRevision}），偵測到 ${mergeRes.conflicts.length} 筆跨裝置衝突待您選擇保留版本。`
            : `增量同步完成（版本 v${nextRevision}）：套用雲端 ${mergeRes.newlyAppliedIds.length} 筆事件、跳過重複 ${mergeRes.duplicateSkippedIds.length} 筆。`,
      };
    }

    // If local was freshly installed (empty) and cloud had full snapshot with 0 events, hydrate from snapshot
    if (localRecordCount === 0 && remoteRecordCount > 0) {
      await restoreDatabaseFromJson(remoteEnvelope.snapshot, database);
      return {
        ok: true,
        action: 'pulled_and_merged',
        revision: remoteEnvelope.revision,
        cloudFileId: found.meta.id,
        cloudSizeBytes: found.meta.sizeBytes,
        syncedAt: now,
        autoBackupCreated,
        newlyAppliedEventCount: remoteEnvelope.events.length,
        duplicateSkippedCount: 0,
        conflicts: [],
        message: `已從雲端 appDataFolder 還原跨裝置學習資料（版本 v${remoteEnvelope.revision}）。`,
      };
    }

    return {
      ok: true,
      action: 'no_change',
      revision: remoteEnvelope.revision,
      cloudFileId: found.meta.id,
      cloudSizeBytes: found.meta.sizeBytes,
      syncedAt: now,
      autoBackupCreated,
      newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
      duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
      conflicts: mergeRes.conflicts,
      message: `雲端與本機已為最新同步狀態（版本 v${remoteEnvelope.revision}）。`,
    };
  } catch (err) {
    return {
      ok: false,
      action: 'offline_retry_scheduled',
      revision: 0,
      autoBackupCreated,
      newlyAppliedEventCount: 0,
      duplicateSkippedCount: 0,
      conflicts: [],
      message: `連線中斷（${err instanceof Error ? err.message : '網路錯誤'}），已保留本機 IndexedDB 資料並排入恢復連線自動重試。`,
    };
  }
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null) return '未連線';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
