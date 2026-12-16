/**
 * MedAtlas Stage 6 (Part B) — Official MOEX Physician Stage 1 Exam Catalog & Importer
 * Range: ROC 100 (Gregorian 2011) inclusive through dynamic Asia/Taipei current year!
 *
 * STRICT RULES:
 * - Authoritative source: https://wwwq.moex.gov.tw/exam/wFrmExamQandASearch.aspx
 * - NEVER hardcode 115 as the end year; compute dynamically from Asia/Taipei clock.
 * - Strictly scopes to 醫師（一）「醫學（一）、醫學（二）」; excludes 醫師（二）、其他職類、校內考古.
 * - Normalizes ROC (100+) and Gregorian (2011+) equivalently; rejects <100 (e.g. 99/2010),
 *   future/unpublished sittings, and NEVER confuses school cohorts (e.g. M100/M123) with exam year!
 * - Stable unique question key: `${examCode}::${rocYear}::${sitting}::${profession}::${subject}::${paperType}::Q${origNo}`.
 * - Official corrected answers take priority; supports single, any_of (多解), any_or_combo, all_credit (一律給分), and deleted_item (刪題).
 * - NEVER counts catalog manifests, URLs, demo fixtures, or failed fetches as imported!
 */

import { db, type MedAtlasDatabase, type MoexCatalogRecord } from '../db/medatlasDb';
import type { ExamPaper, Question, ScoringRule } from '../types/models';

export const MOEX_OFFICIAL_SEARCH_URL =
  'https://wwwq.moex.gov.tw/exam/wFrmExamQandASearch.aspx';

export const MOEX_MIN_ROC_YEAR = 100; // 西元 2011 年（含當年）
export const MOEX_STAGE1_SUBJECTS: ReadonlyArray<'醫學(一)' | '醫學(二)'> = ['醫學(一)', '醫學(二)'];

/**
 * Dynamically computes the current ROC year in Asia/Taipei timezone (NEVER hardcodes 115!).
 */
export function getCurrentTaipeiRocYear(now: Date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
    }).formatToParts(now);
    const yearStr = parts.find((p) => p.type === 'year')?.value;
    const gregorian = yearStr ? Number(yearStr) : now.getUTCFullYear();
    return gregorian - 1911;
  } catch {
    return now.getUTCFullYear() - 1911;
  }
}

export interface NormalizedYearResult {
  valid: boolean;
  rocYear?: number;
  gregorianYear?: number;
  status: 'accepted' | 'excluded_before_100' | 'excluded_future' | 'pending_unknown_year';
  reason?: string;
}

/**
 * Normalizes ROC (100+) or Gregorian (2011+) exam years equivalently.
 * - Rejects school cohorts like "M100" / "M123" (never confuses cohort with exam year!).
 * - Rejects ROC < 100 (e.g. 99 / 2010) and future years > currentTaipeiRocYear.
 */
export function normalizeExamRocYear(
  rawYear: string | number | undefined,
  now: Date = new Date()
): NormalizedYearResult {
  const maxRocYear = getCurrentTaipeiRocYear(now);
  if (rawYear === undefined || rawYear === null || String(rawYear).trim() === '') {
    return { valid: false, status: 'pending_unknown_year', reason: '未標示考試年度，停留在待查狀態。' };
  }
  const str = String(rawYear).trim();
  // Reject school cohort strings like M100, M123!
  if (/^M\d{2,3}\b/i.test(str)) {
    return {
      valid: false,
      status: 'pending_unknown_year',
      reason: `「${str}」為學校屆別而非考選部考試年度，禁止直接當成考試年。`,
    };
  }

  // Extract explicit numeric year (ROC 2-3 digits or Gregorian 4 digits)
  const numMatch = str.match(/(?:民國\s*)?(\d{2,4})/);
  if (!numMatch) {
    return { valid: false, status: 'pending_unknown_year', reason: `無法辨識考試年度「${str}」，停留在待查狀態。` };
  }
  const n = Number(numMatch[1]);
  let rocYear: number;
  if (n >= 1912 && n <= 2200) {
    rocYear = n - 1911;
  } else if (n >= 1 && n <= 300) {
    rocYear = n;
  } else {
    return { valid: false, status: 'pending_unknown_year', reason: `年度數值「${n}」超出合理範圍。` };
  }

  if (rocYear < MOEX_MIN_ROC_YEAR) {
    return {
      valid: false,
      rocYear,
      gregorianYear: rocYear + 1911,
      status: 'excluded_before_100',
      reason: `民國 ${rocYear} 年（西元 ${rocYear + 1911}）早於匯入起點（民國 100 年／2011 年），已排除。`,
    };
  }
  if (rocYear > maxRocYear) {
    return {
      valid: false,
      rocYear,
      gregorianYear: rocYear + 1911,
      status: 'excluded_future',
      reason: `民國 ${rocYear} 年尚未屆至或未正式公告（目前台北時間上限為民國 ${maxRocYear} 年），已排除。`,
    };
  }

  return {
    valid: true,
    rocYear,
    gregorianYear: rocYear + 1911,
    status: 'accepted',
  };
}

/**
 * Checks if a sitting is strictly Physicians Stage 1 (醫師（一）) + 醫學(一) or 醫學(二).
 * Excludes Stage 2 (醫師（二）), other professions (牙醫/中醫/藥師/護理), and school exams.
 */
export function isOfficialPhysicianStage1Subject(
  profession: string,
  subject: string
): { valid: boolean; normalizedSubject?: '醫學(一)' | '醫學(二)'; reason?: string } {
  const prof = profession.replace(/\s+/g, '');
  const subj = subject.replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')');

  if (/醫師\(二\)|第二階段|牙醫|中醫|藥師|護理|物理治療|醫檢/.test(`${prof} ${subj}`)) {
    return { valid: false, reason: `排除非醫師第一階段職類／科目：${profession} / ${subject}` };
  }
  if (/醫學\(一\)|醫學一/.test(subj)) {
    return { valid: true, normalizedSubject: '醫學(一)' };
  }
  if (/醫學\(二\)|醫學二/.test(subj)) {
    return { valid: true, normalizedSubject: '醫學(二)' };
  }
  return { valid: false, reason: `非醫師第一階段指定科目（僅收錄醫學(一)、醫學(二)）：${subject}` };
}

/**
 * Stable deterministic unique key for an official MOEX question.
 * Modifying corrected answers updates the existing record's version instead of duplicating.
 */
export function buildMoexQuestionUniqueKey(params: {
  examCode: string;
  rocYear: number;
  sitting: number;
  profession?: string;
  subject: '醫學(一)' | '醫學(二)';
  paperType?: string;
  originalQuestionNumber: number;
}): string {
  const code = (params.examCode || `MOEX_${params.rocYear}_${params.sitting}`).trim().toUpperCase();
  const prof = (params.profession || '醫師(一)').replace(/\s+/g, '');
  const pType = (params.paperType || '正式卷').replace(/\s+/g, '');
  return `${code}::${params.rocYear}::S${params.sitting}::${prof}::${params.subject}::${pType}::Q${params.originalQuestionNumber}`;
}

export function buildMoexCatalogId(rocYear: number, sitting: number, subject: '醫學(一)' | '醫學(二)'): string {
  return `${rocYear}::${sitting}::${subject}`;
}

/**
 * Generates the baseline ROC 100..currentTaipeiRocYear Stage 1 catalog manifest.
 * Does NOT assume every year has fixed sittings when real sittings are provided —
 * accepts an optional list of officially published sittings (`publishedSittings`) and otherwise
 * creates per-year standard sittings up to the latest announced sitting (never including future unpublished sittings!).
 */
export function buildMoexPhysicianStage1Catalog(params?: {
  now?: Date;
  publishedSittings?: Array<{ rocYear: number; sitting: number; examCode: string; published: boolean }>;
}): MoexCatalogRecord[] {
  const now = params?.now ?? new Date();
  const maxRocYear = getCurrentTaipeiRocYear(now);
  const checkedAt = now.toISOString();
  const entries: MoexCatalogRecord[] = [];

  if (params?.publishedSittings && params.publishedSittings.length > 0) {
    for (const sit of params.publishedSittings) {
      if (!sit.published) continue; // Strictly exclude unpublished / future sittings!
      const yr = normalizeExamRocYear(sit.rocYear, now);
      if (!yr.valid || !yr.rocYear || !yr.gregorianYear) continue;
      for (const subject of MOEX_STAGE1_SUBJECTS) {
        entries.push({
          id: buildMoexCatalogId(yr.rocYear, sit.sitting, subject),
          rocYear: yr.rocYear,
          gregorianYear: yr.gregorianYear,
          sitting: sit.sitting,
          examCode: sit.examCode,
          profession: '醫師(一)',
          subject,
          officialSearchUrl: MOEX_OFFICIAL_SEARCH_URL,
          status: 'missing',
          importedQuestionCount: 0,
          verifiedQuestionCount: 0,
          answerVersion: 0,
          lastCheckedAt: checkedAt,
        });
      }
    }
    return entries;
  }

  // Default baseline manifest: ROC 100 .. currentTaipeiRocYear
  // For the current year, only include sitting 1 if month >= 2 and sitting 2 if month >= 7 (Asia/Taipei)
  const monthParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
  }).formatToParts(now);
  const currentMonth = Number(monthParts.find((p) => p.type === 'month')?.value ?? 1);

  for (let rocYear = MOEX_MIN_ROC_YEAR; rocYear <= maxRocYear; rocYear++) {
    const sittingsForYear: number[] =
      rocYear < maxRocYear
        ? [1, 2]
        : [
            ...(currentMonth >= 2 ? [1] : []),
            ...(currentMonth >= 7 ? [2] : []),
          ];

    for (const sitting of sittingsForYear) {
      const examCode = `MOEX_${rocYear}_0${sitting}`;
      for (const subject of MOEX_STAGE1_SUBJECTS) {
        entries.push({
          id: buildMoexCatalogId(rocYear, sitting, subject),
          rocYear,
          gregorianYear: rocYear + 1911,
          sitting,
          examCode,
          profession: '醫師(一)',
          subject,
          officialSearchUrl: MOEX_OFFICIAL_SEARCH_URL,
          status: 'missing',
          importedQuestionCount: 0,
          verifiedQuestionCount: 0,
          answerVersion: 0,
          lastCheckedAt: checkedAt,
        });
      }
    }
  }
  return entries;
}

export interface MoexOfficialImportQuestionInput {
  originalQuestionNumber: number;
  stem: string;
  options: Array<{ label: string; text: string }>;
  officialAnswerRaw: string; // e.g. 'A', 'B或D', '一律給分', '刪題', 'BD'
  sourcePage?: number;
  groupId?: string;
  correctedAnswerRaw?: string; // Official MOEX corrected answer takes priority!
  explanation?: string;
  hasFigure?: boolean;
  figureMissing?: boolean;
  knowledgePointIds?: string[];
}

export interface MoexOfficialPaperImportPayload {
  examCode: string;
  rocYear: string | number;
  sitting: number;
  profession: string;
  subject: string;
  paperType?: string;
  officialSourceUrl?: string;
  officialFiles?: Partial<Record<'Q'|'S'|'M',string>>;
  sha256?: string;
  isCorrectedAnswerUpdate?: boolean;
  questions: MoexOfficialImportQuestionInput[];
}

/**
 * Parses official MOEX answer notation into ScoringRule (supports single, any_of, any_or_combo, all_credit, and deleted items).
 */
export function parseMoexOfficialScoringRule(
  rawAnswer: string,
  correctedAnswerRaw?: string
): {
  rule: ScoringRule;
  isDeletedItem: boolean;
  isCorrected: boolean;
  validForScoring: boolean;
} {
  const input=(correctedAnswerRaw?.trim() || rawAnswer.trim()).normalize('NFKC');
  // An explicitly enumerated set of answers is not unconditional credit.
  const choices=input.match(/^(?:第\d+題)?答?([A-Ea-e或、, /]+?)(?:者)?均給分[。.]?$/);
  const effective=/除未作答者不給分外[，,]?其餘均給分/.test(input)?'A或B或C或D':choices?.[1]||input;
  const isCorrected = Boolean(correctedAnswerRaw?.trim());

  if (!effective) {
    return {
      rule: { type: 'single', acceptedOptionLabels: [], officialNote: '缺少官方答案（不可用於正式計分）' },
      isDeletedItem: false,
      isCorrected,
      validForScoring: false,
    };
  }

  if (/刪題|刪除|不予計分/.test(effective)) {
    return {
      rule: {
        type: 'all_credit',
        acceptedOptionLabels: ['A', 'B', 'C', 'D'],
        officialNote: `考選部官方處置：${effective}（不計入熟練度）`,
      },
      isDeletedItem: true,
      isCorrected,
      validForScoring: true,
    };
  }

  if (/一律給分|送分|^均給分$|全給分/.test(effective)) {
    return {
      rule: {
        type: 'all_credit',
        acceptedOptionLabels: ['A', 'B', 'C', 'D'],
        officialNote: `考選部官方更正：${effective}（計入模擬分數但不計入熟練度）`,
      },
      isDeletedItem: false,
      isCorrected,
      validForScoring: true,
    };
  }

  // Multi-answer e.g. "B或D", "B、D", "B/D", "B,D" or combo "B,D,BD"
  const tokens = effective
    .toUpperCase()
    .split(/[或、,，/\s]+/)
    .map((t) => t.replace(/[^A-E]/g, ''))
    .filter(Boolean);

  if (tokens.length === 0) {
    return {
      rule: { type: 'single', acceptedOptionLabels: [], officialNote: `無法解析官方答案「${effective}」` },
      isDeletedItem: false,
      isCorrected,
      validForScoring: false,
    };
  }

  if (tokens.length === 1 && tokens[0].length === 1) {
    return {
      rule: {
        type: 'single',
        acceptedOptionLabels: [tokens[0]],
        officialNote: isCorrected ? `採用考選部最新更正答案：${tokens[0]}` : undefined,
      },
      isDeletedItem: false,
      isCorrected,
      validForScoring: true,
    };
  }

  const hasCombo = tokens.some((t) => t.length > 1);
  return {
    rule: {
      type: hasCombo ? 'any_or_combo' : 'any_of',
      acceptedOptionLabels: [...new Set(tokens)],
      officialNote: `考選部多解／更正答案：${tokens.join(' 或 ')}`,
    },
    isDeletedItem: false,
    isCorrected,
    validForScoring: true,
  };
}

export interface MoexImportOutcome {
  accepted: boolean;
  reason?: string;
  examInstanceId?: string;
  createdCount: number;
  updatedVersionCount: number;
  skippedUnverifiedCount: number;
}

/**
 * Imports or updates an official MOEX Stage 1 exam paper & questions into IndexedDB:
 * - Strictly enforces ROC 100..currentTaipeiRocYear & 醫師（一）醫學(一)/醫學(二).
 * - Uses deterministic unique key so re-importing the same exam NEVER duplicates questions;
 *   official corrected answers update the existing question's scoringRule & version cleanly
 *   while preserving all historical `AttemptRecord`s!
 * - Marks missing-figure or missing-answer items as `reviewStatus: 'draft'` so they are
 *   excluded from formal scoring until verified.
 */
export async function importOfficialMoexPaper(
  payload: MoexOfficialPaperImportPayload,
  options?: { now?: Date; database?: MedAtlasDatabase }
): Promise<MoexImportOutcome> {
  const now = options?.now ?? new Date();
  const database = options?.database ?? db;

  const yearCheck = normalizeExamRocYear(payload.rocYear, now);
  if (!yearCheck.valid || !yearCheck.rocYear || !yearCheck.gregorianYear) {
    return {
      accepted: false,
      reason: yearCheck.reason,
      createdCount: 0,
      updatedVersionCount: 0,
      skippedUnverifiedCount: 0,
    };
  }

  const subjCheck = isOfficialPhysicianStage1Subject(payload.profession, payload.subject);
  if (!subjCheck.valid || !subjCheck.normalizedSubject) {
    return {
      accepted: false,
      reason: subjCheck.reason,
      createdCount: 0,
      updatedVersionCount: 0,
      skippedUnverifiedCount: 0,
    };
  }

  const rocYear = yearCheck.rocYear;
  const subject = subjCheck.normalizedSubject;
  const sitting = Math.max(1, Number(payload.sitting) || 1);
  const examCode = (payload.examCode || `MOEX_${rocYear}_0${sitting}`).trim().toUpperCase();
  const paperType = (payload.paperType || '正式卷').trim();
  const examInstanceId = `moex_${rocYear}_s${sitting}_${subject === '醫學(一)' ? 'med1' : 'med2'}`;
  const paperId = `paper_${examInstanceId}`;
  const nowIso = now.toISOString();

  const paper: ExamPaper = {
    id: paperId,
    examInstanceId,
    title: `${rocYear} 年第 ${sitting} 次醫師第一階段國考 — ${subject}（${examCode}）`,
    year: rocYear,
    termOrSession: `第 ${sitting} 次`,
    subject: subject === '醫學(一)' ? 'INT' : 'IMMUNO_MICRO',
    category: 'moex',
    holdoutForMock: false,
    totalPoints: 100,
    durationMinutes: 120,
    isTestFixture: false,
  };
  const numbers = payload.questions.map(item => item.originalQuestionNumber);
  if (!numbers.length || new Set(numbers).size !== numbers.length)
    return {accepted:false, reason:'空卷或題號重複，未寫入', createdCount:0, updatedVersionCount:0, skippedUnverifiedCount:0};
  return database.transaction('rw', database.examPapers, database.questions, database.moexCatalogEntries, async (): Promise<MoexImportOutcome> => {
  const previousPaper = await database.examPapers.get(paperId);
  await database.examPapers.put(previousPaper && !previousPaper.isTestFixture ? previousPaper : paper);

  let createdCount = 0;
  let updatedVersionCount = 0;
  let skippedUnverifiedCount = 0;

  for (const item of payload.questions) {
    if (!Number.isInteger(item.originalQuestionNumber) || item.originalQuestionNumber <= 0) {
      skippedUnverifiedCount += 1;
      continue;
    }

    const qKey = buildMoexQuestionUniqueKey({
      examCode,
      rocYear,
      sitting,
      profession: '醫師(一)',
      subject,
      paperType,
      originalQuestionNumber: item.originalQuestionNumber,
    });

    const parsedRule = parseMoexOfficialScoringRule(item.officialAnswerRaw, item.correctedAnswerRaw);
    const missingAssetOrAnswer = Boolean(item.figureMissing) || !parsedRule.validForScoring;
    if (missingAssetOrAnswer) {
      skippedUnverifiedCount += 1;
    }

    const existing = await database.questions.get(qKey);
    const noteText =
      item.explanation?.trim() ||
      `來源：考選部 ${rocYear} 年第 ${sitting} 次醫師(一) ${subject} 第 ${item.originalQuestionNumber} 題（${examCode}）${parsedRule.isCorrected ? ' · 已套用官方更正答案' : ''}`;

    const keepApproved=existing&&!existing.isTestFixture&&existing.reviewStatus==='approved'&&
      (missingAssetOrAnswer||!payload.isCorrectedAnswerUpdate)
    const nextQuestion: Question = {
      id: qKey,
      examPaperId: paperId,
      examInstanceId,
      originalNumber: item.originalQuestionNumber,
      yearSessionLabel: `${rocYear}年第${sitting}次 ${subject} #${item.originalQuestionNumber}`,
      subject: subject === '醫學(一)' ? 'INT' : 'IMMUNO_MICRO',
      sourceCategory: 'moex_official',
      stem: `[${rocYear}-${sitting} ${subject} #${item.originalQuestionNumber}] ${item.stem.trim()}`,
      options: item.options.map((o, idx) => {
        const cleanLabel = (o.label.toUpperCase().replace(/[^A-E]/g, '') || 'A') as 'A' | 'B' | 'C' | 'D' | 'E';
        return {
          optionId: `${qKey}_opt_${cleanLabel}_${idx}`,
          label: cleanLabel,
          text: o.text,
          explanation: idx === 0 ? noteText : '',
        };
      }),
      originalAnswerLabels: parsedRule.rule.acceptedOptionLabels,
      scoringRule: {
        ...parsedRule.rule,
        sourceRef: payload.officialSourceUrl || MOEX_OFFICIAL_SEARCH_URL,
      },
      difficulty: 2,
      knowledgePointIds: [...new Set([...(existing?.knowledgePointIds ?? []), ...(item.knowledgePointIds ?? [])])],
      reviewStatus: missingAssetOrAnswer ? 'draft' : 'approved',
      isTestFixture: false,
    };

    const files=Object.fromEntries((['Q','S','M'] as const).flatMap(k=>{
      const url=payload.officialFiles?.[k]
      if(typeof url!=='string'||!url.startsWith('https://wwwq.moex.gov.tw/exam/wHandExamQandA_File.ashx?'))return []
      const params=new URL(url).searchParams
      return params.get('code')===String(examCode)&&params.get('t')===k?[[k,url]]:[]
    }))
    const previous=existing?.officialEvidence?.history||[]
    nextQuestion.officialEvidence={
      page:Number.isSafeInteger(item.sourcePage)&&item.sourcePage!>0?item.sourcePage:undefined,
      group:typeof item.groupId==='string'?item.groupId:undefined,figure:!!item.hasFigure,missing:!!item.figureMissing,
      files,hash:typeof payload.sha256==='string'&&/^[a-f0-9]{64}$/i.test(payload.sha256)?payload.sha256:undefined,
      history:existing&&!existing.isTestFixture&&JSON.stringify(existing.scoringRule)!==JSON.stringify(nextQuestion.scoringRule)?
        [...previous,{rule:existing.scoringRule,until:nowIso,hash:existing.officialEvidence?.hash}]:previous
    }
    if(existing&&keepApproved){
      // Evidence metadata can be added to a matching old record without
      // replacing the user's question, notes or grading rule.
      if(!missingAssetOrAnswer)skippedUnverifiedCount++
      if(!existing.officialEvidence&&!missingAssetOrAnswer&&existing.stem===nextQuestion.stem&&
        JSON.stringify(existing.options.map(o=>[o.label,o.text]))===JSON.stringify(nextQuestion.options.map(o=>[o.label,o.text]))&&
        JSON.stringify(existing.scoringRule)===JSON.stringify(nextQuestion.scoringRule)){
        await database.questions.update(existing.id,{officialEvidence:nextQuestion.officialEvidence})
      }
      continue
    }
    // A replay of a quarantined record must not count as an answer revision.
    if(existing&&!existing.isTestFixture&&JSON.stringify(existing)===JSON.stringify(nextQuestion))continue
    await database.questions.put(existing&&!existing.isTestFixture?{...existing,...nextQuestion}:nextQuestion);
    if (existing) {
      updatedVersionCount += 1;
    } else {
      createdCount += 1;
    }
  }

  // Update catalog status truthfully (ONLY imported if >= 1 verified question was actually stored!)
  const catalogId = buildMoexCatalogId(rocYear, sitting, subject);
  const existingCat = await database.moexCatalogEntries.get(catalogId);
  const totalPaperQs = await database.questions.where('examPaperId').equals(paperId).toArray();
  const verifiedCount = totalPaperQs.filter((q) => q.reviewStatus === 'approved' && !q.isTestFixture).length;

  const nextCat: MoexCatalogRecord = {
    id: catalogId,
    rocYear,
    gregorianYear: rocYear + 1911,
    sitting,
    examCode,
    profession: '醫師(一)',
    subject,
    officialSearchUrl: payload.officialSourceUrl || MOEX_OFFICIAL_SEARCH_URL,
    status: verifiedCount > 0 ? 'imported' : totalPaperQs.length > 0 ? 'pending_verification' : 'missing',
    importedQuestionCount: totalPaperQs.length,
    verifiedQuestionCount: verifiedCount,
    answerVersion: (existingCat?.answerVersion ?? 0) + (!existingCat || (payload.isCorrectedAnswerUpdate && updatedVersionCount>0) ? 1 : 0),
    lastCheckedAt: nowIso,
  };
  await database.moexCatalogEntries.put(nextCat);

  return {
    accepted: true,
    examInstanceId,
    createdCount,
    updatedVersionCount,
    skippedUnverifiedCount,
  };
  });
}

export interface MoexYearSubjectCoverage {
  rocYear: number;
  gregorianYear: number;
  med1Imported: number;
  med1Missing: number;
  med1Pending: number;
  med1Failed: number;
  med2Imported: number;
  med2Missing: number;
  med2Pending: number;
  med2Failed: number;
}

export interface MoexCoverageReport {
  startRocYear: number;
  endRocYear: number;
  totalExpectedPapers: number;
  importedPapers: number;
  missingPapers: number;
  pendingPapers: number;
  failedPapers: number;
  byYear: MoexYearSubjectCoverage[];
  missingEntries: MoexCatalogRecord[];
}

/**
 * Computes exact per-year and per-subject (`醫學(一)` / `醫學(二)`) coverage from ROC 100 to dynamic current year.
 * Strictly NEVER counts demo/test fixtures, catalog URLs, or failed fetches as imported!
 */
export function computeMoexCoverageReport(
  catalogEntries: MoexCatalogRecord[],
  now: Date = new Date()
): MoexCoverageReport {
  const endRocYear = getCurrentTaipeiRocYear(now);
  const yearMap = new Map<number, MoexYearSubjectCoverage>();

  for (let y = MOEX_MIN_ROC_YEAR; y <= endRocYear; y++) {
    yearMap.set(y, {
      rocYear: y,
      gregorianYear: y + 1911,
      med1Imported: 0,
      med1Missing: 0,
      med1Pending: 0,
      med1Failed: 0,
      med2Imported: 0,
      med2Missing: 0,
      med2Pending: 0,
      med2Failed: 0,
    });
  }

  let importedPapers = 0;
  let missingPapers = 0;
  let pendingPapers = 0;
  let failedPapers = 0;
  const missingEntries: MoexCatalogRecord[] = [];

  for (const entry of catalogEntries) {
    if (entry.rocYear < MOEX_MIN_ROC_YEAR || entry.rocYear > endRocYear) continue;
    const row = yearMap.get(entry.rocYear);
    if (!row) continue;

    const isMed1 = entry.subject === '醫學(一)';
    if (entry.status === 'imported' && entry.verifiedQuestionCount > 0) {
      importedPapers += 1;
      if (isMed1) row.med1Imported += 1;
      else row.med2Imported += 1;
    } else if (entry.status === 'pending_verification') {
      pendingPapers += 1;
      if (isMed1) row.med1Pending += 1;
      else row.med2Pending += 1;
      missingEntries.push(entry);
    } else if (entry.status === 'failed') {
      failedPapers += 1;
      if (isMed1) row.med1Failed += 1;
      else row.med2Failed += 1;
      missingEntries.push(entry);
    } else {
      missingPapers += 1;
      if (isMed1) row.med1Missing += 1;
      else row.med2Missing += 1;
      missingEntries.push(entry);
    }
  }

  return {
    startRocYear: MOEX_MIN_ROC_YEAR,
    endRocYear,
    totalExpectedPapers: importedPapers + missingPapers + pendingPapers + failedPapers,
    importedPapers,
    missingPapers,
    pendingPapers,
    failedPapers,
    byYear: [...yearMap.values()].sort((a, b) => b.rocYear - a.rocYear),
    missingEntries,
  };
}

export interface MoexImportPreviewSummary {
  totalPapers: number;
  acceptedPapers: number;
  rejectedPapers: number;
  rejectedReasons: string[];
  rocYears: number[];
  totalQuestions: number;
  willAddCount: number;
  willKeepCount: number;
  willConflictCount: number;
  willHoldPendingCount: number;
  willPlayableCount: number;
}

/**
 * Dry-run preview for local official MOEX JSON payloads BEFORE writing to IndexedDB.
 * Computes exact 新增 / 保留 / 衝突更新 / 待核 / 可練 counts purely from payload + existing DB questions.
 */
export function previewMoexImportPayloads(
  payloads: MoexOfficialPaperImportPayload[],
  existingQuestions: Question[],
  now: Date = new Date()
): MoexImportPreviewSummary {
  const existingByKey = new Map<string, Question>();
  for (const q of existingQuestions) {
    if (q.sourceCategory !== 'moex_official' || q.isTestFixture) continue;
    existingByKey.set(`${q.examInstanceId}::${q.originalNumber}`, q);
  }

  let acceptedPapers = 0;
  let rejectedPapers = 0;
  const rejectedReasons: string[] = [];
  const yearSet = new Set<number>();
  let totalQuestions = 0;
  let willAddCount = 0;
  let willKeepCount = 0;
  let willConflictCount = 0;
  let willHoldPendingCount = 0;
  let willPlayableCount = 0;

  for (let i = 0; i < payloads.length; i++) {
    const p = payloads[i];
    const yearCheck = normalizeExamRocYear(p.rocYear, now);
    const subjCheck = isOfficialPhysicianStage1Subject(p.profession || '醫師(一)', p.subject);
    if (!yearCheck.valid || yearCheck.rocYear === undefined) {
      rejectedPapers += 1;
      rejectedReasons.push(`第 ${i + 1} 份年度無效（${String(p.rocYear)}）`);
      continue;
    }
    if (!subjCheck.valid || !subjCheck.normalizedSubject) {
      rejectedPapers += 1;
      rejectedReasons.push(`第 ${i + 1} 份非醫師一階醫學(一)/(二)（${p.subject}）`);
      continue;
    }
    const rocYear = yearCheck.rocYear;
    const normSubj = subjCheck.normalizedSubject;
    acceptedPapers += 1;
    yearSet.add(rocYear);
    const examInstanceId = `moex_${rocYear}_s${p.sitting}_${normSubj === '醫學(一)' ? 'med1' : 'med2'}`;
    const seenInPaper = new Set<number>();

    for (const q of p.questions ?? []) {
      if (!Number.isInteger(q.originalQuestionNumber) || q.originalQuestionNumber < 1) continue;
      if (seenInPaper.has(q.originalQuestionNumber)) continue;
      seenInPaper.add(q.originalQuestionNumber);
      totalQuestions += 1;

      const parsed = parseMoexOfficialScoringRule(q.officialAnswerRaw ?? '', q.correctedAnswerRaw);
      const hasValidOptions = (q.options?.length ?? 0) >= 4 && q.options.every((o) => Boolean(o.text?.trim()));
      const isPlayable = Boolean(q.stem?.trim()) && hasValidOptions && parsed.validForScoring && !q.figureMissing;

      if (isPlayable) willPlayableCount += 1;
      else willHoldPendingCount += 1;

      const existing = existingByKey.get(`${examInstanceId}::${q.originalQuestionNumber}`);
      if (!existing) {
        willAddCount += 1;
      } else {
        const existingAns = [...existing.scoringRule.acceptedOptionLabels].sort().join(',');
        const nextAns = [...parsed.rule.acceptedOptionLabels].sort().join(',');
        const stemChanged = existing.stem.trim() !== (q.stem ?? '').trim();
        const ansChanged = existingAns !== nextAns || Boolean(q.correctedAnswerRaw?.trim());
        const statusChanged = (existing.reviewStatus === 'approved') !== isPlayable;
        if (stemChanged || ansChanged || statusChanged) {
          willConflictCount += 1;
        } else {
          willKeepCount += 1;
        }
      }
    }
  }

  return {
    totalPapers: payloads.length,
    acceptedPapers,
    rejectedPapers,
    rejectedReasons: rejectedReasons.slice(0, 8),
    rocYears: [...yearSet].sort((a, b) => a - b),
    totalQuestions,
    willAddCount,
    willKeepCount,
    willConflictCount,
    willHoldPendingCount,
    willPlayableCount,
  };
}

export interface MoexPaperCompletenessEntry extends MoexCatalogRecord {
  ready: number;
  absent: number[];
  hold: number[];
  pending: Question[];
  duplicateNumbers: number[];
}

export interface MoexCompletenessSummary {
  entries: MoexPaperCompletenessEntry[];
  totalReady: number;
  totalHeld: number;
  totalAbsent: number;
  totalDuplicateNumbers: number;
  outOfRangeCount: number;
  full100Papers: number;
}

/**
 * Deduplicates official MOEX questions per (examInstanceId, originalNumber in 1..100).
 * Approved takes priority over pending on duplicate question numbers; test fixtures & out-of-range numbers are excluded.
 */
export function computeMoexCompletenessSummary(
  questions: readonly Question[],
  now: Date = new Date()
): MoexCompletenessSummary {
  const grouped = new Map<string, Question[]>();
  let outOfRangeCount = 0;

  for (const q of questions) {
    if (q.sourceCategory !== 'moex_official' || q.isTestFixture) continue;
    if (!Number.isInteger(q.originalNumber) || q.originalNumber < 1 || q.originalNumber > 100) {
      outOfRangeCount += 1;
      continue;
    }
    const list = grouped.get(q.examInstanceId) ?? [];
    list.push(q);
    grouped.set(q.examInstanceId, list);
  }

  const range = Array.from({ length: 100 }, (_, n) => n + 1);
  const catalog = buildMoexPhysicianStage1Catalog({ now });
  let totalReady = 0;
  let totalHeld = 0;
  let totalAbsent = 0;
  let totalDuplicateNumbers = 0;
  let full100Papers = 0;

  const entries: MoexPaperCompletenessEntry[] = catalog.map((e) => {
    const id = `moex_${e.rocYear}_s${e.sitting}${e.subject === '醫學(一)' ? '_med1' : '_med2'}`;
    const matches = grouped.get(id) ?? [];
    const seenCounts = new Map<number, number>();
    for (const q of matches) {
      seenCounts.set(q.originalNumber, (seenCounts.get(q.originalNumber) ?? 0) + 1);
    }
    const duplicateNumbers = [...seenCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([num]) => num)
      .sort((a, b) => a - b);

    const valid = new Set(matches.filter((q) => q.reviewStatus === 'approved').map((q) => q.originalNumber));
    const all = new Set(matches.map((q) => q.originalNumber));
    const absent = range.filter((n) => !all.has(n));
    const hold = range.filter((n) => all.has(n) && !valid.has(n));
    const holdSet = new Set(hold);
    const seenHold = new Set<number>();
    const pending: Question[] = [];
    for (const q of matches) {
      if (holdSet.has(q.originalNumber) && !seenHold.has(q.originalNumber)) {
        seenHold.add(q.originalNumber);
        pending.push(q);
      }
    }

    totalReady += valid.size;
    totalHeld += hold.length;
    totalAbsent += absent.length;
    totalDuplicateNumbers += duplicateNumbers.length;
    if (valid.size === 100) full100Papers += 1;

    return { ...e, ready: valid.size, absent, hold, pending, duplicateNumbers };
  });

  return {
    entries,
    totalReady,
    totalHeld,
    totalAbsent,
    totalDuplicateNumbers,
    outOfRangeCount,
    full100Papers,
  };
}


