/**
 * MedAtlas 2.0 — Event-Deduplicated Personal Achievements (§18)
 *
 * - Strictly rewards delayed recall success, resolving high-confidence misconceptions,
 *   and completing unique practice items.
 * - NEVER awards mastery or XP for clicking, refreshing, or browsing time.
 * - Duplicate eventId delivery produces zero extra points/badges.
 */

import type { AttemptRecord, SrsState } from '../types/models';

export interface AchievementBadge {
  id: string;
  titleZh: string;
  description: string;
  unlocked: boolean;
  progressText: string;
  evidenceBasis: string;
}

export interface AchievementSummary {
  uniqueAttemptCount: number;
  verifiedXp: number;
  badges: AchievementBadge[];
}

export function computeAchievements(
  attempts: readonly AttemptRecord[],
  srsStates: readonly SrsState[],
  exploredNodeCount: number
): AchievementSummary {
  // Strictly deduplicate by eventId
  const uniqueMap = new Map<string, AttemptRecord>();
  for (const a of attempts) {
    const key = a.eventId || a.id;
    if (!uniqueMap.has(key)) uniqueMap.set(key, a);
  }
  const unique = [...uniqueMap.values()];

  const delayedWins = srsStates.reduce((acc, s) => acc + s.delayedCorrectCount, 0);
  const resolvedMisconceptions = srsStates.reduce((acc, s) => acc + s.resolvedHighConfidenceMisconceptions, 0);
  const independentCorrect = unique.filter(
    (a) => a.creditType === 'earned' && !a.usedHint && !a.isStarred && !a.isGuessed
  ).length;
  const starredTracked = unique.filter((a) => a.isStarred).length;

  // XP ONLY from genuine learning events (never clicks or reloads!)
  const verifiedXp = independentCorrect * 10 + delayedWins * 25 + resolvedMisconceptions * 30;

  const badges: AchievementBadge[] = [
    {
      id: 'first_recall',
      titleZh: '首次獨立回想',
      description: '完成至少 1 題無提示、非猜答、非星號之正確作答',
      unlocked: independentCorrect >= 1,
      progressText: `${Math.min(1, independentCorrect)} / 1`,
      evidenceBasis: `有效獨立答對事件：${independentCorrect} 筆`,
    },
    {
      id: 'delayed_master',
      titleZh: '延遲提取者',
      description: '≥24 小時後無提示答對並推進間隔排程',
      unlocked: delayedWins >= 1,
      progressText: `${delayedWins} 次`,
      evidenceBasis: '僅計入 ≥24 小時後無提示再次答對之 SRS 紀錄',
    },
    {
      id: 'misconception_fixer',
      titleZh: '迷思破解者',
      description: '成功改正先前「高信心但答錯」的概念',
      unlocked: resolvedMisconceptions >= 1,
      progressText: `${resolvedMisconceptions} 次`,
      evidenceBasis: '僅計入曾高信心答錯後重新獨立答對之紀錄',
    },
    {
      id: 'honest_tracker',
      titleZh: '誠實星號追蹤',
      description: '使用星號標記不確定但答對的題目以安排確認',
      unlocked: starredTracked >= 1,
      progressText: `${starredTracked} 筆`,
      evidenceBasis: '主動區分「答對」與「真的會」',
    },
    {
      id: 'atlas_explorer',
      titleZh: '知識地圖探索章',
      description: '探索至少 3 個系統節點（僅代表已探索，不代表已掌握）',
      unlocked: exploredNodeCount >= 3,
      progressText: `${exploredNodeCount} / 3`,
      evidenceBasis: '地圖蓋章與掌握度嚴格分離計算',
    },
  ];

  return {
    uniqueAttemptCount: unique.length,
    verifiedXp,
    badges,
  };
}
