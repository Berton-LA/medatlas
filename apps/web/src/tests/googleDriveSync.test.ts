import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { MedAtlasDatabase } from '../db/medatlasDb';
import {
  ALLOWED_DRIVE_SCOPE,
  assertOnlyAppDataScope,
  hasRealUserData,
  syncWithGoogleDriveAppData,
  validateGrantedOAuthScope,
  type CloudSyncEnvelope,
} from '../engines/googleDriveSync';
import {
  computeBytesSha256,
  syncMaterialBlobsWithAppData,
} from '../engines/materialBlobSync';
import { computePerformanceReport } from '../engines/scoringEngine';
import {
  DEFAULT_SETTINGS,
  TEST_BOOKMARKS,
  TEST_EXAM_PAPERS,
  TEST_KNOWLEDGE_POINTS,
  TEST_MATERIALS,
  TEST_MATERIAL_VERSIONS,
  TEST_QUESTIONS,
  TEST_SRS_STATES,
  TEST_VIDEOS,
} from '../data/testFixtures';
import type {
  AttemptRecord,
  InkLayer,
  Material,
  MaterialVersion,
  PendingTutorQuestion,
  RealExamRecord,
  SrsState,
  SyncEvent,
  VideoAsset,
} from '../types/models';

/**
 * Full-fidelity in-memory mock of Google Drive v3 appDataFolder REST endpoints:
 * - JSON sync bundle (GET list, GET alt=media, POST multipart, PATCH media with OCC 412 support)
 * - Content-addressed Material Blobs (GET list, POST multipart base64, GET alt=media, optional corruption injection)
 * - Programmable 401 injection specifically on PATCH (empty or normal) & network/503 failure injection
 */
function createMockDriveServer() {
  let syncFile: {
    id: string;
    name: string;
    content: string;
    modifiedTime: string;
    revision: number;
  } | null = null;

  const blobs = new Map<string, { id: string; name: string; bytes: Uint8Array }>();
  let failPatchWith401 = false;
  let failPatchWithNetworkCount = 0;
  let force401All = false;
  let transient503Remaining = 0;
  let enforceOcc412 = false;
  let corruptBlobDownloadOnce = false;
  let onBeforePatchHook: (() => void) | null = null;
  let blobUploadCount = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;

    if (!headers.Authorization?.startsWith('Bearer ') || force401All) {
      return new Response('Unauthorized', { status: 401 });
    }
    if (transient503Remaining > 0) {
      transient503Remaining -= 1;
      return new Response('Service Unavailable', { status: 503 });
    }

    // 1. LIST files in appDataFolder
    if (method === 'GET' && url.includes('/drive/v3/files?')) {
      expect(url).toContain('spaces=appDataFolder');
      if (url.includes('medatlas_blob_')) {
        const files = [...blobs.values()].map((b) => ({
          id: b.id,
          name: b.name,
          size: String(b.bytes.byteLength),
        }));
        return new Response(JSON.stringify({ files }), { status: 200 });
      }
      const files = syncFile
        ? [
            {
              id: syncFile.id,
              name: syncFile.name,
              size: String(new TextEncoder().encode(syncFile.content).length),
              modifiedTime: syncFile.modifiedTime,
              headRevisionId: `rev_${syncFile.revision}`,
            },
          ]
        : [];
      return new Response(JSON.stringify({ files }), { status: 200 });
    }

    // 2. DOWNLOAD file media
    if (method === 'GET' && url.includes('alt=media')) {
      if (syncFile && url.includes(syncFile.id)) {
        return new Response(syncFile.content, { status: 200 });
      }
      for (const b of blobs.values()) {
        if (url.includes(b.id)) {
          let payloadBytes = b.bytes;
          if (corruptBlobDownloadOnce) {
            corruptBlobDownloadOnce = false;
            payloadBytes = new Uint8Array([0, 1, 2, 3, 255]); // Corrupted payload
          }
          const copy = new Uint8Array(payloadBytes.byteLength);
          copy.set(payloadBytes);
          return new Response(copy.buffer, { status: 200 });
        }
      }
      return new Response('Not Found', { status: 404 });
    }

    // 3. CREATE multipart file (sync bundle OR material blob)
    if (method === 'POST' && url.includes('uploadType=multipart')) {
      const bodyStr = String(init?.body ?? '');
      const parts = bodyStr.split('\r\n\r\n');
      const metaJson = JSON.parse(parts[1]?.split('\r\n--')[0] ?? '{}') as { name: string };
      const bodyPayload = parts[2]?.split('\r\n--')[0] ?? '';

      if (metaJson.name.startsWith('medatlas_blob_')) {
        blobUploadCount += 1;
        const rawStr = atob(bodyPayload.trim());
        const bytes = new Uint8Array(rawStr.length);
        for (let i = 0; i < rawStr.length; i++) bytes[i] = rawStr.charCodeAt(i);
        const id = `blob_${blobs.size + 1}`;
        blobs.set(metaJson.name, { id, name: metaJson.name, bytes });
        return new Response(
          JSON.stringify({ id, name: metaJson.name, size: String(bytes.byteLength) }),
          { status: 200 }
        );
      }

      const env = JSON.parse(bodyPayload) as CloudSyncEnvelope;
      syncFile = {
        id: 'drive_sync_file_001',
        name: metaJson.name,
        content: bodyPayload,
        modifiedTime: new Date().toISOString(),
        revision: env.revision,
      };
      return new Response(
        JSON.stringify({
          id: syncFile.id,
          name: syncFile.name,
          size: String(new TextEncoder().encode(syncFile.content).length),
          modifiedTime: syncFile.modifiedTime,
          headRevisionId: `rev_${syncFile.revision}`,
        }),
        { status: 200 }
      );
    }

    // 4. UPDATE sync bundle (PATCH)
    if (method === 'PATCH' && url.includes('uploadType=media')) {
      if (onBeforePatchHook) {
        const hook = onBeforePatchHook;
        onBeforePatchHook = null;
        hook();
      }
      if (failPatchWith401) {
        return new Response('Token Expired on PATCH', { status: 401 });
      }
      if (failPatchWithNetworkCount > 0) {
        failPatchWithNetworkCount -= 1;
        throw new Error('Simulated network drop during PATCH');
      }
      if (enforceOcc412 && syncFile) {
        const expectedRev = Number(headers['X-MedAtlas-Expected-Revision'] ?? -1);
        if (expectedRev !== syncFile.revision) {
          return new Response('Precondition Failed: concurrent revision mismatch', { status: 412 });
        }
      }

      const bodyStr = String(init?.body ?? '');
      const env = JSON.parse(bodyStr) as CloudSyncEnvelope;
      syncFile = {
        id: syncFile?.id ?? 'drive_sync_file_001',
        name: 'medatlas_v2_sync_bundle.json',
        content: bodyStr,
        modifiedTime: new Date(Date.now() + env.revision * 1000).toISOString(),
        revision: env.revision,
      };
      return new Response(
        JSON.stringify({
          id: syncFile.id,
          name: syncFile.name,
          size: String(new TextEncoder().encode(syncFile.content).length),
          modifiedTime: syncFile.modifiedTime,
          headRevisionId: `rev_${syncFile.revision}`,
        }),
        { status: 200 }
      );
    }

    return new Response('Unhandled mock route', { status: 400 });
  }) as typeof fetch;

  return {
    mockFetch,
    setFailPatchWith401: (v: boolean) => {
      failPatchWith401 = v;
    },
    setFailPatchWithNetworkCount: (n: number) => {
      failPatchWithNetworkCount = n;
    },
    setForce401All: (v: boolean) => {
      force401All = v;
    },
    setTransient503: (n: number) => {
      transient503Remaining = n;
    },
    setEnforceOcc412: (v: boolean) => {
      enforceOcc412 = v;
    },
    setCorruptBlobDownloadOnce: (v: boolean) => {
      corruptBlobDownloadOnce = v;
    },
    setOnBeforePatchHook: (fn: (() => void) | null) => {
      onBeforePatchHook = fn;
    },
    getBlobUploadCount: () => blobUploadCount,
    getStoredEnvelope: () => (syncFile ? (JSON.parse(syncFile.content) as CloudSyncEnvelope) : null),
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
      syncFile = {
        id: 'drive_empty_001',
        name: 'medatlas_v2_sync_bundle.json',
        content: JSON.stringify(emptyEnv),
        modifiedTime: '2026-12-10T00:00:00Z',
        revision: 1,
      };
    },
    injectConcurrentRemoteWrite: (extraEvent: SyncEvent) => {
      if (!syncFile) return;
      const cur = JSON.parse(syncFile.content) as CloudSyncEnvelope;
      cur.revision += 1;
      cur.events.push({ ...extraEvent, syncedAt: new Date().toISOString() });
      if (extraEvent.entityType === 'real_exam') {
        cur.snapshot.data.realExamRecords.push(extraEvent.payload as RealExamRecord);
      }
      syncFile.content = JSON.stringify(cur);
      syncFile.revision = cur.revision;
      syncFile.modifiedTime = new Date(Date.now() + 99_000).toISOString();
    },
  };
}

async function seedDemoFixtures(database: MedAtlasDatabase, deviceId: string) {
  await database.knowledgePoints.bulkPut(TEST_KNOWLEDGE_POINTS);
  await database.materials.bulkPut(TEST_MATERIALS);
  await database.materialVersions.bulkPut(TEST_MATERIAL_VERSIONS);
  await database.examPapers.bulkPut(TEST_EXAM_PAPERS);
  await database.questions.bulkPut(TEST_QUESTIONS);
  await database.videoAssets.bulkPut(TEST_VIDEOS);
  await database.videoBookmarks.bulkPut(TEST_BOOKMARKS);
  await database.srsStates.bulkPut(TEST_SRS_STATES);
  await database.settings.put({ ...DEFAULT_SETTINGS, deviceId });
}

describe('P0 Regression Suite — Google Drive appDataFolder Sync & Data Integrity', () => {
  it('Fix #7: validates ACTUAL granted OAuth scope (requires drive.appdata and rejects broader Drive scopes)', () => {
    expect(() => assertOnlyAppDataScope(ALLOWED_DRIVE_SCOPE)).not.toThrow();
    expect(() => assertOnlyAppDataScope('https://www.googleapis.com/auth/drive')).toThrow();

    expect(validateGrantedOAuthScope(ALLOWED_DRIVE_SCOPE).valid).toBe(true);
    expect(validateGrantedOAuthScope('').valid).toBe(false);
    expect(validateGrantedOAuthScope('openid email').valid).toBe(false);
    expect(
      validateGrantedOAuthScope(`${ALLOWED_DRIVE_SCOPE} https://www.googleapis.com/auth/drive`).valid
    ).toBe(false);
    expect(
      validateGrantedOAuthScope(
        `${ALLOWED_DRIVE_SCOPE} https://www.googleapis.com/auth/drive.readonly`
      ).valid
    ).toBe(false);
    expect(
      validateGrantedOAuthScope(`${ALLOWED_DRIVE_SCOPE} https://www.googleapis.com/auth/drive.file`)
        .valid
    ).toBe(false);
  });

  it('Regression 1: Empty cloud file PATCH returns 401 -> reports reauth_required and does NOT mark syncedAt', async () => {
    const server = createMockDriveServer();
    server.seedEmptyCloudFile();
    server.setFailPatchWith401(true);

    const dbLocal = new MedAtlasDatabase('Reg1_EmptyPatch401');
    await dbLocal.open();
    const realRec: RealExamRecord = {
      id: 'real_01',
      title: '大二下期中',
      examDate: '2026-12-14',
      subject: 'MUS',
      actualScore: 88,
      maxScore: 100,
    };
    await dbLocal.realExamRecords.put(realRec);
    await dbLocal.syncEvents.put({
      eventId: 'evt_reg1_01',
      deviceId: 'ipad_1',
      entityType: 'real_exam',
      entityId: realRec.id,
      op: 'upsert',
      payload: realRec,
      createdAt: '2026-12-14T10:00:00Z',
    });

    const res = await syncWithGoogleDriveAppData({
      accessToken: 'expired_on_patch',
      deviceId: 'ipad_1',
      isFirstSync: true,
      database: dbLocal,
      fetchImpl: server.mockFetch,
    });

    expect(res.ok).toBe(false);
    expect(res.action).toBe('reauth_required');
    const ev = await dbLocal.syncEvents.get('evt_reg1_01');
    expect(ev?.syncedAt).toBeUndefined(); // MUST remain unsynced!
    await dbLocal.delete();
  });

  it('Regression 2: Normal cloud file PATCH returns 401 -> reports reauth_required and leaves new local events unsynced', async () => {
    const server = createMockDriveServer();
    const dbLocal = new MedAtlasDatabase('Reg2_NormalPatch401');
    await dbLocal.open();

    // First sync succeeds cleanly
    const r1: RealExamRecord = {
      id: 'real_init',
      title: '第一次小考',
      examDate: '2026-12-01',
      subject: 'INT',
      actualScore: 80,
      maxScore: 100,
    };
    await dbLocal.realExamRecords.put(r1);
    await dbLocal.syncEvents.put({
      eventId: 'evt_reg2_init',
      deviceId: 'ipad_1',
      entityType: 'real_exam',
      entityId: r1.id,
      op: 'upsert',
      payload: r1,
      createdAt: '2026-12-01T10:00:00Z',
    });
    const ok1 = await syncWithGoogleDriveAppData({
      accessToken: 'tok_ok',
      deviceId: 'ipad_1',
      isFirstSync: true,
      database: dbLocal,
      fetchImpl: server.mockFetch,
    });
    expect(ok1.ok).toBe(true);

    // Add second local event, then PATCH fails with 401
    const r2: RealExamRecord = {
      id: 'real_second',
      title: '第二次小考',
      examDate: '2026-12-14',
      subject: 'MUS',
      actualScore: 92,
      maxScore: 100,
    };
    await dbLocal.realExamRecords.put(r2);
    await dbLocal.syncEvents.put({
      eventId: 'evt_reg2_second',
      deviceId: 'ipad_1',
      entityType: 'real_exam',
      entityId: r2.id,
      op: 'upsert',
      payload: r2,
      createdAt: '2026-12-14T10:00:00Z',
    });
    server.setFailPatchWith401(true);

    const fail2 = await syncWithGoogleDriveAppData({
      accessToken: 'tok_expired',
      deviceId: 'ipad_1',
      isFirstSync: false,
      database: dbLocal,
      fetchImpl: server.mockFetch,
    });
    expect(fail2.ok).toBe(false);
    expect(fail2.action).toBe('reauth_required');
    expect((await dbLocal.syncEvents.get('evt_reg2_second'))?.syncedAt).toBeUndefined();

    // After re-auth, next sync succeeds and uploads evt_reg2_second!
    server.setFailPatchWith401(false);
    const ok3 = await syncWithGoogleDriveAppData({
      accessToken: 'tok_refreshed',
      deviceId: 'ipad_1',
      isFirstSync: false,
      database: dbLocal,
      fetchImpl: server.mockFetch,
    });
    expect(ok3.ok).toBe(true);
    expect((await dbLocal.syncEvents.get('evt_reg2_second'))?.syncedAt).toBeTruthy();
    expect(server.getStoredEnvelope()?.events.some((e) => e.eventId === 'evt_reg2_second')).toBe(true);
    await dbLocal.delete();
  });

  it('Regression 3: Fresh device pre-seeded with TEST_* demo fixtures fully restores real cloud snapshot', async () => {
    const server = createMockDriveServer();
    const ipadDb = new MedAtlasDatabase('Reg3_iPadSource');
    const newIphoneDb = new MedAtlasDatabase('Reg3_FreshDemoIphone');
    await ipadDb.open();
    await newIphoneDb.open();

    // Device 1 has demo fixtures + REAL user learning records
    await seedDemoFixtures(ipadDb, 'ipad_source');
    const realInk: InkLayer = {
      id: 'mat_mus_hand_note08::ver_mus_08_v2::p1',
      materialId: 'mat_mus_hand_note08',
      versionId: 'ver_mus_08_v2',
      pageNum: 1,
      strokes: [
        {
          strokeId: 'stk_real_1',
          tool: 'pen',
          color: '#1e3a5f',
          widthNorm: 0.004,
          points: [
            { u: 0.1, v: 0.1, pressure: 0.6 },
            { u: 0.3, v: 0.3, pressure: 0.6 },
          ],
          createdAt: '2026-12-14T08:00:00Z',
        },
      ],
      occlusions: [],
      updatedAt: '2026-12-14T08:00:00Z',
    };
    await ipadDb.inkLayers.put(realInk);
    await ipadDb.syncEvents.put({
      eventId: 'evt_real_ink_1',
      deviceId: 'ipad_source',
      entityType: 'ink_layer',
      entityId: realInk.id,
      op: 'upsert',
      payload: realInk,
      createdAt: '2026-12-14T08:00:00Z',
    });

    const up = await syncWithGoogleDriveAppData({
      accessToken: 'tok_ipad',
      deviceId: 'ipad_source',
      isFirstSync: true,
      database: ipadDb,
      fetchImpl: server.mockFetch,
    });
    expect(up.ok).toBe(true);

    // Device 2 is brand-new and auto-seeded with TEST_* demo fixtures (no real user edits yet!)
    await seedDemoFixtures(newIphoneDb, 'brand_new_iphone');
    const snapCheck = await (await import('../db/medatlasDb')).exportDatabaseToJson(newIphoneDb);
    expect(hasRealUserData(snapCheck)).toBe(false);

    const hydrate = await syncWithGoogleDriveAppData({
      accessToken: 'tok_iphone',
      deviceId: 'brand_new_iphone',
      isFirstSync: true,
      database: newIphoneDb,
      fetchImpl: server.mockFetch,
    });
    expect(hydrate.ok).toBe(true);
    expect(hydrate.action).toBe('hydrated_fresh_device_from_cloud');
    expect(await newIphoneDb.inkLayers.count()).toBe(1);
    expect((await newIphoneDb.settings.get('singleton'))?.deviceId).toBe('brand_new_iphone');

    await ipadDb.delete();
    await newIphoneDb.delete();
  });

  it('Regression 4 & 5: Syncs realExamRecords-only, srsStates-only, subtitles, migratedInkLayers, materialVersions, and pendingTutorQuestions', async () => {
    const server = createMockDriveServer();
    const devA = new MedAtlasDatabase('Reg45_DevA');
    const devB = new MedAtlasDatabase('Reg45_DevB');
    await devA.open();
    await devB.open();
    await seedDemoFixtures(devA, 'dev_a');
    await seedDemoFixtures(devB, 'dev_b');

    // Regression 4: Update ONLY realExamRecords on Dev A -> verify Dev B receives it
    const examRec: RealExamRecord = {
      id: 'real_exam_only_1',
      title: '肌骨期中實考',
      examDate: '2026-12-14',
      subject: 'MUS',
      actualScore: 91,
      maxScore: 100,
      actualRank: 12,
    };
    await devA.realExamRecords.put(examRec);
    await devA.syncEvents.put({
      eventId: 'evt_only_real_1',
      deviceId: 'dev_a',
      entityType: 'real_exam',
      entityId: examRec.id,
      op: 'upsert',
      payload: examRec,
      createdAt: '2026-12-14T11:00:00Z',
    });

    expect(
      (
        await syncWithGoogleDriveAppData({
          accessToken: 'tok',
          deviceId: 'dev_a',
          isFirstSync: true,
          database: devA,
          fetchImpl: server.mockFetch,
        })
      ).ok
    ).toBe(true);
    expect(
      (
        await syncWithGoogleDriveAppData({
          accessToken: 'tok',
          deviceId: 'dev_b',
          isFirstSync: true,
          database: devB,
          fetchImpl: server.mockFetch,
        })
      ).ok
    ).toBe(true);
    expect((await devB.realExamRecords.get('real_exam_only_1'))?.actualScore).toBe(91);

    // Regression 5: Update ONLY srsStates on Dev B -> verify Dev A receives it
    const updatedSrs: SrsState = {
      knowledgePointId: 'kp_mus_hand_abduction',
      stabilityDays: 14,
      difficulty: 4.2,
      reps: 4,
      lapses: 0,
      lastReviewedAt: '2026-12-14T11:10:00Z',
      dueAt: '2026-12-28T11:10:00Z',
      lastRecallPassed: true,
      delayedCorrectCount: 3,
      resolvedHighConfidenceMisconceptions: 1,
    };
    await devB.srsStates.put(updatedSrs);
    await devB.syncEvents.put({
      eventId: 'evt_only_srs_1',
      deviceId: 'dev_b',
      entityType: 'srs_state',
      entityId: updatedSrs.knowledgePointId,
      op: 'upsert',
      payload: updatedSrs,
      createdAt: '2026-12-14T11:10:00Z',
    });

    // Also test subtitles, migratedInkLayers, materialVersions, and pendingTutorQuestions
    const subVideo: VideoAsset = {
      ...TEST_VIDEOS[0],
      captionStatus: 'verified_by_user',
      segments: [
        {
          id: 's1',
          startSec: 3610,
          endSec: 3620,
          textOriginal: 'Dorsal interossei DAB',
          source: 'manual_vtt_srt',
          needsReview: false,
        },
      ],
    };
    const migInk: InkLayer = {
      id: 'mat_mus_hand_note08::ver_mus_08_v2::p2',
      materialId: 'mat_mus_hand_note08',
      versionId: 'ver_mus_08_v2',
      pageNum: 2,
      strokes: [],
      occlusions: [],
      migratedFromVersionId: 'ver_mus_08_v1',
      updatedAt: '2026-12-14T11:11:00Z',
    };
    const ptq: PendingTutorQuestion = {
      id: 'ptq_sync_1',
      selectedText: 'Ulnar paradox',
      action: 'clinical_app',
      createdAt: '2026-12-14T11:12:00Z',
      status: 'pending_local_ai',
    };
    await devB.videoAssets.put(subVideo);
    await devB.inkLayers.put(migInk);
    await devB.pendingTutorQuestions.put(ptq);
    await devB.syncEvents.bulkPut([
      {
        eventId: 'evt_sub_1',
        deviceId: 'dev_b',
        entityType: 'subtitle',
        entityId: subVideo.id,
        op: 'upsert',
        payload: subVideo,
        createdAt: '2026-12-14T11:11:00Z',
      },
      {
        eventId: 'evt_mig_1',
        deviceId: 'dev_b',
        entityType: 'ink_layer',
        entityId: migInk.id,
        op: 'upsert',
        payload: migInk,
        createdAt: '2026-12-14T11:11:30Z',
      },
      {
        eventId: 'evt_ptq_1',
        deviceId: 'dev_b',
        entityType: 'pending_tutor_question',
        entityId: ptq.id,
        op: 'upsert',
        payload: ptq,
        createdAt: '2026-12-14T11:12:00Z',
      },
    ]);

    expect(
      (
        await syncWithGoogleDriveAppData({
          accessToken: 'tok',
          deviceId: 'dev_b',
          isFirstSync: false,
          database: devB,
          fetchImpl: server.mockFetch,
        })
      ).ok
    ).toBe(true);
    expect(
      (
        await syncWithGoogleDriveAppData({
          accessToken: 'tok',
          deviceId: 'dev_a',
          isFirstSync: false,
          database: devA,
          fetchImpl: server.mockFetch,
        })
      ).ok
    ).toBe(true);

    expect((await devA.srsStates.get('kp_mus_hand_abduction'))?.stabilityDays).toBe(14);
    expect((await devA.videoAssets.get(subVideo.id))?.segments).toHaveLength(1);
    expect((await devA.inkLayers.get(migInk.id))?.migratedFromVersionId).toBe('ver_mus_08_v1');
    expect((await devA.pendingTutorQuestions.get('ptq_sync_1'))?.selectedText).toBe('Ulnar paradox');

    await devA.delete();
    await devB.delete();
  });

  it('Regression 6: Cross-device PDF blob transfer, SHA-256 dedupe, integrity rejection on corruption, and restricted material exclusion', async () => {
    const server = createMockDriveServer();
    const winDb = new MedAtlasDatabase('Reg6_WinBlob');
    const ipadDb = new MedAtlasDatabase('Reg6_iPadBlob');
    await winDb.open();
    await ipadDb.open();

    const pdfBytes = new TextEncoder().encode('%PDF-1.7 MedAtlas Cross-Device Sync Test Content');
    const pdfSha = await computeBytesSha256(pdfBytes);

    const eligibleMat: Material = {
      id: 'mat_user_pdf_1',
      title: '自製整理筆記',
      subject: 'MUS',
      courseId: 'mus',
      sourceType: 'local',
      syncStatus: 'pending_sync',
      accessPolicy: 'downloadable',
      currentVersionId: 'ver_user_1',
      isTestFixture: false,
      updatedAt: '2026-12-14T12:00:00Z',
    };
    const eligibleVer: MaterialVersion = {
      versionId: 'ver_user_1',
      materialId: eligibleMat.id,
      versionNum: 1,
      sha256: pdfSha,
      fileName: 'MyNotes.pdf',
      pageCount: 1,
      pageFingerprints: [],
      discoveredAt: '2026-12-14T12:00:00Z',
      localBlob: new Blob([pdfBytes], { type: 'application/pdf' }),
      isTestFixture: false,
    };
    // Restricted material must NEVER be uploaded cross-device!
    const restrictedMat: Material = {
      ...eligibleMat,
      id: 'mat_restricted_1',
      accessPolicy: 'view_only',
      currentVersionId: 'ver_restricted_1',
    };
    const restrictedVer: MaterialVersion = {
      ...eligibleVer,
      versionId: 'ver_restricted_1',
      materialId: restrictedMat.id,
      localBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }),
    };

    await winDb.materials.bulkPut([eligibleMat, restrictedMat]);
    await winDb.materialVersions.bulkPut([eligibleVer, restrictedVer]);

    // Upload from Windows
    const up1 = await syncMaterialBlobsWithAppData({
      accessToken: 'tok',
      database: winDb,
      fetchImpl: server.mockFetch,
    });
    expect(up1.ok).toBe(true);
    expect(up1.uploadedCount).toBe(1);
    expect(up1.restrictedSkippedCount).toBe(1);
    expect(server.getBlobUploadCount()).toBe(1);

    // Second upload with same SHA-256 -> deduped, zero extra upload!
    const up2 = await syncMaterialBlobsWithAppData({
      accessToken: 'tok',
      database: winDb,
      fetchImpl: server.mockFetch,
    });
    expect(up2.dedupedSkippedCount).toBe(1);
    expect(server.getBlobUploadCount()).toBe(1);

    // iPad receives metadata without localBlob -> first test corruption rejection, then clean download!
    await ipadDb.materials.put(eligibleMat);
    const { localBlob: _strip, ...verMetaOnly } = eligibleVer;
    await ipadDb.materialVersions.put(verMetaOnly);

    server.setCorruptBlobDownloadOnce(true);
    const dlBad = await syncMaterialBlobsWithAppData({
      accessToken: 'tok',
      database: ipadDb,
      fetchImpl: server.mockFetch,
    });
    expect(dlBad.ok).toBe(false);
    expect(dlBad.integrityFailures).toHaveLength(1);
    expect((await ipadDb.materialVersions.get('ver_user_1'))?.localBlob).toBeUndefined();

    const dlGood = await syncMaterialBlobsWithAppData({
      accessToken: 'tok',
      database: ipadDb,
      fetchImpl: server.mockFetch,
    });
    expect(dlGood.ok).toBe(true);
    expect(dlGood.downloadedCount).toBe(1);
    const downloadedVer = await ipadDb.materialVersions.get('ver_user_1');
    expect(downloadedVer?.localBlob).toBeDefined();
    expect(downloadedVer?.syncedBlobHash).toBe(pdfSha);

    await winDb.delete();
    await ipadDb.delete();
  });

  it('Regression 7: Dual-device concurrent offline edits + HTTP 412 race protection never overwrites the earlier writer', async () => {
    const server = createMockDriveServer();
    server.setEnforceOcc412(true);

    const ipadDb = new MedAtlasDatabase('Reg7_iPadRace');
    await ipadDb.open();

    // Seed cloud v1
    const baseExam: RealExamRecord = {
      id: 'real_base',
      title: '期初',
      examDate: '2026-12-01',
      subject: 'INT',
      actualScore: 75,
      maxScore: 100,
    };
    await ipadDb.realExamRecords.put(baseExam);
    await ipadDb.syncEvents.put({
      eventId: 'evt_base',
      deviceId: 'ipad',
      entityType: 'real_exam',
      entityId: baseExam.id,
      op: 'upsert',
      payload: baseExam,
      createdAt: '2026-12-01T10:00:00Z',
    });
    await syncWithGoogleDriveAppData({
      accessToken: 'tok',
      deviceId: 'ipad',
      isFirstSync: true,
      database: ipadDb,
      fetchImpl: server.mockFetch,
    });

    // iPad prepares a new offline edit, while iPhone commits concurrently right before iPad's PATCH!
    const ipadExam: RealExamRecord = {
      id: 'real_ipad_offline',
      title: 'iPad 離線紀錄',
      examDate: '2026-12-14',
      subject: 'MUS',
      actualScore: 90,
      maxScore: 100,
    };
    await ipadDb.realExamRecords.put(ipadExam);
    await ipadDb.syncEvents.put({
      eventId: 'evt_ipad_offline',
      deviceId: 'ipad',
      entityType: 'real_exam',
      entityId: ipadExam.id,
      op: 'upsert',
      payload: ipadExam,
      createdAt: '2026-12-14T10:00:00Z',
    });

    const iphoneConcurrentExam: RealExamRecord = {
      id: 'real_iphone_concurrent',
      title: 'iPhone 同時寫入紀錄',
      examDate: '2026-12-14',
      subject: 'IMMUNO_MICRO',
      actualScore: 86,
      maxScore: 100,
    };
    server.setOnBeforePatchHook(() => {
      server.injectConcurrentRemoteWrite({
        eventId: 'evt_iphone_concurrent',
        deviceId: 'iphone',
        entityType: 'real_exam',
        entityId: iphoneConcurrentExam.id,
        op: 'upsert',
        payload: iphoneConcurrentExam,
        createdAt: '2026-12-14T10:00:05Z',
      });
    });

    const res = await syncWithGoogleDriveAppData({
      accessToken: 'tok',
      deviceId: 'ipad',
      isFirstSync: false,
      database: ipadDb,
      fetchImpl: server.mockFetch,
    });

    expect(res.ok).toBe(true);
    expect(res.concurrentWriteRetries).toBe(1); // Caught HTTP 412, re-read & re-merged!
    const cloudEvIds = server.getStoredEnvelope()!.events.map((e) => e.eventId);
    expect(cloudEvIds).toContain('evt_ipad_offline');
    expect(cloudEvIds).toContain('evt_iphone_concurrent'); // Neither writer lost!
    expect((await ipadDb.realExamRecords.get('real_iphone_concurrent'))?.actualScore).toBe(86);

    await ipadDb.delete();
  });

  it('Regression 8: Upload failure (network drop) keeps events unsynced and succeeds cleanly on next retry', async () => {
    const server = createMockDriveServer();
    server.seedEmptyCloudFile();
    server.setFailPatchWithNetworkCount(5); // Exhaust all internal retries

    const dbLocal = new MedAtlasDatabase('Reg8_RetryAfterFail');
    await dbLocal.open();
    const rec: RealExamRecord = {
      id: 'real_retry',
      title: '重試驗證',
      examDate: '2026-12-14',
      subject: 'MUS',
      actualScore: 84,
      maxScore: 100,
    };
    await dbLocal.realExamRecords.put(rec);
    await dbLocal.syncEvents.put({
      eventId: 'evt_retry_1',
      deviceId: 'ipad',
      entityType: 'real_exam',
      entityId: rec.id,
      op: 'upsert',
      payload: rec,
      createdAt: '2026-12-14T12:00:00Z',
    });

    const first = await syncWithGoogleDriveAppData({
      accessToken: 'tok',
      deviceId: 'ipad',
      isFirstSync: true,
      database: dbLocal,
      fetchImpl: server.mockFetch,
    });
    expect(first.ok).toBe(false);
    expect(first.action).toBe('offline_retry_scheduled');
    expect((await dbLocal.syncEvents.get('evt_retry_1'))?.syncedAt).toBeUndefined();

    // Network recovers -> retry sync pushes the preserved event!
    server.setFailPatchWithNetworkCount(0);
    const second = await syncWithGoogleDriveAppData({
      accessToken: 'tok',
      deviceId: 'ipad',
      isFirstSync: false,
      database: dbLocal,
      fetchImpl: server.mockFetch,
    });
    expect(second.ok).toBe(true);
    expect((await dbLocal.syncEvents.get('evt_retry_1'))?.syncedAt).toBeTruthy();
    expect(server.getStoredEnvelope()?.events.some((e) => e.eventId === 'evt_retry_1')).toBe(true);

    await dbLocal.delete();
  });

  it('Regression 9: Backup storage quota exceeded falls back to IndexedDB cleanly without crashing or losing data', async () => {
    const server = createMockDriveServer();
    const dbLocal = new MedAtlasDatabase('Reg9_QuotaFallback');
    await dbLocal.open();
    const rec: RealExamRecord = {
      id: 'real_quota',
      title: '空間不足測試',
      examDate: '2026-12-14',
      subject: 'INT',
      actualScore: 79,
      maxScore: 100,
    };
    await dbLocal.realExamRecords.put(rec);
    await dbLocal.syncEvents.put({
      eventId: 'evt_quota_1',
      deviceId: 'ipad',
      entityType: 'real_exam',
      entityId: rec.id,
      op: 'upsert',
      payload: rec,
      createdAt: '2026-12-14T12:00:00Z',
    });

    // Simulate browser localStorage QuotaExceededError
    const origLocalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: () => {},
      },
    });

    try {
      const res = await syncWithGoogleDriveAppData({
        accessToken: 'tok',
        deviceId: 'ipad',
        isFirstSync: true,
        database: dbLocal,
        fetchImpl: server.mockFetch,
      });
      expect(res.ok).toBe(true);
      expect(res.autoBackupCreated).toBe(true);
      expect(res.autoBackupStorage).toBe('indexedDB');
      expect(res.autoBackupWarning).toContain('IndexedDB');
      expect(await dbLocal.localBackups.get('pre_first_sync_latest')).toBeDefined();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origLocalStorage,
      });
      await dbLocal.delete();
    }
  });

  it('Regression 10: Repeated syncs NEVER double-count mock exam scores or unseen accuracy', async () => {
    const server = createMockDriveServer();
    const devA = new MedAtlasDatabase('Reg10_NoDoubleScore_A');
    const devB = new MedAtlasDatabase('Reg10_NoDoubleScore_B');
    await devA.open();
    await devB.open();
    await seedDemoFixtures(devA, 'dev_a');
    await seedDemoFixtures(devB, 'dev_b');

    const att: AttemptRecord = {
      id: 'att_score_unique_1',
      eventId: 'evt_score_unique_1',
      deviceId: 'dev_a',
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
      durationMs: 8000,
      questionVersion: 'v1',
      mode: 'mock_exam',
      createdAt: '2026-12-14T12:30:00Z',
    };
    await devA.attempts.put(att);
    await devA.syncEvents.put({
      eventId: att.eventId,
      deviceId: 'dev_a',
      entityType: 'attempt',
      entityId: att.id,
      op: 'upsert',
      payload: att,
      createdAt: att.createdAt,
    });

    // Sync A -> B -> A -> B repeatedly (3 full cycles)
    for (let i = 0; i < 3; i++) {
      await syncWithGoogleDriveAppData({
        accessToken: 'tok',
        deviceId: 'dev_a',
        isFirstSync: i === 0,
        database: devA,
        fetchImpl: server.mockFetch,
      });
      await syncWithGoogleDriveAppData({
        accessToken: 'tok',
        deviceId: 'dev_b',
        isFirstSync: i === 0,
        database: devB,
        fetchImpl: server.mockFetch,
      });
    }

    const attemptsB = await devB.attempts.toArray();
    expect(attemptsB).toHaveLength(1);
    const reportB = computePerformanceReport(attemptsB, TEST_QUESTIONS, TEST_KNOWLEDGE_POINTS);
    expect(reportB.mockRawScore).toBe(1.25);
    expect(reportB.mockMaxScore).toBe(1.25);
    expect(reportB.unseenFirstAttemptRate.display).toBe('100.0% (1/1)');

    await devA.delete();
    await devB.delete();
  });
});
