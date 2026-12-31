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

describe('2.1 跨日確認與任務歸屬 (B02c, B02d, B02e, B02f)', () => {
  const t = Date.parse('2026-12-25T00:00:00Z');
  const at = (h: number) => t + h * 3_600_000;
  const ans = (id: string, q: string, h: number, extra: Partial<AttemptRecord> = {}) =>
    makeAtt(id, q, 'K', new Date(at(h)).toISOString(), extra);
  const a = makeQ('A', 'K');
  const v = (id: string) => makeQ(id, 'K', { parentQuestionId: 'A' });
  const star = ans('s', 'A', 0, { isStarred: true });

  it('B02c 明確指向 A 的 V 不得連帶解除 B（亂序重送一致；V 答錯也不重設 B）', () => {
    const qs = [
      makeQ('A', 'K', { familyId: 'F' }),
      makeQ('B', 'K', { familyId: 'F' }),
      makeQ('V', 'K', { familyId: 'F', parentQuestionId: 'A' }),
    ];
    const b = ans('b', 'B', 0, { isStarred: true });
    const ok = ans('v', 'V', 24, { exposureType: 'seen_similar' });
    for (const events of [[star, b, ok], [ok, b, star, ok]]) {
      const r = deriveConfirmationQueue(events, qs, at(25));
      expect(r.resolved.map((x) => x.questionId)).toEqual(['A']);
      expect(r.pending.map((x) => x.questionId)).toEqual(['B']);
    }
    const wrongV = ans('vw', 'V', 12, { isCorrect: false, creditType: 'incorrect', pointsEarned: 0 });
    const rw = deriveConfirmationQueue([star, b, wrongV], qs, at(25));
    expect(rw.pending.find((x) => x.questionId === 'A')?.dueAtMs).toBe(at(36));
    expect(rw.pending.find((x) => x.questionId === 'B')?.dueAtMs).toBe(at(24));
  });

  it('B02d 第 23 小時再次猜對，原任務須等到第 47 小時（46:59:59 不解除）', () => {
    const qs = [a, v('V'), v('W'), v('X')];
    const events = [
      star,
      ans('v', 'V', 23, { confidence: 1, exposureType: 'seen_similar' }),
      ans('w', 'W', 24, { exposureType: 'seen_similar' }),
    ];
    const r = deriveConfirmationQueue(events, qs, at(24));
    expect(r.pending.find((x) => x.questionId === 'A')?.dueAtMs).toBe(at(47));
    expect(r.resolved).toHaveLength(0);

    // 46:59:59 must NOT resolve
    const xEarly = makeAtt('xe', 'X', 'K', new Date(at(47) - 1000).toISOString(), { exposureType: 'seen_similar' });
    expect(deriveConfirmationQueue([...events, xEarly], qs, at(47)).resolved).toHaveLength(0);

    // Exactly 47:00:00 resolves A
    const x = ans('x', 'X', 47, { exposureType: 'seen_similar' });
    const done = deriveConfirmationQueue([...events, x], qs, at(47));
    expect(done.resolved.find((y) => y.questionId === 'A')?.resolvedByEventId).toBe('x');
  });

  it('B02e 無考點證據不得解除，補足同考點才可解除', () => {
    for (const keys of [[], ['Z'], ['K']] as string[][]) {
      const qs = [a, { ...v('V'), knowledgePointIds: keys }];
      const ok = ans('v', 'V', 24, { knowledgePointIds: keys, exposureType: 'seen_similar' });
      const r = deriveConfirmationQueue([star, ok], qs, at(24));
      expect(r.resolved).toHaveLength(keys.includes('K') ? 1 : 0);
    }
  });

  it('B02f measured=false 且 confidence=3 不可自動解除待確認', () => {
    const qs = [a, v('V')];
    const unmeasured = ans('u', 'V', 24, {
      measured: false,
      confidence: 3,
      exposureType: 'seen_similar',
    });
    const r = deriveConfirmationQueue([star, unmeasured], qs, at(25));
    expect(r.pending).toHaveLength(1);
    expect(r.resolved).toHaveLength(0);
  });
});

describe('Section 00.4 — F01b & E01a Verification', () => {
  it('E01a: /api/tags listing a model returns model_found_untested (NEVER ok/inference_ok)', async () => {
    const { probeSingleLocalService } = await import('../engines/localServiceDiag');
    const mockFetch = async () =>
      new Response(JSON.stringify({ models: [{ name: 'qwen3:4b' }] }), { status: 200 });
    const res = await probeSingleLocalService('text_ollama', {
      expectedModel: 'qwen3:4b',
      fetchImpl: mockFetch as typeof fetch,
    });
    expect(res.status).toBe('model_found_untested');
    expect(res.detail).toContain('尚未執行推論測試');
  });

  it('F01b: PDF export renders a single-point pen tap without skipping or throwing', async () => {
    const { exportAnnotatedPdfBytes } = await import('../engines/inkCoords');
    const { PDFDocument } = await import('pdf-lib');
    const basePdf = await PDFDocument.create();
    basePdf.addPage([400, 600]);
    const baseBytes = await basePdf.save();

    const outBytes = await exportAnnotatedPdfBytes(baseBytes, [
      {
        id: 'layer_dot',
        materialId: 'mat_dot',
        versionId: 'v1',
        pageNum: 1,
        strokes: [
          {
            strokeId: 'stk_dot',
            tool: 'pen',
            color: '#ef4444',
            widthNorm: 0.01,
            points: [{ u: 0.25, v: 0.5, pressure: 0.7 }],
            createdAt: '2026-12-28T00:00:00Z',
          },
        ],
        occlusions: [],
        updatedAt: '2026-12-28T00:00:00Z',
      },
    ]);
    // Verify exported PDF contains a non-trivial content stream (single dot circle operator drawn)
    expect(outBytes.byteLength).toBeGreaterThan(baseBytes.byteLength);
  });

  it('F01b landscape 800x400: Canvas and PDF stroke width helper match identically (no 2x mismatch)', async () => {
    const { computeStrokeDiameterPx } = await import('../engines/inkCoords');
    const pressure = 0.7;
    const widthNorm = 0.01;
    const portraitD = computeStrokeDiameterPx(widthNorm, 400, 600, pressure);
    const landscapeD = computeStrokeDiameterPx(widthNorm, 800, 400, pressure);
    // Both have short side = 400, so radius must be identical: (400 * 0.01 * (0.65 + 0.7 * 0.7)) / 2 = 2.28
    expect(portraitD / 2).toBeCloseTo(2.28, 2);
    expect(landscapeD / 2).toBeCloseTo(2.28, 2);
  });
});

describe('B02 同一卷與一對多關聯', () => {
  const start = Date.parse('2026-12-20T00:00:00Z');
  const at = (h: number) => start + h * 3600000;
  const questions = [
    makeQ('A', 'K'),
    makeQ('V', 'K', { parentQuestionId: 'A' }),
    makeQ('W', 'K', { parentQuestionId: 'A' }),
  ];
  const mark = (q: string) =>
    makeAtt('s-' + q, q, 'K', new Date(start).toISOString(), { isStarred: true });
  const exam = (idx: number, q: string, extra: Partial<AttemptRecord> = {}) =>
    makeAtt('answer-run-' + idx, q, 'K', new Date(at(24)).toISOString(), {
      mode: 'mock_exam',
      mockSessionId: 'run',
      questionVersion: 'snapshot-run',
      ...extra,
    });

  it('B02 同卷一對一錯，互換題序均保留 A 到第 48 小時', () => {
    const wrong: Partial<AttemptRecord> = {
      selectedLabels: ['B'],
      creditType: 'incorrect',
      isCorrect: false,
      pointsEarned: 0,
    };
    for (const [i, j] of [
      [0, 1],
      [1, 0],
    ]) {
      const ok = exam(i, 'W');
      const miss = exam(j, 'V', wrong);
      for (const events of [
        [mark('A'), ok, miss],
        [miss, ok, mark('A'), miss],
      ]) {
        const r = deriveConfirmationQueue(events, questions, at(25));
        expect(r.pending.map((x) => [x.questionId, x.dueAtMs])).toEqual([['A', at(48)]]);
        expect(r.resolved).toHaveLength(0);
      }
    }
  });

  it('B02 子題 V 和 W 都待確認，無指定任務的父題 A 不得一次結案', () => {
    const a = exam(0, 'A');
    for (const events of [
      [mark('V'), mark('W'), a],
      [a, mark('W'), mark('V'), a],
    ]) {
      const r = deriveConfirmationQueue(events, questions, at(25));
      expect(r.pending.map((x) => x.questionId).sort()).toEqual(['V', 'W']);
      expect(r.resolved).toHaveLength(0);
    }
  });

  it('B02 正對照，有唯一父題 A，合格的 V 可解除一次', () => {
    const ok = exam(0, 'V');
    const r = deriveConfirmationQueue([mark('A'), ok, ok], questions, at(25));
    expect(r.pending).toHaveLength(0);
    expect(r.resolved.map((x) => x.questionId)).toEqual(['A']);
  });

  it('B02 指定目標任務 V 時僅解除 V，保留 W 待確認', () => {
    const targetedA = exam(0, 'A', {
      targetConfirmationQuestionId: 'V',
    } as Partial<AttemptRecord>);
    const r = deriveConfirmationQueue([mark('V'), mark('W'), targetedA], questions, at(25));
    expect(r.pending.map((x) => x.questionId)).toEqual(['W']);
    expect(r.resolved.map((x) => x.questionId)).toEqual(['V']);
    expect(r.ambiguousEventIds).toHaveLength(0);
  });

  it('B02 不同 mockSessionId 即使時間相同也不得合併', () => {
    const wrong: Partial<AttemptRecord> = {
      selectedLabels: ['B'],
      creditType: 'incorrect',
      isCorrect: false,
      pointsEarned: 0,
    };
    // Session 's1' at hour 24: wrong on V; Session 's2' at hour 24: independent correct on W
    const s1 = makeAtt('e-s1', 'V', 'K', new Date(at(24)).toISOString(), {
      mode: 'mock_exam',
      mockSessionId: 's1',
      ...wrong,
    });
    const s2 = makeAtt('e-s2', 'W', 'K', new Date(at(24)).toISOString(), {
      mode: 'mock_exam',
      mockSessionId: 's2',
    });
    const r = deriveConfirmationQueue([mark('A'), s1, s2], questions, at(25));
    // s1 precedes s2 by eventId -> s1 resets A to h24 (so s2 at h24 < h24+24h cannot resolve A)
    expect(r.pending.map((x) => [x.questionId, x.dueAtMs])).toEqual([['A', at(48)]]);
    expect(r.resolved).toHaveLength(0);
  });

  it('E01a: runMinimalInferenceTest returns inference_ok only on valid non-empty output', async () => {
    const { runMinimalInferenceTest } = await import('../engines/localServiceDiag');
    const okFetch = async () =>
      new Response(JSON.stringify({ message: { content: 'pong' }, done: true }), { status: 200 });
    const okRes = await runMinimalInferenceTest('text_ollama', {
      model: 'qwen3:4b',
      fetchImpl: okFetch as typeof fetch,
    });
    expect(okRes.status).toBe('inference_ok');

    const emptyFetch = async () =>
      new Response(JSON.stringify({ message: { content: '   ' }, done: true }), { status: 200 });
    const emptyRes = await runMinimalInferenceTest('text_ollama', {
      model: 'qwen3:4b',
      fetchImpl: emptyFetch as typeof fetch,
    });
    expect(emptyRes.status).toBe('capability_mismatch');

    const busyFetch = async () => new Response('busy', { status: 503 });
    const busyRes = await runMinimalInferenceTest('vision_ollama', {
      fetchImpl: busyFetch as typeof fetch,
    });
    expect(busyRes.status).toBe('busy');

    const errFetch = async () => new Response('boom', { status: 500 });
    const errRes = await runMinimalInferenceTest('text_ollama', {
      fetchImpl: errFetch as typeof fetch,
    });
    expect(errRes.status).toBe('unreachable');
  });
});
