/**
 * MedAtlas 2.1 — Section A: Unified Attempt Classification & Mock Exam Rollup Rules
 *
 * Shared pure rules used by BOTH practice (QuestionBankCenter) and timed mock exams
 * (CoachExam / coach.ts) so scoring, uncertain confirmation, and SRS advancement agree everywhere.
 */

import type { AttemptRecord } from '../types/models';

export type AttemptUncertaintyReason = 'starred' | 'guessed' | 'low_confidence' | 'used_hint';

export interface ClassifiedAttempt {
  isEarnedCorrect: boolean;
  isIncorrect: boolean;
  isBonusAllCredit: boolean;
  isStarred: boolean;
  isGuessed: boolean;
  usedHint: boolean;
  isLowConfidence: boolean;
  /** True when correct answer has ANY uncertainty/assistance reason -> keeps score, blocks reps advance */
  needsConfirmation: boolean;
  /** Deduplicated uncertainty reasons for confirmation queue */
  reasons: AttemptUncertaintyReason[];
  /** True ONLY for earned correct, no hint, not starred, not guessed, measured confidence 2 or 3 */
  isIndependentConfidentCorrect: boolean;
  /** Priority for collapsing multiple questions of the SAME KP inside one exam submit */
  srsPriority: 0 | 1 | 2 | 3; // 3=incorrect, 2=needs_confirmation, 1=independent_correct, 0=bonus/ignored
}

export function classifyAttempt(
  att: Pick<
    AttemptRecord,
    'creditType' | 'confidence' | 'usedHint' | 'isStarred' | 'isGuessed' | 'measured'
  >
): ClassifiedAttempt {
  const isBonusAllCredit = att.creditType === 'bonus_all_credit';
  const isEarnedCorrect = att.creditType === 'earned';
  const isIncorrect = att.creditType === 'incorrect';

  // Preserve null as unmeasured; treat confidence === 1 as explicit low/guess
  const measuredConf =
    att.confidence === null || att.confidence === undefined
      ? null
      : att.measured === false && att.confidence === 2
        ? null
        : att.confidence;

  const isLowConfidence = measuredConf === 1;
  const isStarred = Boolean(att.isStarred);
  const usedHint = Boolean(att.usedHint);
  // Explicit guess OR selecting confidence === 1 ("猜測")
  const isGuessed = Boolean(att.isGuessed) || isLowConfidence;

  const reasons: AttemptUncertaintyReason[] = [];
  if (isStarred) reasons.push('starred');
  if (isGuessed) reasons.push('guessed');
  if (isLowConfidence && !reasons.includes('guessed')) reasons.push('low_confidence');
  if (usedHint) reasons.push('used_hint');

  const needsConfirmation = isEarnedCorrect && reasons.length > 0;
  const isIndependentConfidentCorrect =
    isEarnedCorrect &&
    !usedHint &&
    !isStarred &&
    !isGuessed &&
    (measuredConf === 2 || measuredConf === 3);

  const srsPriority: 0 | 1 | 2 | 3 = isBonusAllCredit
    ? 0
    : isIncorrect
      ? 3
      : needsConfirmation
        ? 2
        : 1;

  return {
    isEarnedCorrect,
    isIncorrect,
    isBonusAllCredit,
    isStarred,
    isGuessed,
    usedHint,
    isLowConfidence,
    needsConfirmation,
    reasons,
    isIndependentConfidentCorrect,
    srsPriority,
  };
}

/**
 * Deterministic, order-independent comparison for choosing which attempt governs a KP's
 * single SRS update inside one mock exam submission:
 * Priority: incorrect (3) > needs_confirmation (2) > independent_correct (1) > bonus (0)
 */
export function pickHigherPriorityAttempt(
  current: AttemptRecord | undefined,
  candidate: AttemptRecord
): AttemptRecord {
  if (!current) return candidate;
  const curP = classifyAttempt(current).srsPriority;
  const candP = classifyAttempt(candidate).srsPriority;
  if (candP > curP) return candidate;
  if (candP < curP) return current;

  // For equal priority (e.g. both independent_correct), valid unseen/seen_similar ALWAYS beats seen_exact
  const curValid = current.exposureType !== 'seen_exact' ? 1 : 0;
  const candValid = candidate.exposureType !== 'seen_exact' ? 1 : 0;
  if (candValid > curValid) return candidate;
  if (candValid < curValid) return current;

  // Stable questionId tie-breaker so shuffling exam question order NEVER changes the result
  const qCmp = candidate.questionId.localeCompare(current.questionId);
  if (qCmp !== 0) return qCmp < 0 ? candidate : current;
  return candidate.eventId.localeCompare(current.eventId) < 0 ? candidate : current;
}

/**
 * Format uncertainty reasons in Traditional Chinese for UI display.
 */
export function formatUncertaintyReasons(reasons: readonly AttemptUncertaintyReason[]): string {
  const map: Record<AttemptUncertaintyReason, string> = {
    starred: '標星待查',
    guessed: '猜測命中',
    low_confidence: '低信心',
    used_hint: '使用提示',
  };
  return [...new Set(reasons.map((r) => map[r]))].join('、');
}
