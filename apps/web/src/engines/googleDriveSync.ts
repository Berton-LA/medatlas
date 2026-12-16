/**
 * MedAtlas v2 — Google Drive appDataFolder Private Sync Engine (GIS OAuth + Drive REST v3)
 *
 * P0 Reliability & Security Guarantees:
 * 1. Validates ACTUAL OAuth `resp.scope` returned by Google (must include `drive.appdata` and
 *    must NEVER include broader Drive scopes like `drive`, `drive.readonly`, or `drive.file`).
 * 2. Checks `authExpired` (HTTP 401) on EVERY upload path (create, empty-cloud PATCH, normal PATCH).
 * 3. Marks local events with `syncedAt` ONLY AFTER the remote upload confirms HTTP 200 OK.
 * 4. Ignores untouched demo fixtures (`isTestFixture`) when judging whether a fresh device has
 *    real user data, enabling complete cloud snapshot hydration on new devices.
 * 5. Syncs & applies all 9 entity event types (attempt, bookmark, ink_layer/migrated, srs_state,
 *    real_exam, material_meta, material_version, subtitle, pending_tutor_question).
 * 6. Prevents concurrent multi-device blind overwrites via pre-write revision/modifiedTime checks
 *    and HTTP 412 Precondition Failed re-read + re-merge retry loop.
 * 7. Gracefully handles backup storage quota exhaustion (localStorage -> IndexedDB fallback ->
 *    explicit warning without crashing or corrupting user data).
 */

import {
  db,
  exportDatabaseToJson,
  restoreDatabaseFromJson,
  type FullBackupPayload,
  type MedAtlasDatabase,
} from '../db/medatlasDb';
import type {
  Material,
  MaterialVersion,
  SyncConflict,
  SyncEvent,
  VideoAsset,
} from '../types/models';
import { mergeSyncEventLogs } from './syncEngine';

export const ALLOWED_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata' as const;
export const SYNC_FILENAME = 'medatlas_v2_sync_bundle.json';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const LOCAL_PRE_SYNC_BACKUP_KEY = 'medatlas_pre_first_sync_backup_v1';
const LOCAL_CLIENT_ID_KEY = 'medatlas_google_client_id';

const FORBIDDEN_DRIVE_SCOPES = new Set([
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
]);

export type DriveSyncState =
  | 'unconfigured'
  | 'disconnected'
  | 'connected_idle'
  | 'syncing'
  | 'reauth_required'
  | 'offline_queued'
  | 'error';

import {portable,mergeLecture,type Lecture} from './media15'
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
  headRevisionId?: string;
}

export interface DriveSyncRunResult {
  ok: boolean;
  action:
    | 'initialized_cloud_from_local'
    | 'hydrated_fresh_device_from_cloud'
    | 'pulled_and_merged'
    | 'pushed_incremental'
    | 'no_change'
    | 'reauth_required'
    | 'offline_retry_scheduled'
    | 'conflict_retry_exhausted'
    | 'failed';
  revision: number;
  cloudFileId?: string;
  cloudSizeBytes?: number;
  cloudModifiedTime?: string;
  syncedAt?: string;
  autoBackupCreated: boolean;
  autoBackupStorage?: 'localStorage' | 'indexedDB' | 'none' | 'failed';
  autoBackupWarning?: string;
  newlyAppliedEventCount: number;
  duplicateSkippedCount: number;
  conflicts: SyncConflict[];
  concurrentWriteRetries: number;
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
            include_granted_scopes?: boolean;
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
 * Fix #7: Validate the ACTUAL granted scope string returned by Google OAuth GIS callback.
 * - Must explicitly include `https://www.googleapis.com/auth/drive.appdata`.
 * - Must NEVER include any broader Google Drive scope (`drive`, `drive.readonly`, `drive.file`, etc.).
 */
export function validateGrantedOAuthScope(grantedScope: string | undefined): {
  valid: boolean;
  grantedScopes: string[];
  reason?: string;
} {
  const scopes = (grantedScope ?? '').trim().split(/\s+/).filter(Boolean);
  if (scopes.length === 0) {
    return {
      valid: false,
      grantedScopes: [],
      reason: 'Google OAuth 未回傳任何授權範圍（granted scope 為空），已拒絕連線。',
    };
  }
  if (!scopes.includes(ALLOWED_DRIVE_SCOPE)) {
    return {
      valid: false,
      grantedScopes: scopes,
      reason: `未取得必要的 ${ALLOWED_DRIVE_SCOPE} 授權（請在 Google 授權畫面勾選應用程式資料夾權限）。`,
    };
  }
  const forbidden = scopes.filter((s) => FORBIDDEN_DRIVE_SCOPES.has(s));
  if (forbidden.length > 0) {
    return {
      valid: false,
      grantedScopes: scopes,
      reason: `偵測到超出最小權限之 Google Drive 授權（${forbidden.join(', ')}），依隱私規範已拒絕並撤銷。`,
    };
  }
  return { valid: true, grantedScopes: scopes };
}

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

export async function requestGoogleAppDataToken(
  clientId: string,
  prompt: '' | 'consent' = ''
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
      include_granted_scopes: false,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || '使用者取消或授權失敗'));
          return;
        }
        // Fix #7: Verify the ACTUAL granted scope returned by Google
        const scopeCheck = validateGrantedOAuthScope(resp.scope);
        if (!scopeCheck.valid) {
          oauth2.revoke(resp.access_token, () => {
            reject(new Error(scopeCheck.reason));
          });
          return;
        }
        const expiresIn = Number(resp.expires_in ?? 3500);
        resolve({
          accessToken: resp.access_token,
          expiresAtMs: Date.now() + expiresIn * 1000,
          grantedScope: scopeCheck.grantedScopes.join(' '),
        });
      },
      error_callback: (err) => {
        reject(
          new Error(
            err?.message || err?.type || 'OAuth 視窗被封鎖或中斷（iPad Safari 請允許彈出視窗）'
          )
        );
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

export async function fetchWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchImpl(url, init);
      if (res.status === 401 || res.status === 403 || res.status === 412) {
        return res; // Do not retry auth or optimistic concurrency precondition errors here
      }
      if (res.status >= 500 || res.status === 429) {
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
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
      fields: 'files(id, name, size, modifiedTime, headRevisionId)',
      pageSize: '5',
    });
    const res = await fetchWithRetry(this.fetchImpl, `${DRIVE_FILES_API}?${params.toString()}`, {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (res.status === 401) return { meta: null, authExpired: true };
    if (!res.ok) throw new Error(`查詢 appDataFolder 失敗 (HTTP ${res.status})`);

    const data = (await res.json()) as {
      files?: Array<{
        id: string;
        name: string;
        size?: string;
        modifiedTime?: string;
        headRevisionId?: string;
      }>;
    };
    const file = data.files?.[0];
    if (!file) return { meta: null };
    return {
      meta: {
        id: file.id,
        name: file.name,
        sizeBytes: Number(file.size ?? 0),
        modifiedTime: file.modifiedTime,
        headRevisionId: file.headRevisionId,
      },
    };
  }

  async readSyncFile(
    fileId: string
  ): Promise<{ envelope: CloudSyncEnvelope | null; authExpired?: boolean }> {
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
    const jsonBody = JSON.stringify(portable(envelope));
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
      `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,size,modifiedTime,headRevisionId`,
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
    const file = (await res.json()) as {
      id: string;
      name: string;
      size?: string;
      modifiedTime?: string;
      headRevisionId?: string;
    };
    return {
      meta: {
        id: file.id,
        name: file.name,
        sizeBytes: Number(file.size ?? jsonBody.length),
        modifiedTime: file.modifiedTime,
        headRevisionId: file.headRevisionId,
      },
    };
  }

  async updateSyncFile(
    fileId: string,
    envelope: CloudSyncEnvelope,
    concurrency?: { expectedRevision?: number; expectedModifiedTime?: string }
  ): Promise<{ meta: DriveFileMeta | null; authExpired?: boolean; conflict412?: boolean }> {
    const jsonBody = JSON.stringify(portable(envelope));
    const extraHeaders: Record<string, string> = {
      'Content-Type': 'application/json; charset=UTF-8',
    };
    if (concurrency?.expectedRevision !== undefined) {
      extraHeaders['X-MedAtlas-Expected-Revision'] = String(concurrency.expectedRevision);
    }
    if (concurrency?.expectedModifiedTime) {
      extraHeaders['X-MedAtlas-Expected-Modified-Time'] = concurrency.expectedModifiedTime;
    }

    const res = await fetchWithRetry(
      this.fetchImpl,
      `${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,size,modifiedTime,headRevisionId`,
      {
        method: 'PATCH',
        headers: this.authHeaders(extraHeaders),
        body: jsonBody,
      }
    );
    if (res.status === 401) return { meta: null, authExpired: true };
    if (res.status === 412) return { meta: null, conflict412: true };
    if (!res.ok) throw new Error(`更新雲端同步檔失敗 (HTTP ${res.status})`);
    const file = (await res.json()) as {
      id: string;
      name: string;
      size?: string;
      modifiedTime?: string;
      headRevisionId?: string;
    };
    return {
      meta: {
        id: file.id,
        name: file.name,
        sizeBytes: Number(file.size ?? jsonBody.length),
        modifiedTime: file.modifiedTime,
        headRevisionId: file.headRevisionId,
      },
    };
  }
}

/**
 * Fix #3: Distinguish real user learning records from pre-seeded demo fixtures (`isTestFixture`).
 * A freshly initialized device containing ONLY demo fixtures returns `false`, allowing
 * full cloud snapshot restoration without demo fixtures blocking hydration.
 */

// IndexedDB stores these records outside the generic event reducer. Merge only
// disjoint IDs. A divergent record must never be silently replaced by a snapshot.
export async function mergeLabRecords(database: MedAtlasDatabase, local:FullBackupPayload, remote:FullBackupPayload){
 const keys=['labOspeQuestions','labExtendedSpotterPoints','labPracticeAttempts','labVisualSrs'] as const
 let push=false,pulled=0
 const conflicts:string[]=[]
 await database.transaction('rw',keys.map(k=>database.table(k)),async()=>{
  for(const k of keys){
   const rows=remote.data[k]||[]
   const ids=new Set(rows.map(x=>x.id))
   if((local.data[k]||[]).some(x=>!ids.has(x.id)))push=true
   if(!rows.length)continue
   const table=database.table(k),old=await table.bulkGet(rows.map(t=>t.id))
   for(const [i,row] of rows.entries()){
    if(!row.id||typeof row.id!=='string')throw Error('跑台資料缺少版本識別')
    if(!old[i]){await table.add(row);pulled++;continue}
    if(JSON.stringify(old[i])===JSON.stringify(row))continue
    if(k==='labVisualSrs'){
     // Derived summaries can advance only if the stored history is a subset.
     const history=(b:FullBackupPayload)=>(b.data.labPracticeAttempts||[]).filter(a=>a.specimenId===row.specimenId).map(a=>a.id)
     const a=history(local),b=history(remote)
     if(a.length>b.length&&b.every(id=>a.includes(id))){push=true;continue}
     if(b.length>a.length&&a.every(id=>b.includes(id))){await table.put(row);pulled++;continue}
    }
    const prior=old[i].atlas?.replaces
    const incoming='atlas' in row?(row.atlas as {replaces?:string})?.replaces:undefined
    if(k==='labExtendedSpotterPoints'&&prior&&prior===('updatedAt' in row?row.updatedAt:null)){push=true;continue}
    if(k==='labExtendedSpotterPoints'&&incoming&&incoming===old[i].updatedAt){await table.put(row);pulled++;continue}
    conflicts.push(k+' · '+row.id)
   }
  }
  if(conflicts.length)throw Error('跑台版本衝突，保留本機及遠端資料，未覆寫。請先在兩台裝置匯出備份並核對 '+conflicts.slice(0,3).join('、'))
 })
 return {push,pulled}
}

export function hasRealUserData(backup: FullBackupPayload): boolean {
  const d = backup.data;
  if (d.labPracticeAttempts?.length || d.labExtendedSpotterPoints?.length || d.labOspeQuestions?.length || d.labVisualSrs?.length) return true;
  if (d.attempts.length > 0) return true;
  if (d.inkLayers.length > 0) return true;
  if (d.realExamRecords.length > 0) return true;
  if (d.pendingTutorQuestions.length > 0) return true;
  if (d.syncEvents.length > 0) return true;
  if (d.materials.some((m) => !m.isTestFixture)) return true;
  if (d.materialVersions.some((v) => !v.isTestFixture)) return true;
  if (d.questions.some((q) => !q.isTestFixture)) return true;
  if (d.videoAssets.some((v) => !v.isTestFixture)) return true;
  if (d.videoBookmarks.some((b) => !b.id.startsWith('bmk_fixture_'))) return true;
  return false;
}

export function getPreFirstSyncAutoBackup(): FullBackupPayload | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_PRE_SYNC_BACKUP_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as FullBackupPayload;
  } catch {
    return null;
  }
}

async function createPreFirstSyncSafetyBackup(
  snapshot: FullBackupPayload,
  database: MedAtlasDatabase
): Promise<{
  created: boolean;
  storage: 'localStorage' | 'indexedDB' | 'failed';
  warning?: string;
}> {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_PRE_SYNC_BACKUP_KEY, JSON.stringify(snapshot));
      return { created: true, storage: 'localStorage' };
    } catch {
      // QuotaExceededError or restricted storage -> fallback to IndexedDB localBackups table
    }
  }

  try {
    await database.localBackups.put({
      id: 'pre_first_sync_latest',
      createdAt: new Date().toISOString(),
      reason: 'pre_first_sync',
      payload: snapshot,
    });
    return {
      created: true,
      storage: 'indexedDB',
      warning: '瀏覽器 localStorage 空間不足，首次同步前備份已自動改存至本機 IndexedDB。',
    };
  } catch {
    return {
      created: false,
      storage: 'failed',
      warning: '本機儲存空間不足，無法建立首次同步前自動備份；系統仍啟用防空白覆蓋保護，建議立即手動匯出 JSON 備份。',
    };
  }
}

/**
 * Fix #4: Apply all 9 synced entity types from remote events into local IndexedDB.
 * Preserves existing local PDF blobs on `material_version` updates.
 */
async function applyRemoteEventToDatabase(
  ev: SyncEvent,
  database: MedAtlasDatabase,
  conflictEntityIds: Set<string>
): Promise<void> {
  if (!ev.payload) return;
  if (conflictEntityIds.has(ev.entityId)) return;

  switch (ev.entityType) {
    case 'attempt':
      await database.attempts.put(ev.payload as never);
      break;
    case 'bookmark':
      await database.videoBookmarks.put(ev.payload as never);
      break;
    case 'ink_layer':
      await database.inkLayers.put(ev.payload as never);
      break;
    case 'srs_state':
      await database.srsStates.put(ev.payload as never);
      break;
    case 'real_exam':
      await database.realExamRecords.put(ev.payload as never);
      break;
    case 'material_meta':
      await database.materials.put(ev.payload as Material);
      break;
    case 'material_version': {
      const incoming = ev.payload as MaterialVersion;
      const existing = await database.materialVersions.get(incoming.versionId);
      await database.materialVersions.put({
        ...incoming,
        localBlob: existing?.localBlob,
        syncedBlobHash: existing?.syncedBlobHash ?? incoming.syncedBlobHash,
      });
      break;
    }
    case 'subtitle': {
      if(ev.entityId.startsWith('lecture-'))break
      const incomingVid = ev.payload as VideoAsset;
      const existingVid = await database.videoAssets.get(incomingVid.id);
      await database.videoAssets.put({
        ...(existingVid ?? incomingVid),
        captionStatus: incomingVid.captionStatus,
        captionStatusNote: incomingVid.captionStatusNote,
        lastCheckedAt: incomingVid.lastCheckedAt,
        segments: incomingVid.segments,
      });
      break;
    }
    case 'pending_tutor_question':
      await database.pendingTutorQuestions.put(ev.payload as never);
      break;
    case 'anki_card':
      await database.ankiCards.put(ev.payload as never);
      break;
    case 'drive_whitelist': {
      const incoming = ev.payload as {
        scopeKey?: string;
        entry?: import('../types/models').DriveExternalWhitelistEntry;
      };
      if (!incoming?.scopeKey || !incoming?.entry?.targetFolderId) break;
      const curSettings = await database.settings.get('singleton');
      if (!curSettings) break;
      const existingMap = { ...(curSettings.driveExternalFolderWhitelists ?? {}) };
      const bucket = { ...(existingMap[incoming.scopeKey] ?? {}) };
      const prevEntry = bucket[incoming.entry.targetFolderId];
      if (!prevEntry || incoming.entry.updatedAt >= prevEntry.updatedAt) {
        bucket[incoming.entry.targetFolderId] = incoming.entry;
      }
      existingMap[incoming.scopeKey] = bucket;
      await database.settings.put({
        ...curSettings,
        driveExternalFolderWhitelists: existingMap,
      });
      break;
    }
  }
}

/**
 * Execute full safe incremental sync against Google Drive appDataFolder.
 * Implements all P0 fixes:
 * - Checked 401 on EVERY upload (create / empty-cloud patch / normal patch)
 * - `syncedAt` stamped ONLY AFTER confirmed HTTP 200 upload
 * - Fresh device with demo fixtures properly hydrates real cloud snapshot
 * - Optimistic concurrency control with HTTP 412 / pre-write revision mismatch re-merge loop
 */
export async function syncWithGoogleDriveAppData(params: {
  accessToken: string;
  deviceId: string;
  isFirstSync: boolean;
  database?: MedAtlasDatabase;
  fetchImpl?: typeof fetch;
  maxConcurrencyRetries?: number;
}): Promise<DriveSyncRunResult> {
  const database = params.database ?? db;
  const client = new GoogleDriveAppDataClient(params.accessToken, params.fetchImpl ?? fetch);
  const maxConcurrencyRetries = params.maxConcurrencyRetries ?? 3;

  // Step 1: Pre-first-sync automatic safety backup (localStorage -> IndexedDB fallback -> honest warning)
  const initialLocalSnapshot = await exportDatabaseToJson(database);
  let autoBackupCreated = false;
  let autoBackupStorage: DriveSyncRunResult['autoBackupStorage'] = 'none';
  let autoBackupWarning: string | undefined;

  if (params.isFirstSync) {
    const bkp = await createPreFirstSyncSafetyBackup(initialLocalSnapshot, database);
    autoBackupCreated = bkp.created;
    autoBackupStorage = bkp.storage;
    autoBackupWarning = bkp.warning;
  }

  let concurrentWriteRetries = 0;

  try {
    for (let attempt = 0; attempt <= maxConcurrencyRetries; attempt++) {
      const localSnapshot = await exportDatabaseToJson(database);
      const localHasRealData = hasRealUserData(localSnapshot);
      const localEvents = localSnapshot.data.syncEvents;

      const found = await client.findSyncFile();
      if (found.authExpired) {
        return {
          ok: false,
          action: 'reauth_required',
          revision: 0,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: 0,
          duplicateSkippedCount: 0,
          conflicts: [],
          concurrentWriteRetries,
          message: 'Google 授權已過期（HTTP 401），請重新授權 Google 帳號；本機離線資料完好未受影響。',
        };
      }

      const now = new Date().toISOString();

      // Case A: Cloud has NO file yet -> create from local; mark syncedAt ONLY after create succeeds
      if (!found.meta) {
        const eventsForUpload = localEvents.map((e) => ({ ...e, syncedAt: e.syncedAt ?? now }));
        const initEnvelope: CloudSyncEnvelope = {
          schemaVersion: 1,
          revision: 1,
          updatedAt: now,
          lastDeviceId: params.deviceId,
          events: eventsForUpload,
          snapshot: {
            ...localSnapshot,
            data: { ...localSnapshot.data, syncEvents: eventsForUpload },
          },
        };

        const created = await client.createSyncFile(initEnvelope);
        if (created.authExpired || !created.meta) {
          return {
            ok: false,
            action: created.authExpired ? 'reauth_required' : 'failed',
            revision: 0,
            autoBackupCreated,
            autoBackupStorage,
            autoBackupWarning,
            newlyAppliedEventCount: 0,
            duplicateSkippedCount: 0,
            conflicts: [],
            concurrentWriteRetries,
            message: created.authExpired
              ? '建立雲端同步檔時授權過期（HTTP 401），未標記本機事件為已同步，請重新授權。'
              : '建立雲端同步檔失敗，未標記本機事件為已同步。',
          };
        }

        // Fix #2: Mark syncedAt ONLY AFTER HTTP 200 confirmed
        await database.syncEvents.bulkPut(eventsForUpload);
        return {
          ok: true,
          action: 'initialized_cloud_from_local',
          revision: 1,
          cloudFileId: created.meta.id,
          cloudSizeBytes: created.meta.sizeBytes,
          cloudModifiedTime: created.meta.modifiedTime,
          syncedAt: now,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: 0,
          duplicateSkippedCount: 0,
          conflicts: [],
          concurrentWriteRetries,
          message: '首次同步已完成自動備份並將本機學習紀錄安全上傳至 Google Drive appDataFolder。',
        };
      }

      // Case B: Cloud file exists -> read remote envelope
      const readRes = await client.readSyncFile(found.meta.id);
      if (readRes.authExpired) {
        return {
          ok: false,
          action: 'reauth_required',
          revision: 0,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: 0,
          duplicateSkippedCount: 0,
          conflicts: [],
          concurrentWriteRetries,
          message: '讀取雲端同步檔時授權過期（HTTP 401），請重新授權。',
        };
      }

      const remoteEnvelope = readRes.envelope;
      const remoteHasRealData = remoteEnvelope ? hasRealUserData(remoteEnvelope.snapshot) : false;

      // Case B1 (Fix #1 & #2): Cloud is empty / fixture-only while local has real user data
      // -> Protect local records and push local to cloud; CHECK updated.authExpired AND only mark syncedAt AFTER success!
      if (!remoteEnvelope || (!remoteHasRealData && localHasRealData)) {
        const nextRev = (remoteEnvelope?.revision ?? 0) + 1;
        const eventsForUpload = localEvents.map((e) => ({ ...e, syncedAt: e.syncedAt ?? now }));
        const safeEnvelope: CloudSyncEnvelope = {
          schemaVersion: 1,
          revision: nextRev,
          updatedAt: now,
          lastDeviceId: params.deviceId,
          events: eventsForUpload,
          snapshot: {
            ...localSnapshot,
            data: { ...localSnapshot.data, syncEvents: eventsForUpload },
          },
        };

        const updated = await client.updateSyncFile(found.meta.id, safeEnvelope, {
          expectedRevision: remoteEnvelope?.revision ?? 0,
          expectedModifiedTime: found.meta.modifiedTime,
        });

        // Fix #1: Explicit 401 check on empty-cloud PATCH!
        if (updated.authExpired) {
          return {
            ok: false,
            action: 'reauth_required',
            revision: remoteEnvelope?.revision ?? 0,
            autoBackupCreated,
            autoBackupStorage,
            autoBackupWarning,
            newlyAppliedEventCount: 0,
            duplicateSkippedCount: 0,
            conflicts: [],
            concurrentWriteRetries,
            message: '更新空白雲端檔時授權過期（HTTP 401），已保留本機未同步事件待重授權後補傳。',
          };
        }
        if (updated.conflict412) {
          concurrentWriteRetries += 1;
          continue;
        }
        if (!updated.meta) {
          return {
            ok: false,
            action: 'failed',
            revision: remoteEnvelope?.revision ?? 0,
            autoBackupCreated,
            autoBackupStorage,
            autoBackupWarning,
            newlyAppliedEventCount: 0,
            duplicateSkippedCount: 0,
            conflicts: [],
            concurrentWriteRetries,
            message: '更新空白雲端檔未收到成功回應，未標記本機事件為已同步。',
          };
        }

        // Fix #2: Stamp syncedAt ONLY AFTER PATCH 200 confirmed
        await database.syncEvents.bulkPut(eventsForUpload);
        return {
          ok: true,
          action: 'initialized_cloud_from_local',
          revision: nextRev,
          cloudFileId: updated.meta.id,
          cloudSizeBytes: updated.meta.sizeBytes,
          cloudModifiedTime: updated.meta.modifiedTime,
          syncedAt: now,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: 0,
          duplicateSkippedCount: 0,
          conflicts: [],
          concurrentWriteRetries,
          message: '偵測到雲端資料為空，已自動保護既有本機學習紀錄並反向安全上傳至雲端。',
        };
      }

      // Case B2 (Fix #3): Fresh device containing ONLY demo fixtures (no real user data)
      // while cloud has real user data -> Fully hydrate from cloud snapshot!
      if (!localHasRealData && remoteHasRealData) {
        const localSettings = await database.settings.get('singleton');
        await restoreDatabaseFromJson(remoteEnvelope.snapshot, database);
        // Preserve this device's own deviceId and record synced cloud revision
        const restoredSettings = await database.settings.get('singleton');
        if (restoredSettings && localSettings) {
          await database.settings.put({
            ...restoredSettings,
            deviceId: localSettings.deviceId,
            lastSyncAt: now,
            lastCloudRevision: remoteEnvelope.revision,
            lastCloudModifiedTime: found.meta.modifiedTime,
            driveConnected: true,
          });
        }
        return {
          ok: true,
          action: 'hydrated_fresh_device_from_cloud',
          revision: remoteEnvelope.revision,
          cloudFileId: found.meta.id,
          cloudSizeBytes: found.meta.sizeBytes,
          cloudModifiedTime: found.meta.modifiedTime,
          syncedAt: now,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: remoteEnvelope.events.length,
          duplicateSkippedCount: 0,
          conflicts: [],
          concurrentWriteRetries,
          message: `偵測到本機僅含示範資料，已完整還原雲端學習資料（版本 v${remoteEnvelope.revision}）。`,
        };
      }

      // Case C: Both local & remote have real user data -> idempotent merge + OCC push
      for(const remote of remoteEnvelope.snapshot.data.videoAssets||[]){
        if(!remote.id.startsWith('lecture-')||!remote.lecture)continue
        const old=await database.videoAssets.get(remote.id) as Lecture|undefined
        await database.videoAssets.put(mergeLecture(old,remote as Lecture))
      }
      const ospe=await mergeLabRecords(database,localSnapshot,remoteEnvelope.snapshot)
      const mergeRes = mergeSyncEventLogs(localEvents, remoteEnvelope.events);
      const conflictEntityIds = new Set(mergeRes.conflicts.map((c) => c.entityId));

      // Apply newly pulled remote events (already persisted in cloud) into local IndexedDB
      const appliedIdSet = new Set(mergeRes.newlyAppliedIds);
      const newlyPulledRemoteEvents: SyncEvent[] = [];
      for (const ev of remoteEnvelope.events) {
        if (!appliedIdSet.has(ev.eventId)) continue;
        await applyRemoteEventToDatabase(ev, database, conflictEntityIds);
        newlyPulledRemoteEvents.push({ ...ev, syncedAt: ev.syncedAt ?? now });
      }
      if (newlyPulledRemoteEvents.length > 0) {
        await database.syncEvents.bulkPut(newlyPulledRemoteEvents);
      }
      if (mergeRes.conflicts.length > 0) {
        await database.syncConflicts.bulkPut(mergeRes.conflicts);
      }

      const hasLocalUnsynced = localEvents.some((e) => !e.syncedAt);
      const remoteEventIdSet = new Set(remoteEnvelope.events.map((e) => e.eventId));
      const hasLocalEventsMissingOnRemote = localEvents.some((e) => !remoteEventIdSet.has(e.eventId));

      if (!ospe.push && !hasLocalUnsynced && !hasLocalEventsMissingOnRemote) {
        return {
          ok: true,
          action: ospe.pulled || mergeRes.newlyAppliedIds.length > 0 ? 'pulled_and_merged' : 'no_change',
          revision: remoteEnvelope.revision,
          cloudFileId: found.meta.id,
          cloudSizeBytes: found.meta.sizeBytes,
          cloudModifiedTime: found.meta.modifiedTime,
          syncedAt: now,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
          duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
          conflicts: mergeRes.conflicts,
          concurrentWriteRetries,
          message: ospe.pulled ? '已合併 '+ospe.pulled+' 筆跑台資料。' :
            mergeRes.newlyAppliedIds.length > 0
              ? `已拉取雲端增量更新 ${mergeRes.newlyAppliedIds.length} 筆事件（版本 v${remoteEnvelope.revision}）。`
              : `雲端與本機已為最新同步狀態（版本 v${remoteEnvelope.revision}）。`,
        };
      }

      // Fix #6: Pre-write remote metadata check to catch concurrent writes even on servers without If-Match
      const preWriteCheck = await client.findSyncFile();
      if (preWriteCheck.authExpired) {
        return {
          ok: false,
          action: 'reauth_required',
          revision: remoteEnvelope.revision,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
          duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
          conflicts: mergeRes.conflicts,
          concurrentWriteRetries,
          message: '上傳前檢查授權過期（HTTP 401），未標記本機事件為已同步，請重新授權。',
        };
      }
      if (
        preWriteCheck.meta &&
        found.meta.modifiedTime &&
        preWriteCheck.meta.modifiedTime &&
        preWriteCheck.meta.modifiedTime !== found.meta.modifiedTime
      ) {
        concurrentWriteRetries += 1;
        continue; // Another device wrote concurrently -> re-read & re-merge before writing!
      }

      // Prepare upload payload WITHOUT prematurely marking local IndexedDB events as syncedAt!
      const mergedSnapshot = await exportDatabaseToJson(database);
      const eventsForUpload = mergeRes.mergedEvents.map((e) => ({ ...e, syncedAt: e.syncedAt ?? now }));
      const nextRevision = remoteEnvelope.revision + 1;
      const nextEnvelope: CloudSyncEnvelope = {
        schemaVersion: 1,
        revision: nextRevision,
        updatedAt: now,
        lastDeviceId: params.deviceId,
        events: eventsForUpload,
        snapshot: {
          ...mergedSnapshot,
          data: { ...mergedSnapshot.data, syncEvents: eventsForUpload },
        },
      };

      const updated = await client.updateSyncFile(found.meta.id, nextEnvelope, {
        expectedRevision: remoteEnvelope.revision,
        expectedModifiedTime: found.meta.modifiedTime,
      });

      if (updated.authExpired) {
        // Fix #2: Local unsynced events remain syncedAt=undefined so next sync retries!
        return {
          ok: false,
          action: 'reauth_required',
          revision: remoteEnvelope.revision,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
          duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
          conflicts: mergeRes.conflicts,
          concurrentWriteRetries,
          message: '上傳增量更新時授權過期（HTTP 401），未標記本機事件為已同步，請重新授權後重試。',
        };
      }

      if (updated.conflict412) {
        // Fix #6: Concurrent write detected by server (HTTP 412) -> re-read, re-merge, retry!
        concurrentWriteRetries += 1;
        continue;
      }

      if (!updated.meta) {
        return {
          ok: false,
          action: 'failed',
          revision: remoteEnvelope.revision,
          autoBackupCreated,
          autoBackupStorage,
          autoBackupWarning,
          newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
          duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
          conflicts: mergeRes.conflicts,
          concurrentWriteRetries,
          message: '上傳增量更新未收到成功回應，未標記本機事件為已同步。',
        };
      }

      // Fix #2: Upload confirmed HTTP 200 -> NOW mark pushed events as syncedAt in IndexedDB!
      await database.syncEvents.bulkPut(eventsForUpload);

      return {
        ok: true,
        action: mergeRes.newlyAppliedIds.length > 0 ? 'pulled_and_merged' : 'pushed_incremental',
        revision: nextRevision,
        cloudFileId: updated.meta.id,
        cloudSizeBytes: updated.meta.sizeBytes,
        cloudModifiedTime: updated.meta.modifiedTime,
        syncedAt: now,
        autoBackupCreated,
        autoBackupStorage,
        autoBackupWarning,
        newlyAppliedEventCount: mergeRes.newlyAppliedIds.length,
        duplicateSkippedCount: mergeRes.duplicateSkippedIds.length,
        conflicts: mergeRes.conflicts,
        concurrentWriteRetries,
        message:
          mergeRes.conflicts.length > 0
            ? `同步完成（版本 v${nextRevision}），偵測到 ${mergeRes.conflicts.length} 筆跨裝置衝突待您選擇保留版本。`
            : `增量同步完成（版本 v${nextRevision}）：套用雲端 ${mergeRes.newlyAppliedIds.length} 筆事件、跳過重複 ${mergeRes.duplicateSkippedIds.length} 筆。`,
      };
    }

    return {
      ok: false,
      action: 'conflict_retry_exhausted',
      revision: 0,
      autoBackupCreated,
      autoBackupStorage,
      autoBackupWarning,
      newlyAppliedEventCount: 0,
      duplicateSkippedCount: 0,
      conflicts: [],
      concurrentWriteRetries,
      message: '多裝置同時寫入次數過多，已保護本機未同步資料並中止寫入，請稍後再試。',
    };
  } catch (err) {
    return {
      ok: false,
      action: 'offline_retry_scheduled',
      revision: 0,
      autoBackupCreated,
      autoBackupStorage,
      autoBackupWarning,
      newlyAppliedEventCount: 0,
      duplicateSkippedCount: 0,
      conflicts: [],
      concurrentWriteRetries,
      message: `連線中斷（${err instanceof Error ? err.message : '網路錯誤'}），已保留本機未同步事件並排入恢復連線自動重試。`,
    };
  }
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null) return '未連線';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
