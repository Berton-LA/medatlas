import { describe, expect, it } from 'vitest';
import {
  previewMoexImportPayloads,
  type MoexOfficialPaperImportPayload,
} from '../engines/moexExamEngine';
import {
  MHC_DIAGRAM_DISCLAIMER,
  MHC_INTERACTIVE_STAGES,
  MHC_MAX_QUIZ_QUESTIONS,
  MHC_RECALL_QUIZ,
  findLocalAuthorizedMhcMatches,
} from '../engines/mhcAnatomyUnitData';
import { allowedSub } from '../engines/ospeScope';
import type { OspeSubQuestion } from '../types/labModels';
import type { Question } from '../types/models';

function makeSyntheticMoexPaper(
  rocYear: number,
  sitting: number,
  subject: '醫學(一)' | '醫學(二)',
  playableCount: number,
  pendingCount: number
): MoexOfficialPaperImportPayload {
  const questions = [];
  for (let i = 1; i <= playableCount; i++) {
    questions.push({
      originalQuestionNumber: i,
      stem: `民國 ${rocYear} 年第 ${sitting} 次 ${subject} 合成第 ${i} 題`,
      options: [
        { label: 'A', text: '選項 A' },
        { label: 'B', text: '選項 B' },
        { label: 'C', text: '選項 C' },
        { label: 'D', text: '選項 D' },
      ],
      officialAnswerRaw: 'A',
    });
  }
  for (let j = 1; j <= pendingCount; j++) {
    questions.push({
      originalQuestionNumber: playableCount + j,
      stem: `民國 ${rocYear} 年第 ${sitting} 次 ${subject} 待核第 ${playableCount + j} 題`,
      options: [{ label: 'A', text: '缺選項' }],
      officialAnswerRaw: '',
    });
  }
  return {
    examCode: `MOEX_${rocYear}_0${sitting}`,
    rocYear,
    sitting,
    profession: '醫師(一)',
    subject,
    questions,
  };
}

describe('Stage 11 · MOEX dry-run preview & anti-hardcoding verification', () => {
  it('computes exact 16-year, 64-paper, 6,400-question, 5,783 playable, 617 pending, 6 full-100 counts and re-import zero-duplicate preview', () => {
    const payloads: MoexOfficialPaperImportPayload[] = [];
    let full100Count = 0;
    let partialIdx = 0;
    for (let rocYear = 100; rocYear <= 115; rocYear++) {
      for (const sitting of [1, 2]) {
        for (const subject of ['醫學(一)', '醫學(二)'] as const) {
          let pending = 0;
          if (full100Count < 6) {
            pending = 0;
            full100Count += 1;
          } else {
            // 58 partial papers: 37 with 11 pending + 21 with 10 pending = 407 + 210 = 617
            pending = partialIdx < 37 ? 11 : 10;
            partialIdx += 1;
          }
          const playable = 100 - pending;
          payloads.push(makeSyntheticMoexPaper(rocYear, sitting, subject, playable, pending));
        }
      }
    }

    const fixedNow = new Date('2026-12-15T09:00:00+08:00');
    const preview = previewMoexImportPayloads(payloads, [], fixedNow);

    expect(preview.rocYears).toHaveLength(16);
    expect(preview.rocYears[0]).toBe(100);
    expect(preview.rocYears[preview.rocYears.length - 1]).toBe(115);
    expect(preview.acceptedPapers).toBe(64);
    expect(preview.totalQuestions).toBe(6400);
    expect(preview.willAddCount).toBe(6400);
    expect(preview.willPlayableCount).toBe(5783);
    expect(preview.willHoldPendingCount).toBe(617);
    expect(payloads.filter((p) => p.questions.every((q) => q.officialAnswerRaw === 'A')).length).toBe(6);

    // Simulate re-importing the exact same 6,400 questions when already present in IndexedDB -> zero duplicates!
    const existingQs: Question[] = payloads.flatMap((p) => {
      const subSlug = p.subject === '醫學(一)' ? 'med1' : 'med2';
      const examInstanceId = `moex_${p.rocYear}_s${p.sitting}_${subSlug}`;
      return p.questions.map((q) => {
        const isPlayable = q.options.length >= 4 && Boolean(q.officialAnswerRaw);
        return {
          id: `${examInstanceId}_q${q.originalQuestionNumber}`,
          examPaperId: `paper_${examInstanceId}`,
          examInstanceId,
          originalNumber: q.originalQuestionNumber,
          subject: 'INT',
          sourceCategory: 'moex_official',
          reviewStatus: isPlayable ? 'approved' : 'pending_verification',
          stem: q.stem,
          options: q.options.map((o) => ({ label: o.label, text: o.text, isCorrect: o.label === 'A', explanation: '' })),
          scoringRule: { type: 'single', acceptedOptionLabels: isPlayable ? ['A'] : [] },
          knowledgePointIds: [],
          tags: [],
          difficulty: 'medium',
          isTestFixture: false,
          createdAt: '2026-12-15T00:00:00Z',
          updatedAt: '2026-12-15T00:00:00Z',
        } as unknown as Question;
      });
    });

    const reimportPreview = previewMoexImportPayloads(payloads, existingQs, fixedNow);
    expect(reimportPreview.willAddCount).toBe(0);
    expect(reimportPreview.willKeepCount).toBe(6400);
    expect(reimportPreview.willConflictCount).toBe(0);
  });

  it('handles variable-size package with missing years dynamically (no hardcoded counts)', () => {
    const partialPayloads: MoexOfficialPaperImportPayload[] = [
      makeSyntheticMoexPaper(102, 1, '醫學(一)', 40, 5),
      makeSyntheticMoexPaper(108, 2, '醫學(二)', 25, 10),
      makeSyntheticMoexPaper(113, 1, '醫學(一)', 30, 0),
    ];
    const fixedNow = new Date('2026-12-15T09:00:00+08:00');
    const preview = previewMoexImportPayloads(partialPayloads, [], fixedNow);
    expect(preview.acceptedPapers).toBe(3);
    expect(preview.rocYears).toEqual([102, 108, 113]);
    expect(preview.totalQuestions).toBe(110);
    expect(preview.willPlayableCount).toBe(95);
    expect(preview.willHoldPendingCount).toBe(15);
  });
});

describe('Stage 11 · OSPE scope filtering (Heart 3, GI 4, Combined 7, Unselected 0, Invalid/Pending excluded)', () => {
  const makeSub = (
    id: string,
    topic: string,
    verifiedByUser = true,
    u = 0.5,
    v = 0.5
  ): OspeSubQuestion => ({
    id,
    sourceQuestionNumber: 1,
    promptZh: `請辨認構造 ${id}`,
    topic,
    acceptedAnswers: [`構造 ${id}`],
    explanation: '',
    verifiedByUser,
    locationSpots: [{ id: `spot_${id}`, u, v }],
  });

  it('selects Heart 3, GI 4, Combined 7, Unselected 0 and excludes pending/invalid-coord pins', () => {
    const subs: OspeSubQuestion[] = [
      makeSub('h1', '心臟', true, 0.2, 0.3),
      makeSub('h2', '心臟', true, 0.4, 0.4),
      makeSub('h3', '心臟', true, 0.6, 0.5),
      makeSub('h_pending', '心臟', false, 0.5, 0.5),
      makeSub('h_bad_coord', '心臟', true, 1.5, -0.2),
      makeSub('g1', '消化道', true, 0.1, 0.2),
      makeSub('g2', '消化道', true, 0.3, 0.3),
      makeSub('g3', '消化道', true, 0.5, 0.4),
      makeSub('g4', '消化道', true, 0.7, 0.6),
    ];

    expect(subs.filter((s) => allowedSub(s, ['心臟'], false))).toHaveLength(3);
    expect(subs.filter((s) => allowedSub(s, ['消化道'], false))).toHaveLength(4);
    expect(subs.filter((s) => allowedSub(s, ['心臟', '消化道'], false))).toHaveLength(7);
    expect(subs.filter((s) => allowedSub(s, ['呼吸系統'], false))).toHaveLength(0);
  });
});

describe('Stage 11 · Anatomy-skill MHC interactive unit invariants', () => {
  it('enforces <= 10 recall questions, explicit teaching schematic disclaimer, and cross-presentation/autophagy exceptions', () => {
    expect(MHC_DIAGRAM_DISCLAIMER).toContain('教學示意圖');
    expect(MHC_DIAGRAM_DISCLAIMER).toContain('非真實組織切片');
    expect(MHC_INTERACTIVE_STAGES).toHaveLength(4);
    expect(MHC_INTERACTIVE_STAGES.some((s) => s.crossPresentationNote.includes('交叉呈現'))).toBe(true);
    expect(MHC_INTERACTIVE_STAGES.some((s) => s.crossPresentationNote.includes('自噬作用'))).toBe(true);
    expect(MHC_RECALL_QUIZ.length).toBeLessThanOrEqual(MHC_MAX_QUIZ_QUESTIONS);
    for (const q of MHC_RECALL_QUIZ) {
      expect(q.options.some((o) => o.id === q.correctOptionId)).toBe(true);
      expect(q.explanation.length).toBeGreaterThan(10);
      expect(q.authorityRef.length).toBeGreaterThan(3);
    }
  });

  it('never fabricates local textbook page numbers when no authorized pages are indexed', () => {
    expect(findLocalAuthorizedMhcMatches([], ['TAP1', 'HLA-DM'])).toEqual([]);
    const found = findLocalAuthorizedMhcMatches(
      [{ materialTitle: 'M123 微免免疫04', pageNum: 28, text: 'Peptide transport via TAP1/TAP2 into ER lumen.' }],
      ['TAP1', 'HLA-DM']
    );
    expect(found).toHaveLength(1);
    expect(found[0].pageNum).toBe(28);
    expect(found[0].matchedKeyword).toBe('TAP1');
  });
});
