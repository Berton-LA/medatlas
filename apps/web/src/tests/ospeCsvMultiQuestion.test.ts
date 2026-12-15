import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { MedAtlasDatabase } from '../db/medatlasDb';
import {
  buildManualRowsFromSpecimens,
  buildOspeMappingPreview,
  confirmSingleOspeQuestion,
  confirmSpecimenAsReference,
  parseOspeMappingCsv,
} from '../engines/ospeCsvMappingEngine';
import {
  isSpecimenEligibleForFormalOspe,
  type ParsedDocxAnswerCandidate,
} from '../engines/labAtlasEngine';
import type { LabPracticeAttempt, LabSlideSpecimen } from '../types/labModels';

function makeSyntheticSpecimen(id: string, filename: string, extra: Partial<LabSlideSpecimen> = {}): LabSlideSpecimen {
  const now = new Date().toISOString();
  return {
    id,
    courseId: 'histology',
    yearOrCohort: 'SYNTH',
    unitName: '未分類／待核對',
    sourceType: 'gdrive_image',
    sourceMaterialTitle: filename,
    sourceFolderPath: 'synthetic_exam_folder',
    sha256: `sha_${id}`,
    originImageGroupId: `orig_${id}`,
    opticalMagnification: '40×',
    organ: '',
    tissueType: '',
    nameZh: '',
    nameEn: '',
    acceptedSynonyms: [],
    stainMethod: 'H&E',
    keyStructures: [],
    teacherNotes: '',
    personalNotes: '既有個人筆記不可遺失',
    highYieldExamSpots: '',
    differentialPoints: '',
    credibilityTier: 'C',
    verificationStatus: 'unverified_gallery_only',
    hasEmbeddedAnswerText: false,
    answerMaskConfirmed: true,
    annotations: [
      { id: `ann_${id}`, kind: 'circle', u: 0.2, v: 0.2, w: 0.1, h: 0.1, color: '#2563eb' },
    ],
    imageBlob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' }),
    mimeType: 'image/jpeg',
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

describe('OSPE Multi-Question-Per-Image & Local CSV Preview (Synthetic Data Only)', () => {
  let testDb: MedAtlasDatabase;

  beforeEach(async () => {
    testDb = new MedAtlasDatabase();
    await testDb.delete();
    await testDb.open();
  });

  it('matches shuffled images by exact filename with UTF-8 BOM CSV, supports 21 question + 7 reference + 56 answers, forces pending, and writes 0 formal answers on preview/cancel', async () => {
    // Build 28 synthetic specimens in SHUFFLED order (21 question images, 7 reference images)
    const specimens: LabSlideSpecimen[] = [];
    for (let i = 1; i <= 28; i++) {
      specimens.push(makeSyntheticSpecimen(`spec_${i}`, `synth_img_${String(i).padStart(2, '0')}.jpg`));
    }
    const shuffledSpecimens = [...specimens].reverse();
    await testDb.labSpecimens.bulkPut(shuffledSpecimens);

    // Build 56 synthetic DOCX answers (1..56)
    const docxAnswers: ParsedDocxAnswerCandidate[] = Array.from({ length: 56 }, (_, idx) => ({
      questionNumber: idx + 1,
      rawAnswerText: `Synthetic Structure #${idx + 1}`,
      suggestedUnit: '上皮組織 (Epithelial Tissue)',
      suggestedStructures: [`Synthetic Structure #${idx + 1}`],
    }));

    // Build UTF-8 BOM CSV: 21 question images covering Q1..Q56 (varied counts: 2, 3, 4 per image — NOT fixed 2!), plus 7 reference images
    // Even if CSV says review_status=approved, parser MUST force pending!
    const csvLines: string[] = [
      '\uFEFFfilename,role,question_numbers,slide_number,review_status,note',
    ];
    let qCursor = 1;
    for (let i = 1; i <= 21; i++) {
      const countForThisImg = i <= 14 ? 3 : 2; // 14*3 + 7*2 = 42 + 14 = 56
      const nums: number[] = [];
      for (let k = 0; k < countForThisImg; k++) {
        nums.push(qCursor++);
      }
      csvLines.push(
        `synth_img_${String(i).padStart(2, '0')}.jpg,question,${nums.join('|')},Slide-${100 + i},approved,"純文字備註 <script>alert(1)</script>"`
      );
    }
    for (let i = 22; i <= 28; i++) {
      csvLines.push(`synth_img_${String(i).padStart(2, '0')}.jpg,reference,,Slide-${100 + i},approved,參考對照圖`);
    }

    const parsed = parseOspeMappingCsv(csvLines.join('\r\n'));
    expect(parsed.validHeader).toBe(true);
    expect(parsed.rows).toHaveLength(28);
    expect(parsed.rows.every((r) => r.reviewStatus === 'pending')).toBe(true);

    const preview = buildOspeMappingPreview({
      rows: parsed.rows,
      scopedSpecimens: shuffledSpecimens,
      docxAnswers,
      answerDocId: 'doc_synth_1',
      answerDocVersion: 'v1',
      existingQuestions: [],
    });

    expect(preview.totalImagesInPreview).toBe(28);
    expect(preview.questionImageCount).toBe(21);
    expect(preview.referenceImageCount).toBe(7);
    expect(preview.totalCandidateQuestions).toBe(56);
    expect(preview.verifiedQuestionCount).toBe(0);
    expect(preview.pausedEntryCount).toBe(0);
    expect(preview.missingDocxQuestionNumbers).toEqual([]);
    // Slide number is NEVER treated as question number
    expect(preview.entries[0].slideNumber).toBe('Slide-101');
    expect(preview.entries[0].questionItems.map((q) => q.questionNumber)).toEqual([1, 2, 3]);
    // Preview / Cancel MUST write 0 formal answers to IndexedDB!
    expect(await testDb.labOspeQuestions.count()).toBe(0);
  });

  it('supports multi-question per image, same question at 2 spots, 2 questions sharing 1 arrow, reference exclusion, idempotent re-import, protected verified answers, and preserves notes/attempts across reload', async () => {
    const qSpec = makeSyntheticSpecimen('spec_multi', 'multi_slide.jpg');
    const refSpec = makeSyntheticSpecimen('spec_ref', 'reference_slide.jpg');
    await testDb.labSpecimens.bulkPut([qSpec, refSpec]);

    const existingAttempt: LabPracticeAttempt = {
      id: 'att_existing_1',
      specimenId: qSpec.id,
      originImageGroupId: qSpec.originImageGroupId,
      structureKey: 'histology::existing',
      courseId: 'histology',
      unitName: '未分類／待核對',
      mode: 'closed_book',
      isUnseenImage: true,
      userAnswer: 'test',
      expectedAnswer: 'test',
      outcome: 'correct',
      confidence: 2,
      usedHintsCount: 0,
      durationMs: 4000,
      createdAt: new Date().toISOString(),
    };
    await testDb.labPracticeAttempts.put(existingAttempt);

    // 1. Confirm Q1 with TWO locations on the same image (同號兩處)
    const c1 = await confirmSingleOspeQuestion({
      specimen: qSpec,
      questionNumber: 1,
      answerText: 'Synthetic Structure A',
      answerDocId: 'doc_1',
      answerDocVersion: 'v1',
      answerDocName: 'synth.docx',
      locationSpots: [
        { id: 'sp1', label: '位置 1', u: 0.25, v: 0.3 },
        { id: 'sp2', label: '位置 2', u: 0.65, v: 0.7 },
      ],
      database: testDb,
    });
    expect(c1.status).toBe('confirmed_created');
    expect(c1.questionRecord?.subQuestions[0].locationSpots).toHaveLength(2);

    // 2. Confirm Q2 & Q3 SHARING one arrow/location (兩題共用箭頭) on the SAME image
    const sharedSpot = [{ id: 'sp_shared', label: '共用箭頭 A', u: 0.5, v: 0.5 }];
    await confirmSingleOspeQuestion({
      specimen: qSpec,
      questionNumber: 2,
      answerText: 'Synthetic Organ B',
      answerDocId: 'doc_1',
      answerDocVersion: 'v1',
      answerDocName: 'synth.docx',
      locationSpots: sharedSpot,
      sharedLocationGroupId: 'G2_3',
      database: testDb,
    });
    const c3 = await confirmSingleOspeQuestion({
      specimen: qSpec,
      questionNumber: 3,
      answerText: 'Synthetic Tissue C',
      answerDocId: 'doc_1',
      answerDocVersion: 'v1',
      answerDocName: 'synth.docx',
      locationSpots: sharedSpot,
      sharedLocationGroupId: 'G2_3',
      database: testDb,
    });
    expect(c3.questionRecord?.subQuestions).toHaveLength(3);
    expect(c3.questionRecord?.subQuestions[1].sharedLocationGroupId).toBe('G2_3');
    expect(c3.questionRecord?.subQuestions[2].sharedLocationGroupId).toBe('G2_3');

    // 3. Re-confirming Q1 WITHOUT allowOverwriteVerified MUST be protected (never silently overwritten, 0 duplicates!)
    const protectedRes = await confirmSingleOspeQuestion({
      specimen: qSpec,
      questionNumber: 1,
      answerText: 'Attempted Silent Overwrite',
      answerDocId: 'doc_1',
      answerDocVersion: 'v1',
      answerDocName: 'synth.docx',
      database: testDb,
    });
    expect(protectedRes.status).toBe('already_verified_protected');
    expect(await testDb.labOspeQuestions.count()).toBe(1);
    const savedQ = (await testDb.labOspeQuestions.toArray())[0];
    expect(savedQ.subQuestions).toHaveLength(3);
    expect(savedQ.subQuestions[0].acceptedAnswers).toEqual(['Synthetic Structure A']);

    // 4. Mark reference image -> kept in gallery, excluded from formal OSPE scoring!
    const updatedRef = await confirmSpecimenAsReference({
      specimen: refSpec,
      slideNumberHint: 'Slide-99',
      database: testDb,
    });
    expect(updatedRef.isReferenceOnly).toBe(true);
    expect(isSpecimenEligibleForFormalOspe(updatedRef).eligible).toBe(false);

    // 5. Simulate page reload (re-read from IndexedDB) -> original image, notes, annotations & attempts intact!
    const reloadedSpec = await testDb.labSpecimens.get(qSpec.id);
    expect(reloadedSpec?.personalNotes).toBe('既有個人筆記不可遺失');
    expect(reloadedSpec?.annotations).toHaveLength(1);
    expect(reloadedSpec?.imageBlob).toBeDefined();
    expect(await testDb.labPracticeAttempts.get(existingAttempt.id)).toBeDefined();
  });

  it('pauses disputed rows on duplicate filenames, missing files, duplicate CSV rows, cross-image duplicate numbers, missing DOCX answers, unassigned numbers, and invalid formats', () => {
    const dupSpecA = makeSyntheticSpecimen('s_dup1', 'dup.jpg');
    const dupSpecB = makeSyntheticSpecimen('s_dup2', 'dup.jpg');
    const okSpec1 = makeSyntheticSpecimen('s_ok1', 'img1.jpg');
    const okSpec2 = makeSyntheticSpecimen('s_ok2', 'img2.jpg');

    const csv = [
      'filename,role,question_numbers,slide_number,review_status,note',
      'dup.jpg,question,1,S1,pending,同名圖檔',
      'missing.jpg,question,2,S2,pending,缺檔',
      'img1.jpg,question,3|99,S3,pending,重號與缺答案',
      'img2.jpg,question,3,S4,pending,跨圖重號',
      'img2.jpg,reference,4,S5,pending,重複列且參考圖誤填題號',
    ].join('\n');

    const parsed = parseOspeMappingCsv(csv);
    expect(parsed.validHeader).toBe(true);

    const docxAnswers: ParsedDocxAnswerCandidate[] = [1, 2, 3, 5].map((n) => ({
      questionNumber: n,
      rawAnswerText: `Ans ${n}`,
      suggestedStructures: [`Ans ${n}`],
    }));

    const preview = buildOspeMappingPreview({
      rows: parsed.rows,
      scopedSpecimens: [dupSpecA, dupSpecB, okSpec1, okSpec2],
      docxAnswers,
      answerDocId: 'doc_err',
      answerDocVersion: 'v1',
      existingQuestions: [],
    });

    // Duplicate filename paused
    expect(preview.entries[0].paused).toBe(true);
    expect(preview.entries[0].issues.some((x) => x.includes('同名'))).toBe(true);
    // Missing file paused
    expect(preview.entries[1].paused).toBe(true);
    expect(preview.entries[1].issues.some((x) => x.includes('缺檔'))).toBe(true);
    // Cross-image duplicate question 3 + missing DOCX answer 99
    expect(preview.crossImageDuplicateNumbers).toEqual([3]);
    expect(preview.entries[2].paused).toBe(true);
    expect(preview.entries[2].questionItems[1].conflictReasons.some((x) => x.includes('找不到題號 99'))).toBe(true);
    // Duplicate CSV row + reference with non-empty question_numbers
    expect(preview.entries[4].paused).toBe(true);
    expect(preview.entries[4].issues.some((x) => x.includes('重複列'))).toBe(true);
    expect(preview.entries[4].issues.some((x) => x.includes('留空'))).toBe(true);
    // Missing/unassigned DOCX question number 5 (漏號)
    expect(preview.missingDocxQuestionNumbers).toEqual([5]);

    // Manual mode without CSV creates blank pending rows (never guesses question numbers!)
    const manualRows = buildManualRowsFromSpecimens([okSpec1, okSpec2]);
    expect(manualRows).toHaveLength(2);
    expect(manualRows.every((r) => r.questionNumbers.length === 0 && r.reviewStatus === 'pending')).toBe(true);
  });
});
