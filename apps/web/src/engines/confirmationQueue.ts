/**
 * MedAtlas 2.1 — Section B: Event-Replayed Confirmation Queue & 24h Closure Engine
 *
 * Fixes B02a–B02f:
 * - B02a: Excludes seen_exact variants and quarantines future-dated events (evMs > nowMs).
 * - B02b: Wrong answer on origin or its verified variant resets t0 to the wrong event time.
 * - B02c: Explicit parentQuestionId strictly wins over familyId (never cascades to siblings).
 *         If only familyId matches multiple pending tasks, treats as ambiguous and skips closure.
 * - B02d: Uncertain correct on a verified variant resets its parent task's t0 (never opens detached duplicate).
 * - B02e: ALWAYS requires non-empty overlapping knowledgePointIds between origin, variant, and attempt.
 * - B02f: Requires measured confidence >= 2 (enforced by classifyAttempt).
 */

import type { AttemptRecord, Question } from '../types/models';
import { classifyAttempt, type AttemptUncertaintyReason } from './attemptRules';

export const CONFIRMATION_WAIT_MS = 24 * 60 * 60 * 1000;

export interface ConfirmationTask {
  questionId: string;
  knowledgePointIds: string[];
  status: 'pending' | 'resolved';
  t0Ms: number;
  t0Iso: string;
  dueAtMs: number;
  dueAtIso: string;
  isDue: boolean;
  reasons: AttemptUncertaintyReason[];
  cycleCount: number;
  triggerEventId: string;
  resolvedByEventId?: string;
  resolvedByQuestionId?: string;
  resolvedAtIso?: string;
  eligibleVariantIds: string[];
  historyEventIds: string[];
}

export interface ConfirmationQueueSummary {
  pending: ConfirmationTask[];
  due: ConfirmationTask[];
  resolved: ConfirmationTask[];
  all: ConfirmationTask[];
  quarantinedFutureEventIds: string[];
}

type ExtQuestion = Question & { parentQuestionId?: string; familyId?: string };

function hasKpOverlap(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  return a.some((id) => b.includes(id));
}

function sameNormalizedStem(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  return norm(a) === norm(b);
}

/**
 * Determine whether `candidate` is a verified variant of `origin` question.
 * Explicit `parentQuestionId` strictly takes precedence over `familyId`.
 */
export function isVerifiedVariantOf(
  origin: Question | undefined,
  candidate: Question | undefined
): boolean {
  if (!origin || !candidate) return false;
  if (origin.id === candidate.id) return false;
  if (candidate.reviewStatus !== 'approved') return false;
  if (candidate.isTestFixture) return false;
  if (sameNormalizedStem(origin.stem, candidate.stem)) return false;

  // B02e: ALWAYS require non-empty overlapping knowledgePointIds
  if (!hasKpOverlap(origin.knowledgePointIds, candidate.knowledgePointIds)) return false;

  const o = origin as ExtQuestion;
  const c = candidate as ExtQuestion;

  // B02c: Explicit parentQuestionId ALWAYS wins over familyId
  if (c.parentQuestionId) return c.parentQuestionId === origin.id;
  if (o.parentQuestionId) return o.parentQuestionId === candidate.id;

  return Boolean(o.familyId && c.familyId && o.familyId === c.familyId);
}

/**
 * Resolve the single unambiguous pending task(s) targeted by `candidate`.
 * - Explicit parentQuestionId matches ONLY that parent.
 * - Family-only match resolves ONLY when exactly 1 pending task shares that familyId.
 */
function resolveTargetPendingTasks(
  candidate: Question,
  attemptKpIds: readonly string[],
  pendingTasks: ConfirmationTask[],
  qMap: Map<string, Question>
): ConfirmationTask[] {
  const c = candidate as ExtQuestion;
  const cKps = attemptKpIds.length > 0 ? attemptKpIds : candidate.knowledgePointIds;

  // B02e: Attempt itself must carry overlapping KP evidence
  if (cKps.length === 0) return [];

  // 1. Direct explicit parent link has highest priority (B02c)
  if (c.parentQuestionId) {
    return pendingTasks.filter((t) => {
      if (t.questionId !== c.parentQuestionId) return false;
      const origin = qMap.get(t.questionId);
      return (
        isVerifiedVariantOf(origin, candidate) &&
        hasKpOverlap(origin?.knowledgePointIds ?? [], cKps)
      );
    });
  }

  // 2. Reverse explicit parent link
  const reverseMatches = pendingTasks.filter((t) => {
    const origin = qMap.get(t.questionId) as ExtQuestion | undefined;
    if (!origin || origin.parentQuestionId !== candidate.id) return false;
    return isVerifiedVariantOf(origin, candidate) && hasKpOverlap(origin.knowledgePointIds, cKps);
  });
  if (reverseMatches.length > 0) return reverseMatches;

  // 3. Family-only fallback — ONLY allowed when unambiguous (exact count === 1)
  if (c.familyId) {
    const famMatches = pendingTasks.filter((t) => {
      const origin = qMap.get(t.questionId) as ExtQuestion | undefined;
      if (!origin || origin.familyId !== c.familyId) return false;
      return isVerifiedVariantOf(origin, candidate) && hasKpOverlap(origin.knowledgePointIds, cKps);
    });
    return famMatches.length === 1 ? famMatches : [];
  }

  return [];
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
    const pendingList = [...tasks.values()].filter((t) => t.status === 'pending');

    // Case 1: Uncertain correct answer (B02d: if it belongs to a pending parent task, reset parent t0!)
    if (cls.needsConfirmation) {
      const existing = tasks.get(att.questionId);
      const hasExplicitParent = Boolean((q as ExtQuestion | undefined)?.parentQuestionId);
      const targets =
        !existing && q && hasExplicitParent
          ? resolveTargetPendingTasks(q, att.knowledgePointIds, pendingList, qMap)
          : [];

      if (targets.length > 0) {
        for (const target of targets) {
          if (evMs >= target.t0Ms) {
            target.t0Ms = evMs;
            target.t0Iso = new Date(evMs).toISOString();
            target.dueAtMs = evMs + CONFIRMATION_WAIT_MS;
            target.dueAtIso = new Date(target.dueAtMs).toISOString();
            target.isDue = nowMs >= target.dueAtMs;
            target.reasons = [...new Set([...target.reasons, ...cls.reasons])];
            target.triggerEventId = evId;
          }
          target.historyEventIds.push(evId);
        }
        continue;
      }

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

    // Case 2 (B02b + B02c): Incorrect answer on origin OR its targeted verified variant resets t0!
    if (cls.isIncorrect && q) {
      const originTask = tasks.get(att.questionId);
      const targets = [
        ...(originTask && originTask.status === 'pending' ? [originTask] : []),
        ...resolveTargetPendingTasks(q, att.knowledgePointIds, pendingList, qMap),
      ];
      for (const task of new Set(targets)) {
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

    // Case 3: Independent confident correct answer -> resolve ONLY explicit/unambiguous targeted task >= 24h UTC
    if (cls.isIndependentConfidentCorrect && q) {
      if (att.exposureType === 'seen_exact') continue;
      const targets = resolveTargetPendingTasks(q, att.knowledgePointIds, pendingList, qMap);
      for (const task of targets) {
        if (task.questionId === att.questionId) continue;
        if (evMs - task.t0Ms < CONFIRMATION_WAIT_MS) continue;
        task.status = 'resolved';
        task.isDue = false;
        task.resolvedByEventId = evId;
        task.resolvedByQuestionId = att.questionId;
        task.resolvedAtIso = att.createdAt;
        task.historyEventIds.push(evId);
      }
    }
  }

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
