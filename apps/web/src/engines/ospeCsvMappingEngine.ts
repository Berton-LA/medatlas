/**
 * MedAtlas OSPE Multi-Question-Per-Image & Local CSV Mapping Preview Engine
 *
 * STRICT RULES:
 * - Zero hardcoded counts (no 28 / 21 / 7 / 56 assumptions).
 * - Never infer question numbers from filename order, image count, answer count, or "2 per image".
 * - Never treat `slide_number` as `question_numbers`.
 * - Every CSV row is imported strictly as `pending` — preview & cancel NEVER mutate formal answers.
 * - Matches ONLY within the selected gallery scope by exact full filename.
 * - Pauses disputed rows (duplicate filenames, missing files, duplicate CSV rows, cross-image
 *   duplicate question numbers, missing DOCX answers, invalid formats) and reports missing numbers.
 * - Per-question explicit user confirmation writes idempotently using stable
 *   (specimenId, answerDocId, answerDocVersion, sourceQuestionNumber) and NEVER silently overwrites
 *   an already-verified question.
 */

import { db, type MedAtlasDatabase } from '../db/medatlasDb';
import type {
  LabOspeQuestion,
  LabSlideSpecimen,
  OspeLocationSpot,
  OspeSubQuestion,
} from '../types/labModels';
import type { ParsedDocxAnswerCandidate } from './labAtlasEngine';

export const EXPECTED_CSV_HEADERS = [
  'filename',
  'role',
  'question_numbers',
  'slide_number',
  'review_status',
  'note',
] as const;

export type OspeCsvRole = 'question' | 'reference';

export interface ParsedOspeCsvRow {
  rowIndex: number; // 1-based data row index (excluding header)
  filename: string;
  role: OspeCsvRole | '';
  rawQuestionNumbers: string;
  questionNumbers: number[];
  /** Strictly reference-only display — NEVER treated as question numbers! */
  slideNumber: string;
  /** Always forced to 'pending' on import regardless of CSV column text */
  reviewStatus: 'pending';
  /** Strictly plain text */
  note: string;
  formatErrors: string[];
}

export interface ParsedOspeCsvResult {
  validHeader: boolean;
  headerError?: string;
  rows: ParsedOspeCsvRow[];
}

/**
 * RFC-4180 compliant CSV line tokenizer (supports UTF-8 BOM, CRLF/LF, quoted commas & escaped quotes).
 */
function parseCsvMatrix(rawText: string): string[][] {
  const clean = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop completely blank trailing lines
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

export function parseQuestionNumbersToken(raw: string): {
  numbers: number[];
  errors: string[];
} {
  const trimmed = raw.trim();
  if (!trimmed) return { numbers: [], errors: [] };
  const parts = trimmed.split('|');
  const numbers: number[] = [];
  const seen = new Set<number>();
  const errors: string[] = [];

  for (const part of parts) {
    const token = part.trim();
    if (!/^[1-9]\d*$/.test(token)) {
      errors.push(`題號「${token || '(空白)'}」格式不合法（須為正整數並以 | 分隔）`);
      continue;
    }
    const num = Number(token);
    if (!Number.isSafeInteger(num) || num <= 0) {
      errors.push(`題號「${token}」超出合法範圍`);
      continue;
    }
    if (seen.has(num)) {
      errors.push(`同列出現重複題號 ${num}`);
      continue;
    }
    seen.add(num);
    numbers.push(num);
  }
  return { numbers, errors };
}

/**
 * Parses a local UTF-8 (with optional BOM) OSPE question-number mapping CSV.
 * Required column order: filename,role,question_numbers,slide_number,review_status,note
 * All imported rows are forced to `reviewStatus: 'pending'`.
 */
export function parseOspeMappingCsv(rawText: string): ParsedOspeCsvResult {
  const matrix = parseCsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validHeader: false, headerError: 'CSV 檔案為空。', rows: [] };
  }

  const header = matrix[0].map((h) => h.trim().toLowerCase());
  const headerMatches =
    header.length === EXPECTED_CSV_HEADERS.length &&
    EXPECTED_CSV_HEADERS.every((col, idx) => header[idx] === col);

  if (!headerMatches) {
    return {
      validHeader: false,
      headerError: `CSV 欄位順序必須為：${EXPECTED_CSV_HEADERS.join(',')}（實際讀到：${header.join(',')}）`,
      rows: [],
    };
  }

  const rows: ParsedOspeCsvRow[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i];
    const formatErrors: string[] = [];
    if (cols.length !== EXPECTED_CSV_HEADERS.length) {
      formatErrors.push(`第 ${i} 列欄位數為 ${cols.length}（應為 ${EXPECTED_CSV_HEADERS.length} 欄）`);
    }

    const filename = (cols[0] ?? '').trim();
    const rawRole = (cols[1] ?? '').trim().toLowerCase();
    const rawQuestionNumbers = (cols[2] ?? '').trim();
    const slideNumber = (cols[3] ?? '').trim();
    // cols[4] (review_status) is intentionally ignored on import — ALL rows enter as 'pending'!
    const note = (cols[5] ?? '').trim();

    if (!filename) {
      formatErrors.push('缺少檔名（filename）');
    }

    let role: OspeCsvRole | '' = '';
    if (rawRole === 'question' || rawRole === 'reference') {
      role = rawRole;
    } else {
      formatErrors.push(`role「${rawRole || '(空)'}」不合法（僅允許 question 或 reference）`);
    }

    let questionNumbers: number[] = [];
    if (role === 'reference') {
      if (rawQuestionNumbers.length > 0) {
        formatErrors.push(`reference 參考圖的 question_numbers 必須留空（目前為「${rawQuestionNumbers}」）`);
      }
    } else if (role === 'question') {
      if (!rawQuestionNumbers) {
        formatErrors.push('question 題目圖缺少 question_numbers（至少須填一個正整數題號）');
      } else {
        const parsedNums = parseQuestionNumbersToken(rawQuestionNumbers);
        questionNumbers = parsedNums.numbers;
        formatErrors.push(...parsedNums.errors);
      }
    }

    rows.push({
      rowIndex: i,
      filename,
      role,
      rawQuestionNumbers,
      questionNumbers,
      slideNumber,
      reviewStatus: 'pending',
      note,
      formatErrors,
    });
  }

  return { validHeader: true, rows };
}

export type PreviewQuestionCandidateStatus = 'pending' | 'verified' | 'paused_conflict';

export interface PreviewQuestionItem {
  questionNumber: number;
  answerText: string;
  suggestedUnit?: string;
  hasDocxAnswer: boolean;
  status: PreviewQuestionCandidateStatus;
  /** True if an identical (specimenId, answerDocId, answerDocVersion, questionNumber) is already verified in DB */
  alreadyVerifiedInDb: boolean;
  existingVerifiedAnswer?: string;
  conflictReasons: string[];
  /** Supports same question at multiple spots on the image (同號多處) */
  locationSpots: OspeLocationSpot[];
  /** Supports multiple questions sharing one arrow/location (多題共用一位置) */
  sharedLocationGroupId?: string;
}

export interface PreviewImageMappingEntry {
  entryId: string;
  filename: string;
  specimen?: LabSlideSpecimen;
  role: OspeCsvRole | '';
  rawQuestionNumbersInput: string;
  slideNumber: string;
  note: string;
  issues: string[];
  /** When true, this image's mapping is paused until the conflict is resolved */
  paused: boolean;
  referenceConfirmedInDb: boolean;
  questionItems: PreviewQuestionItem[];
}

export interface OspeMappingPreviewReport {
  entries: PreviewImageMappingEntry[];
  totalImagesInPreview: number;
  questionImageCount: number;
  referenceImageCount: number;
  totalCandidateQuestions: number;
  verifiedQuestionCount: number;
  pausedEntryCount: number;
  /** DOCX question numbers not referenced by any entry (漏號) */
  missingDocxQuestionNumbers: number[];
  /** Question numbers assigned to more than one image (跨圖重號) */
  crossImageDuplicateNumbers: number[];
  /** Global summary warnings */
  globalWarnings: string[];
}

export function findVerifiedSubQuestionInDb(
  existingQuestions: LabOspeQuestion[],
  specimenId: string,
  answerDocId: string,
  answerDocVersion: string,
  questionNumber: number
): OspeSubQuestion | undefined {
  for (const q of existingQuestions) {
    if (q.specimenId !== specimenId) continue;
    for (const sq of q.subQuestions) {
      if (
        sq.verifiedByUser &&
        sq.sourceQuestionNumber === questionNumber &&
        sq.answerDocId === answerDocId &&
        sq.answerDocVersion === answerDocVersion
      ) {
        return sq;
      }
    }
  }
  return undefined;
}

/**
 * Builds a complete, side-effect-free candidate preview from parsed CSV rows (or manual rows)
 * matched ONLY against `scopedSpecimens` by exact full filename.
 * NEVER mutates IndexedDB!
 */
export function buildOspeMappingPreview(params: {
  rows: ParsedOspeCsvRow[];
  scopedSpecimens: LabSlideSpecimen[];
  docxAnswers: ParsedDocxAnswerCandidate[];
  answerDocId: string;
  answerDocVersion: string;
  existingQuestions: LabOspeQuestion[];
}): OspeMappingPreviewReport {
  const { rows, scopedSpecimens, docxAnswers, answerDocId, answerDocVersion, existingQuestions } = params;

  // Map exact full filename -> matching specimens within scope ONLY
  const specimensByFilename = new Map<string, LabSlideSpecimen[]>();
  for (const s of scopedSpecimens) {
    const key = (s.sourceMaterialTitle || '').trim();
    const list = specimensByFilename.get(key) ?? [];
    list.push(s);
    specimensByFilename.set(key, list);
  }

  // Count duplicate CSV rows per filename
  const csvRowCountByFilename = new Map<string, number>();
  for (const r of rows) {
    if (!r.filename) continue;
    csvRowCountByFilename.set(r.filename, (csvRowCountByFilename.get(r.filename) ?? 0) + 1);
  }

  // Count cross-image question number usage
  const imagesByQuestionNumber = new Map<number, Set<string>>();
  for (const r of rows) {
    if (r.role !== 'question') continue;
    for (const qNum of r.questionNumbers) {
      const set = imagesByQuestionNumber.get(qNum) ?? new Set<string>();
      set.add(r.filename || `row_${r.rowIndex}`);
      imagesByQuestionNumber.set(qNum, set);
    }
  }
  const crossImageDuplicateNumbers = [...imagesByQuestionNumber.entries()]
    .filter(([, imgs]) => imgs.size > 1)
    .map(([qNum]) => qNum)
    .sort((a, b) => a - b);
  const crossDupSet = new Set(crossImageDuplicateNumbers);

  const docxByNum = new Map(docxAnswers.map((a) => [a.questionNumber, a]));
  const assignedNumbers = new Set<number>();

  const entries: PreviewImageMappingEntry[] = rows.map((r) => {
    const issues: string[] = [...r.formatErrors];

    if (r.filename && (csvRowCountByFilename.get(r.filename) ?? 0) > 1) {
      issues.push(`CSV 出現重複列（檔名「${r.filename}」重複出現）`);
    }

    const matchedList = r.filename ? (specimensByFilename.get(r.filename) ?? []) : [];
    let matchedSpecimen: LabSlideSpecimen | undefined;
    if (r.filename) {
      if (matchedList.length === 0) {
        issues.push(`已選圖庫範圍內找不到同名圖檔「${r.filename}」（缺檔）`);
      } else if (matchedList.length > 1) {
        issues.push(`已選圖庫範圍內有 ${matchedList.length} 張同名圖檔「${r.filename}」，無法唯一比對`);
      } else {
        matchedSpecimen = matchedList[0];
      }
    }

    const questionItems: PreviewQuestionItem[] =
      r.role === 'question'
        ? r.questionNumbers.map((qNum) => {
            assignedNumbers.add(qNum);
            const docxAns = docxByNum.get(qNum);
            const conflictReasons: string[] = [];
            if (crossDupSet.has(qNum)) {
              conflictReasons.push(`跨圖重號：題號 ${qNum} 同時出現在多張圖片`);
            }
            if (!docxAns) {
              conflictReasons.push(`DOCX 答案檔中找不到題號 ${qNum} 之對應答案`);
            }

            const existingSq = matchedSpecimen
              ? findVerifiedSubQuestionInDb(
                  existingQuestions,
                  matchedSpecimen.id,
                  answerDocId,
                  answerDocVersion,
                  qNum
                )
              : undefined;

            const hasRowBlockingIssue = issues.length > 0;
            const status: PreviewQuestionCandidateStatus =
              hasRowBlockingIssue || conflictReasons.length > 0
                ? 'paused_conflict'
                : existingSq
                  ? 'verified'
                  : 'pending';

            return {
              questionNumber: qNum,
              answerText: existingSq?.acceptedAnswers.join(' / ') ?? docxAns?.rawAnswerText ?? '',
              suggestedUnit: docxAns?.suggestedUnit,
              hasDocxAnswer: Boolean(docxAns),
              status,
              alreadyVerifiedInDb: Boolean(existingSq),
              existingVerifiedAnswer: existingSq?.acceptedAnswers.join(' / '),
              conflictReasons,
              locationSpots: existingSq?.locationSpots ? [...existingSq.locationSpots] : [],
              sharedLocationGroupId: existingSq?.sharedLocationGroupId,
            };
          })
        : [];

    const hasQuestionConflict = questionItems.some((qi) => qi.status === 'paused_conflict');
    const paused = issues.length > 0 || hasQuestionConflict;

    return {
      entryId: `prev_${r.rowIndex}_${r.filename || 'unnamed'}`,
      filename: r.filename,
      specimen: matchedSpecimen,
      role: r.role,
      rawQuestionNumbersInput: r.rawQuestionNumbers,
      slideNumber: r.slideNumber,
      note: r.note,
      issues,
      paused,
      referenceConfirmedInDb: Boolean(matchedSpecimen?.isReferenceOnly),
      questionItems,
    };
  });

  const missingDocxQuestionNumbers = docxAnswers
    .map((a) => a.questionNumber)
    .filter((num) => !assignedNumbers.has(num))
    .sort((a, b) => a - b);

  const globalWarnings: string[] = [];
  if (crossImageDuplicateNumbers.length > 0) {
    globalWarnings.push(`偵測到跨圖重號（已暫停相關配對）：題號 ${crossImageDuplicateNumbers.join(', ')}`);
  }
  if (missingDocxQuestionNumbers.length > 0) {
    globalWarnings.push(
      `DOCX 中有 ${missingDocxQuestionNumbers.length} 個題號尚未分配至任何圖片（漏號）：${missingDocxQuestionNumbers.slice(0, 15).join(', ')}${missingDocxQuestionNumbers.length > 15 ? '…' : ''}`
    );
  }
  const pausedEntryCount = entries.filter((e) => e.paused).length;
  if (pausedEntryCount > 0) {
    globalWarnings.push(`共有 ${pausedEntryCount} 張圖片存在疑義（缺檔／同名／格式錯誤／重號／缺答案），已暫停該項配對。`);
  }

  return {
    entries,
    totalImagesInPreview: entries.length,
    questionImageCount: entries.filter((e) => e.role === 'question').length,
    referenceImageCount: entries.filter((e) => e.role === 'reference').length,
    totalCandidateQuestions: entries.reduce((acc, e) => acc + e.questionItems.length, 0),
    verifiedQuestionCount: entries.reduce(
      (acc, e) => acc + e.questionItems.filter((q) => q.status === 'verified').length,
      0
    ),
    pausedEntryCount,
    missingDocxQuestionNumbers,
    crossImageDuplicateNumbers,
    globalWarnings,
  };
}

/**
 * Creates editable blank manual rows for all specimens in the selected scope when no CSV is provided.
 * Strictly NEVER guesses question numbers from filename order!
 */
export function buildManualRowsFromSpecimens(specimens: LabSlideSpecimen[]): ParsedOspeCsvRow[] {
  return specimens.map((s, idx) => ({
    rowIndex: idx + 1,
    filename: s.sourceMaterialTitle,
    role: s.isReferenceOnly ? 'reference' : 'question',
    rawQuestionNumbers: '',
    questionNumbers: [],
    slideNumber: s.slideNumberHint ?? '',
    reviewStatus: 'pending',
    note: '',
    formatErrors: [],
  }));
}

export interface ConfirmQuestionOutcome {
  status: 'confirmed_created' | 'confirmed_updated' | 'already_verified_protected';
  questionRecord?: LabOspeQuestion;
  message: string;
}

/**
 * Per-question explicit user confirmation.
 * Links by stable (specimenId, answerDocId, answerDocVersion, sourceQuestionNumber) so re-importing
 * the same CSV never duplicates records, and already-verified questions are NEVER silently overwritten.
 */
export async function confirmSingleOspeQuestion(params: {
  specimen: LabSlideSpecimen;
  questionNumber: number;
  answerText: string;
  answerDocId: string;
  answerDocVersion: string;
  answerDocName: string;
  suggestedUnit?: string;
  slideNumberHint?: string;
  csvNote?: string;
  locationSpots?: OspeLocationSpot[];
  sharedLocationGroupId?: string;
  /** Must be explicitly true to replace an already-verified question */
  allowOverwriteVerified?: boolean;
  database?: MedAtlasDatabase;
}): Promise<ConfirmQuestionOutcome> {
  const database = params.database ?? db;
  const { specimen, questionNumber, answerDocId, answerDocVersion } = params;
  const trimmedAnswer = params.answerText.trim();
  if (!trimmedAnswer) {
    throw new Error('答案文字不可為空白。');
  }
  if (!Number.isInteger(questionNumber) || questionNumber <= 0) {
    throw new Error('題號必須為正整數。');
  }

  const allExisting = await database.labOspeQuestions
    .where('specimenId')
    .equals(specimen.id)
    .toArray();

  // Stable deterministic question container per (specimenId, answerDocId, answerDocVersion)
  const stableQuestionId = `ospe_multi_${specimen.id}_${answerDocId}_${answerDocVersion}`.replace(
    /[^A-Za-z0-9_-]/g,
    '_'
  );
  let targetQ = allExisting.find((q) => q.id === stableQuestionId);

  if(targetQ?.imageVersionHash && targetQ.imageVersionHash!==specimen.sha256)throw Error('原圖版本已變更，請重新配對解答')
  const existingVerified = findVerifiedSubQuestionInDb(
    allExisting,
    specimen.id,
    answerDocId,
    answerDocVersion,
    questionNumber
  );

  if (existingVerified && !params.allowOverwriteVerified) {
    return {
      status: 'already_verified_protected',
      questionRecord: targetQ,
      message: `題號 #${questionNumber} 已由本人核對過，已保護不靜默覆蓋（若要修改請明確點選覆蓋確認）。`,
    };
  }

  const synonyms = trimmedAnswer
    .split(/[,，、;；/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const stableSubId = `sq_${questionNumber}_${answerDocVersion}`.replace(/[^A-Za-z0-9_-]/g, '_');
  const arrowLabel =
    params.sharedLocationGroupId
      ? `共用位置 ${params.sharedLocationGroupId} · 題 #${questionNumber}`
      : params.locationSpots && params.locationSpots.length > 1
        ? `題 #${questionNumber}（${params.locationSpots.length} 處標記）`
        : `題 #${questionNumber}`;

  const nextSub: OspeSubQuestion = {
    id: stableSubId,
    arrowLabel,
    sourceQuestionNumber: questionNumber,
    answerDocId,
    answerDocVersion,
    promptZh: `請辨認圖中題號 #${questionNumber} 所指構造／組織（中英文皆可）`,
    locationSpots: params.locationSpots && params.locationSpots.length > 0 ? params.locationSpots : undefined,
    sharedLocationGroupId: params.sharedLocationGroupId || undefined,
    acceptedAnswers: synonyms.length > 0 ? synonyms : [trimmedAnswer],
    explanation: `[已人工核對｜${params.answerDocName} #${questionNumber}] ${trimmedAnswer}`,
    verifiedByUser: true,
  };

  const now = new Date().toISOString();
  let status: ConfirmQuestionOutcome['status'] = 'confirmed_created';

  if (targetQ) {
    const idx = targetQ.subQuestions.findIndex(
      (sq) =>
        sq.sourceQuestionNumber === questionNumber &&
        sq.answerDocId === answerDocId &&
        sq.answerDocVersion === answerDocVersion
    );
    const nextSubs = [...targetQ.subQuestions];
    if (idx !== -1) {
      nextSubs[idx] = nextSub;
      status = 'confirmed_updated';
    } else {
      nextSubs.push(nextSub);
      nextSubs.sort((a, b) => (a.sourceQuestionNumber ?? 0) - (b.sourceQuestionNumber ?? 0));
    }
    targetQ = {
      ...targetQ,
      subQuestions: nextSubs,
      slideNumberHint: params.slideNumberHint || targetQ.slideNumberHint,
      csvNote: params.csvNote || targetQ.csvNote,
      updatedAt: now,
    };
  } else {
    targetQ = {
      imageVersionHash: specimen.sha256,
      id: stableQuestionId,
      courseId: specimen.courseId,
      examScopeId: specimen.examScopeId,
      unitName:
        specimen.unitName === '未分類／待核對' && params.suggestedUnit
          ? params.suggestedUnit
          : specimen.unitName,
      specimenId: specimen.id,
      questionType: 'identify_arrow_structure',
      subQuestions: [nextSub],
      yearOrCohort: specimen.yearOrCohort,
      sourceRef: `${params.answerDocName} (${answerDocVersion})`,
      answerDocId,
      answerDocVersion,
      slideNumberHint: params.slideNumberHint || undefined,
      csvNote: params.csvNote || undefined,
      createdAt: now,
      updatedAt: now,
    };
  }

  await database.labOspeQuestions.put(targetQ);

  // Safely update specimen verification status while PRESERVING all existing notes, annotations & blobs!
  const freshSpec = (await database.labSpecimens.get(specimen.id)) ?? specimen;
  const mergedStructures = [...new Set([...freshSpec.keyStructures, ...synonyms])];
  const updatedSpec: LabSlideSpecimen = {
    ...freshSpec,
    isReferenceOnly: false,
    slideNumberHint: params.slideNumberHint || freshSpec.slideNumberHint,
    keyStructures: mergedStructures,
    unitName:
      freshSpec.unitName === '未分類／待核對' && params.suggestedUnit
        ? params.suggestedUnit
        : freshSpec.unitName,
    verificationStatus:
      !freshSpec.hasEmbeddedAnswerText || freshSpec.answerMaskConfirmed
        ? 'mask_confirmed_exam_ready'
        : 'answer_verified',
    updatedAt: now,
  };
  await database.labSpecimens.put(updatedSpec);

  return {
    status,
    questionRecord: targetQ,
    message: `已確認寫入題號 #${questionNumber} 正式答案（不覆蓋既有筆記與其他已核對題目）。`,
  };
}

/**
 * Explicitly marks a specimen as reference-only (kept in gallery, excluded from formal OSPE scoring by default).
 */
export async function confirmSpecimenAsReference(params: {
  specimen: LabSlideSpecimen;
  slideNumberHint?: string;
  database?: MedAtlasDatabase;
}): Promise<LabSlideSpecimen> {
  const database = params.database ?? db;
  const fresh = (await database.labSpecimens.get(params.specimen.id)) ?? params.specimen;
  const updated: LabSlideSpecimen = {
    ...fresh,
    isReferenceOnly: true,
    slideNumberHint: params.slideNumberHint || fresh.slideNumberHint,
    updatedAt: new Date().toISOString(),
  };
  await database.labSpecimens.put(updated);
  return updated;
}
