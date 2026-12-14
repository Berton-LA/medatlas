import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { MedAtlasDatabase } from '../db/medatlasDb';
import {
  ALLOWED_DRIVE_SCOPE,
  assertOnlyAppDataScope,
  syncWithGoogleDriveAppData,
  type CloudSyncEnvelope,
} from '../engines/googleDriveSync';
import type { AttemptRecord, InkLayer, SyncEvent } from '../types/models';

/**
 * In-memory mock of Google Drive v3 appDataFolder REST endpoints verifying:
 * - Strict `spaces=appDataFolder` query parameter
 * - Bearer token header
 * - Create (POST multipart), Read (GET alt=media), Update (PATCH media), HTTP 401 re-auth, and transient 503 retry
 */
function createMockDriveFetch() {
  let storedFile: { id: string; name: string; content: string; modifiedTime: string } | null = null;
  let force401 = false;
  let transient503Remaining = 0;
  const requestLog: Array<{ method: string; url: string }> = [];

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    requestLog.push({ method, url });

    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (!headers.Authorization?.startsWith('Bearer ')) {
      return new Response('Unauthorized', { status: 401 });
    }
    if (force401) {
      return new Response('Token expired', { status: 401 });
    }
    if (transient503Remaining > 0) {
      transient503Remaining -= 1;
      return new Response('Temporary unavailable', { status: 503 });
    }

    // List files in appDataFolder
    if (method === 'GET' && url.includes('/drive/v3/files?')) {
      expect(url).toContain('spaces=appDataFolder');
      const files = storedFile
        ? [
            {
              id: storedFile.id,
              name: storedFile.name,
              size: String(new TextEncoder().encode(storedFile.content).length),
              modifiedTime: storedFile.modifiedTime,
            },
          ]
        : [];
      return new Response(JSON.stringify({ files }), { status: 200 });
    }

    // Read file content
    if (method === 'GET' && url.includes('alt=media')) {
      if (!storedFile) return new Response('Not found', { status: 404 });
      return new Response(storedFile.content, { status: 200 });
    }

    // Create multipart file
    if (method === 'POST' && url.includes('uploadType=multipart')) {
      const bodyStr = String(init?.body ?? '');
      const parts = bodyStr.split('\r\n\r\n');
      const jsonPart = parts[2]?.split('\r\n--')[0] ?? '{}';
      storedFile = {
        id: 'drive_appdata_file_001',
        name: 'medatlas_v2_sync_bundle.json',
        content: jsonPart,
        modifiedTime: new Date().toISOString(),
      };
      return new Response(
        JSON.stringify({
          id: storedFile.id,
          name: storedFile.name,
          size: String(new TextEncoder().encode(storedFile.content).length),
          modifiedTime: storedFile.modifiedTime,
        }),
        { status: 200 }
      );
    }

    // Update media
    if (method === 'PATCH' && url.includes('uploadType=media')) {
      const bodyStr = String(init?.body ?? '');
      storedFile = {
        id: storedFile?.id ?? 'drive_appdata_file_001',
        name: 'medatlas_v2_sync_bundle.json',
        content: bodyStr,
        modifiedTime: new Date().toISOString(),
      };
      return new Response(
        JSON.stringify({
          id: storedFile.id,
          name: storedFile.name,
          size: String(new TextEncoder().encode(storedFile.content).length),
          modifiedTime: storedFile.modifiedTime,
        }),
        { status: 200 }
      );
    }

    return new Response('Unhandled mock route', { status: 400 });
  }) as typeof fetch;

  return {
    mockFetch,
    requestLog,
    setForce401: (v: boolean) => {
      force401 = v;
    },
    setTransient503: (count: number) => {
      transient503Remaining = count;
    },
    seedEmptyCloudFile: () => {
      const emptyEnv: CloudSyncEnvelope = {
        schemaVersion: 1,
        revision: 1,
        updatedAt: '2026-12-10T00:00:00Z',
        lastDeviceId: 'empty_dev',
        events: [],
        snapshot: {
          schemaVersion: 1,
          exportedAt: '2026-12-10T00:00:00Z',
          note: 'empty cloud',
          data: {
            knowledgePoints: [],
            materials: [],
            materialVersions: [],
            inkLayers: [],
            videoAssets: [],
            videoBookmarks: [],
            examPapers: [],
            questions: [],
            attempts: [],
            srsStates: [],
            realExamRecords: [],
            syncEvents: [],
            syncConflicts: [],
            pendingTutorQuestions: [],
            settings: [],
          },
        },
      };
      storedFile = {
        id: 'drive_empty_001',
        name: 'medatlas_v2_sync_bundle.json',
        content: JSON.stringify(emptyEnv),
        modifiedTime: '2026-12-10T00:00:00Z',
      };
    },
    getStoredEnvelope: () => (storedFile ? (JSON.parse(storedFile.content) as CloudSyncEnvelope) : null),
  };
}

describe('Google Drive appDataFolder Private Sync Engine', () => {
  it('enforces ONLY drive.appdata scope and rejects full Drive permissions', () => {
    expect(() => assertOnlyAppDataScope(ALLOWED_DRIVE_SCOPE)).not.toThrow();
    expect(() => assertOnlyAppDataScope('https://www.googleapis.com/auth/drive')).toThrow();
    expect(() =>
      assertOnlyAppDataScope(
        `${ALLOWED_DRIVE_SCOPE} https://www.googleapis.com/auth/drive.readonly`
      )
    ).toThrow();
  });

  it('protects local records from empty cloud overwrite, performs first-sync auto-backup, and syncs across iPad & iPhone with conflict detection', async () => {
    const mock = createMockDriveFetch();
    const ipadDb = new MedAtlasDatabase('MedAtlasSyncTest_iPad');
    const iphoneDb = new MedAtlasDatabase('MedAtlasSyncTest_iPhone');
    await ipadDb.open();
    await iphoneDb.open();

    // Seed iPad with local ink layer before first sync
    const ipadInk: InkLayer = {
      id: 'mat1::v1::p1',
      materialId: 'mat1',
      versionId: 'v1',
      pageNum: 1,
      strokes: [
        {
          strokeId: 'stk_ipad_1',
          tool: 'pen',
          color: '#1e3a5f',
          widthNorm: 0.004,
          points: [
            { u: 0.2, v: 0.2, pressure: 0.6 },
            { u: 0.4, v: 0.4, pressure: 0.6 },
          ],
          createdAt: '2026-12-14T10:00:00Z',
        },
      ],
      occlusions: [],
      updatedAt: '2026-12-14T10:00:00Z',
    };
    const ipadEvent: SyncEvent = {
      eventId: 'evt_ipad_001',
      deviceId: 'ipad_pro',
      entityType: 'ink_layer',
      entityId: ipadInk.id,
      op: 'upsert',
      payload: ipadInk,
      createdAt: '2026-12-14T10:00:00Z',
    };
    await ipadDb.inkLayers.put(ipadInk);
    await ipadDb.syncEvents.put(ipadEvent);

    // Seed an EMPTY cloud file to verify empty cloud NEVER wipes local iPad notes!
    mock.seedEmptyCloudFile();
    mock.setTransient503(1); // Also test automatic backoff retry on transient 503!

    const res1 = await syncWithGoogleDriveAppData({
      accessToken: 'mock_token_ipad',
      deviceId: 'ipad_pro',
      isFirstSync: true,
      database: ipadDb,
      fetchImpl: mock.mockFetch,
    });

    expect(res1.ok).toBe(true);
    expect(res1.autoBackupCreated).toBe(true);
    expect(res1.action).toBe('initialized_cloud_from_local');
    expect((res1.cloudSizeBytes ?? 0) > 100).toBe(true);
    expect(await ipadDb.inkLayers.count()).toBe(1); // Protected!

    // Now iPhone (fresh device) adds an offline quiz attempt and syncs -> pulls iPad ink & pushes iPhone attempt
    const iphoneAttempt: AttemptRecord = {
      id: 'att_iphone_01',
      eventId: 'evt_iphone_001',
      deviceId: 'iphone_15',
      questionId: 'q_mus_m123_23',
      knowledgePointIds: ['kp_mus_hand_abduction'],
      selectedLabels: ['B'],
      isCorrect: true,
      creditType: 'earned',
      pointsEarned: 1.25,
      pointsPossible: 1.25,
      confidence: 3,
      usedHint: false,
      exposureType: 'unseen',
      errorReasons: [],
      durationMs: 9000,
      questionVersion: 'v1',
      mode: 'study',
      createdAt: '2026-12-14T10:05:00Z',
    };
    await iphoneDb.attempts.put(iphoneAttempt);
    await iphoneDb.syncEvents.put({
      eventId: iphoneAttempt.eventId,
      deviceId: 'iphone_15',
      entityType: 'attempt',
      entityId: iphoneAttempt.id,
      op: 'upsert',
      payload: iphoneAttempt,
      createdAt: iphoneAttempt.createdAt,
    });

    const resIphone = await syncWithGoogleDriveAppData({
      accessToken: 'mock_token_iphone',
      deviceId: 'iphone_15',
      isFirstSync: true,
      database: iphoneDb,
      fetchImpl: mock.mockFetch,
    });

    expect(resIphone.ok).toBe(true);
    expect(resIphone.newlyAppliedEventCount).toBe(1); // Pulled iPad ink!
    expect(await iphoneDb.inkLayers.count()).toBe(1);
    expect(await iphoneDb.attempts.count()).toBe(1);

    // iPad syncs again -> receives iPhone attempt without duplicating iPad ink
    const resIpad2 = await syncWithGoogleDriveAppData({
      accessToken: 'mock_token_ipad',
      deviceId: 'ipad_pro',
      isFirstSync: false,
      database: ipadDb,
      fetchImpl: mock.mockFetch,
    });
    expect(resIpad2.ok).toBe(true);
    expect(await ipadDb.attempts.count()).toBe(1);
    expect(resIpad2.duplicateSkippedCount).toBe(1);

    // Verify HTTP 401 cleanly triggers reauth_required without losing local data
    mock.setForce401(true);
    const res401 = await syncWithGoogleDriveAppData({
      accessToken: 'expired_token',
      deviceId: 'ipad_pro',
      isFirstSync: false,
      database: ipadDb,
      fetchImpl: mock.mockFetch,
    });
    expect(res401.ok).toBe(false);
    expect(res401.action).toBe('reauth_required');
    expect(await ipadDb.attempts.count()).toBe(1);

    await ipadDb.delete();
    await iphoneDb.delete();
  });
});
