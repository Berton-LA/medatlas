import { describe, expect, it, vi } from 'vitest';
import type { AttemptRecord, Question } from '../types/models';
import { classifyAttempt, pickHigherPriorityAttempt } from '../engines/attemptRules';
import { grade, begin } from '../engines/coach';
import { deriveConfirmationQueue, isVerifiedVariantOf } from '../engines/confirmationQueue';
import { scheduleKnowledgePointReview } from '../engines/srsEngine';
import { diagnoseOspeZeroQuestions } from '../engines/ospeDiagnosis';
import { probeAllLocalServices } from '../engines/localServiceDiag';
import { canvasToNormalizedPdf, normalizedPdfToCanvas, type PageRotation } from '../engines/inkCoords';

function makeQuestion(id: string, kpId: string, extra?: Partial<Question> & { parentQuestionId?: string; familyId?: string }): Question {
  return {
    id,
    examPaperId: 'paper_synth',
    examInstanceId: 'inst_synth',
    originalNumber: 1,
    sourceCategory: 'school_past',
    yearSessionLabel: 'SYNTH',
    subject: 'IMMUNO_MICRO',
    knowledgePointIds: [kpId],
    stem: `Synthetic stem for ${id}`,
    options: [
      { label: 'A', text: 'Option A' },
      { label: 'B', text: 'Option B' },
    ],
    originalAnswerLabels: ['A'],
    scoringRule: { type: 'single', acceptedOptionLabels: ['A'], sourceRef: 'synth' },
    difficulty: 2,
    reviewStatus: 'approved',
    pointsWeight: 1,
    ...extra,
  } as Question;
}

describe('MedAtlas 2.1 — Section A: Unified Timed Mock Exam & Practice Grading', () => {
  it('A01: preserves score for starred/guessed correct answers while blocking reps increment', () => {
    const qs = [
      makeQuestion('q1', 'kp1'),
      makeQuestion('q2', 'kp2'),
      makeQuestion('q3', 'kp3'),
      makeQuestion('q4', 'kp4'),
    ];
    const sheet = begin('Synth Mock', false, qs, [[], [], [], []], 10, 'MOCK/synth');
    sheet.finished = Date.parse('2026-12-28T06:00:00Z');
    sheet.answers = [
      { selected: ['A'], ms: 5000, confidence: 3 },                          // independent confident correct
      { selected: ['A'], ms: 5000, confidence: 3, isStarred: true, flag: true }, // starred correct
      { selected: ['A'], ms: 5000, confidence: 1, isGuessed: true },         // guessed correct (confidence=1)
      { selected: ['B'], ms: 5000, confidence: 2 },                          // incorrect
    ];

    const attempts = qs.map((_, i) => grade(sheet, i, 'dev_test', false));
    const totalEarned = attempts.reduce((acc, a) => acc + a.pointsEarned, 0);
    const indepConf = attempts.filter((a) => classifyAttempt(a).isIndependentConfidentCorrect).length;

    expect(totalEarned).toBe(3); // 3/4 = 75%
    expect(indepConf).toBe(1);   // 1/4 = 25%
    expect(attempts[1].isStarred).toBe(true);
    expect(attempts[2].isGuessed).toBe(true);

    // SRS: q2 (starred) and q3 (guessed) MUST NOT advance reps
    const srs1 = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp1',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      exposureType: 'unseen',
      creditType: 'earned',
    });
    const srs2 = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp2',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      isStarred: true,
      exposureType: 'unseen',
      creditType: 'earned',
    });
    const srs3 = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp3',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      isGuessed: true,
      exposureType: 'unseen',
      creditType: 'earned',
    });
    expect(srs1.nextState.reps).toBe(1);
    expect(srs2.nextState.reps).toBe(0);
    expect(srs2.nextState.stabilityDays).toBe(1);
    expect(srs3.nextState.reps).toBe(0);
    expect(srs3.nextState.stabilityDays).toBe(1);
  });

  it('A03: picks highest priority attempt per KP independent of question order', () => {
    const ok: AttemptRecord = {
      id: 'e1', eventId: 'e1', deviceId: 'd', questionId: 'q1', knowledgePointIds: ['kp1'],
      selectedLabels: ['A'], isCorrect: true, creditType: 'earned', pointsEarned: 1, pointsPossible: 1,
      confidence: 3, usedHint: false, exposureType: 'unseen', errorReasons: [], durationMs: 1000,
      measured: true, questionVersion: 'v1', mode: 'mock_exam', createdAt: '2026-12-28T06:00:00Z',
    };
    const starred: AttemptRecord = { ...ok, id: 'e2', eventId: 'e2', isStarred: true };
    const wrong: AttemptRecord = { ...ok, id: 'e3', eventId: 'e3', isCorrect: false, creditType: 'incorrect', pointsEarned: 0 };

    expect(pickHigherPriorityAttempt(ok, starred).eventId).toBe('e2');
    expect(pickHigherPriorityAttempt(starred, ok).eventId).toBe('e2');
    expect(pickHigherPriorityAttempt(starred, wrong).eventId).toBe('e3');
    expect(pickHigherPriorityAttempt(wrong, starred).eventId).toBe('e3');
  });
});

describe('MedAtlas 2.1 — Section B: 24h UTC Confirmation Queue & Variant Closure', () => {
  const qOrigin = makeQuestion('q_orig', 'kp_mhc', { familyId: 'fam_mhc' });
  const qVariant = makeQuestion('q_var', 'kp_mhc', { parentQuestionId: 'q_orig', familyId: 'fam_mhc' });
  const qUnlinked = makeQuestion('q_other', 'kp_mhc');
  const qClone = makeQuestion('q_clone', 'kp_mhc', { stem: qOrigin.stem, parentQuestionId: 'q_orig' });
  const allQs = [qOrigin, qVariant, qUnlinked, qClone];

  it('validates true variants and rejects identical stems or unlinked questions', () => {
    expect(isVerifiedVariantOf(qOrigin, qVariant)).toBe(true);
    expect(isVerifiedVariantOf(qOrigin, qOrigin)).toBe(false);
    expect(isVerifiedVariantOf(qOrigin, qUnlinked)).toBe(false);
    expect(isVerifiedVariantOf(qOrigin, qClone)).toBe(false);
  });

  it('B01/B02: enforces exact 24h UTC boundary and blocks premature / Taiwan-midnight closure', () => {
    const t0 = Date.parse('2026-12-27T15:55:00Z'); // 23:55 Asia/Taipei
    const startAtt: AttemptRecord = {
      id: 'a0', eventId: 'a0', deviceId: 'd', questionId: 'q_orig', knowledgePointIds: ['kp_mhc'],
      selectedLabels: ['A'], isCorrect: true, creditType: 'earned', pointsEarned: 1, pointsPossible: 1,
      confidence: 3, usedHint: false, isStarred: true, exposureType: 'unseen', errorReasons: [],
      durationMs: 2000, measured: true, questionVersion: 'v1', mode: 'mock_exam', createdAt: new Date(t0).toISOString(),
    };

    // 10 mins later (00:05 Asia/Taipei next calendar day!) -> MUST remain pending
    const att10m: AttemptRecord = { ...startAtt, id: 'a10m', eventId: 'a10m', questionId: 'q_var', isStarred: false, createdAt: new Date(t0 + 10 * 60 * 1000).toISOString() };
    expect(deriveConfirmationQueue([startAtt, att10m], allQs, t0 + 10 * 60 * 1000).pending).toHaveLength(1);

    // 23:59:59 later -> MUST remain pending
    const attBefore: AttemptRecord = { ...att10m, id: 'a2359', eventId: 'a2359', createdAt: new Date(t0 + 24 * 3600 * 1000 - 1000).toISOString() };
    expect(deriveConfirmationQueue([startAtt, attBefore], allQs, t0 + 24 * 3600 * 1000).pending).toHaveLength(1);

    // Exactly 24:00:00 later with verified variant & confidence >= 2 -> MUST resolve!
    const attExact: AttemptRecord = { ...att10m, id: 'a24h', eventId: 'a24h', createdAt: new Date(t0 + 24 * 3600 * 1000).toISOString() };
    const closed = deriveConfirmationQueue([startAtt, attExact], allQs, t0 + 25 * 3600 * 1000);
    expect(closed.pending).toHaveLength(0);
    expect(closed.resolved).toHaveLength(1);
    expect(closed.resolved[0].resolvedByQuestionId).toBe('q_var');

    // Re-starring later re-opens cycle 2
    const reopen: AttemptRecord = { ...startAtt, id: 'aReopen', eventId: 'aReopen', createdAt: new Date(t0 + 48 * 3600 * 1000).toISOString() };
    const reopened = deriveConfirmationQueue([startAtt, attExact, reopen], allQs, t0 + 49 * 3600 * 1000);
    expect(reopened.pending).toHaveLength(1);
    expect(reopened.pending[0].cycleCount).toBe(2);
  });
});

describe('MedAtlas 2.1 — Section D: Histology OSPE Zero-Question Funnel Diagnostics', () => {
  it('D01: isolates exact blocking stages and returns only 1 valid station from mixed pool', () => {
    const report = diagnoseOspeZeroQuestions(
      [
        { id: 's_ok', hasReadableBlob: true, inSelectedScope: true, verificationStatus: 'mask_confirmed_exam_ready', verifiedPinCount: 1, verifiedRegionCount: 1 },
        { id: 's_ref', hasReadableBlob: true, isReferenceOnly: true, inSelectedScope: true, verificationStatus: 'mask_confirmed_exam_ready', verifiedPinCount: 1, verifiedRegionCount: 1 },
        { id: 's_unrev', hasReadableBlob: true, inSelectedScope: true, verificationStatus: 'pending_review', verifiedPinCount: 1, verifiedRegionCount: 0 },
        { id: 's_bad', hasReadableBlob: false, isCorrupted: true, inSelectedScope: true, verificationStatus: 'mask_confirmed_exam_ready', verifiedPinCount: 1, verifiedRegionCount: 0 },
      ],
      'verified_pin',
      5
    );
    expect(report.availableStations).toBe(1);
    expect(report.exclusionsByReason.readable_blob).toBe(1);
    expect(report.exclusionsByReason.non_reference).toBe(1);
    expect(report.exclusionsByReason.approved).toBe(1);
  });

  it('D02: reports empty pool clearly without throwing', () => {
    const report = diagnoseOspeZeroQuestions([], 'same_image_switch_structure', 5);
    expect(report.availableStations).toBe(0);
    expect(report.firstBlockingStage).toContain('0 張');
  });
});

describe('MedAtlas 2.1 — Section E: Independent 4-Service Local Diagnostics', () => {
  it('E01: never fakes Ollama as online when only Windows Sync Helper responds', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('11436')) return new Response('{"ok":true}', { status: 200 });
      if (url.includes('11434')) {
        return new Response(JSON.stringify({ models: [{ name: 'other-model:1b' }] }), { status: 200 });
      }
      if (url.includes('11435')) return new Response('busy', { status: 503 });
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    const results = await probeAllLocalServices({ textModel: 'qwen3:4b', fetchImpl: mockFetch });
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));

    expect(byId.windows_sync.status).toBe('reachable');
    expect(byId.text_ollama.status).toBe('model_missing');
    expect(byId.vision_ollama.status).toBe('busy');
    expect(byId.python_worker.status).toBe('cors_or_network_denied');
  });
});

describe('MedAtlas 2.1 — Section F: Rotation-Invariant Normalized Ink Coordinates', () => {
  it('F02: round-trips all corners and center within 1 CSS px across 0/90/180/270 deg', () => {
    const rotations: PageRotation[] = [0, 90, 180, 270];
    const samples = [
      { x: 0, y: 0 },
      { x: 800, y: 0 },
      { x: 0, y: 1000 },
      { x: 800, y: 1000 },
      { x: 400, y: 500 },
    ];
    for (const rot of rotations) {
      const vp = { width: 800, height: 1000, rotation: rot };
      for (const s of samples) {
        const norm = canvasToNormalizedPdf(s.x, s.y, vp);
        const back = normalizedPdfToCanvas(norm, vp);
        expect(Math.abs(back.x - s.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(back.y - s.y)).toBeLessThanOrEqual(1);
      }
    }
  });
});
