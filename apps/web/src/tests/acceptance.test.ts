import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  MedAtlasDatabase,
  exportDatabaseToJson,
  restoreDatabaseFromJson,
} from '../db/medatlasDb';
import {
  TEST_EXAM_PAPERS,
  TEST_KNOWLEDGE_POINTS,
  TEST_MATERIALS,
  TEST_QUESTIONS,
  TEST_VIDEOS,
} from '../data/testFixtures';
import {
  computeHighFrequencyStats,
  computePerformanceReport,
  evaluateAnswer,
  filterRoutinePracticeQuestions,
} from '../engines/scoringEngine';
import {
  exportKnowledgePointsToAnkiTsv,
  scheduleKnowledgePointReview,
} from '../engines/srsEngine';
import {
  buildRevisionAlignmentPreview,
  canvasToNormalizedPdf,
  exportAnnotatedPdfBytes,
  generateSampleMedicalPdfBytes,
  migrateInkLayersToNewVersion,
  normalizedPdfToCanvas,
  type PageRotation,
} from '../engines/inkCoords';
import { mergeSyncEventLogs } from '../engines/syncEngine';
import {
  computeBookmarkReplayStartSec,
  createQuickBookmark,
  parseAuthorizedVttOrSrt,
} from '../engines/videoBookmarkEngine';
import {
  auditCloudAiEgress,
  runGroundedOfflineTutor,
} from '../engines/aiTutorEngine';
import type { AttemptRecord, InkLayer, SyncEvent } from '../types/models';

describe('MedAtlas v2 Acceptance Scenarios (Section 9)', () => {
  it('Scenario 1 & 2: MUS cross-source finger abduction + INT/Immuno linkage preserve distinct sources & option IDs', () => {
    const m123Mus23 = TEST_QUESTIONS.find((q) => q.id === 'q_mus_m123_23')!;
    const moex115_29 = TEST_QUESTIONS.find((q) => q.id === 'q_moex_115_2_med1_29')!;

    expect(m123Mus23.knowledgePointIds).toContain('kp_mus_hand_abduction');
    expect(moex115_29.knowledgePointIds).toContain('kp_mus_hand_abduction');
    expect(m123Mus23.sourceCategory).toBe('school_past');
    expect(moex115_29.sourceCategory).toBe('moex_official');
    expect(m123Mus23.options[0].optionId).not.toBe(moex115_29.options[0].optionId);

    const int1 = TEST_QUESTIONS.find((q) => q.id === 'q_int_m123_01')!;
    const imm19 = TEST_QUESTIONS.find((q) => q.id === 'q_immuno_115_2_med2_19')!;
    expect(int1.linkedInteractiveModule).toBe('int-planes');
    expect(imm19.linkedInteractiveModule).toBe('immuno-mhc');
    expect(imm19.knowledgePointIds).toContain('kp_immuno_mhc_presentation');
  });

  it('Scenario 3: Appeal scoring rules (M123 #44 B/D, 115-2 #63 B/D/BD, #66 all_credit never marks mastery)', () => {
    const q44 = TEST_QUESTIONS.find((q) => q.id === 'q_mus_m123_44_appeal')!;
    expect(evaluateAnswer(q44.scoringRule, ['B'], 1.25).pointsEarned).toBe(1.25);
    expect(evaluateAnswer(q44.scoringRule, ['D'], 1.25).pointsEarned).toBe(1.25);
    expect(evaluateAnswer(q44.scoringRule, ['A'], 1.25).pointsEarned).toBe(0);
    expect(evaluateAnswer(q44.scoringRule, ['B', 'D'], 1.25).pointsEarned).toBe(0);

    const q63 = TEST_QUESTIONS.find((q) => q.id === 'q_moex_115_2_med1_63_appeal')!;
    expect(evaluateAnswer(q63.scoringRule, ['B'], 1.25).pointsEarned).toBe(1.25);
    expect(evaluateAnswer(q63.scoringRule, ['D'], 1.25).pointsEarned).toBe(1.25);
    expect(evaluateAnswer(q63.scoringRule, ['B', 'D'], 1.25).pointsEarned).toBe(1.25);
    expect(evaluateAnswer(q63.scoringRule, ['D', 'B'], 1.25).pointsEarned).toBe(1.25);
    expect(evaluateAnswer(q63.scoringRule, ['A'], 1.25).pointsEarned).toBe(0);

    const q66 = TEST_QUESTIONS.find((q) => q.id === 'q_moex_115_2_med1_66_bonus')!;
    const eval66 = evaluateAnswer(q66.scoringRule, ['C'], 1.25);
    expect(eval66.isCorrectForScore).toBe(true);
    expect(eval66.creditType).toBe('bonus_all_credit');
    expect(eval66.pointsEarned).toBe(1.25);
    expect(eval66.countsTowardMastery).toBe(false);

    // Verify SRS blocks mastery advancement on bonus_all_credit and on seen_exact redrills
    const srsBonus = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp_int_anatomical_planes',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      exposureType: 'unseen',
      creditType: 'bonus_all_credit',
    });
    expect(srsBonus.nextState.reps).toBe(0);
    expect(srsBonus.masteryAdvancementBlockedReason).toBeTruthy();

    const srsSeenExact = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp_mus_hand_abduction',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      exposureType: 'seen_exact',
      creditType: 'earned',
    });
    expect(srsSeenExact.nextState.reps).toBe(0);
  });

  it('Scenario 4: No-caption videos support >1h VTT import, quick bookmarks, and -10s replay clamped at 0', () => {
    const bmk = createQuickBookmark({
      videoId: 'vid_fixture_anat08',
      timestampSec: 4215, // 01:10:15
      tag: 'teacher_emphasized',
      materialId: 'mat_mus_hand_note08',
      pageNum: 1,
    });
    expect(bmk.note).toBe(''); // Zero typing required
    expect(computeBookmarkReplayStartSec(bmk.timestampSec, 10)).toBe(4205);
    expect(computeBookmarkReplayStartSec(4, 10)).toBe(0); // Minimum 0

    const segs = parseAuthorizedVttOrSrt(
      'WEBVTT\n\n01:12:05.000 --> 01:12:12.000\nHLA-DM 催化移除 CLIP\n'
    );
    expect(segs).toHaveLength(1);
    expect(segs[0].startSec).toBe(4325);
    expect(segs[0].textOriginal).toContain('HLA-DM');
  });

  it('Scenario 5: Ink coordinates survive zoom & 0/90/180/270 rotation, PDF export works, dual-device reconnect twice is idempotent, and JSON backup/restore is lossless', async () => {
    const rotations: PageRotation[] = [0, 90, 180, 270];
    const baseViewport = { width: 595, height: 842, rotation: 0 as PageRotation };
    const norm = canvasToNormalizedPdf(297.5, 210.5, baseViewport, 0.75);

    for (const rot of rotations) {
      const zoomedVp = {
        width: (rot === 90 || rot === 270 ? 842 : 595) * 1.75,
        height: (rot === 90 || rot === 270 ? 595 : 842) * 1.75,
        rotation: rot,
      };
      const projected = normalizedPdfToCanvas(norm, zoomedVp);
      const back = canvasToNormalizedPdf(projected.x, projected.y, zoomedVp, 0.75);
      expect(Math.abs(back.u - norm.u)).toBeLessThan(0.0002);
      expect(Math.abs(back.v - norm.v)).toBeLessThan(0.0002);
    }

    // Export annotated PDF copy
    const samplePdf = await generateSampleMedicalPdfBytes('MUS Test', 'Unit', ['Line 1']);
    const sampleLayer: InkLayer = {
      id: 'mat_mus_hand_note08::ver_mus_08_v1::p1',
      materialId: 'mat_mus_hand_note08',
      versionId: 'ver_mus_08_v1',
      pageNum: 1,
      strokes: [
        {
          strokeId: 's1',
          tool: 'pen',
          color: '#1e3a5f',
          widthNorm: 0.005,
          points: [
            { u: 0.1, v: 0.2, pressure: 0.6 },
            { u: 0.4, v: 0.5, pressure: 0.7 },
          ],
          createdAt: '2026-12-10T00:00:00Z',
        },
      ],
      occlusions: [],
      updatedAt: '2026-12-10T00:00:00Z',
    };
    const annotated = await exportAnnotatedPdfBytes(samplePdf, [sampleLayer]);
    expect(String.fromCharCode(...annotated.slice(0, 5))).toBe('%PDF-');

    // Revision alignment preview & migration preserves old version
    const preview = buildRevisionAlignmentPreview(['fp1', 'fp2'], ['fp1', 'fp_new', 'fp2'], [sampleLayer]);
    expect(preview[0].suggestedNewPageNum).toBe(1);
    expect(preview[1].suggestedNewPageNum).toBe(3);
    const migrated = migrateInkLayersToNewVersion([sampleLayer], 'ver_mus_08_v2', { 1: 1 });
    expect(migrated[0].migratedFromVersionId).toBe('ver_mus_08_v1');

    // Dual-device offline sync (iPad ink + iPhone quiz) reconnecting TWICE -> both present, counted ONCE
    const ipadEvents: SyncEvent[] = [
      {
        eventId: 'evt_ipad_ink_01',
        deviceId: 'ipad_pro',
        entityType: 'ink_layer',
        entityId: sampleLayer.id,
        op: 'upsert',
        payload: sampleLayer,
        createdAt: '2026-12-10T09:00:00Z',
      },
    ];
    const iphoneEvents: SyncEvent[] = [
      {
        eventId: 'evt_iphone_att_01',
        deviceId: 'iphone_15',
        entityType: 'attempt',
        entityId: 'att_01',
        op: 'upsert',
        payload: { questionId: 'q_mus_m123_23' },
        createdAt: '2026-12-10T09:05:00Z',
      },
    ];

    const firstMerge = mergeSyncEventLogs(ipadEvents, iphoneEvents);
    expect(firstMerge.mergedEvents).toHaveLength(2);
    expect(firstMerge.newlyAppliedIds).toEqual(['evt_iphone_att_01']);

    // Reconnect a second time with same remote events -> zero duplicates
    const secondMerge = mergeSyncEventLogs(firstMerge.mergedEvents, iphoneEvents);
    expect(secondMerge.mergedEvents).toHaveLength(2);
    expect(secondMerge.newlyAppliedIds).toHaveLength(0);
    expect(secondMerge.duplicateSkippedIds).toEqual(['evt_iphone_att_01']);

    // IndexedDB full JSON export -> clear -> atomic restore
    const testDb = new MedAtlasDatabase('MedAtlasTestBackupDB');
    await testDb.open();
    await testDb.knowledgePoints.bulkPut(TEST_KNOWLEDGE_POINTS);
    await testDb.inkLayers.put(sampleLayer);
    const exported = await exportDatabaseToJson(testDb);
    await testDb.inkLayers.clear();
    expect(await testDb.inkLayers.count()).toBe(0);
    await restoreDatabaseFromJson(exported, testDb);
    expect(await testDb.inkLayers.count()).toBe(1);
    expect((await testDb.inkLayers.get(sampleLayer.id))?.strokes[0].points[0].u).toBe(0.1);
    await testDb.delete();
  });

  it('Scenario 8: Independent hand-calculated verification of mock score, unseen rate, zero denominator, high-freq dedupe, and holdout isolation', () => {
    // Hand-calculated dataset:
    // 1. q_mus_m123_23 (unseen, no hint, mock_exam): CORRECT -> +1.25/1.25, unseen 1/1
    // 2. q_int_m123_01 (unseen, no hint, mock_exam): WRONG (high confidence 3) -> +0/1.25, unseen 1/2
    // 3. q_moex_115_2_med1_66_bonus (unseen, mock_exam, all_credit): +1.25/1.25, EXCLUDED from unseen denom
    // 4. q_mus_m123_44_appeal (unseen, usedHint=true, mock_exam, picked D): +1.25/1.25, EXCLUDED from unseen denom, hint 1/1
    // 5. q_int_m123_01 (redo 48h later, no hint, study): CORRECT -> redo 1/1, delayed 1/1
    // Expected mock raw score = 1.25 + 0 + 1.25 + 1.25 = 3.75 / 5.00 (75.0%)
    // Expected unseen first-attempt rate = 1 / 2 = 50.0%
    const handDataset: AttemptRecord[] = [
      {
        id: 'a1',
        eventId: 'e1',
        deviceId: 'd1',
        questionId: 'q_mus_m123_23',
        knowledgePointIds: ['kp_mus_hand_abduction'],
        selectedLabels: ['B'],
        isCorrect: true,
        creditType: 'earned',
        pointsEarned: 1.25,
        pointsPossible: 1.25,
        confidence: 2,
        usedHint: false,
        exposureType: 'unseen',
        errorReasons: [],
        durationMs: 12000,
        questionVersion: 'v1',
        mode: 'mock_exam',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'a2',
        eventId: 'e2',
        deviceId: 'd1',
        questionId: 'q_int_m123_01',
        knowledgePointIds: ['kp_int_anatomical_planes'],
        selectedLabels: ['A'],
        isCorrect: false,
        creditType: 'incorrect',
        pointsEarned: 0,
        pointsPossible: 1.25,
        confidence: 3,
        usedHint: false,
        exposureType: 'unseen',
        errorReasons: ['confusion'],
        durationMs: 15000,
        questionVersion: 'v1',
        mode: 'mock_exam',
        createdAt: '2026-12-01T10:02:00.000Z',
      },
      {
        id: 'a3',
        eventId: 'e3',
        deviceId: 'd1',
        questionId: 'q_moex_115_2_med1_66_bonus',
        knowledgePointIds: ['kp_int_anatomical_planes'],
        selectedLabels: ['C'],
        isCorrect: true,
        creditType: 'bonus_all_credit',
        pointsEarned: 1.25,
        pointsPossible: 1.25,
        confidence: 1,
        usedHint: false,
        exposureType: 'unseen',
        errorReasons: [],
        durationMs: 8000,
        questionVersion: 'v1',
        mode: 'mock_exam',
        createdAt: '2026-12-01T10:03:00.000Z',
      },
      {
        id: 'a4',
        eventId: 'e4',
        deviceId: 'd1',
        questionId: 'q_mus_m123_44_appeal',
        knowledgePointIds: ['kp_mus_shoulder_rotator_cuff'],
        selectedLabels: ['D'],
        isCorrect: true,
        creditType: 'earned',
        pointsEarned: 1.25,
        pointsPossible: 1.25,
        confidence: 2,
        usedHint: true,
        exposureType: 'unseen',
        errorReasons: [],
        durationMs: 14000,
        questionVersion: 'v1',
        mode: 'mock_exam',
        createdAt: '2026-12-01T10:05:00.000Z',
      },
      {
        id: 'a5',
        eventId: 'e5',
        deviceId: 'd1',
        questionId: 'q_int_m123_01',
        knowledgePointIds: ['kp_int_anatomical_planes'],
        selectedLabels: ['C'],
        isCorrect: true,
        creditType: 'earned',
        pointsEarned: 1.25,
        pointsPossible: 1.25,
        confidence: 2,
        usedHint: false,
        exposureType: 'seen_exact',
        errorReasons: [],
        durationMs: 9000,
        questionVersion: 'v1',
        mode: 'study',
        createdAt: '2026-12-03T10:05:00.000Z',
      },
    ];

    const report = computePerformanceReport(handDataset, TEST_QUESTIONS, TEST_KNOWLEDGE_POINTS);
    expect(report.mockRawScore).toBe(3.75);
    expect(report.mockMaxScore).toBe(5);
    expect(report.mockScorePercentage).toBe(75);
    expect(report.unseenFirstAttemptRate.numerator).toBe(1);
    expect(report.unseenFirstAttemptRate.denominator).toBe(2);
    expect(report.unseenFirstAttemptRate.percentage).toBe(50);
    expect(report.redoAccuracyRate.display).toBe('100.0% (1/1)');
    expect(report.delayedRetentionRate.display).toBe('100.0% (1/1)');
    expect(report.hintAssistedAccuracyRate.display).toBe('100.0% (1/1)');
    expect(report.highConfidenceWrongCount).toBe(1);
    expect(report.bonusAllCreditCount).toBe(1);

    // Zero denominator must display "資料不足 (0/0)"
    const emptyReport = computePerformanceReport([], TEST_QUESTIONS, TEST_KNOWLEDGE_POINTS);
    expect(emptyReport.unseenFirstAttemptRate.display).toBe('資料不足 (0/0)');
    expect(emptyReport.unseenFirstAttemptRate.percentage).toBeNull();

    // Holdout mock exam paper excluded from routine practice
    const routine = filterRoutinePracticeQuestions(TEST_QUESTIONS, TEST_EXAM_PAPERS);
    expect(routine.some((q) => q.id === 'q_holdout_mock_only_01')).toBe(false);

    // High frequency deduplicates duplicate exam copies & excludes generated variants
    const duplicatedPapers = [
      ...TEST_EXAM_PAPERS,
      { ...TEST_EXAM_PAPERS[0], id: 'paper_m123_mus_scanned_copy' }, // same examInstanceId!
    ];
    const freq = computeHighFrequencyStats('kp_mus_hand_abduction', duplicatedPapers, TEST_QUESTIONS, {
      startYear: 112,
      endYear: 115,
    });
    expect(freq.denominatorSittings).toBe(5); // 6 papers -> 5 unique exam sittings
    expect(freq.missingYears).toEqual([112]); // 112 missing between 112..115

    // Anki TSV export contains all knowledge points
    const tsv = exportKnowledgePointsToAnkiTsv(TEST_KNOWLEDGE_POINTS, []);
    expect(tsv).toContain('Dorsal interossei');
    expect(tsv).toContain('HLA-DM');
  });

  it('Scenario 9: Zero-cost offline mode blocks restricted cloud egress and honestly reports non-live AI', () => {
    const restrictedMat = TEST_MATERIALS.find((m) => m.accessPolicy === 'restricted_no_cloud_ai')!;
    const egress = auditCloudAiEgress({
      material: restrictedMat,
      includesHandwrittenNotes: true,
      textPayload: '受限簡報內容',
      cloudAiEnabled: true,
    });
    expect(egress.allowed).toBe(false);
    expect(egress.blockedReasons.length).toBeGreaterThanOrEqual(2);

    const tutor = runGroundedOfflineTutor({
      selectedText: 'Dorsal interossei 手指外展',
      action: 'explain_m2',
      knowledgePoints: TEST_KNOWLEDGE_POINTS,
      materials: TEST_MATERIALS,
      videos: TEST_VIDEOS,
    });
    expect(tutor.liveGenerationAvailable).toBe(false);
    expect(tutor.statusBanner).toContain('目前無法即時生成');
    expect(tutor.citations.length).toBeGreaterThan(0);
  });
});
