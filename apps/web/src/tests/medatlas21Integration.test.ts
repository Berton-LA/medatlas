import { describe, expect, it } from 'vitest';
import type { AttemptRecord, Question } from '../types/models';
import { classifyAttempt, pickHigherPriorityAttempt } from '../engines/attemptRules';
import { deriveConfirmationQueue } from '../engines/confirmationQueue';
import { scheduleKnowledgePointReview } from '../engines/srsEngine';
import { diagnoseOspeZeroQuestions } from '../engines/ospeDiagnosis';

function makeQ(id: string, kpId: string, extra?: Partial<Question> & { parentQuestionId?: string; familyId?: string }): Question {
  return {
    id,
    examPaperId: 'paper_fix',
    examInstanceId: 'inst_fix',
    originalNumber: 1,
    sourceCategory: 'school_past',
    yearSessionLabel: 'FIX',
    subject: 'IMMUNO_MICRO',
    knowledgePointIds: [kpId],
    stem: `Unique synthetic stem for ${id}`,
    options: [
      { label: 'A', text: 'Alpha' },
      { label: 'B', text: 'Beta' },
    ],
    originalAnswerLabels: ['A'],
    scoringRule: { type: 'single', acceptedOptionLabels: ['A'], sourceRef: 'fix' },
    difficulty: 2,
    reviewStatus: 'approved',
    pointsWeight: 1,
    ...extra,
  } as Question;
}

function makeAtt(id: string, qId: string, kpId: string, iso: string, extra?: Partial<AttemptRecord>): AttemptRecord {
  return {
    id,
    eventId: id,
    deviceId: 'dev_fix',
    questionId: qId,
    knowledgePointIds: [kpId],
    selectedLabels: ['A'],
    isCorrect: true,
    creditType: 'earned',
    pointsEarned: 1,
    pointsPossible: 1,
    confidence: 3,
    usedHint: false,
    exposureType: 'unseen',
    errorReasons: [],
    durationMs: 2000,
    measured: true,
    questionVersion: 'v1',
    mode: 'study',
    createdAt: iso,
    ...extra,
  };
}

describe('Section 00.2 Counterexamples — A02a, A03a, B01a, B02a, B02b', () => {
  it('A02a: selecting confidence=1 (low/guess) WITHOUT explicit isGuessed toggle still scores 1, blocks reps, and queues confirmation', () => {
    const att = makeAtt('a02a', 'q1', 'kp1', '2026-12-28T00:00:00Z', {
      confidence: 1,
      isGuessed: false,
      isStarred: false,
    });
    const cls = classifyAttempt(att);
    expect(cls.isGuessed).toBe(true);
    expect(cls.needsConfirmation).toBe(true);
    expect(cls.isIndependentConfidentCorrect).toBe(false);

    const srs = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp1',
      recallPassed: cls.isEarnedCorrect,
      variantQuestionCorrect: cls.isEarnedCorrect,
      usedHint: cls.usedHint,
      isStarred: cls.isStarred,
      isGuessed: cls.isGuessed,
      exposureType: att.exposureType,
      creditType: att.creditType,
      nowIso: att.createdAt,
    });
    expect(att.pointsEarned).toBe(1);
    expect(srs.nextState.reps).toBe(0);
    expect(srs.nextState.stabilityDays).toBe(1);
    expect(srs.needsConfirmation).toBe(true);

    const q = makeQ('q1', 'kp1');
    const queue = deriveConfirmationQueue([att], [q], Date.parse('2026-12-28T01:00:00Z'));
    expect(queue.pending).toHaveLength(1);
    expect(queue.pending[0].questionId).toBe('q1');
  });

  it('A03a: seen_exact NEVER masks an unseen independent correct in the same exam submit regardless of question order', () => {
    const seenExact = makeAtt('answer-run-0', 'q_old', 'kp_shared', '2026-12-28T00:00:00Z', {
      exposureType: 'seen_exact',
    });
    const unseenNew = makeAtt('answer-run-1', 'q_new', 'kp_shared', '2026-12-28T00:00:00Z', {
      exposureType: 'unseen',
    });

    // Regardless of which came first (or which has lower positional eventId)
    expect(pickHigherPriorityAttempt(seenExact, unseenNew).questionId).toBe('q_new');
    expect(pickHigherPriorityAttempt(unseenNew, seenExact).questionId).toBe('q_new');

    // Same exposure & priority -> deterministic by questionId, NOT positional eventId
    const aPos0 = makeAtt('answer-run-0', 'q_b', 'kp_shared', '2026-12-28T00:00:00Z');
    const aPos1 = makeAtt('answer-run-1', 'q_a', 'kp_shared', '2026-12-28T00:00:00Z');
    expect(pickHigherPriorityAttempt(aPos0, aPos1).questionId).toBe('q_a');
    expect(pickHigherPriorityAttempt(aPos1, aPos0).questionId).toBe('q_a');
  });

  it('B01a: resolving a starred question via a 24h+ verified variant empties pending and keeps resolved history', () => {
    const t0 = Date.parse('2026-12-26T00:00:00Z');
    const qOrig = makeQ('q_orig', 'kp_mhc', { familyId: 'fam_mhc' });
    const qVar = makeQ('q_var', 'kp_mhc', { parentQuestionId: 'q_orig', familyId: 'fam_mhc' });

    const aStar = makeAtt('a_star', 'q_orig', 'kp_mhc', new Date(t0).toISOString(), { isStarred: true });
    const aResolve = makeAtt('a_res', 'q_var', 'kp_mhc', new Date(t0 + 24 * 3600 * 1000).toISOString(), {
      exposureType: 'unseen',
      confidence: 3,
    });

    const queue = deriveConfirmationQueue([aStar, aResolve], [qOrig, qVar], t0 + 25 * 3600 * 1000);
    expect(queue.pending).toHaveLength(0);
    expect(queue.resolved).toHaveLength(1);
    expect(queue.all).toHaveLength(1);
    expect(queue.resolved[0].questionId).toBe('q_orig');
    expect(queue.resolved[0].resolvedByQuestionId).toBe('q_var');
  });

  it('B02a: rejects seen_exact variants and ignores future-dated events from closing tasks prematurely', () => {
    const t0 = Date.parse('2026-12-27T00:00:00Z');
    const qOrig = makeQ('q_orig', 'kp_mhc', { familyId: 'fam_mhc' });
    const qVar = makeQ('q_var', 'kp_mhc', { parentQuestionId: 'q_orig', familyId: 'fam_mhc' });

    const aStar = makeAtt('a_star', 'q_orig', 'kp_mhc', new Date(t0).toISOString(), { isStarred: true });

    // Variant marked seen_exact -> MUST NOT resolve
    const aSeenVar = makeAtt('a_seen_var', 'q_var', 'kp_mhc', new Date(t0 + 25 * 3600 * 1000).toISOString(), {
      exposureType: 'seen_exact',
      confidence: 3,
    });
    const resSeen = deriveConfirmationQueue([aStar, aSeenVar], [qOrig, qVar], t0 + 26 * 3600 * 1000);
    expect(resSeen.pending).toHaveLength(1);
    expect(resSeen.resolved).toHaveLength(0);

    // Future event dated +24h when `nowMs` is only +1h -> MUST NOT close prematurely!
    const aFuture = makeAtt('a_future', 'q_var', 'kp_mhc', new Date(t0 + 24 * 3600 * 1000).toISOString(), {
      exposureType: 'unseen',
      confidence: 3,
    });
    const resFuture = deriveConfirmationQueue([aStar, aFuture], [qOrig, qVar], t0 + 1 * 3600 * 1000);
    expect(resFuture.pending).toHaveLength(1);
    expect(resFuture.resolved).toHaveLength(0);
    expect(resFuture.quarantinedFutureEventIds).toContain('a_future');
  });

  it('B02b: wrong answer on a related variant at hour 23 resets t0 to hour 23 so closure requires hour 47', () => {
    const t0 = Date.parse('2026-12-26T00:00:00Z');
    const qOrig = makeQ('q_orig', 'kp_mhc', { familyId: 'fam_mhc' });
    const qVar1 = makeQ('q_var1', 'kp_mhc', { parentQuestionId: 'q_orig', familyId: 'fam_mhc' });
    const qVar2 = makeQ('q_var2', 'kp_mhc', { parentQuestionId: 'q_orig', familyId: 'fam_mhc' });

    const aStar = makeAtt('a_star', 'q_orig', 'kp_mhc', new Date(t0).toISOString(), { isStarred: true });
    const aWrong23 = makeAtt('a_wrong23', 'q_var1', 'kp_mhc', new Date(t0 + 23 * 3600 * 1000).toISOString(), {
      isCorrect: false,
      creditType: 'incorrect',
      pointsEarned: 0,
    });
    const aRight24 = makeAtt('a_right24', 'q_var2', 'kp_mhc', new Date(t0 + 24 * 3600 * 1000).toISOString(), {
      exposureType: 'unseen',
      confidence: 3,
    });

    // At hour 24, only 1 hour passed since hour 23 wrong answer -> MUST remain pending!
    const at24 = deriveConfirmationQueue([aStar, aWrong23, aRight24], [qOrig, qVar1, qVar2], t0 + 25 * 3600 * 1000);
    expect(at24.pending).toHaveLength(1);
    expect(at24.resolved).toHaveLength(0);
    expect(at24.pending[0].t0Ms).toBe(t0 + 23 * 3600 * 1000);
    expect(at24.pending[0].dueAtMs).toBe(t0 + 47 * 3600 * 1000);

    // At hour 47, valid variant resolves cleanly!
    const aRight47 = makeAtt('a_right47', 'q_var2', 'kp_mhc', new Date(t0 + 47 * 3600 * 1000).toISOString(), {
      exposureType: 'unseen',
      confidence: 3,
    });
    const at47 = deriveConfirmationQueue([aStar, aWrong23, aRight24, aRight47], [qOrig, qVar1, qVar2], t0 + 48 * 3600 * 1000);
    expect(at47.pending).toHaveLength(0);
    expect(at47.resolved).toHaveLength(1);
  });

  it('D-rule: confirmation mask alone cannot substitute for manual approval', () => {
    const report = diagnoseOspeZeroQuestions(
      [
        {
          id: 'mask_only_unapproved',
          hasReadableBlob: true,
          inSelectedScope: true,
          verificationStatus: 'pending_review',
          hasConfirmedMask: true,
          verifiedPinCount: 1,
          verifiedRegionCount: 0,
        },
      ],
      'verified_pin',
      1
    );
    expect(report.availableStations).toBe(0);
    expect(report.exclusionsByReason.approved).toBe(1);
  });
});

describe('Section 00.2 Counterexample — F01a: Pointer-ID Lifecycle Guard', () => {
  it('F01a: ignores secondary finger/palm move/up while pen stroke is active and preserves single pen tap dots', async () => {
    const {
      createIdlePointerState,
      shouldAcceptPointerDown,
      isMatchingActivePointer,
      shouldCommitStrokePointCount,
    } = await import('../engines/inkPointer');

    const state = createIdlePointerState();
    // Pen pointerId=1 starts drawing
    expect(shouldAcceptPointerDown(state, 1, 'pen')).toBe(true);
    state.pointerId = 1;
    state.pointerType = 'pen';

    // Pen moves to 10, 20, 30
    expect(isMatchingActivePointer(state, 1)).toBe(true);

    // Second finger pointerId=2 touches down, moves to 90, and lifts -> ALL ignored!
    expect(shouldAcceptPointerDown(state, 2, 'touch')).toBe(false);
    expect(isMatchingActivePointer(state, 2)).toBe(false);

    // Single pen tap (1 point) commits cleanly!
    expect(shouldCommitStrokePointCount(1)).toBe(true);
    expect(shouldCommitStrokePointCount(3)).toBe(true);
    expect(shouldCommitStrokePointCount(0)).toBe(false);
  });
});
