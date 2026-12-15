import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  MedAtlasDatabase,
  exportDatabaseToJson,
  restoreDatabaseFromJson,
} from '../db/medatlasDb';
import type { LabExtendedSpotterPoint, LabSlideSpecimen } from '../types/labModels';
import type { ExamPaper, Question } from '../types/models';
import {
  checkSpotterVersionAlignment,
  clientPointToNormalizedImageCoords,
  evaluateReverseLocateClick,
  findVerifiedMoexQuestionsForStructure,
  importSpotterPrototypeJson,
  isMaskCoveringAnySpotterPoint,
  spreadSameSpecimenStations,
} from '../engines/spotterExtensionEngine';
import {
  MOEX_MIN_ROC_YEAR,
  buildMoexPhysicianStage1Catalog,
  computeMoexCoverageReport,
  getCurrentTaipeiRocYear,
  importOfficialMoexPaper,
  isOfficialPhysicianStage1Subject,
  normalizeExamRocYear,
  parseMoexOfficialScoringRule,
} from '../engines/moexExamEngine';
import { computeHighFrequencyStats } from '../engines/scoringEngine';

function makeSyntheticSpecimen(overrides: Partial<LabSlideSpecimen> = {}): LabSlideSpecimen {
  return {
    id: 'spec_synth_1',
    courseId: 'histology',
    yearOrCohort: 'SYNTH',
    unitName: '結締組織',
    sourceType: 'local_upload',
    sourceMaterialTitle: 'synthetic_slide_01.jpg',
    sha256: 'abc123def456syntheticsha256',
    originImageGroupId: 'grp_synth_1',
    organ: 'Skin',
    tissueType: 'Connective tissue',
    nameZh: '緻密不規則結締組織',
    nameEn: 'Dense irregular connective tissue',
    acceptedSynonyms: ['Dense irregular CT'],
    stainMethod: 'H&E',
    opticalMagnification: '10×',
    keyStructures: ['Collagen fiber', 'Fibroblast'],
    teacherNotes: '',
    personalNotes: '',
    highYieldExamSpots: '',
    differentialPoints: '',
    credibilityTier: 'C',
    verificationStatus: 'mask_confirmed_exam_ready',
    hasEmbeddedAnswerText: false,
    answerMaskConfirmed: true,
    annotations: [],
    mimeType: 'image/jpeg',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeSyntheticPoint(overrides: Partial<LabExtendedSpotterPoint> = {}): LabExtendedSpotterPoint {
  return {
    id: 'extpt_synth_1',
    specimenId: 'spec_synth_1',
    imageVersionHash: 'abc123def456syntheticsha256',
    courseId: 'histology',
    unitName: '結締組織',
    origin: 'textbook_extension',
    verificationStatus: 'verified',
    nameZh: '膠原纖維',
    nameEn: 'Collagen fiber',
    aliases: ['collagen', 'type I collagen'],
    identificationClues: 'Eosinophilic wavy bundles',
    differentialPoints: 'Distinguish from smooth muscle',
    functionAndExtension: 'Tensile strength',
    sourceRef: 'Synthetic Histology Atlas',
    sourcePageNum: 42,
    needsHigherMagOriginal: false,
    points: [
      { id: 'loc_1', u: 0.25, v: 0.3, label: '#1' },
      { id: 'loc_2', u: 0.72, v: 0.65, label: '#2' },
    ],
    acceptedRegions: [
      { id: 'box_1', kind: 'box', box: { u: 0.2, v: 0.25, w: 0.15, h: 0.15 }, confirmedByUser: true },
      { id: 'box_2', kind: 'box', box: { u: 0.65, v: 0.6, w: 0.15, h: 0.15 }, confirmedByUser: true },
    ],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('Stage 6 Part A — OSPE 同圖換考點、反向定位與 Spotter JSON 匯入', () => {
  it('computes accurate normalized coordinates under object-fit: contain letterboxing', () => {
    const imgRect = { left: 0, top: 0, width: 400, height: 200 };
    const center = clientPointToNormalizedImageCoords({
      clientX: 200,
      clientY: 100,
      imgRect,
      naturalWidth: 1000,
      naturalHeight: 1000,
    });
    expect(center).not.toBeNull();
    expect(center!.u).toBeCloseTo(0.5, 4);
    expect(center!.v).toBeCloseTo(0.5, 4);

    // Click inside letterbox margin (x=50 is outside rendered x=[100..300]) -> returns null
    const outside = clientPointToNormalizedImageCoords({
      clientX: 50,
      clientY: 100,
      imgRect,
      naturalWidth: 1000,
      naturalHeight: 1000,
    });
    expect(outside).toBeNull();

    // Top-left of rendered image (x=100, y=0) -> (0, 0)
    const topLeft = clientPointToNormalizedImageCoords({
      clientX: 100,
      clientY: 0,
      imgRect,
      naturalWidth: 1000,
      naturalHeight: 1000,
    });
    expect(topLeft!.u).toBeCloseTo(0, 4);
    expect(topLeft!.v).toBeCloseTo(0, 4);
  });

  it('evaluates multi-box & polygon reverse-locate clicks and NEVER auto-marks wrong when no hit region exists', () => {
    const pt = makeSyntheticPoint();
    expect(evaluateReverseLocateClick(0.25, 0.3, pt.acceptedRegions).outcome).toBe('correct');
    expect(evaluateReverseLocateClick(0.7, 0.65, pt.acceptedRegions).outcome).toBe('correct');

    const miss = evaluateReverseLocateClick(0.95, 0.95, pt.acceptedRegions);
    expect(miss.autoGradable).toBe(true);
    expect(miss.outcome).toBe('incorrect');

    const polyRegions = [
      {
        id: 'poly_1',
        kind: 'polygon' as const,
        polygon: [
          { u: 0.1, v: 0.1 },
          { u: 0.5, v: 0.1 },
          { u: 0.3, v: 0.5 },
        ],
        confirmedByUser: true,
      },
    ];
    expect(evaluateReverseLocateClick(0.3, 0.25, polyRegions).outcome).toBe('correct');
    expect(evaluateReverseLocateClick(0.8, 0.8, polyRegions).outcome).toBe('incorrect');

    // Missing confirmed region -> must degrade to needs_self_eval, never auto-wrong!
    const noRegion = evaluateReverseLocateClick(0.5, 0.5, [], undefined);
    expect(noRegion.autoGradable).toBe(false);
    expect(noRegion.outcome).toBe('needs_self_eval');
  });

  it('blocks answer masks that cover existing spotter points and detects image hash version mismatch', () => {
    const spec = makeSyntheticSpecimen();
    const pt = makeSyntheticPoint();

    expect(isMaskCoveringAnySpotterPoint({ u: 0.2, v: 0.25, w: 0.15, h: 0.15 }, pt.points)).toBe(true);
    expect(isMaskCoveringAnySpotterPoint({ u: 0.01, v: 0.01, w: 0.1, h: 0.05 }, pt.points)).toBe(false);

    expect(checkSpotterVersionAlignment(pt, spec).aligned).toBe(true);
    const modifiedSpec = makeSyntheticSpecimen({ sha256: 'changed_sha256_v2' });
    const misaligned = checkSpotterVersionAlignment(pt, modifiedSpec);
    expect(misaligned.aligned).toBe(false);
    expect(misaligned.warning).toBeTruthy();
  });

  it('imports MedAtlas_Spotter.html JSON safely while rejecting schematic-01 and mismatched SHA-256 keys', async () => {
    const testDb = new MedAtlasDatabase(`MedAtlasSpotterJson_${Date.now()}`);
    const spec = makeSyntheticSpecimen();
    await testDb.labSpecimens.put(spec);

    // 1. Reject schematic-01
    const schematicJson = JSON.stringify({
      v: 1,
      key: 'schematic-01',
      points: [{ id: 'p1', x: 0.5, y: 0.5, n: '測試' }],
      masks: [],
      records: [],
    });
    await expect(
      importSpotterPrototypeJson({ rawJsonText: schematicJson, targetSpecimen: spec, database: testDb })
    ).rejects.toThrow(/schematic-01/);

    // 2. Reject mismatched key
    const mismatchJson = JSON.stringify({
      v: 1,
      key: 'wrong_hash_999',
      points: [{ id: 'p1', x: 0.5, y: 0.5, n: '膠原纖維' }],
      masks: [],
      records: [],
    });
    await expect(
      importSpotterPrototypeJson({ rawJsonText: mismatchJson, targetSpecimen: spec, database: testDb })
    ).rejects.toThrow(/雜湊不符/);

    // 3. Valid Spotter JSON matching specimen SHA-256
    const validJson = JSON.stringify({
      v: 1,
      key: spec.sha256,
      points: [{ id: 'sp_1', x: 0.35, y: 0.45, n: '彈性纖維', c: 'Thin dark branching threads' }],
      masks: [{ x: 0.02, y: 0.9, w: 0.25, h: 0.08 }],
      records: [{ id: 'sp_1', t: 'name', ok: true, ms: 4200 }],
    });
    const resValid = await importSpotterPrototypeJson({
      rawJsonText: validJson,
      targetSpecimen: spec,
      database: testDb,
    });
    expect(resValid.importedPoints).toBe(1);
    expect(resValid.importedMasks).toBe(1);
    expect(resValid.importedAttempts).toBe(1);

    const savedPts = await testDb.labExtendedSpotterPoints.toArray();
    expect(savedPts).toHaveLength(1);
    expect(savedPts[0].verificationStatus).toBe('pending');
    await testDb.delete();
  });

  it('disperses consecutive stations from the same specimen image', () => {
    const items = [
      { id: '1', specimen: { id: 'A' } },
      { id: '2', specimen: { id: 'A' } },
      { id: '3', specimen: { id: 'B' } },
      { id: '4', specimen: { id: 'C' } },
    ];
    const dispersed = spreadSameSpecimenStations(items);
    expect(dispersed).toHaveLength(4);
    for (let i = 1; i < dispersed.length; i++) {
      expect(dispersed[i].specimen.id).not.toBe(dispersed[i - 1].specimen.id);
    }
  });

  it('links extended spotter points ONLY to verified official MOEX questions', () => {
    const pt = makeSyntheticPoint();
    const questions: Question[] = [
      {
        id: 'q_moex_1',
        examPaperId: 'paper_moex_112_1_med1',
        examInstanceId: 'moex_112_s1_med1',
        originalNumber: 15,
        yearSessionLabel: '112年第1次 醫學(一) #15',
        subject: 'INT',
        sourceCategory: 'moex_official',
        reviewStatus: 'approved',
        isTestFixture: false,
        stem: '下列何者為緻密不規則結締組織中之主要膠原纖維（Collagen fiber）類型？',
        options: [{ optionId: 'o1', label: 'A', text: 'Type I', explanation: 'Type I collagen predominates.' }],
        originalAnswerLabels: ['A'],
        scoringRule: { type: 'single', acceptedOptionLabels: ['A'] },
        difficulty: 2,
        knowledgePointIds: [],
      },
      {
        id: 'q_fixture_fake',
        examPaperId: 'paper_moex_112_1_med1',
        examInstanceId: 'moex_112_s1_med1',
        originalNumber: 16,
        yearSessionLabel: 'Demo',
        subject: 'INT',
        sourceCategory: 'moex_official',
        isTestFixture: true,
        reviewStatus: 'approved',
        stem: 'Collagen fiber demo question',
        options: [{ optionId: 'o2', label: 'A', text: 'Type I', explanation: '' }],
        originalAnswerLabels: ['A'],
        scoringRule: { type: 'single', acceptedOptionLabels: ['A'] },
        difficulty: 2,
        knowledgePointIds: [],
      },
    ];
    const matches = findVerifiedMoexQuestionsForStructure(
      [pt.nameZh, pt.nameEn, ...pt.aliases],
      questions
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].id).toBe('q_moex_1');
  });

  it('preserves labExtendedSpotterPoints and moexCatalogEntries across Dexie v7 backup and restore', async () => {
    const testDb = new MedAtlasDatabase(`MedAtlasTest_v7_${Date.now()}`);
    const pt = makeSyntheticPoint();
    await testDb.labExtendedSpotterPoints.put(pt);
    const catalog = buildMoexPhysicianStage1Catalog({ now: new Date('2026-12-15T00:00:00Z') }).slice(0, 2);
    await testDb.moexCatalogEntries.bulkPut(catalog);

    const exported = await exportDatabaseToJson(testDb);
    expect(exported.data.labExtendedSpotterPoints).toHaveLength(1);
    expect(exported.data.moexCatalogEntries).toHaveLength(2);

    const restoredDb = new MedAtlasDatabase(`MedAtlasTest_v7_restore_${Date.now()}`);
    await restoreDatabaseFromJson(exported, restoredDb);
    const restoredPts = await restoredDb.labExtendedSpotterPoints.toArray();
    const restoredCat = await restoredDb.moexCatalogEntries.toArray();
    expect(restoredPts).toHaveLength(1);
    expect(restoredPts[0].nameZh).toBe('膠原纖維');
    expect(restoredCat).toHaveLength(2);

    await testDb.delete();
    await restoredDb.delete();
  });
});

describe('Stage 6 Part B — 醫師國考民國 100 年起動態範圍、更正答案優先與分母修正', () => {
  let testDb: MedAtlasDatabase;

  beforeEach(async () => {
    testDb = new MedAtlasDatabase(`MedAtlasMoexTest_${Date.now()}_${Math.random()}`);
  });

  it('normalizes ROC and Gregorian years equivalently, excludes <100, future years, and school cohorts (M100)', () => {
    const ref2026 = new Date('2026-12-15T00:00:00Z');
    expect(getCurrentTaipeiRocYear(ref2026)).toBe(115);
    expect(normalizeExamRocYear(99, ref2026).valid).toBe(false);
    expect(normalizeExamRocYear(99, ref2026).status).toBe('excluded_before_100');
    expect(normalizeExamRocYear(2010, ref2026).valid).toBe(false);
    expect(normalizeExamRocYear(100, ref2026).rocYear).toBe(100);
    expect(normalizeExamRocYear(2011, ref2026).rocYear).toBe(100);
    expect(normalizeExamRocYear('民國100年', ref2026).rocYear).toBe(100);
    expect(normalizeExamRocYear('2011年', ref2026).rocYear).toBe(100);
    expect(normalizeExamRocYear(116, ref2026).status).toBe('excluded_future');
    expect(normalizeExamRocYear('M100', ref2026).valid).toBe(false);
    expect(normalizeExamRocYear('M123 微免', ref2026).valid).toBe(false);

    // Dynamic year rollover in 2027 -> ROC 116 automatically included without hardcoding!
    const ref2027 = new Date('2027-08-01T00:00:00Z');
    expect(getCurrentTaipeiRocYear(ref2027)).toBe(116);
    expect(normalizeExamRocYear(116, ref2027).rocYear).toBe(116);
    const catalog2027 = buildMoexPhysicianStage1Catalog({ now: ref2027 });
    expect(catalog2027.some((c) => c.rocYear === 116)).toBe(true);
    expect(catalog2027.some((c) => c.rocYear === MOEX_MIN_ROC_YEAR)).toBe(true);
    expect(catalog2027.some((c) => c.rocYear === 99)).toBe(false);
  });

  it('filters strictly to Physician Stage 1 醫學(一) and 醫學(二)', () => {
    expect(isOfficialPhysicianStage1Subject('醫師(一)', '醫學（一）').normalizedSubject).toBe('醫學(一)');
    expect(isOfficialPhysicianStage1Subject('醫師(一)', '醫學(二)').normalizedSubject).toBe('醫學(二)');
    expect(isOfficialPhysicianStage1Subject('醫師(二)', '醫學(三)').valid).toBe(false);
    expect(isOfficialPhysicianStage1Subject('護理師', '基本護理學').valid).toBe(false);
  });

  it('parses official MOEX scoring rules including single, any_of, all_credit, and deleted_item', () => {
    expect(parseMoexOfficialScoringRule('B').rule.type).toBe('single');
    expect(parseMoexOfficialScoringRule('A或B').rule.type).toBe('any_of');
    expect(parseMoexOfficialScoringRule('一律給分').rule.type).toBe('all_credit');
    expect(parseMoexOfficialScoringRule('本題刪除').isDeletedItem).toBe(true);
  });

  it('imports official MOEX paper idempotently, applies corrected answer priority, and reports partial missing subjects accurately', async () => {
    const ref2026 = new Date('2026-12-15T00:00:00Z');
    const catalog = buildMoexPhysicianStage1Catalog({ now: ref2026 });
    await testDb.moexCatalogEntries.bulkPut(catalog);

    // Import 100年第1次 醫學(一) ONLY (leaving 醫學(二) missing!)
    const firstImport = await importOfficialMoexPaper(
      {
        examCode: 'MOEX_100_01',
        rocYear: 100,
        sitting: 1,
        profession: '醫師(一)',
        subject: '醫學（一）',
        questions: [
          {
            originalQuestionNumber: 1,
            stem: '關於 MHC Class I 分子之敘述，下列何者正確？',
            options: [
              { label: 'A', text: '僅表現於抗原呈現細胞' },
              { label: 'B', text: '與 CD8+ T 細胞互動' },
            ],
            officialAnswerRaw: 'B',
            knowledgePointIds: ['kp_mhc_1'],
          },
        ],
      },
      { now: ref2026, database: testDb }
    );
    expect(firstImport.accepted).toBe(true);
    expect(firstImport.createdCount).toBe(1);
    expect(firstImport.updatedVersionCount).toBe(0);

    // Re-import with official corrected answer ("A或B") -> updates existing question without duplicating!
    const correctedImport = await importOfficialMoexPaper(
      {
        examCode: 'MOEX_100_01',
        rocYear: 100,
        sitting: 1,
        profession: '醫師(一)',
        subject: '醫學（一）',
        isCorrectedAnswerUpdate: true,
        questions: [
          {
            originalQuestionNumber: 1,
            stem: '關於 MHC Class I 分子之敘述，下列何者正確？',
            options: [
              { label: 'A', text: '僅表現於抗原呈現細胞' },
              { label: 'B', text: '與 CD8+ T 細胞互動' },
            ],
            officialAnswerRaw: 'B',
            correctedAnswerRaw: 'A或B',
            knowledgePointIds: ['kp_mhc_1'],
          },
        ],
      },
      { now: ref2026, database: testDb }
    );
    expect(correctedImport.createdCount).toBe(0);
    expect(correctedImport.updatedVersionCount).toBe(1);

    const allQs = await testDb.questions.toArray();
    expect(allQs).toHaveLength(1);
    expect(allQs[0].scoringRule.type).toBe('any_of');

    // Coverage report: ROC 100 has 1 imported Med(1) and 0 Med(2) (Med(2) is still missing!)
    const updatedCatalog = await testDb.moexCatalogEntries.toArray();
    const report = computeMoexCoverageReport(updatedCatalog, ref2026);
    const row100 = report.byYear.find((r) => r.rocYear === 100)!;
    expect(row100.med1Imported).toBe(1);
    expect(row100.med2Imported).toBe(0);
    expect(row100.med2Missing).toBeGreaterThan(0);

    await testDb.delete();
  });

  it('filters examPapers by sourceCategory BEFORE computing unique-sitting denominator in computeHighFrequencyStats', () => {
    const papers: ExamPaper[] = [
      {
        id: 'moex_100_1_copy1',
        examInstanceId: 'moex_100_s1_med1',
        title: '100年第1次 醫學(一)',
        year: 100,
        termOrSession: '第1次',
        subject: 'IMMUNO_MICRO',
        category: 'moex',
        holdoutForMock: false,
        totalPoints: 100,
        durationMinutes: 120,
      },
      {
        id: 'moex_100_1_copy2',
        examInstanceId: 'moex_100_s1_med1',
        title: '100年第1次 醫學(一) 副本',
        year: 100,
        termOrSession: '第1次',
        subject: 'IMMUNO_MICRO',
        category: 'moex',
        holdoutForMock: false,
        totalPoints: 100,
        durationMinutes: 120,
      },
      {
        id: 'school_101_midterm',
        examInstanceId: 'school_101_midterm',
        title: '101 校內期中考',
        year: 101,
        termOrSession: '期中',
        subject: 'IMMUNO_MICRO',
        category: 'school',
        holdoutForMock: false,
        totalPoints: 100,
        durationMinutes: 60,
      },
    ];
    const questions: Question[] = [
      {
        id: 'q_m1',
        examPaperId: 'moex_100_1_copy1',
        examInstanceId: 'moex_100_s1_med1',
        originalNumber: 1,
        yearSessionLabel: '100-1',
        subject: 'IMMUNO_MICRO',
        sourceCategory: 'moex_official',
        reviewStatus: 'approved',
        isTestFixture: false,
        stem: 'MOEX Q',
        options: [{ optionId: 'om1', label: 'A', text: 'x', explanation: '' }],
        originalAnswerLabels: ['A'],
        scoringRule: { type: 'single', acceptedOptionLabels: ['A'] },
        difficulty: 2,
        knowledgePointIds: ['kp_test'],
      },
      {
        id: 'q_s1',
        examPaperId: 'school_101_midterm',
        examInstanceId: 'school_101_midterm',
        originalNumber: 1,
        yearSessionLabel: '101校內',
        subject: 'IMMUNO_MICRO',
        sourceCategory: 'school_past',
        reviewStatus: 'approved',
        stem: 'School Q',
        options: [{ optionId: 'os1', label: 'A', text: 'x', explanation: '' }],
        originalAnswerLabels: ['A'],
        scoringRule: { type: 'single', acceptedOptionLabels: ['A'] },
        difficulty: 2,
        knowledgePointIds: ['kp_test'],
      },
    ];

    const moexStats = computeHighFrequencyStats(
      'kp_test',
      papers,
      questions,
      { startYear: 100, endYear: 101 },
      { sourceCategory: 'moex_official', excludeTestFixtures: true, verifiedOnly: true }
    );
    expect(moexStats.denominatorSittings).toBe(1); // deduplicated 100-1, school 101 excluded!
    expect(moexStats.numeratorSittings).toBe(1);
    expect(moexStats.coveredYears).toEqual([100]);
    expect(moexStats.missingYears).toEqual([101]);
  });
});
