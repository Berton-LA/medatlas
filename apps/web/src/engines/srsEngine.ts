import type { ExposureType, KnowledgePoint, SrsState } from '../types/models';

export interface SrsReviewInput {
  knowledgePointId: string;
  recallPassed: boolean;
  variantQuestionCorrect: boolean;
  usedHint: boolean;
  exposureType: ExposureType;
  creditType: 'earned' | 'bonus_all_credit' | 'incorrect';
  isStarred?: boolean;
  isGuessed?: boolean;
  wasHighConfidenceMisconception?: boolean;
  nowIso?: string;
}

export interface SrsReviewResult {
  nextState: SrsState;
  rewardMessage?: string;
  masteryAdvancementBlockedReason?: string;
  needsConfirmation?: boolean;
  reviewReason?: string;
}

export function createInitialSrsState(kpId: string, nowIso = new Date().toISOString()): SrsState {
  return {
    knowledgePointId: kpId,
    stabilityDays: 1,
    difficulty: 5.0,
    reps: 0,
    lapses: 0,
    dueAt: nowIso,
    lastRecallPassed: false,
    delayedCorrectCount: 0,
    resolvedHighConfidenceMisconceptions: 0,
  };
}

/**
 * Knowledge-point level FSRS-inspired scheduler.
 * Anti-gaming rules from MedAtlas v2 / 2.0 spec:
 * 1. Re-drilling the exact same seen question NEVER advances mastery/stability.
 * 2. Bonus all_credit questions NEVER advance mastery.
 * 3. Hint-assisted, starred, or guessed correct answers KEEP exam score points,
 *    but enter the confirmation queue instead of advancing full mastery.
 * 4. Restrained gamification rewards ONLY delayed recall success or resolving a high-confidence misconception.
 */
export function scheduleKnowledgePointReview(
  prev: SrsState | undefined,
  input: SrsReviewInput
): SrsReviewResult {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const nowMs = new Date(nowIso).getTime();
  const base = prev ? { ...prev } : createInitialSrsState(input.knowledgePointId, nowIso);

  if (input.creditType === 'bonus_all_credit') {
    return {
      nextState: base,
      masteryAdvancementBlockedReason: '一律給分／送分題僅計入模考分數，不標記為已精熟。',
    };
  }

  if (input.exposureType === 'seen_exact') {
    return {
      nextState: base,
      masteryAdvancementBlockedReason: '重複刷同一道已看過原題不提升精熟度，請先閉卷回想並挑戰未見變化題。',
    };
  }

  const elapsedHours = base.lastReviewedAt
    ? (nowMs - new Date(base.lastReviewedAt).getTime()) / (1000 * 60 * 60)
    : 0;
  const isDelayedReview = base.reps > 0 && elapsedHours >= 24;

  const confirmReasons: string[] = [];
  if (input.isStarred) confirmReasons.push('答對但打星號（需確認）');
  if (input.isGuessed) confirmReasons.push('猜答命中（需獨立再測）');
  if (input.usedHint) confirmReasons.push('使用提示後答對');

  const isUncertainCorrect =
    input.creditType === 'earned' && (Boolean(input.isStarred) || Boolean(input.isGuessed) || input.usedHint);

  const fullSuccess =
    input.recallPassed &&
    input.variantQuestionCorrect &&
    !input.usedHint &&
    !input.isStarred &&
    !input.isGuessed;
  const partialSuccess = (input.recallPassed || input.variantQuestionCorrect || isUncertainCorrect) && !fullSuccess;

  let nextStability = base.stabilityDays;
  let nextDifficulty = base.difficulty;
  let nextReps = base.reps;
  let nextLapses = base.lapses;
  let rewardMessage: string | undefined;

  if (fullSuccess) {
    nextReps += 1;
    nextDifficulty = Math.max(1.5, Math.round((base.difficulty - 0.35) * 10) / 10);
    nextStability =
      base.reps === 0
        ? 1
        : base.reps === 1
          ? 3
          : Math.min(180, Math.round(base.stabilityDays * (2.2 - (nextDifficulty - 1) * 0.08)));

    if (isDelayedReview) {
      base.delayedCorrectCount += 1;
      rewardMessage = '延遲提取成功（≥24 小時後無提示答對）';
    }
    if (input.wasHighConfidenceMisconception) {
      base.resolvedHighConfidenceMisconceptions += 1;
      rewardMessage = '成功改正先前的高信心迷思！';
    }
  } else if (isUncertainCorrect) {
    nextStability = 1;
    nextDifficulty = Math.min(10, Math.round((base.difficulty + 0.2) * 10) / 10);
  } else if (partialSuccess) {
    nextStability = Math.max(1, Math.round(base.stabilityDays * 0.8));
    nextDifficulty = Math.min(10, Math.round((base.difficulty + 0.3) * 10) / 10);
  } else {
    nextLapses += 1;
    nextStability = 1;
    nextDifficulty = Math.min(10, Math.round((base.difficulty + 0.8) * 10) / 10);
  }

  const dueAt = new Date(nowMs + nextStability * 24 * 60 * 60 * 1000).toISOString();

  return {
    nextState: {
      ...base,
      stabilityDays: nextStability,
      difficulty: nextDifficulty,
      reps: nextReps,
      lapses: nextLapses,
      lastReviewedAt: nowIso,
      dueAt,
      lastRecallPassed: input.recallPassed,
    },
    rewardMessage,
    needsConfirmation: isUncertainCorrect,
    reviewReason: isUncertainCorrect
      ? `${confirmReasons.join('、')} → 保留得分，排入 1 天後再測確認`
      : fullSuccess
        ? `獨立無提示答對 → 間隔延長至 ${nextStability} 天`
        : '答錯或未完成獨立回想 → 排入 1 天後優先複習',
  };
}

/**
 * Manually adjust next due date by N days.
 */
export function overrideSrsDueDays(state: SrsState, daysFromNow: number, nowIso = new Date().toISOString()): SrsState {
  const safeDays = Math.max(1, Math.min(365, Math.round(daysFromNow)));
  const dueAt = new Date(new Date(nowIso).getTime() + safeDays * 24 * 60 * 60 * 1000).toISOString();
  return {
    ...state,
    stabilityDays: safeDays,
    dueAt,
  };
}

/**
 * Export knowledge points as standard Anki-compatible UTF-8 TSV.
 */
export function exportKnowledgePointsToAnkiTsv(
  knowledgePoints: KnowledgePoint[],
  srsStates: SrsState[]
): string {
  const srsMap = new Map(srsStates.map((s) => [s.knowledgePointId, s]));
  const header = '#separator:tab\n#html:false\n#columns:Front\tBack\tTags';
  const rows = knowledgePoints.map((kp) => {
    const s = srsMap.get(kp.id);
    const front = `[${kp.subject}] ${kp.titleZh} (${kp.titleEn}) — 閉卷回想核心機轉與易混淆點`;
    const back = [
      `何以如此：${kp.whyItWorks}`,
      `英文術語：${kp.keyTermsEn.join(', ')}`,
      `易混淆點：${kp.confusablePoints.join('；')}`,
      s ? `目前間隔：${s.stabilityDays} 天（延遲答對 ${s.delayedCorrectCount} 次）` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const tags = `MedAtlas ${kp.subject} ${kp.moexSubject.replace(/[（）]/g, '')}`;
    return `${front.replace(/\t|\n/g, ' ')}\t${back.replace(/\t|\n/g, ' ')}\t${tags}`;
  });
  return [header, ...rows].join('\n');
}
