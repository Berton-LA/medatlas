/**
 * MedAtlas 2.1 — Section B: Event-Replayed Confirmation Queue & 24h Closure Engine
 *
 * - Strictly separates: pending (待確認), due (>=24h UTC), resolved (已解除), all (全部歷史).
 * - Uses UTC elapsed milliseconds (>= 86,400,000 ms), NEVER calendar-day shortcuts.
 * - Auto-closure requires:
 *   1. Elapsed UTC time >= 24h since task's latest uncertain event (t0)
 *   2. An approved VARIANT question (different questionId, linked via parentQuestionId / familyId)
 *   3. Earned correct, measured confidence >= 2, !usedHint, !isStarred, !isGuessed
 * - Re-doing seen_exact or unlinked chapter questions NEVER closes a confirmation task.
 * - Idempotent by eventId and resilient to out-of-order offline delivery.
 */

import type { AttemptRecord, Question } from '../types/models';
import { classifyAttempt, type AttemptUncertaintyReason } from './attemptRules';

export const CONFIRMATION_WAIT_MS = 24 * 60 * 60 * 1000;

export interface ConfirmationTask {
  /** Stable task key per original question ID */
  questionId: string;
  knowledgePointIds: string[];
  status: 'pending' | 'resolved';
  /** Timestamp (ms UTC) when the current confirmation wait window started */
  t0Ms: number;
  t0Iso: string;
  /** Earliest UTC timestamp eligible for auto-closure */
  dueAtMs: number;
  dueAtIso: string;
  isDue: boolean;
  /** Latest merged uncertainty reasons */
  reasons: AttemptUncertaintyReason[];
  /** Number of times this question entered or reset confirmation */
  cycleCount: number;
  /** Source attempt eventId that started/reset the current cycle */
  triggerEventId: string;
  /** Attempt eventId that closed this task (if resolved) */
  resolvedByEventId?: string;
  resolvedByQuestionId?: string;
  resolvedAtIso?: string;
  /** Verified variant questions available to close this task */
  eligibleVariantIds: string[];
  /** Complete audit trail of events affecting this task */
  historyEventIds: string[];
}

export interface ConfirmationQueueSummary {
  pending: ConfirmationTask[];
  due: ConfirmationTask[];
  resolved: ConfirmationTask[];
  all: ConfirmationTask[];
  quarantinedFutureEventIds: string[];
}

/**
 * Determine whether `candidate` is a verified variant of `origin` question.
 * Simple shared tags, cross-KP unrelated familyIds, or identical stems with reordered options are NEVER enough.
 */
export function isVerifiedVariantOf(
  origin: Question | undefined,
  candidate: Question | undefined
): boolean {
  if (!origin || !candidate) return false;
  if (origin.id === candidate.id) return false;
  if (candidate.reviewStatus !== 'approved') return false;
  if (candidate.isTestFixture) return false;

  // Reject identical normalized stems (e.g. duplicated IDs or shuffled options)
  const normStem = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  if (normStem(origin.stem) === normStem(candidate.stem)) return false;

  // Require at least one overlapping knowledge point when both carry KP IDs
  if (origin.knowledgePointIds.length > 0 && candidate.knowledgePointIds.length > 0) {
    const overlap = candidate.knowledgePointIds.some((id) => origin.knowledgePointIds.includes(id));
    if (!overlap) return false;
  }

  const originExt = origin as Question & { parentQuestionId?: string; familyId?: string };
  const candExt = candidate as Question & { parentQuestionId?: string; familyId?: string };

  // Explicit parent/child or shared familyId link required
  if (candExt.parentQuestionId && candExt.parentQuestionId === origin.id) return true;
  if (originExt.parentQuestionId && originExt.parentQuestionId === candidate.id) return true;
  if (originExt.familyId && candExt.familyId && originExt.familyId === candExt.familyId) return true;
  return false;
}

/**
 * Replay all AttemptRecords deterministically to derive the full confirmation queue.
 */
export function deriveConfirmationQueue(
  attempts: readonly AttemptRecord[],
  questions: readonly Question[],
  nowMs: number = Date.now()
): ConfirmationQueueSummary {
  const qMap = new Map(questions.map((q) => [q.id, q]));

  // 1. Deduplicate strictly by eventId
  const uniqueMap = new Map<string, AttemptRecord>();
  for (const a of attempts) {
    const key = a.eventId || a.id;
    if (!uniqueMap.has(key)) uniqueMap.set(key, a);
  }

  // 2. Sort chronologically (UTC) with stable eventId tie-breaker
  const sorted = [...uniqueMap.values()].sort((a, b) => {
    const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (diff !== 0) return diff;
    return (a.eventId || a.id).localeCompare(b.eventId || b.id);
  });

  const tasks = new Map<string, ConfirmationTask>();
  const quarantinedFutureEventIds: string[] = [];

  const findVariants = (qId: string): string[] => {
    const origin = qMap.get(qId);
    if (!origin) return [];
    return questions.filter((cand) => isVerifiedVariantOf(origin, cand)).map((c) => c.id);
  };

  for (const att of sorted) {
    const evId = att.eventId || att.id;
    const evMs = Date.parse(att.createdAt);
    if (!Number.isFinite(evMs)) continue;

    // B02a: Quarantine future-dated events so clock anomalies can NEVER prematurely close tasks
    if (evMs > nowMs) {
      quarantinedFutureEventIds.push(evId);
      continue;
    }

    const cls = classifyAttempt(att);
    if (cls.isBonusAllCredit) continue;

    const q = qMap.get(att.questionId);

    // Case 1: Uncertain correct answer -> open OR reset confirmation task for THIS question
    if (cls.needsConfirmation) {
      const existing = tasks.get(att.questionId);
      const dueMs = evMs + CONFIRMATION_WAIT_MS;
      if (!existing) {
        tasks.set(att.questionId, {
          questionId: att.questionId,
          knowledgePointIds: att.knowledgePointIds,
          status: 'pending',
          t0Ms: evMs,
          t0Iso: att.createdAt,
          dueAtMs: dueMs,
          dueAtIso: new Date(dueMs).toISOString(),
          isDue: nowMs >= dueMs,
          reasons: [...cls.reasons],
          cycleCount: 1,
          triggerEventId: evId,
          eligibleVariantIds: findVariants(att.questionId),
          historyEventIds: [evId],
        });
      } else {
        const wasResolved = existing.status === 'resolved';
        existing.status = 'pending';
        existing.t0Ms = Math.max(existing.t0Ms, evMs);
        existing.t0Iso = new Date(existing.t0Ms).toISOString();
        existing.dueAtMs = existing.t0Ms + CONFIRMATION_WAIT_MS;
        existing.dueAtIso = new Date(existing.dueAtMs).toISOString();
        existing.isDue = nowMs >= existing.dueAtMs;
        existing.reasons = [...new Set([...existing.reasons, ...cls.reasons])];
        existing.cycleCount = wasResolved ? existing.cycleCount + 1 : existing.cycleCount;
        existing.triggerEventId = evId;
        existing.resolvedByEventId = undefined;
        existing.resolvedByQuestionId = undefined;
        existing.resolvedAtIso = undefined;
        existing.historyEventIds.push(evId);
      }
      continue;
    }

    // Case 2 (B02b): Incorrect answer on origin OR any verified variant resets t0 to this event time!
    if (cls.isIncorrect && q) {
      for (const task of tasks.values()) {
        if (task.status !== 'pending') continue;
        const origin = qMap.get(task.questionId);
        const matchesOrigin = task.questionId === att.questionId;
        const matchesVariant = isVerifiedVariantOf(origin, q);
        if (!matchesOrigin && !matchesVariant) continue;
        if (evMs > task.t0Ms) {
          task.t0Ms = evMs;
          task.t0Iso = new Date(evMs).toISOString();
          task.dueAtMs = evMs + CONFIRMATION_WAIT_MS;
          task.dueAtIso = new Date(task.dueAtMs).toISOString();
          task.isDue = nowMs >= task.dueAtMs;
          task.triggerEventId = evId;
        }
        task.historyEventIds.push(evId);
      }
      continue;
    }

    // Case 3: Independent confident correct answer -> check if it closes any pending VARIANT task >= 24h UTC
    if (cls.isIndependentConfidentCorrect && q) {
      // B02a: seen_exact attempts (even on a variant) NEVER close a confirmation task
      if (att.exposureType === 'seen_exact') continue;

      for (const task of tasks.values()) {
        if (task.status !== 'pending') continue;
        if (task.questionId === att.questionId) continue; // seen_exact NEVER closes!
        if (evMs - task.t0Ms < CONFIRMATION_WAIT_MS) continue; // must be full 24h UTC!

        const origin = qMap.get(task.questionId);
        if (!isVerifiedVariantOf(origin, q)) continue;

        // Verified closure!
        task.status = 'resolved';
        task.isDue = false;
        task.resolvedByEventId = evId;
        task.resolvedByQuestionId = att.questionId;
        task.resolvedAtIso = att.createdAt;
        task.historyEventIds.push(evId);
      }
    }
  }

  // Recompute isDue against current nowMs
  const all = [...tasks.values()]
    .map((t) => ({
      ...t,
      isDue: t.status === 'pending' && nowMs >= t.dueAtMs,
    }))
    .sort((a, b) => a.dueAtMs - b.dueAtMs || a.questionId.localeCompare(b.questionId));

  return {
    pending: all.filter((t) => t.status === 'pending'),
    due: all.filter((t) => t.status === 'pending' && t.isDue),
    resolved: all.filter((t) => t.status === 'resolved'),
    all,
    quarantinedFutureEventIds,
  };
}
