import type {
  AttemptRecord,
  ExamPaper,
  KnowledgePoint,
  Question,
  QuestionSourceCategory,
  ScoringRule,
} from '../types/models';

const GENERATED_CATEGORIES: ReadonlySet<QuestionSourceCategory> = new Set([
  'school_variant',
  'note_concept',
  'moex_extension',
]);

export interface GradeEvaluation {
  isCorrectForScore: boolean;
  creditType: 'earned' | 'bonus_all_credit' | 'incorrect';
  pointsEarned: number;
  pointsPossible: number;
  /** Strictly false for all_credit bonus items so freebies NEVER inflate mastery */
  countsTowardMastery: boolean;
}

function canonicalizeSelection(labels: string[]): string {
  return [...new Set(labels.map((s) => s.trim().toUpperCase()).filter(Boolean))]
    .sort()
    .join('');
}

/**
 * Evaluate an answer against official appeal/scoring rules:
 * - single: exact match against acceptedOptionLabels[0]
 * - any_of: single selected option matches any accepted label (e.g. M123 肌骨 #44 B or D)
 * - any_or_combo: matches any accepted canonical label/combo (e.g. 115-2 醫一 #63 B, D, or BD)
 * - all_credit: always awards exam score points, NEVER counts as mastered (e.g. 115-2 醫一 #66)
 */
export function evaluateAnswer(
  rule: ScoringRule,
  selectedLabels: string[],
  pointsWeight = 1.25
): GradeEvaluation {
  const normalizedSelected = canonicalizeSelection(selectedLabels);
  const acceptedSet = new Set(
    rule.acceptedOptionLabels.map((lbl) => canonicalizeSelection(lbl.split('')))
  );

  if (rule.type === 'all_credit') {
    return {
      isCorrectForScore: true,
      creditType: 'bonus_all_credit',
      pointsEarned: pointsWeight,
      pointsPossible: pointsWeight,
      countsTowardMastery: false,
    };
  }

  if (!normalizedSelected) {
    return {
      isCorrectForScore: false,
      creditType: 'incorrect',
      pointsEarned: 0,
      pointsPossible: pointsWeight,
      countsTowardMastery: false,
    };
  }

  let matched = false;
  if (rule.type === 'single' || rule.type === 'any_or_combo') {
    matched = acceptedSet.has(normalizedSelected);
  } else if (rule.type === 'any_of') {
    matched = normalizedSelected.length === 1 && acceptedSet.has(normalizedSelected);
  }

  return {
    isCorrectForScore: matched,
    creditType: matched ? 'earned' : 'incorrect',
    pointsEarned: matched ? pointsWeight : 0,
    pointsPossible: pointsWeight,
    countsTowardMastery: matched,
  };
}

export interface RateMetric {
  numerator: number;
  denominator: number;
  percentage: number | null; // null => "資料不足"
  display: string;
  windowLabel: string;
}

export function buildRateMetric(
  numerator: number,
  denominator: number,
  windowLabel = '全部期間'
): RateMetric {
  if (denominator <= 0) {
    return {
      numerator: 0,
      denominator: 0,
      percentage: null,
      display: '資料不足 (0/0)',
      windowLabel,
    };
  }
  const percentage = Math.round((numerator / denominator) * 1000) / 10;
  return {
    numerator,
    denominator,
    percentage,
    display: `${percentage.toFixed(1)}% (${numerator}/${denominator})`,
    windowLabel,
  };
}

export interface HighFrequencyStat {
  knowledgePointId: string;
  numeratorSittings: number;
  denominatorSittings: number;
  rateDisplay: string;
  coveredYears: number[];
  missingYears: number[];
}

export interface HighFrequencyOptions {
  /** Strictly separate official MOEX papers ('moex_official') vs school past exams ('school_past') */
  sourceCategory?: 'moex_official' | 'school_past';
  /** Optional subject filter before denominator calculation */
  subject?: ExamPaper['subject'];
  /** Exclude demo/test fixture questions (defaults to false for backward compatibility when omitted; MOEX stats pass true) */
  excludeTestFixtures?: boolean;
  /** Only count approved/verified questions (defaults to false when omitted; MOEX stats pass true) */
  verifiedOnly?: boolean;
}

/**
 * Compute true historical frequency for a knowledge point:
 * - Filters by sourceCategory, subject, and expectedYearRange BEFORE building the unique-sitting denominator
 * - Deduplicates multiple copies (blank/annotated/scan) via examInstanceId
 * - Strictly excludes generated/variant/extended-spotter questions (and test/unverified items when configured)
 * - Explicitly reports numerator, denominator, covered years, and missing years in [startYear..endYear]
 */
export function computeHighFrequencyStats(
  knowledgePointId: string,
  examPapers: ExamPaper[],
  questions: Question[],
  expectedYearRange?: { startYear: number; endYear: number },
  options?: HighFrequencyOptions
): HighFrequencyStat {
  // 1. Filter examPapers by source, subject, and year range BEFORE constructing denominator!
  const eligible = new Set(questions.filter(q =>
    q.sourceCategory === 'moex_official' && (!options?.excludeTestFixtures || !q.isTestFixture) &&
    (!options?.verifiedOnly || q.reviewStatus === 'approved')
  ).map(q => q.examInstanceId));
  const uniqueSittings = new Map<string, ExamPaper>();
  for (const paper of examPapers) {
    if (options?.excludeTestFixtures && paper.isTestFixture) continue;
    if (options?.sourceCategory === 'moex_official' && options.verifiedOnly && !eligible.has(paper.examInstanceId)) continue;
    if (options?.sourceCategory) {
      const targetPaperCat: ExamPaper['category'] =
        options.sourceCategory === 'moex_official' ? 'moex' : 'school';
      if (paper.category !== targetPaperCat) continue;
    }
    if (options?.subject && paper.subject !== options.subject) continue;
    if (expectedYearRange) {
      if (paper.year < expectedYearRange.startYear || paper.year > expectedYearRange.endYear) {
        continue;
      }
    }
    if (!uniqueSittings.has(paper.examInstanceId)) {
      uniqueSittings.set(paper.examInstanceId, paper);
    }
  }

  const denominatorSittings = uniqueSittings.size;
  const coveredYearsSet = new Set<number>();
  for (const p of uniqueSittings.values()) {
    coveredYearsSet.add(p.year);
  }

  // 2. Count ONLY eligible non-generated questions belonging to the filtered sittings
  const hitSittings = new Set<string>();
  for (const q of questions) {
    if (GENERATED_CATEGORIES.has(q.sourceCategory)) continue;
    if (q.sourceCategory === 'image_spotter') continue; // Extended spotter items never pollute MOEX/teacher frequency!
    if (options?.sourceCategory && q.sourceCategory !== options.sourceCategory) continue;
    if (options?.excludeTestFixtures && q.isTestFixture) continue;
    if (options?.verifiedOnly && q.reviewStatus !== 'approved') continue;
    if (!q.knowledgePointIds.includes(knowledgePointId)) continue;
    if (uniqueSittings.has(q.examInstanceId)) {
      hitSittings.add(q.examInstanceId);
    }
  }

  const coveredYears = [...coveredYearsSet].sort((a, b) => a - b);
  const missingYears: number[] = [];
  if (expectedYearRange) {
    for (let y = expectedYearRange.startYear; y <= expectedYearRange.endYear; y++) {
      if (!coveredYearsSet.has(y)) missingYears.push(y);
    }
  } else if (coveredYears.length >= 2) {
    for (let y = coveredYears[0]; y <= coveredYears[coveredYears.length - 1]; y++) {
      if (!coveredYearsSet.has(y)) missingYears.push(y);
    }
  }

  const windowLabel =
    options?.sourceCategory === 'moex_official'
      ? `國考原卷 (${expectedYearRange ? `${expectedYearRange.startYear}–${expectedYearRange.endYear}` : '全部'})`
      : '歷屆實考';
  const rate = buildRateMetric(hitSittings.size, denominatorSittings, windowLabel);
  return {
    knowledgePointId,
    numeratorSittings: hitSittings.size,
    denominatorSittings,
    rateDisplay: rate.display,
    coveredYears,
    missingYears,
  };
}

/**
 * Filter practice questions excluding holdout mock exam papers.
 */
export function filterRoutinePracticeQuestions(
  questions: Question[],
  examPapers: ExamPaper[]
): Question[] {
  const holdoutPaperIds = new Set(
    examPapers.filter((p) => p.holdoutForMock).map((p) => p.id)
  );
  return questions.filter(
    (q) => !holdoutPaperIds.has(q.examPaperId) && q.reviewStatus === 'approved'
  );
}

export interface ScoreBreakdownReport {
  mockRawScore: number;
  mockMaxScore: number;
  mockScorePercentage: number | null;
  unseenFirstAttemptRate: RateMetric;
  redoAccuracyRate: RateMetric;
  delayedRetentionRate: RateMetric;
  hintAssistedAccuracyRate: RateMetric;
  highConfidenceWrongCount: number;
  lowConfidenceCorrectCount: number;
  starredCorrectCount: number;
  guessedCorrectCount: number;
  independentConfidentCorrectCount: number;
  bonusAllCreditCount: number;
  top3WeakKnowledgePoints: Array<{
    knowledgePointId: string;
    title: string;
    lostPoints: number;
    wrongCount: number;
  }>;
  passRateNotice: string;
}

/**
 * Compute full independent score & analytics report with strict separation of metrics.
 * Never estimates national exam pass rate when unseen sample size < 30, and never guesses class rank.
 */
export function computePerformanceReport(
  attempts: AttemptRecord[],
  questions: Question[],
  knowledgePoints: KnowledgePoint[],
  windowLabel = '全部期間'
): ScoreBreakdownReport {
  const qMap = new Map(questions.map((q) => [q.id, q]));
  const kpMap = new Map(knowledgePoints.map((kp) => [kp.id, kp]));

  // Deduplicate by eventId first (idempotent replay safety)
  const uniqueByEvent = new Map<string, AttemptRecord>();
  for (const a of attempts) {
    const key = a.eventId || a.id;
    if (!uniqueByEvent.has(key)) uniqueByEvent.set(key, a);
  }

  // Sort chronologically to identify true first attempts & delayed retention (>= 24h)
  const sorted = [...uniqueByEvent.values()].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  let mockRawScore = 0;
  let mockMaxScore = 0;
  let bonusAllCreditCount = 0;

  let unseenNum = 0;
  let unseenDen = 0;
  let redoNum = 0;
  let redoDen = 0;
  let delayedNum = 0;
  let delayedDen = 0;
  let hintNum = 0;
  let hintDen = 0;
  let highConfidenceWrongCount = 0;
  let lowConfidenceCorrectCount = 0;
  let starredCorrectCount = 0;
  let guessedCorrectCount = 0;
  let independentConfidentCorrectCount = 0;

  const seenQuestionFirstTime = new Map<string, number>();
  const lostByKp = new Map<string, { lostPoints: number; wrongCount: number }>();

  for (const att of sorted) {
    const q = qMap.get(att.questionId);
    const ts = new Date(att.createdAt).getTime();

    if (att.mode === 'mock_exam') {
      mockRawScore += att.pointsEarned;
      mockMaxScore += att.pointsPossible;
    }

    if (att.creditType === 'bonus_all_credit') {
      bonusAllCreditCount += 1;
    }

    const isEarnedCorrect = att.creditType === 'earned';

    if (att.usedHint) {
      hintDen += 1;
      if (isEarnedCorrect) hintNum += 1;
    }

    if (att.creditType === 'incorrect' && att.confidence === 3) {
      highConfidenceWrongCount += 1;
    }
    if (isEarnedCorrect && att.confidence === 1) {
      lowConfidenceCorrectCount += 1;
    }
    if (isEarnedCorrect && att.isStarred) {
      starredCorrectCount += 1;
    }
    if (isEarnedCorrect && att.isGuessed) {
      guessedCorrectCount += 1;
    }
    if (
      isEarnedCorrect &&
      !att.usedHint &&
      !att.isStarred &&
      !att.isGuessed &&
      (att.confidence ?? 0) >= 2
    ) {
      independentConfidentCorrectCount += 1;
    }

    const prevTs = seenQuestionFirstTime.get(att.questionId);
    if (prevTs === undefined) {
      seenQuestionFirstTime.set(att.questionId, ts);
      // True unseen first attempt excludes seen_exact/seen_similar, hint-assisted, and bonus_all_credit
      if (
        att.exposureType === 'unseen' &&
        !att.usedHint &&
        att.creditType !== 'bonus_all_credit'
      ) {
        unseenDen += 1;
        if (isEarnedCorrect) unseenNum += 1;
      }
    } else {
      if (att.creditType !== 'bonus_all_credit') {
        redoDen += 1;
        if (isEarnedCorrect) redoNum += 1;
      }
      if (ts - prevTs >= 24 * 60 * 60 * 1000 && !att.usedHint && att.creditType !== 'bonus_all_credit') {
        delayedDen += 1;
        if (isEarnedCorrect) delayedNum += 1;
      }
    }

    // Track lost points per KP (exclude bonus_all_credit since no points lost, but only genuine misses)
    if (att.creditType === 'incorrect') {
      const kps = att.knowledgePointIds.length > 0 ? att.knowledgePointIds : (q?.knowledgePointIds ?? []);
      const lost = Math.max(0, att.pointsPossible - att.pointsEarned);
      for (const kpId of kps) {
        const cur = lostByKp.get(kpId) ?? { lostPoints: 0, wrongCount: 0 };
        cur.lostPoints += lost;
        cur.wrongCount += 1;
        lostByKp.set(kpId, cur);
      }
    }
  }

  const top3WeakKnowledgePoints = [...lostByKp.entries()]
    .sort((a, b) => b[1].lostPoints - a[1].lostPoints || b[1].wrongCount - a[1].wrongCount)
    .slice(0, 3)
    .map(([kpId, stat]) => ({
      knowledgePointId: kpId,
      title: kpMap.get(kpId)?.titleZh ?? kpId,
      lostPoints: Math.round(stat.lostPoints * 100) / 100,
      wrongCount: stat.wrongCount,
    }));

  const mockScorePercentage =
    mockMaxScore > 0 ? Math.round((mockRawScore / mockMaxScore) * 1000) / 10 : null;

  const passRateNotice =
    unseenDen < 30
      ? `未見題樣本不足（${unseenDen}/30），不推測國考通過率與班級排名。`
      : '已達基礎統計樣本，仍僅供個人趨勢參考，不推測班級排名。';

  return {
    mockRawScore: Math.round(mockRawScore * 100) / 100,
    mockMaxScore: Math.round(mockMaxScore * 100) / 100,
    mockScorePercentage,
    unseenFirstAttemptRate: buildRateMetric(unseenNum, unseenDen, windowLabel),
    redoAccuracyRate: buildRateMetric(redoNum, redoDen, windowLabel),
    delayedRetentionRate: buildRateMetric(delayedNum, delayedDen, windowLabel),
    hintAssistedAccuracyRate: buildRateMetric(hintNum, hintDen, windowLabel),
    highConfidenceWrongCount,
    lowConfidenceCorrectCount,
    starredCorrectCount,
    guessedCorrectCount,
    independentConfidentCorrectCount,
    bonusAllCreditCount,
    top3WeakKnowledgePoints,
    passRateNotice,
  };
}
