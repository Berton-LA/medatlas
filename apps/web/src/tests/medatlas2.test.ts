import { describe, expect, it } from 'vitest';
import { computePerformanceReport } from '../engines/scoringEngine';
import { scheduleKnowledgePointReview } from '../engines/srsEngine';
import {
  CONFUSABLE_CONCEPT_PAIRS,
  KNOWLEDGE_ATLAS_SYSTEMS,
  evaluateKpMastery6,
} from '../engines/knowledgeAtlas2Engine';
import { computeAchievements } from '../engines/achievementsEngine';
import type { AttemptRecord, KnowledgePoint, Question, SrsState } from '../types/models';

const makeKp = (id: string, titleZh: string, titleEn: string): KnowledgePoint => ({
  id,
  titleZh,
  titleEn,
  subject: 'IMMUNO_MICRO',
  moexSubject: '醫學（二）',
  courseIds: ['c1'],
  blockIds: ['b1'],
  examScopeIds: ['e1'],
  whyItWorks: 'test',
  keyTermsEn: [titleEn],
  confusablePoints: [],
  readingGoals: [],
});

const makeAttempt = (overrides: Partial<AttemptRecord>): AttemptRecord => ({
  id: 'att_1',
  eventId: 'evt_1',
  deviceId: 'dev_test',
  questionId: 'q_1',
  knowledgePointIds: ['kp_1'],
  selectedLabels: ['A'],
  isCorrect: true,
  creditType: 'earned',
  pointsEarned: 1,
  pointsPossible: 1,
  confidence: 3,
  usedHint: false,
  isStarred: false,
  isGuessed: false,
  exposureType: 'unseen',
  errorReasons: [],
  durationMs: 5000,
  questionVersion: 'v1',
  mode: 'mock_exam',
  createdAt: '2026-12-27T08:00:00Z',
  ...overrides,
});

describe('MedAtlas 2.0 · §11–12 Starred, Guessed & Delayed Recall SRS', () => {
  it('preserves score but queues starred correct answers for 1-day confirmation without advancing mastery', () => {
    const res = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp_1',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      isStarred: true,
      exposureType: 'unseen',
      creditType: 'earned',
      nowIso: '2026-12-27T08:00:00Z',
    });
    expect(res.needsConfirmation).toBe(true);
    expect(res.nextState.reps).toBe(0);
    expect(res.nextState.stabilityDays).toBe(1);
    expect(res.reviewReason).toContain('打星號');
  });

  it('queues guessed correct answers for confirmation and advances full success when independent >=24h later', () => {
    const guessed = scheduleKnowledgePointReview(undefined, {
      knowledgePointId: 'kp_2',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      isGuessed: true,
      exposureType: 'unseen',
      creditType: 'earned',
      nowIso: '2026-12-27T08:00:00Z',
    });
    expect(guessed.needsConfirmation).toBe(true);
    expect(guessed.nextState.reps).toBe(0);

    const independent1 = scheduleKnowledgePointReview(guessed.nextState, {
      knowledgePointId: 'kp_2',
      recallPassed: true,
      variantQuestionCorrect: true,
      usedHint: false,
      exposureType: 'seen_similar',
      creditType: 'earned',
      nowIso: '2026-12-28T09:00:00Z',
    });
    expect(independent1.needsConfirmation).toBe(false);
    expect(independent1.nextState.reps).toBe(1);
  });
});

describe('MedAtlas 2.0 · §19 Independent Second-Calculation Verification (4-Question Case)', () => {
  it('computes 3/4 (75%) exam score, 1/4 (25%) independent confident correct, deduplicates replay, and shows 資料不足 for delayed recall', () => {
    const kps = [makeKp('kp_1', '考點一', 'KP1')];
    const qs: Question[] = [];

    const fourAttempts: AttemptRecord[] = [
      // Q1: independent confident correct
      makeAttempt({ id: 'a1', eventId: 'evt_q1', questionId: 'q1', isCorrect: true, creditType: 'earned', confidence: 3, usedHint: false, isStarred: false, isGuessed: false }),
      // Q2: starred correct
      makeAttempt({ id: 'a2', eventId: 'evt_q2', questionId: 'q2', isCorrect: true, creditType: 'earned', confidence: 2, usedHint: false, isStarred: true, isGuessed: false }),
      // Q3: hint-assisted correct
      makeAttempt({ id: 'a3', eventId: 'evt_q3', questionId: 'q3', isCorrect: true, creditType: 'earned', confidence: 2, usedHint: true, isStarred: false, isGuessed: false }),
      // Q4: wrong
      makeAttempt({ id: 'a4', eventId: 'evt_q4', questionId: 'q4', isCorrect: false, creditType: 'incorrect', pointsEarned: 0, confidence: 3, errorReasons: ['confusion'] }),
    ];

    // Replay duplicate eventId for Q2!
    const withDuplicate = [...fourAttempts, { ...fourAttempts[1], id: 'a2_dup' }];

    const report = computePerformanceReport(withDuplicate, qs, kps);

    // Independent manual math check:
    const dedup = new Map<string, AttemptRecord>();
    for (const a of withDuplicate) if (!dedup.has(a.eventId)) dedup.set(a.eventId, a);
    const manualList = [...dedup.values()];
    const manualDen = manualList.length;
    const manualScore = manualList.filter((a) => a.isCorrect).length;
    const manualIndepConf = manualList.filter((a) => a.isCorrect && !a.usedHint && !a.isStarred && !a.isGuessed && (a.confidence ?? 0) >= 2).length;
    const manualReasons = manualList.filter((a) => a.isStarred || a.usedHint || !a.isCorrect).length;

    expect(manualDen).toBe(4);
    expect(manualScore).toBe(3);
    expect(manualIndepConf).toBe(1);
    expect(manualReasons).toBe(3);

    expect(report.mockRawScore).toBe(3);
    expect(report.mockMaxScore).toBe(4);
    expect(report.mockScorePercentage).toBe(75);
    expect(report.independentConfidentCorrectCount).toBe(1);
    expect(report.starredCorrectCount).toBe(1);
    expect(report.hintAssistedAccuracyRate.denominator).toBe(1);
    expect(report.delayedRetentionRate.percentage).toBeNull();
    expect(report.delayedRetentionRate.display).toContain('資料不足');
  });
});

describe('MedAtlas 2.0 · §08 13-System Knowledge Atlas, 6-State Mastery & §12 Confusables', () => {
  it('contains all 13 medical systems and all 5 required confusable concept pairs', () => {
    expect(KNOWLEDGE_ATLAS_SYSTEMS).toHaveLength(13);
    const ids = KNOWLEDGE_ATLAS_SYSTEMS.map((s) => s.id);
    for (const req of [
      'cardiovascular',
      'respiratory',
      'digestive',
      'nervous',
      'musculoskeletal',
      'urinary',
      'reproductive',
      'endocrine',
      'immune',
      'hematology',
      'integumentary',
      'cell_mol',
      'biochem',
    ]) {
      expect(ids).toContain(req);
    }

    const titles = CONFUSABLE_CONCEPT_PAIRS.map((c) => c.title).join(' ');
    expect(titles).toContain('SRP');
    expect(titles).toContain('NLS');
    expect(titles).toContain('Aminoacyl-tRNA');
    expect(titles).toContain('FljA');
    expect(titles).toContain('MHC');
    expect(titles).toContain('神經損傷');
  });

  it('distinguishes not_learned, not_proficient (starred), needs_review (wrong), mastered, and mastered_may_forget', () => {
    expect(evaluateKpMastery6('kp_none', [], []).status).toBe('not_learned');
    expect(evaluateKpMastery6('kp_star', [makeAttempt({ knowledgePointIds: ['kp_star'], isStarred: true })], []).status).toBe('not_proficient');
    expect(evaluateKpMastery6('kp_wrong', [makeAttempt({ knowledgePointIds: ['kp_wrong'], isCorrect: false, creditType: 'incorrect' })], []).status).toBe('needs_review');

    const nowMs = new Date('2026-12-27T12:00:00Z').getTime();
    const srsFuture: SrsState = {
      knowledgePointId: 'kp_m',
      stabilityDays: 7,
      difficulty: 4,
      reps: 3,
      lapses: 0,
      dueAt: '2027-01-03T12:00:00Z',
      lastRecallPassed: true,
      delayedCorrectCount: 1,
      resolvedHighConfidenceMisconceptions: 0,
    };
    expect(evaluateKpMastery6('kp_m', [makeAttempt({ knowledgePointIds: ['kp_m'] })], [srsFuture], nowMs).status).toBe('mastered');

    const srsPast: SrsState = { ...srsFuture, knowledgePointId: 'kp_old', dueAt: '2026-12-20T12:00:00Z' };
    expect(evaluateKpMastery6('kp_old', [makeAttempt({ knowledgePointIds: ['kp_old'] })], [srsPast], nowMs).status).toBe('mastered_may_forget');
  });
});

describe('MedAtlas 2.0 · §18 Event-Deduplicated Achievements', () => {
  it('never double-counts duplicate eventIds and never grants XP for exploration alone', () => {
    const exploreOnly = computeAchievements([], [], 10);
    expect(exploreOnly.verifiedXp).toBe(0);
    expect(exploreOnly.badges.find((b) => b.id === 'atlas_explorer')?.unlocked).toBe(true);
    expect(exploreOnly.badges.find((b) => b.id === 'first_recall')?.unlocked).toBe(false);

    const a1 = makeAttempt({ eventId: 'evt_unique_1' });
    const withDup = computeAchievements([a1, { ...a1, id: 'dup_copy' }], [], 0);
    expect(withDup.uniqueAttemptCount).toBe(1);
    expect(withDup.verifiedXp).toBe(10);
  });
});
