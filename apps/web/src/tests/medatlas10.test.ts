import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { computeHighFrequencyStats } from '../engines/scoringEngine';
import type { ExamPaper, Question } from '../types/models';
import {
  buildMoexPhysicianStage1Catalog,
  importOfficialMoexPaper,
} from '../engines/moexExamEngine';
import { MedAtlasDatabase } from '../db/medatlasDb';
import { inspectVision } from '../components/labVision';

describe('Stage 10 — MOEX 100–115 coverage, atomic import, idempotency & vision generate route', () => {
  it('includes all 16 years and 64 expected subject papers in December 2026', () => {
    const rows = buildMoexPhysicianStage1Catalog({ now: new Date('2026-12-15T08:30:00Z') });
    expect(new Set(rows.map((e) => e.rocYear)).size).toBe(16);
    expect(new Set(rows.map((e) => e.id)).size).toBe(64);
  });

  it('separates a missing year from a year with no mapped hit', () => {
    const papers = [100, 101, 102, 103].map((year) => ({
      year,
      examInstanceId: String(year),
      category: 'moex',
      isTestFixture: year === 100,
    })) as ExamPaper[];
    const qs = [100, 101, 102].map((y) => ({
      examInstanceId: String(y),
      sourceCategory: 'moex_official',
      reviewStatus: y === 101 ? 'draft' : 'approved',
      knowledgePointIds: [] as string[],
    })) as Question[];
    const r = computeHighFrequencyStats(
      'kp',
      papers,
      qs,
      { startYear: 100, endYear: 103 },
      { sourceCategory: 'moex_official', excludeTestFixtures: true, verifiedOnly: true }
    );
    expect(r.coveredYears).toEqual([102]);
    expect(r.missingYears).toEqual([100, 101, 103]);
    expect(r.numeratorSittings).toBe(0);
    expect(r.denominatorSittings).toBe(1);
  });

  it('imports synthetic 16-year/64-paper package atomically (5783 ready, 617 isolated, 6 full-100), stays idempotent on re-import, and rejects duplicate numbers', async () => {
    const store = new MedAtlasDatabase(`MedAtlasS10Moex_${Date.now()}`);
    const refNow = new Date('2026-12-15T08:30:00Z');
    const catalog = buildMoexPhysicianStage1Catalog({ now: refNow });
    expect(catalog).toHaveLength(64);

    // Distribute 617 isolated items across 58 papers (leaving 6 papers with full 100/100 ready!)
    // 58 papers: 37 papers with 11 isolated (=407) + 21 papers with 10 isolated (=210) => 407 + 210 = 617
    for (let idx = 0; idx < catalog.length; idx++) {
      const entry = catalog[idx];
      const isolatedCount = idx < 6 ? 0 : idx < 43 ? 11 : 10;
      const questions = Array.from({ length: 100 }, (_, n) => {
        const qNo = n + 1;
        const isIsolated = qNo > 100 - isolatedCount;
        return {
          originalQuestionNumber: qNo,
          stem: `Synthetic MOEX ${entry.rocYear}-${entry.sitting} ${entry.subject} Q${qNo}`,
          options: isIsolated
            ? []
            : [
                { label: 'A', text: 'Opt A' },
                { label: 'B', text: 'Opt B' },
              ],
          officialAnswerRaw: isIsolated ? '' : 'A',
          figureMissing: isIsolated,
        };
      });
      const res = await importOfficialMoexPaper(
        {
          examCode: entry.examCode,
          rocYear: entry.rocYear,
          sitting: entry.sitting,
          profession: '醫師(一)',
          subject: entry.subject,
          questions,
        },
        { now: refNow, database: store }
      );
      expect(res.accepted).toBe(true);
    }

    const allQs = await store.questions.toArray();
    const readyQs = allQs.filter((q) => q.reviewStatus === 'approved' && !q.isTestFixture);
    const isolatedQs = allQs.filter((q) => q.reviewStatus !== 'approved');
    expect(allQs).toHaveLength(6400);
    expect(readyQs).toHaveLength(5783);
    expect(isolatedQs).toHaveLength(617);

    // Count papers with >=1 ready and full 100/100 ready
    const byInstance = new Map<string, number>();
    for (const q of readyQs) {
      byInstance.set(q.examInstanceId, (byInstance.get(q.examInstanceId) ?? 0) + 1);
    }
    expect(byInstance.size).toBe(64);
    expect([...byInstance.values()].filter((c) => c === 100)).toHaveLength(6);

    // Re-importing the first paper must NOT duplicate or downgrade approved questions!
    const first = catalog[0];
    const dupRes = await importOfficialMoexPaper(
      {
        examCode: first.examCode,
        rocYear: first.rocYear,
        sitting: first.sitting,
        profession: '醫師(一)',
        subject: first.subject,
        questions: [
          {
            originalQuestionNumber: 1,
            stem: 'Downgrade attempt',
            options: [],
            officialAnswerRaw: '',
            figureMissing: true,
          },
        ],
      },
      { now: refNow, database: store }
    );
    expect(dupRes.accepted).toBe(true);
    expect(dupRes.createdCount).toBe(0);
    expect(dupRes.updatedVersionCount).toBe(0);
    expect((await store.questions.toArray()).length).toBe(6400);

    // Reject duplicate question numbers inside a single paper atomically
    const badRes = await importOfficialMoexPaper(
      {
        examCode: 'MOEX_100_01',
        rocYear: 100,
        sitting: 1,
        profession: '醫師(一)',
        subject: '醫學(一)',
        questions: [
          { originalQuestionNumber: 1, stem: 'Q1', options: [{ label: 'A', text: 'a' }], officialAnswerRaw: 'A' },
          { originalQuestionNumber: 1, stem: 'Q1 dup', options: [{ label: 'A', text: 'a' }], officialAnswerRaw: 'A' },
        ],
      },
      { now: refNow, database: store }
    );
    expect(badRes.accepted).toBe(false);

    await store.delete();
  });

  it('uses bounded /api/generate for qwen3vl thinking models, filters edge pins, and rejects truncated replies', async () => {
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn(), getImageData: () => {
        const data = new Uint8ClampedArray(800 * 600 * 4);
        for (let i = 0; i < data.length; i += 4) data.set([200, 100 + i % 32, 130, 255], i);
        return { width: 800, height: 600, data };
      } }),
      toDataURL: () => 'data:image/jpeg;base64,ZmFrZQ==',
    };
    vi.stubGlobal('document', { createElement: () => fakeCanvas });

    // 1. Valid bounded generate response with 1 interior pin + 1 edge pin (x=10 -> 0.01 filtered out!)
    const fetchOk = vi.fn(async (url: string) => {
      if (url.endsWith('/show')) {
        return {
          ok: true,
          json: async () => ({
            capabilities: ['vision', 'thinking'],
            details: { family: 'qwen3vl' },
          }),
        };
      }
      expect(url).toBe('http://127.0.0.1:11435/api/generate');
      return {
        ok: true,
        json: async () => ({
          done_reason: 'stop',
          response: JSON.stringify({
            points: [
              { name: 'Edge noise', x: 10, y: 500, clue: 'border', unlabeled: true },
              { name: 'Cardiac muscle', x: 450, y: 520, clue: 'striated', unlabeled: true },
            ],
          }),
        }),
      };
    });
    vi.stubGlobal('fetch', fetchOk);

    try {
      const fakeImg = { complete: true, naturalWidth: 800, naturalHeight: 600 } as HTMLImageElement;
      const out = await inspectVision(fakeImg);
      expect(out.labels).toEqual([]);
      expect(out.pins).toHaveLength(1);
      expect(out.pins[0].name).toBe('Cardiac muscle');
      expect(out.pins[0].extra).toBe(false);
      expect(out.pins[0].clue).toBe('striated');
      expect(out.maskScanned).toBe(false);
      expect(out.rejected).toBe(1);

      // 2. Truncated reply (done_reason: 'length') must throw
      const fetchTruncated = vi.fn(async (url: string) => {
        if (url.endsWith('/show')) {
          return {
            ok: true,
            json: async () => ({
              capabilities: ['vision', 'thinking'],
              details: { family: 'qwen3vl' },
            }),
          };
        }
        return { ok: true, json: async () => ({ done_reason: 'length', response: '{}' }) };
      });
      vi.stubGlobal('fetch', fetchTruncated);
      await expect(inspectVision(fakeImg)).rejects.toThrow(/未取得完整結果/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
