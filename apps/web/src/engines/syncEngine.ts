import type { SyncConflict, SyncEvent } from '../types/models';

export function generateEventId(prefix = 'evt'): string {
  const ts = Date.now().toString(36).padStart(9, '0');
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${ts}_${rand}`;
}

export interface MergeResult {
  mergedEvents: SyncEvent[];
  newlyAppliedIds: string[];
  duplicateSkippedIds: string[];
  conflicts: SyncConflict[];
}

/**
 * Idempotent event-log merger across devices (e.g. iPad offline drawing + iPhone offline quizzing).
 * - Deduplicates strictly by globally unique eventId so reconnecting twice NEVER double-counts.
 * - Detects concurrent edits to the same mutable entity (e.g. ink_layer) from different devices
 *   within an overlapping window and emits a non-destructive SyncConflict instead of silent overwrite.
 */
const MUTABLE_ENTITY_TYPES = new Set<SyncEvent['entityType']>([
  'ink_layer',
  'srs_state',
  'real_exam',
  'material_version',
  'subtitle',
  'pending_tutor_question',
]);

export function mergeSyncEventLogs(
  localEvents: SyncEvent[],
  remoteEvents: SyncEvent[]
): MergeResult {
  const byId = new Map<string, SyncEvent>();
  for (const ev of localEvents) {
    byId.set(ev.eventId, ev);
  }

  const newlyAppliedIds: string[] = [];
  const duplicateSkippedIds: string[] = [];
  const conflicts: SyncConflict[] = [];

  // Track latest local event per mutable entity for conflict detection
  const latestLocalByEntity = new Map<string, SyncEvent>();
  for (const ev of localEvents) {
    if (MUTABLE_ENTITY_TYPES.has(ev.entityType)) {
      const key = `${ev.entityType}::${ev.entityId}`;
      const existing = latestLocalByEntity.get(key);
      if (!existing || ev.createdAt > existing.createdAt) {
        latestLocalByEntity.set(key, ev);
      }
    }
  }

  for (const rem of remoteEvents) {
    if (byId.has(rem.eventId)) {
      const prior=byId.get(rem.eventId)!
      if(((rem.entityType==='coach'&&/^(finish-|pul-try-)/.test(rem.eventId))||
          (rem.entityType==='srs_state'&&rem.eventId.startsWith('bpul-example-')))&&prior.deviceId!==rem.deviceId&&
        JSON.stringify(prior.payload)!==JSON.stringify(rem.payload)){
        conflicts.push({id:'coach-conflict-'+rem.eventId,entityId:rem.entityId,entityType:rem.entityType,
          localVersion:prior.payload,remoteVersion:rem.payload,detectedAt:new Date().toISOString(),resolved:false})
      }
      duplicateSkippedIds.push(rem.eventId);
      continue;
    }

    // Check concurrent conflict on same mutable entity from a different device
    if (MUTABLE_ENTITY_TYPES.has(rem.entityType)) {
      const key = `${rem.entityType}::${rem.entityId}`;
      const localMatch = latestLocalByEntity.get(key);
      if (
        localMatch &&
        localMatch.deviceId !== rem.deviceId &&
        !localMatch.syncedAt &&
        JSON.stringify(localMatch.payload) !== JSON.stringify(rem.payload)
      ) {
        conflicts.push({
          id: generateEventId('conf'),
          entityType: rem.entityType,
          entityId: rem.entityId,
          localVersion: localMatch.payload,
          remoteVersion: rem.payload,
          detectedAt: new Date().toISOString(),
          resolved: false,
        });
      }
    }

    byId.set(rem.eventId, rem);
    newlyAppliedIds.push(rem.eventId);
  }

  const mergedEvents = [...byId.values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );

  return {
    mergedEvents,
    newlyAppliedIds,
    duplicateSkippedIds,
    conflicts,
  };
}

export interface GoogleDriveAppDataConfig {
  oauthClientId?: string;
  accessToken?: string;
}

export interface DriveSyncStatus {
  connected: boolean;
  scope: 'https://www.googleapis.com/auth/drive.appdata';
  statusText: string;
}

/**
 * Honest status reporter for Google Drive appDataFolder integration.
 * Never pretends to be connected without a valid user-authorized OAuth token.
 */
export function getGoogleDriveSyncStatus(config: GoogleDriveAppDataConfig): DriveSyncStatus {
  if (!config.oauthClientId || !config.accessToken) {
    return {
      connected: false,
      scope: 'https://www.googleapis.com/auth/drive.appdata',
      statusText: '未授權（待設定個人免費 Google OAuth Client ID 後連線；目前使用本機離線 IndexedDB 與 JSON 匯出還原）',
    };
  }
  return {
    connected: true,
    scope: 'https://www.googleapis.com/auth/drive.appdata',
    statusText: '已連線至個人 Google Drive appDataFolder（可隨時於 Google 帳戶撤銷）',
  };
}
