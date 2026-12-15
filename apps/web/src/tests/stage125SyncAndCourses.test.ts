import { describe, expect, it } from 'vitest';
import {
  classifyMaterialCourse125,
  type UserFolderCourseRule,
} from '../engines/courseRegistry125';
import { probeWindowsSyncHelper, pullAndAckWindowsDeltas } from '../engines/windowsSyncClient';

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
    expect(custom.primaryCourseId).toBe('CUSTOM_藥理學');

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

    for (const [path, scopeKey] of [['未整理新課', ''], ['未整理新課備份', 'acct_a::root_1']]) {
      const result = classifyMaterialCourse125({
        folderPath: '考古共筆彙整/' + path, fileName: '講義.pdf', scopeKey, userRules: rules,
      });
      expect(result.matchedRule).not.toBe('user_folder_rule');
    }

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

describe('Stage 12.5.1 · Windows delta receipt', () => {
  const event = { schemaVersion: 1, scope: 's', generation: 2, batchId: 'b', sequence: 4,
    cursor: '4', op: 'disable', materialId: 'a' };
  const page = { schemaVersion: 1, scope: 's', generation: 2, cursor: '0', nextCursor: '4',
    hasMore: false, events: [event] };
  const params = { scopeKey: 's', generation: 2, afterSeq: 0, onApplyBatch: async () => {} };
  const receipt = { acked: true, scope: 's', generation: 2, ackedSeq: 4 };
  it('requires persistence then a matching receipt', async () => {
    const log: string[] = [];
    const result = await pullAndAckWindowsDeltas({
      ...params, onApplyBatch: async () => { log.push('commit'); },
    }, async method => {
      log.push(method);
      return Response.json(method === 'GET' ? page : receipt);
    });
    expect(log).toEqual(['GET', 'commit', 'POST']);
    expect(result).toEqual({ appliedCount: 1, nextSeq: 4 });
  });
  it('rejects invalid pages before writing', async () => {
    let applied = false;
    for (const invalid of [{ Events: [] }, { ...page, scope: 'other' }, { ...page, generation: 1 },
      { ...page, events: [event, event] }, { ...page, events: [], hasMore: true }]) {
      await expect(pullAndAckWindowsDeltas({
        ...params, onApplyBatch: async () => { applied = true; },
      }, async () => Response.json(invalid))).rejects.toThrow();
    }
    expect(applied).toBe(false);
  });
  it('fails on a rejected GET, ACK or mismatched receipt', async () => {
    await expect(pullAndAckWindowsDeltas(params, async () => new Response(null, { status: 401 }))).rejects.toThrow();
    for (const bad of [new Response(null, { status: 409 }), Response.json({ ...receipt, generation: 3 })]) {
      await expect(pullAndAckWindowsDeltas(params, async m => m === 'GET' ? Response.json(page) : bad)).rejects.toThrow();
    }
  });
});
