import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import {
  MedAtlasDatabase,
  exportDatabaseToJson,
  restoreDatabaseFromJson,
} from '../db/medatlasDb';
import type { LabExtendedSpotterPoint, LabSlideSpecimen, OspeSubQuestion } from '../types/labModels';
import { allowedSub, matchesTopic } from '../engines/ospeScope';
import { importTopicIndex, parseTopicIndex } from '../engines/topicIndex';
import {
  GRANTS_OFFICIAL_PORTAL_URL,
  buildBaselineGrantsCatalog,
  buildGrantsVideoAiTutorPrompt,
  importGrantsVideoEntries,
  resolveCrossMaterialStructureBundle,
} from '../engines/grantsVideoEngine';
import { buildPdfCompletenessReport } from '../engines/pdfCompletenessEngine';
import { loadOrSeedLabCourseConfigs } from '../engines/labAtlasEngine';

function makeSpecimen(overrides: Partial<LabSlideSpecimen> = {}): LabSlideSpecimen {
  return {
    id: 'spec_s7_1',
    courseId: 'histology',
    yearOrCohort: 'SYNTH',
    unitName: '未分類／待核對',
    sourceType: 'local_upload',
    sourceMaterialTitle: 'synth_page_01.webp',
    sha256: 'a'.repeat(64),
    originImageGroupId: 'grp_s7_1',
    opticalMagnification: '10×',
    organ: 'Heart',
    tissueType: 'Cardiac muscle',
    nameZh: '心肌切片',
    nameEn: 'Cardiac muscle',
    acceptedSynonyms: ['Myocardium'],
    stainMethod: 'H&E',
    keyStructures: ['Intercalated disc'],
    teacherNotes: '',
    personalNotes: '',
    highYieldExamSpots: '',
    differentialPoints: '',
    credibilityTier: 'C',
    verificationStatus: 'unverified_gallery_only',
    hasEmbeddedAnswerText: false,
    answerMaskConfirmed: true,
    annotations: [],
    imageBlob: new Blob(['synth-img'], { type: 'image/webp' }),
    mimeType: 'image/webp',
    createdAt: '2026-12-15T00:00:00Z',
    updatedAt: '2026-12-15T00:00:00Z',
    ...overrides,
  };
}

describe('Stage 7 Scenarios A–E — 心臟／消化道複選、同圖跨單元隔離與未核對攔截', () => {
  const heartSub: OspeSubQuestion = {
    id: 'sq_heart',
    topic: '心臟',
    promptZh: '辨認構造',
    locationSpots: [{ id: 'p1', u: 0.2, v: 0.3 }],
    acceptedAnswers: ['心肌', 'Myocardium'],
    explanation: '',
    verifiedByUser: true,
  };
  const giSub: OspeSubQuestion = {
    id: 'sq_gi',
    topic: '消化道',
    promptZh: '辨認構造',
    locationSpots: [{ id: 'p2', u: 0.7, v: 0.6 }],
    acceptedAnswers: ['胃腺', 'Gastric gland'],
    explanation: '',
    verifiedByUser: true,
  };
  const lungSub: OspeSubQuestion = {
    id: 'sq_lung',
    topic: '呼吸系統',
    promptZh: '辨認構造',
    locationSpots: [{ id: 'p3', u: 0.5, v: 0.5 }],
    acceptedAnswers: ['肺泡'],
    explanation: '',
    verifiedByUser: true,
  };
  const unverifiedHeartSub: OspeSubQuestion = {
    ...heartSub,
    id: 'sq_heart_unverified',
    verifiedByUser: false,
  };
  const untaggedSub: OspeSubQuestion = {
    ...heartSub,
    id: 'sq_untagged',
    topic: undefined,
  };

  const sharedImageSubs = [heartSub, giSub, lungSub, unverifiedHeartSub, untaggedSub];

  it('Scenario A: 僅選心臟 -> only verified 心臟 target is selected', () => {
    const res = sharedImageSubs.filter((s) => allowedSub(s, ['心臟'], false));
    expect(res.map((s) => s.id)).toEqual(['sq_heart']);
  });

  it('Scenario B: 僅選消化道 -> only verified 消化道 target is selected', () => {
    const res = sharedImageSubs.filter((s) => allowedSub(s, ['消化道'], false));
    expect(res.map((s) => s.id)).toEqual(['sq_gi']);
  });

  it('Scenario C & D: 同時選擇心臟與消化道 on shared image -> includes ONLY those 2 verified targets, NEVER 呼吸系統 / untagged / unverified', () => {
    const res = sharedImageSubs.filter((s) => allowedSub(s, ['心臟', '消化道'], false));
    expect(res.map((s) => s.id)).toEqual(['sq_heart', 'sq_gi']);
    expect(matchesTopic(['心臟', '消化道'], '呼吸系統')).toBe(false);
    expect(matchesTopic(['心臟', '消化道'], undefined)).toBe(false);
  });

  it('Scenario E: unverified extended points & DentalIndex imported candidates remain pending until confirmed', async () => {
    const testDb = new MedAtlasDatabase(`MedAtlasS7Topic_${Date.now()}`);
    await loadOrSeedLabCourseConfigs(testDb);
    const spec = makeSpecimen();
    const alreadyVerifiedSpec = makeSpecimen({
      id: 'spec_protected',
      sourceMaterialTitle: 'protected.webp',
      sha256: 'b'.repeat(64),
      unitName: '心臟',
      personalNotes: '重要個人筆記不可被覆蓋',
      verificationStatus: 'mask_confirmed_exam_ready',
    });
    await testDb.labSpecimens.bulkPut([spec, alreadyVerifiedSpec]);

    const idx = parseTopicIndex(
      JSON.stringify({
        format: 'MedAtlas-TopicIndex-1',
        pages: [
          { sha: 'a'.repeat(64), file: 'synth_page_01.webp', source: 'SynthDeck', unit: '心臟', n: 3 },
          { sha: 'b'.repeat(64), file: 'protected.webp', source: 'SynthDeck', unit: '消化道', n: 4 },
        ],
        cards: [
          {
            sha: 'a'.repeat(64),
            topic: '心臟',
            zh: '閏盤',
            en: 'Intercalated disc',
            n: 3,
            x: 0.4,
            y: 0.5,
            masks: [[0.01, 0.01, 0.1, 0.05]],
          },
        ],
        portals: [{ label: 'Synth Campus Slide', url: 'https://slides.example.edu/portal' }],
      })
    );

    // First import: classifies unverified spec, protects already-verified spec & notes!
    const msg1 = await importTopicIndex(testDb, idx, true);
    expect(msg1).toContain('已分類 1 張');
    const pts1 = await testDb.labExtendedSpotterPoints.toArray();
    expect(pts1).toHaveLength(1);
    expect(pts1[0].verificationStatus).toBe('pending'); // unverified candidate!
    expect(pts1[0].topic).toBe('心臟');

    const protectedAfter = await testDb.labSpecimens.get('spec_protected');
    expect(protectedAfter?.unitName).toBe('心臟');
    expect(protectedAfter?.personalNotes).toBe('重要個人筆記不可被覆蓋');

    // Scenario I: Re-importing same index MUST NOT create duplicates!
    const msg2 = await importTopicIndex(testDb, idx, true);
    expect(msg2).toContain('已分類 0 張');
    const pts2 = await testDb.labExtendedSpotterPoints.toArray();
    expect(pts2).toHaveLength(1);

    await testDb.delete();
  });
});

describe('Stage 7 Scenarios F–I — Grant’s Videos、A–J 跨教材串聯、>20 頁 PDF 完整度與 DB v8 資料保留', () => {
  it('Scenario F & I: Grant’s baseline never fabricates deep URLs, AI warns when unverified, and duplicate imports deduplicate while preserving user notes', async () => {
    const testDb = new MedAtlasDatabase(`MedAtlasS7Grants_${Date.now()}`);
    const baseline = buildBaselineGrantsCatalog();
    expect(baseline).toHaveLength(7);
    expect(baseline.every((v) => v.officialUrl === GRANTS_OFFICIAL_PORTAL_URL)).toBe(true);
    expect(baseline.every((v) => v.contentVerified === false)).toBe(true);
    expect(baseline.every((v) => v.accessStatus === 'institutional_auth_required')).toBe(true);

    // AI honesty guard when only catalog title exists
    const guard = buildGrantsVideoAiTutorPrompt(baseline[2], '請解釋心臟構造');
    expect(guard.hasVerifiedVideoContent).toBe(false);
    expect(guard.honestyNotice).toContain('並未觀看此影片');
    expect(guard.prompt).toContain('純文字模型');

    // Idempotent import + reject unsafe URL + preserve personal notes on re-import
    const imp1 = await importGrantsVideoEntries(
      [
        {
          videoId: 'grants_thorax_heart_ext',
          officialTitle: 'Heart: External Features',
          titleZh: '心臟外部構造',
          bodyRegion: 'Thorax',
          chapterNumber: 'Chapter 3',
          officialUrl: 'https://clinicalcontext.lww.com/en/grants-dissection-videos/heart-external',
          relatedStructures: ['Heart', 'Coronary arteries'],
        },
        {
          officialTitle: 'Unsafe Link',
          bodyRegion: 'Thorax',
          officialUrl: 'javascript:alert(1)',
        },
      ],
      testDb
    );
    expect(imp1.added).toBe(1);
    expect(imp1.skippedInvalid).toBe(1);

    // Add personal note to imported video
    const saved = (await testDb.grantsVideos.get('grants_thorax_heart_ext'))!;
    await testDb.grantsVideos.put({ ...saved, personalNotes: 'LAD runs in anterior interventricular sulcus' });

    // Re-import same video -> MUST deduplicate (updated=1, added=0) and preserve personalNotes!
    const imp2 = await importGrantsVideoEntries(
      [
        {
          videoId: 'grants_thorax_heart_ext',
          officialTitle: 'Heart: External Features',
          bodyRegion: 'Thorax',
          officialUrl: 'https://clinicalcontext.lww.com/en/grants-dissection-videos/heart-external',
          duration: '11:20',
          contentVerified: true,
        },
      ],
      testDb
    );
    expect(imp2.added).toBe(0);
    expect(imp2.updated).toBe(1);
    const after = (await testDb.grantsVideos.get('grants_thorax_heart_ext'))!;
    expect(after.personalNotes).toBe('LAD runs in anterior interventricular sulcus');
    expect(after.duration).toBe('11:20');
    expect(after.contentVerified).toBe(true);

    await testDb.delete();
  });

  it('Scenario G: Unified A–J cross-material structure hub resolves Heart & Stomach truthfully without faking missing materials', () => {
    const specHeart = makeSpecimen({
      id: 'spec_heart_1',
      unitName: '心臟',
      nameZh: '心肌',
      nameEn: 'Myocardium',
      organ: 'Heart',
    });
    const vidHeart = buildBaselineGrantsCatalog()[2]; // Thorax
    vidHeart.relatedStructures = ['Heart', 'Myocardium'];

    const heartBundle = resolveCrossMaterialStructureBundle('Heart', {
      materialIndices: [],
      grantsVideos: [vidHeart],
      specimens: [specHeart],
      courseConfigs: [],
      questions: [],
      examPapers: [],
      attempts: [],
      labAttempts: [],
      srsStates: [],
      structureCards: [],
    });
    expect(heartBundle.histologySlides).toHaveLength(1);
    expect(heartBundle.grantsVideos).toHaveLength(1);
    expect(heartBundle.models3D.length).toBeGreaterThan(0);
    // Missing real materials stay empty (NEVER fabricated!)
    expect(heartBundle.lectureSlides).toHaveLength(0);
    expect(heartBundle.moexOfficialQuestions).toHaveLength(0);
  });

  it('Scenario H & Task 7: Handles >20-page PDF completeness without truncation and preserves Dexie v8 data across backup/restore', async () => {
    // 35-page synthetic PDF (proving >20-page cap is removed!)
    const pages = Array.from({ length: 35 }, (_, i) => ({
      pageNum: i + 1,
      text: i === 25 ? '' : `Page ${i + 1} Cardiac histology https://slides.example.edu/p${i + 1}`,
      hasEmbeddedImage: true,
    }));
    const rep = buildPdfCompletenessReport({
      materialId: 'mat_35p',
      fileName: 'histology_35pages.pdf',
      expectedPages: 35,
      pages,
    });
    expect(rep.processedPages).toBe(35);
    expect(rep.isTruncatedOrCorrupt).toBe(false);
    expect(rep.blankTextPages).toEqual([26]);
    expect(rep.detectedUrls.length).toBeGreaterThan(0);
    expect(rep.markdownIndex).toContain('## Page 35');

    // Dexie v8 backup/restore preserves grantsVideos & anatomyStructures alongside labExtendedSpotterPoints
    const db1 = new MedAtlasDatabase(`MedAtlasS7V8_${Date.now()}`);
    await db1.grantsVideos.bulkPut(buildBaselineGrantsCatalog().slice(0, 2));
    await db1.anatomyStructures.put({
      id: 'st_lad',
      nameZh: '左前降支冠狀動脈',
      nameEn: 'LAD',
      aliases: ['Anterior interventricular artery'],
      bodyRegion: 'Thorax',
      anatomicalLocation: 'Anterior interventricular sulcus',
      adjacentStructures: 'Great cardiac vein',
      superficialDeepRelation: 'Deep to epicardium',
      bloodSupply: 'Left coronary artery',
      innervation: 'Cardiac plexus',
      physiologicalFunction: 'Supplies anterior LV and 2/3 IV septum',
      confusedWith: ['Circumflex artery'],
      clinicalCorrelation: 'Widowmaker MI',
      videoReferences: [],
      slideAndNoteRefs: [],
      relatedHistologyUnits: ['心臟'],
      related3DModelIds: ['int-planes'],
      relatedKnowledgePointIds: [],
      verifiedByUser: true,
      createdAt: '2026-12-15T00:00:00Z',
      updatedAt: '2026-12-15T00:00:00Z',
    });
    const pt: LabExtendedSpotterPoint = {
      id: 'ext_s7_1',
      specimenId: 'spec_s7_1',
      imageVersionHash: 'a'.repeat(64),
      courseId: 'histology',
      unitName: '心臟',
      topic: '心臟',
      origin: 'teacher_original',
      verificationStatus: 'verified',
      nameZh: '閏盤',
      nameEn: 'Intercalated disc',
      aliases: [],
      identificationClues: '',
      differentialPoints: '',
      sourceRef: 'Synth',
      points: [{ id: 'p1', u: 0.3, v: 0.4 }],
      acceptedRegions: [],
      createdAt: '2026-12-15T00:00:00Z',
      updatedAt: '2026-12-15T00:00:00Z',
    };
    await db1.labExtendedSpotterPoints.put(pt);

    const backup = await exportDatabaseToJson(db1);
    const db2 = new MedAtlasDatabase(`MedAtlasS7V8Restore_${Date.now()}`);
    await restoreDatabaseFromJson(backup, db2);
    expect(await db2.grantsVideos.count()).toBe(2);
    expect(await db2.anatomyStructures.count()).toBe(1);
    expect(await db2.labExtendedSpotterPoints.count()).toBe(1);

    await db1.delete();
    await db2.delete();
  });
});
