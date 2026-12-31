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
  ambiguousEventIds: string[];
}

type ExtQuestion = Question & { parentQuestionId?: string; familyId?: string };
type ExtAttempt = AttemptRecord & { targetConfirmationQuestionId?: string };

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
 * Resolve at most ONE unambiguous pending task targeted by `candidate`.
 * - Explicit `targetConfirmationQuestionId` (from a task's "Start Variant" entry) narrows strictly to that task.
 * - Explicit `parentQuestionId` matches ONLY that parent.
 * - Reverse explicit parent link (multiple children V, W pointing to A) resolves ONLY when unambiguous (count === 1).
 * - Family-only match resolves ONLY when unambiguous (exact count === 1).
 */
function resolveTargetPendingTasks(
  candidate: Question,
  attemptKpIds: readonly string[],
  pendingTasks: ConfirmationTask[],
  qMap: Map<string, Question>,
  targetTaskQuestionId?: string
): { targets: ConfirmationTask[]; ambiguous: boolean } {
  const c = candidate as ExtQuestion;
  const cKps = attemptKpIds.length > 0 ? attemptKpIds : candidate.knowledgePointIds;

  // B02e: Attempt itself must carry overlapping KP evidence
  if (cKps.length === 0) return { targets: [], ambiguous: false };

  const scopedPending = targetTaskQuestionId
    ? pendingTasks.filter((t) => t.questionId === targetTaskQuestionId)
    : pendingTasks;

  // 1. Direct explicit parent link has highest priority (B02c)
  if (c.parentQuestionId) {
    const direct = scopedPending.filter((t) => {
      if (t.questionId !== c.parentQuestionId) return false;
      const origin = qMap.get(t.questionId);
      return (
        isVerifiedVariantOf(origin, candidate) &&
        hasKpOverlap(origin?.knowledgePointIds ?? [], cKps)
      );
    });
    return { targets: direct, ambiguous: false };
  }

  // 2. Reverse explicit parent link — NEVER resolve multiple pending children at once!
  const reverseMatches = scopedPending.filter((t) => {
    const origin = qMap.get(t.questionId) as ExtQuestion | undefined;
    if (!origin || origin.parentQuestionId !== candidate.id) return false;
    return isVerifiedVariantOf(origin, candidate) && hasKpOverlap(origin.knowledgePointIds, cKps);
  });
  if (reverseMatches.length === 1) return { targets: reverseMatches, ambiguous: false };
  if (reverseMatches.length > 1) return { targets: [], ambiguous: true };

  // 3. Family-only fallback — ONLY allowed when unambiguous (exact count === 1)
  if (c.familyId) {
    const famMatches = scopedPending.filter((t) => {
      const origin = qMap.get(t.questionId) as ExtQuestion | undefined;
      if (!origin || origin.familyId !== c.familyId) return false;
      return isVerifiedVariantOf(origin, candidate) && hasKpOverlap(origin.knowledgePointIds, cKps);
    });
    if (famMatches.length === 1) return { targets: famMatches, ambiguous: false };
    if (famMatches.length > 1) return { targets: [], ambiguous: true };
  }

  return { targets: [], ambiguous: false };
}

/**
 * Replay all AttemptRecords deterministically to derive the full confirmation queue.
 * Events sharing the same `mockSessionId` are evaluated against the pre-session task snapshot
 * and merged per task with precedence: incorrect > uncertain correct > independent confident correct.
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
  const ambiguousEventIds: string[] = [];

  const findVariants = (qId: string): string[] => {
    const origin = qMap.get(qId);
    if (!origin) return [];
    return questions.filter((cand) => isVerifiedVariantOf(origin, cand)).map((c) => c.id);
  };

  // 3. Group valid events into batches:
  //    - events with a mockSessionId share a batch ONLY with the same deviceId + mockSessionId
  //      (different mockSessionIds at identical timestamps stay strictly separate!)
  //    - standalone events remain single-element batches in chronological order
  const validEvents: Array<{ att: AttemptRecord; evId: string; evMs: number }> = [];
  for (const att of sorted) {
    const evId = att.eventId || att.id;
    const evMs = Date.parse(att.createdAt);
    if (!Number.isFinite(evMs)) continue;
    // B02a: Quarantine future-dated events so clock anomalies can NEVER prematurely close tasks
    if (evMs > nowMs) {
      quarantinedFutureEventIds.push(evId);
      continue;
    }
    validEvents.push({ att, evId, evMs });
  }

  const batches: Array<Array<{ att: AttemptRecord; evId: string; evMs: number }>> = [];
  const sessionBatchIndex = new Map<string, number>();
  for (const item of validEvents) {
    const sid = item.att.mockSessionId;
    if (sid) {
      const key = `${item.att.deviceId ?? ''}::${sid}::${item.evMs}`;
      const existingIdx = sessionBatchIndex.get(key);
      if (existingIdx !== undefined) {
        batches[existingIdx].push(item);
        continue;
      }
      sessionBatchIndex.set(key, batches.length);
    }
    batches.push([item]);
  }

  type PendingEffect = {
    priority: 1 | 2 | 3; // 3 = incorrect, 2 = uncertain, 1 = independent confident correct
    evId: string;
    evMs: number;
    att: AttemptRecord;
    reasons: AttemptUncertaintyReason[];
  };

  for (const batch of batches) {
    const pendingSnapshot = [...tasks.values()].filter((t) => t.status === 'pending');
    const effectsByTask = new Map<string, PendingEffect[]>();
    const newTaskEvents: Array<{ att: AttemptRecord; evId: string; evMs: number; reasons: AttemptUncertaintyReason[] }> = [];

    const pushEffect = (taskId: string, effect: PendingEffect) => {
      const list = effectsByTask.get(taskId);
      if (list) list.push(effect);
      else effectsByTask.set(taskId, [effect]);
    };

    for (const { att, evId, evMs } of batch) {
      const cls = classifyAttempt(att);
      if (cls.isBonusAllCredit) continue;

      const q = qMap.get(att.questionId);
      const explicitTarget = (att as ExtAttempt).targetConfirmationQuestionId;

      // Case 1: Uncertain correct answer
      if (cls.needsConfirmation) {
        const existing = tasks.get(att.questionId);
        const hasExplicitParent = Boolean((q as ExtQuestion | undefined)?.parentQuestionId);
        if (!existing && q && hasExplicitParent) {
          const { targets, ambiguous } = resolveTargetPendingTasks(
            q,
            att.knowledgePointIds,
            pendingSnapshot,
            qMap,
            explicitTarget
          );
          if (ambiguous) ambiguousEventIds.push(evId);
          if (targets.length > 0) {
            for (const target of targets) {
              pushEffect(target.questionId, { priority: 2, evId, evMs, att, reasons: [...cls.reasons] });
            }
            continue;
          }
        }
        if (existing) {
          pushEffect(existing.questionId, { priority: 2, evId, evMs, att, reasons: [...cls.reasons] });
        } else {
          newTaskEvents.push({ att, evId, evMs, reasons: [...cls.reasons] });
        }
        continue;
      }

      // Case 2 (B02b + B02c): Incorrect answer on origin OR its targeted verified variant resets t0!
      if (cls.isIncorrect && q) {
        const originTask = tasks.get(att.questionId);
        const { targets: relTargets, ambiguous } = resolveTargetPendingTasks(
          q,
          att.knowledgePointIds,
          pendingSnapshot,
          qMap,
          explicitTarget
        );
        if (ambiguous) ambiguousEventIds.push(evId);
        const combined = new Set<string>();
        if (originTask && originTask.status === 'pending') combined.add(originTask.questionId);
        for (const t of relTargets) combined.add(t.questionId);
        for (const tid of combined) {
          pushEffect(tid, { priority: 3, evId, evMs, att, reasons: [] });
        }
        continue;
      }

      // Case 3: Independent confident correct answer -> resolve ONLY explicit/unambiguous targeted task >= 24h UTC
      if (cls.isIndependentConfidentCorrect && q) {
        if (att.exposureType === 'seen_exact') continue;
        const { targets, ambiguous } = resolveTargetPendingTasks(
          q,
          att.knowledgePointIds,
          pendingSnapshot,
          qMap,
          explicitTarget
        );
        if (ambiguous) ambiguousEventIds.push(evId);
        for (const task of targets) {
          if (task.questionId === att.questionId) continue;
          if (evMs - task.t0Ms < CONFIRMATION_WAIT_MS) continue;
          pushEffect(task.questionId, { priority: 1, evId, evMs, att, reasons: [] });
        }
      }
    }

    // Apply aggregated per-task effects (at most one state decision per task per batch!)
    for (const [taskId, list] of effectsByTask.entries()) {
      const task = tasks.get(taskId);
      if (!task) continue;
      // Record every event ID in deterministic order for auditability
      for (const e of list) {
        if (!task.historyEventIds.includes(e.evId)) {
          task.historyEventIds.push(e.evId);
        }
      }
      const maxPrio = Math.max(...list.map((e) => e.priority)) as 1 | 2 | 3;
      const winning = list
        .filter((e) => e.priority === maxPrio)
        .sort((a, b) => b.evMs - a.evMs || a.evId.localeCompare(b.evId))[0];

      if (maxPrio === 3) {
        // Incorrect wins: keep/reset task t0 to evMs (never resolve)
        if (winning.evMs > task.t0Ms) {
          task.t0Ms = winning.evMs;
          task.t0Iso = new Date(winning.evMs).toISOString();
          task.dueAtMs = winning.evMs + CONFIRMATION_WAIT_MS;
          task.dueAtIso = new Date(task.dueAtMs).toISOString();
          task.isDue = nowMs >= task.dueAtMs;
          task.triggerEventId = winning.evId;
        }
      } else if (maxPrio === 2) {
        // Uncertain correct wins over independent correct: reopen or extend t0
        const wasResolved = task.status === 'resolved';
        const mergedReasons = list.filter((e) => e.priority === 2).flatMap((e) => e.reasons);
        task.status = 'pending';
        if (winning.evMs >= task.t0Ms) {
          task.t0Ms = winning.evMs;
          task.t0Iso = new Date(winning.evMs).toISOString();
          task.dueAtMs = winning.evMs + CONFIRMATION_WAIT_MS;
          task.dueAtIso = new Date(task.dueAtMs).toISOString();
          task.isDue = nowMs >= task.dueAtMs;
          task.triggerEventId = winning.evId;
        }
        task.reasons = [...new Set([...task.reasons, ...mergedReasons])];
        if (wasResolved) task.cycleCount += 1;
        task.resolvedByEventId = undefined;
        task.resolvedByQuestionId = undefined;
        task.resolvedAtIso = undefined;
      } else if (maxPrio === 1 && task.status === 'pending') {
        // Independent confident correct resolves only when no higher-priority effect happened in the same batch
        task.status = 'resolved';
        task.isDue = false;
        task.resolvedByEventId = winning.evId;
        task.resolvedByQuestionId = winning.att.questionId;
        task.resolvedAtIso = winning.att.createdAt;
      }
    }

    // Create any brand-new tasks from uncertain answers in this batch
    for (const item of newTaskEvents) {
      const { att, evId, evMs, reasons } = item;
      const existing = tasks.get(att.questionId);
      if (existing) {
        const wasResolved = existing.status === 'resolved';
        existing.status = 'pending';
        existing.t0Ms = Math.max(existing.t0Ms, evMs);
        existing.t0Iso = new Date(existing.t0Ms).toISOString();
        existing.dueAtMs = existing.t0Ms + CONFIRMATION_WAIT_MS;
        existing.dueAtIso = new Date(existing.dueAtMs).toISOString();
        existing.isDue = nowMs >= existing.dueAtMs;
        existing.reasons = [...new Set([...existing.reasons, ...reasons])];
        existing.cycleCount = wasResolved ? existing.cycleCount + 1 : existing.cycleCount;
        existing.triggerEventId = evId;
        existing.resolvedByEventId = undefined;
        existing.resolvedByQuestionId = undefined;
        existing.resolvedAtIso = undefined;
        existing.historyEventIds.push(evId);
      } else {
        const dueMs = evMs + CONFIRMATION_WAIT_MS;
        tasks.set(att.questionId, {
          questionId: att.questionId,
          knowledgePointIds: att.knowledgePointIds,
          status: 'pending',
          t0Ms: evMs,
          t0Iso: att.createdAt,
          dueAtMs: dueMs,
          dueAtIso: new Date(dueMs).toISOString(),
          isDue: nowMs >= dueMs,
          reasons: [...reasons],
          cycleCount: 1,
          triggerEventId: evId,
          eligibleVariantIds: findVariants(att.questionId),
          historyEventIds: [evId],
        });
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
    ambiguousEventIds,
  };
}
