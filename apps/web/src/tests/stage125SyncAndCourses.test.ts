import { describe, expect, it } from 'vitest';
import {
  classifyMaterialCourse125,
  type UserFolderCourseRule,
} from '../engines/courseRegistry125';
import { probeWindowsSyncHelper } from '../engines/windowsSyncClient';

describe('Stage 12.5 · T01 & T15 Dynamic Course Registry & Multi-Label Disambiguation', () => {
  it('disambiguates INF virus, PUL lung histology (multi-label), 神經解剖 != MUS, and 跑台 != 大體', () => {
    const inf = classifyMaterialCourse125({
      folderPath: '考古共筆彙整/INF',
      fileName: '病毒學講義.pdf',
    });
    expect(inf.primaryCourseId).toBe('INF');
    expect(inf.courseIds).not.toContain('IMMUNO_MICRO');

    const pul = classifyMaterialCourse125({
      folderPath: '考古共筆彙整/PUL',
      fileName: '肺臟組織切片.pdf',
    });
    expect(pul.courseIds).toContain('PUL');
    expect(pul.courseIds).toContain('HISTOLOGY_LAB');
    expect(pul.isLab).toBe(true);

    const neuro = classifyMaterialCourse125({
      folderPath: '考古共筆彙整/大二下/神經解剖學',
      fileName: '跑台重點.pdf',
    });
    expect(neuro.primaryCourseId).toBe('NEURO_ANATOMY_LAB');
    expect(neuro.courseIds).not.toContain('MUS');
    expect(neuro.courseIds).not.toContain('GROSS_ANATOMY_LAB');
  });

  it('auto-discovers brand new custom courses without hardcoded exclusions and honors scoped user folder rules', () => {
    const custom = classifyMaterialCourse125({
      folderPath: '考古共筆彙整/大三/藥理學',
      fileName: '抗高血壓藥物.pdf',
    });
    expect(custom.isUnclassified).toBe(false);
    expect(custom.primaryCourseId).toContain('CUSTOM_');

    const rules: UserFolderCourseRule[] = [
      {
        id: 'acct_a::root_1::考古共筆彙整/未整理新課',
        scopeKey: 'acct_a::root_1',
        folderPath: '考古共筆彙整/未整理新課',
        courseId: 'PUL',
        courseLabel: '呼吸系統 (PUL)',
        updatedAt: '2026-12-15T00:00:00Z',
      },
    ];

    // Same scope -> applies user rule
    const applied = classifyMaterialCourse125({
      folderPath: '考古共筆彙整/未整理新課/第一週',
      fileName: '講義.pdf',
      scopeKey: 'acct_a::root_1',
      userRules: rules,
    });
    expect(applied.matchedRule).toBe('user_folder_rule');
    expect(applied.primaryCourseId).toBe('PUL');

    // Different scope -> never leaks user rule across accounts/roots
    const otherScope = classifyMaterialCourse125({
      folderPath: '考古共筆彙整/未整理新課/第一週',
      fileName: '講義.pdf',
      scopeKey: 'acct_b::root_2',
      userRules: rules,
    });
    expect(otherScope.matchedRule).not.toBe('user_folder_rule');
  });
});

describe('Stage 12.5 · T12/T14 Windows Sync Helper Graceful Degradation', () => {
  it('returns reachable=false with clear message when Windows helper is not running on this device', async () => {
    const res = await probeWindowsSyncHelper('http://127.0.0.1:59999', 250);
    expect(res.reachable).toBe(false);
    expect(res.reason).toContain('本裝置無法查詢助手');
  });
});
