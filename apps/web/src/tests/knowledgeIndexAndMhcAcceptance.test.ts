import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { MedAtlasDatabase, type MaterialKnowledgeIndexRecord } from '../db/medatlasDb';
import {
  CORE_THREE_UNIT_GRAPHS,
  type DriveInventoryItem,
  type DriveInventoryReport,
} from '../engines/driveMaterialLibrary';
import {
  isKnowledgeIndexUpToDate,
  loadUnifiedDriveInventory,
  resolveDynamicUnitGraph,
  saveUnifiedDriveInventory,
  searchMaterialKnowledgeIndices,
  subscribeUnifiedDriveInventory,
} from '../engines/knowledgeIndexEngine';
import {
  probeOllamaConnection,
  shouldReprobeOllama,
  streamOllamaChat,
} from '../engines/aiTutorEngine';
import type { AuthChannelSnapshot } from '../engines/googleAuthManager';
import { TEST_KNOWLEDGE_POINTS } from '../data/testFixtures';

function makeAuthSnap(overrides: Partial<AuthChannelSnapshot> = {}): AuthChannelSnapshot {
  return {
    channel: 'materials_readonly',
    requiredScope: 'https://www.googleapis.com/auth/drive.readonly',
    grantedScope: '',
    state: 'not_authorized',
    hasValidToken: false,
    everAuthorized: false,
    expiresAtMs: null,
    lastPromptUsed: null,
    lastError: null,
    inFlight: false,
    ...overrides,
  };
}

function makeDriveItem(overrides: Partial<DriveInventoryItem>): DriveInventoryItem {
  return {
    id: 'file_default',
    name: 'sample.pdf',
    originalSourceName: 'sample.pdf',
    mimeType: 'application/pdf',
    formatKind: 'pdf',
    courseBucket: 'IMMUNO_MICRO',
    category: 'teacher_slides',
    credibilityTier: 'C',
    classification: 'campus_restricted',
    folderPath: '大二下/微免/上課簡報/免疫',
    canDownload: true,
    viewOnlyRestricted: false,
    isShortcut: false,
    shortcutResolutionStatus: 'not_shortcut',
    contentVerified: false,
    linkedKnowledgePointIds: [],
    sourceOrigin: 'google_drive_api',
    ...overrides,
  };
}

describe('Unified Drive Inventory, Dynamic 11-State Knowledge Index, MHC Verification & AI Tutor Fixes', () => {
  it('migrates legacy localStorage inventory into unified IndexedDB and notifies subscribers immediately', async () => {
    const testDb = new MedAtlasDatabase(`TestUnifiedInv_${Date.now()}`);
    const legacyReport: DriveInventoryReport = {
      scannedAt: '2026-12-14T10:00:00Z',
      rootFolderId: 'ROOT_MIG',
      rootFolderLabel: '考古共筆彙整',
      authMode: 'drive_readonly',
      totalItems: 1,
      shortcutCount: 0,
      resolvedShortcutCount: 0,
      duplicateShortcutCount: 0,
      brokenShortcutCount: 0,
      viewOnlyCount: 0,
      downloadedCount: 0,
      byCourse: { INT: 0, MUS: 0, IMMUNO_MICRO: 1, INF: 0, PUL: 0, YEAR3: 0, MOEX_GENERAL: 0, SCHEDULE_INFO: 0, UNCLASSIFIED: 0 },
      byCategory: {
        teacher_slides: 1, co_notes: 0, personal_notes: 0, giraffe_notes: 0, syllabus_grading: 0,
        notion_review: 0, study_guide: 0, schedule_exam_dates: 0, past_exams: 0, exam_solutions: 0,
        exam_appeals: 0, moex_prep: 0, lab_materials: 0, digital_slides: 0,
      },
      items: [makeDriveItem({ id: 'F_MIG_1', name: 'M123 微免免疫04 MHC and antigen presentation.pdf' })],
      pendingExternalFolderShortcuts: [],
      gapsAndWarnings: [],
    };

    const mockStorage = {
      getItem: (k: string) => (k === 'medatlas_drive_material_inventory_v2' ? JSON.stringify(legacyReport) : null),
    };

    const migrated = await loadUnifiedDriveInventory(testDb, mockStorage);
    expect(migrated?.totalItems).toBe(1);
    expect(migrated?.items[0].id).toBe('F_MIG_1');

    let receivedFromPubSub: DriveInventoryReport | null = null;
    const unsub = subscribeUnifiedDriveInventory((r) => {
      receivedFromPubSub = r;
    });
    const updatedReport: DriveInventoryReport = { ...legacyReport, scannedAt: '2026-12-14T12:00:00Z', totalItems: 2 };
    await saveUnifiedDriveInventory(updatedReport, testDb);
    expect((receivedFromPubSub as DriveInventoryReport | null)?.totalItems).toBe(2);
    unsub();
    testDb.close();
  });

  it('enforces ID consistency and zero hardcoded contentVerified=true in CORE_THREE_UNIT_GRAPHS', () => {
    const kpIds = new Set(TEST_KNOWLEDGE_POINTS.map((k) => k.id));
    for (const unit of CORE_THREE_UNIT_GRAPHS) {
      expect(kpIds.has(unit.knowledgePointId)).toBe(true);
      for (const node of unit.nodes) {
        expect(node.contentVerified).toBe(false);
        expect(node.targetMaterialId).toBeUndefined();
      }
    }
  });

  it('dynamically verifies MHC slides (p.28 TAP1/2, p.36 Ii/CD74/CLIP, p.37-38 HLA-DM) and M120 co-notes purely via real text index without hardcoded page numbers', () => {
    const mhcUnit = CORE_THREE_UNIT_GRAPHS.find((u) => u.unitId === 'unit_immuno_mhc')!;

    // State 1: Unauthorized -> teacher_slide must be 'unauthorized'
    const unauth = resolveDynamicUnitGraph({
      unit: mhcUnit,
      authSnapshot: makeAuthSnap({ state: 'not_authorized', hasValidToken: false, everAuthorized: false }),
      inventory: null,
      materials: [],
      versions: [],
      knowledgeIndices: [],
      manualOverrides: [],
      questions: [],
      attempts: [],
      srsStates: [],
      ankiCards: [],
    });
    expect(unauth.nodes.find((n) => n.stage === 'teacher_slide')?.status).toBe('unauthorized');

    // State 2: Authorized but not scanned -> 'authorized_pending_scan'
    const authPending = resolveDynamicUnitGraph({
      unit: mhcUnit,
      authSnapshot: makeAuthSnap({ state: 'token_valid', hasValidToken: true, everAuthorized: true }),
      inventory: null,
      materials: [],
      versions: [],
      knowledgeIndices: [],
      manualOverrides: [],
      questions: [],
      attempts: [],
      srsStates: [],
      ankiCards: [],
    });
    expect(authPending.nodes.find((n) => n.stage === 'teacher_slide')?.status).toBe('authorized_pending_scan');

    // State 3: Scanned Drive inventory with M123 slide + M120 co-note (not yet text-indexed) -> 'material_found'
    const slideItem = makeDriveItem({
      id: 'DRV_M123_IMMUNO04',
      name: 'M123 微免免疫04 MHC and antigen presentation.pdf',
      cohortYear: 'M123',
      category: 'teacher_slides',
      modifiedTime: '2026-03-01T00:00:00Z',
      version: '3',
    });
    const coNoteItem = makeDriveItem({
      id: 'DRV_M120_CONOTE04',
      name: 'M120 微免共筆04 BCR、TCR、抗原呈現.pdf',
      cohortYear: 'M120',
      category: 'co_notes',
      folderPath: '大二下/微免/共筆/免疫/M120',
      modifiedTime: '2026-03-02T00:00:00Z',
      version: '2',
    });
    const viewOnlyPersonal = makeDriveItem({
      id: 'DRV_VIEWONLY_NOTE',
      name: '免疫長頸鹿筆記.pdf',
      category: 'giraffe_notes',
      canDownload: false,
      viewOnlyRestricted: true,
    });

    const invReport: DriveInventoryReport = {
      scannedAt: '2026-12-14T15:00:00Z',
      rootFolderId: 'ROOT_IMM',
      rootFolderLabel: '大二下',
      authMode: 'drive_readonly',
      totalItems: 3,
      shortcutCount: 0,
      resolvedShortcutCount: 0,
      duplicateShortcutCount: 0,
      brokenShortcutCount: 0,
      viewOnlyCount: 1,
      downloadedCount: 0,
      byCourse: { INT: 0, MUS: 0, IMMUNO_MICRO: 3, INF: 0, PUL: 0, YEAR3: 0, MOEX_GENERAL: 0, SCHEDULE_INFO: 0, UNCLASSIFIED: 0 },
      byCategory: {
        teacher_slides: 1, co_notes: 1, personal_notes: 0, giraffe_notes: 1, syllabus_grading: 0,
        notion_review: 0, study_guide: 0, schedule_exam_dates: 0, past_exams: 0, exam_solutions: 0,
        exam_appeals: 0, moex_prep: 0, lab_materials: 0, digital_slides: 0,
      },
      items: [slideItem, coNoteItem, viewOnlyPersonal],
      pendingExternalFolderShortcuts: [],
      gapsAndWarnings: [],
    };

    const foundOnly = resolveDynamicUnitGraph({
      unit: mhcUnit,
      authSnapshot: makeAuthSnap({ state: 'token_valid', hasValidToken: true, everAuthorized: true }),
      inventory: invReport,
      materials: [],
      versions: [],
      knowledgeIndices: [],
      manualOverrides: [],
      questions: [],
      attempts: [],
      srsStates: [],
      ankiCards: [],
    });
    expect(foundOnly.nodes.find((n) => n.stage === 'teacher_slide')?.status).toBe('material_found');
    expect(foundOnly.nodes.find((n) => n.stage === 'co_note')?.status).toBe('material_found');
    expect(foundOnly.nodes.find((n) => n.stage === 'personal_note')?.status).toBe('view_only');
    expect(foundOnly.nodes.find((n) => n.stage === 'school_past_exam')?.status).toBe('not_found');

    // State 4: Real per-page PDF.js text index populated -> dynamically discovers p.28, p.36, p.37, p.38!
    const now = new Date().toISOString();
    const slideIndex: MaterialKnowledgeIndexRecord = {
      fileId: 'DRV_M123_IMMUNO04',
      materialId: 'mat_gdrive_DRV_M123_IMMUNO04',
      name: slideItem.name,
      folderPath: slideItem.folderPath,
      courseBucket: 'IMMUNO_MICRO',
      cohortYear: 'M123',
      category: 'teacher_slides',
      modifiedTime: slideItem.modifiedTime,
      version: slideItem.version,
      pageCount: 40,
      pageTextIndex: {
        28: {
          pageNum: 28,
          text: 'Endogenous peptides are transported into ER via TAP1/2 heterodimer for MHC Class I loading.',
          source: 'pdfjs_text',
          charCount: 91,
          extractedAt: now,
        },
        36: {
          pageNum: 36,
          text: 'Invariant chain (Ii / CD74) blocks MHC Class II groove in ER; proteolysis leaves CLIP fragment.',
          source: 'pdfjs_text',
          charCount: 95,
          extractedAt: now,
        },
        37: {
          pageNum: 37,
          text: 'HLA-DM catalyzes release of CLIP in acidified MIIC endosome.',
          source: 'pdfjs_text',
          charCount: 60,
          extractedAt: now,
        },
        38: {
          pageNum: 38,
          text: 'HLA-DM stabilizes empty MHC Class II until high-affinity exogenous peptide binds.',
          source: 'pdfjs_text',
          charCount: 81,
          extractedAt: now,
        },
      },
      ocrPageNums: [],
      indexedAt: now,
      status: 'indexed',
    };

    const coNoteIndex: MaterialKnowledgeIndexRecord = {
      fileId: 'DRV_M120_CONOTE04',
      materialId: 'mat_gdrive_DRV_M120_CONOTE04',
      name: coNoteItem.name,
      folderPath: coNoteItem.folderPath,
      courseBucket: 'IMMUNO_MICRO',
      cohortYear: 'M120',
      category: 'co_notes',
      modifiedTime: coNoteItem.modifiedTime,
      version: coNoteItem.version,
      pageCount: 24,
      pageTextIndex: {
        12: {
          pageNum: 12,
          text: 'BCR 與 TCR 辨識差異與抗原呈現：MHC Class II 透過 HLA-DM 移除 CLIP。',
          source: 'pdfjs_text',
          charCount: 42,
          extractedAt: now,
        },
      },
      ocrPageNums: [],
      indexedAt: now,
      status: 'indexed',
    };

    // Unchanged check skips re-indexing
    expect(isKnowledgeIndexUpToDate(slideIndex, slideItem)).toBe(true);
    expect(isKnowledgeIndexUpToDate(slideIndex, { ...slideItem, version: '4' })).toBe(false);

    // Dynamic full-text search locates exact real pages without any hardcoding
    const tapHits = searchMaterialKnowledgeIndices({ indices: [slideIndex, coNoteIndex], query: 'TAP1/2' });
    expect(tapHits[0].pageNum).toBe(28);
    const clipHits = searchMaterialKnowledgeIndices({ indices: [slideIndex, coNoteIndex], query: 'Ii CD74 CLIP' });
    expect(clipHits[0].pageNum).toBe(36);
    const hlaDmHits = searchMaterialKnowledgeIndices({ indices: [slideIndex, coNoteIndex], query: 'HLA-DM' });
    expect(hlaDmHits.map((h) => h.pageNum)).toContain(37);
    expect(hlaDmHits.map((h) => h.pageNum)).toContain(38);

    // Dynamic unit graph promotes both teacher_slide and co_note to 'verified_evidence'
    const verified = resolveDynamicUnitGraph({
      unit: mhcUnit,
      authSnapshot: makeAuthSnap({ state: 'token_valid', hasValidToken: true, everAuthorized: true }),
      inventory: invReport,
      materials: [],
      versions: [],
      knowledgeIndices: [slideIndex, coNoteIndex],
      manualOverrides: [],
      questions: [],
      attempts: [],
      srsStates: [],
      ankiCards: [],
    });
    const slideNode = verified.nodes.find((n) => n.stage === 'teacher_slide')!;
    const coNoteNode = verified.nodes.find((n) => n.stage === 'co_note')!;
    expect(slideNode.status).toBe('verified_evidence');
    expect(slideNode.evidenceHits.map((h) => h.pageNum).sort((a, b) => a - b)).toEqual([28, 36, 37, 38]);
    expect(coNoteNode.status).toBe('verified_evidence');
    expect(coNoteNode.bestPageNum).toBe(12);

    // A lecture is not an exam, regardless of how many concepts match.
    const local = {id:slideIndex.materialId,subject:mhcUnit.course,title:'MHC 免疫04 抗原呈現',sourceType:'local_upload'}
    const candidate = resolveDynamicUnitGraph({
      unit:mhcUnit,authSnapshot:makeAuthSnap(),inventory:null,
      materials:[local as import('../types/models').Material],versions:[],
      knowledgeIndices:[slideIndex],manualOverrides:[],questions:[],
      attempts:[],srsStates:[],ankiCards:[]
    })
    expect(candidate.nodes.filter(n=>n.evidenceHits.length).map(n=>n.stage)).toEqual(['teacher_slide'])
    expect(candidate.nodes.filter(n=>n.stage.endsWith('_exam')).every(n=>!n.targetQuestionId&&!n.selectedMaterialId)).toBe(true)
    expect(candidate.verifiedNodeCount).toBe(1)
    const inspect = (item: DriveInventoryItem) => resolveDynamicUnitGraph({
      unit:mhcUnit,authSnapshot:makeAuthSnap(),inventory:{...invReport,items:[item]},
      materials:[],versions:[],knowledgeIndices:[slideIndex],manualOverrides:[],
      questions:[],attempts:[],srsStates:[],ankiCards:[]
    }).nodes.find(n=>n.stage==='teacher_slide')!
    expect(inspect({...slideItem,courseBucket:'MUS'}).selectedDriveItem).toBeUndefined()
    expect(inspect({...slideItem,version:'4'}).evidenceHits).toEqual([])
    expect(inspect({...slideItem,folderPath:'',name:'unrelated.pdf'}).selectedDriveItem).toBeUndefined()
  });

  it('detects qwen3:4b thinking capability, streams thinking + content separately, and expires failed probe cache after 10s', async () => {
    const encoder = new TextEncoder();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'qwen3:4b', size: 2_500_000_000, details: { parameter_size: '4B', families: ['qwen3'] } }],
          }),
          { status: 200 }
        );
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`${JSON.stringify({ message: { thinking: '先比對第 28 頁 TAP1/2...' }, done: false })}\n`));
          controller.enqueue(encoder.encode(`${JSON.stringify({ message: { content: 'TAP1/2 負責將內源胜肽送入內質網 [p.28]。' }, done: true, eval_count: 20, eval_duration: 1_000_000_000 })}\n`));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    };

    const probe = await probeOllamaConnection('http://127.0.0.1:11434', 4000, mockFetch);
    expect(probe.connected).toBe(true);
    expect(probe.models[0].supportsThinking).toBe(true);

    // Failed cache expires after 10s so Windows wake-up reconnects automatically
    const failedProbe = {
      connected: false,
      baseUrl: 'http://127.0.0.1:11434',
      models: [],
      error: 'offline',
      checkedAt: new Date(100_000).toISOString(),
    };
    expect(shouldReprobeOllama(failedProbe, { nowMs: 105_000 })).toBe(false);
    expect(shouldReprobeOllama(failedProbe, { nowMs: 111_000 })).toBe(true);

    let thinkingBuf = '';
    const res = await streamOllamaChat({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
      messages: [{ role: 'user', content: 'Explain TAP1/2' }],
      onThinkingToken: (_d, acc) => {
        thinkingBuf = acc;
      },
      fetchImpl: mockFetch,
    });
    expect(thinkingBuf).toContain('TAP1/2');
    expect(res.text).toBe('TAP1/2 負責將內源胜肽送入內質網 [p.28]。');
  });
});
