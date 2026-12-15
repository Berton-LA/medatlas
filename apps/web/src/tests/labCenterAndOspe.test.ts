import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import { MedAtlasDatabase } from '../db/medatlasDb';
import {
  buildDriveFolderTree,
  classifyDriveLabResources,
  classifyLabImageAsset,
  computeLabWeaknessAnalytics,
  createDefaultLabCourseConfigs,
  extractDocxTextAndImages,
  extractPptxSlidesAndImages,
  findSiblingAnswerDocs,
  gradeOspeTextAnswer,
  hammingDistanceHex64,
  importRealImageSpecimen,
  isPointInsideNormalizedBox,
  isSpecimenEligibleForFormalOspe,
  isUnseenTransferSpecimen,
  loadOrSeedLabCourseConfigs,
  parseAnswerDocxCandidates,
  proposeImageAnswerPairings,
  rollbackImportBatch,
  sanitizeSpecimenForFormalOspe,
  updateLabVisualSrs,
  verifyOfflinePackIntegrity,
} from '../engines/labAtlasEngine';
import {
  matchMedicalTermPrecisely,
  searchMaterialKnowledgeIndices,
} from '../engines/knowledgeIndexEngine';
import {
  scanDriveFolderRecursive,
  type DriveInventoryItem,
  type DriveInventoryReport,
} from '../engines/driveMaterialLibrary';
import type {
  LabOfflinePack,
  LabPracticeAttempt,
  LabSlideSpecimen,
} from '../types/labModels';

function makeSpecimen(overrides: Partial<LabSlideSpecimen> = {}): LabSlideSpecimen {
  const now = new Date().toISOString();
  return {
    id: overrides.id ?? 'spec_test_1',
    courseId: 'histology',
    yearOrCohort: 'M123',
    unitName: '上皮組織',
    examScopeId: 'histo_exam_1',
    sourceType: 'gdrive_image',
    sourceMaterialTitle: 'M123_Simple_Squamous_Epithelium_40x_ANSWER.jpg',
    sourceFolderPath: '5. 大二下 / 1. 組織學實驗 / 第一次考試 / Simple_Squamous_Epithelium.jpg',
    driveWebViewLink: 'https://drive.google.com/file/d/fake_id/view',
    sha256: 'abc1234567890def',
    originImageGroupId: 'orig_group_1',
    opticalMagnification: '40×',
    organ: '腎小體（Bowman capsule）',
    tissueType: '單層扁平上皮',
    nameZh: '單層扁平上皮',
    nameEn: 'Simple squamous epithelium',
    acceptedSynonyms: ['單層扁平上皮', 'Simple squamous epithelium'],
    stainMethod: 'H&E',
    keyStructures: ['扁平細胞核', '基底膜'],
    teacherNotes: '答案：Simple squamous epithelium',
    personalNotes: '扁平如魚鱗狀',
    highYieldExamSpots: 'Bowman capsule parietal layer',
    differentialPoints: '與內皮細胞區分位置',
    credibilityTier: 'C',
    verificationStatus: 'answer_verified',
    hasEmbeddedAnswerText: false,
    answerMaskConfirmed: true,
    annotations: [],
    imageBlob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' }),
    mimeType: 'image/jpeg',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Stage 4 UX Fixes: Precision Search & Scan Truncation', () => {
  it('distinguishes MHC Class I from MHC Class II and requires exact case-sensitive word boundary for Ii', () => {
    const classIIText = 'MHC Class II molecules present exogenous peptides loaded via HLA-DM in endolysosomes.';
    const classIText = 'MHC Class I molecules load endogenous peptides transported by TAP1/2 in the ER.';

    expect(matchMedicalTermPrecisely(classIIText, 'MHC Class I')).toBe(-1);
    expect(matchMedicalTermPrecisely(classIIText, 'MHC Class II')).toBeGreaterThanOrEqual(0);
    expect(matchMedicalTermPrecisely(classIText, 'MHC Class I')).toBeGreaterThanOrEqual(0);
    expect(matchMedicalTermPrecisely(classIText, 'MHC Class II')).toBe(-1);

    // Short token Ii must NEVER match "II", "radii", or "ii"
    expect(matchMedicalTermPrecisely('MHC Class II and radii of vessels', 'Ii')).toBe(-1);
    expect(matchMedicalTermPrecisely('Invariant chain (Ii / CD74) blocks the groove with CLIP.', 'Ii')).toBeGreaterThanOrEqual(0);

    const searchHits = searchMaterialKnowledgeIndices({
      query: 'MHC Class I',
      indices: [
        {
          fileId: 'mhc_slides',
          materialId: 'mat_mhc_slides',
          name: 'M123 免疫04',
          folderPath: '大二下/微免/上課簡報',
          courseBucket: 'IMMUNO_MICRO',
          category: 'lecture_slides',
          pageCount: 2,
          ocrPageNums: [],
          status: 'indexed',
          pageTextIndex: {
            1: { pageNum: 1, text: classIIText, charCount: classIIText.length, source: 'pdfjs_text', extractedAt: new Date().toISOString() },
            2: { pageNum: 2, text: classIText, charCount: classIText.length, source: 'pdfjs_text', extractedAt: new Date().toISOString() },
          },
          indexedAt: new Date().toISOString(),
        },
      ],
    });
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].pageNum).toBe(2);
  });

  it('marks inventory as isTruncatedByLimit and preserves resumeQueue when hitting maxFiles cap', async () => {
    const fakeFiles = Array.from({ length: 5 }, (_, i) => ({
      id: `file_${i}`,
      name: `Slide_${i}.pdf`,
      mimeType: 'application/pdf',
      modifiedTime: '2026-03-01T00:00:00Z',
    }));
    const fetchMock = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('files?')) {
        return new Response(
          JSON.stringify({
            files: [
              ...fakeFiles,
              {
                id: 'subfolder_unvisited',
                name: '下一個資料夾',
                mimeType: 'application/vnd.google-apps.folder',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ id: 'root', name: '考古共筆彙整' }), { status: 200 });
    };

    const report = await scanDriveFolderRecursive({
      accessToken: 'test-token',
      rootFolderId: 'root',
      rootFolderLabel: '考古共筆彙整',
      authMode: 'drive_readonly',
      maxFiles: 3,
      fetchImpl: fetchMock as typeof fetch,
    });

    expect(report.totalItems).toBe(3);
    expect(report.isTruncatedByLimit).toBe(true);
    expect(report.isPartial).toBe(true);
    expect(report.truncatedWarning).toContain('3');
  });
});

describe('Stage 5: IndexedDB v5 Upgrade & Lab Course Configs', () => {
  let testDb: MedAtlasDatabase;

  beforeEach(async () => {
    testDb = new MedAtlasDatabase();
    await testDb.delete();
    await testDb.open();
  });

  it('seeds 6 editable lab courses with Histology Exam 1 MVP while keeping v1-v4 tables intact', async () => {
    const configs = await loadOrSeedLabCourseConfigs(testDb);
    expect(configs).toHaveLength(6);
    const histo = configs.find((c) => c.id === 'histology');
    expect(histo?.titleZh).toContain('組織學實驗');
    expect(histo?.examScopes[0]?.unitNames.some((u) => u.includes('上皮'))).toBe(true);
    expect(histo?.examScopes[0]?.unitNames.some((u) => u.includes('結締'))).toBe(true);

    // Editing exam scopes persists cleanly
    if (histo) {
      histo.examScopes[0].unitNames.push('自訂軟骨單元');
      await testDb.labCourseConfigs.put(histo);
    }
    const reloaded = await testDb.labCourseConfigs.get('histology');
    expect(reloaded?.examScopes[0]?.unitNames).toContain('自訂軟骨單元');
  });

  it('deduplicates identical image bytes via SHA-256 and preserves annotations on Drive version updates', async () => {
    const bytes1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 10, 20, 30, 40]);

    const first = await importRealImageSpecimen({
      database: testDb,
      bytes: bytes1,
      mimeType: 'image/png',
      courseId: 'histology',
      unitName: '上皮組織',
      examScopeId: 'histo_exam_1',
      sourceType: 'gdrive_image',
      sourceMaterialTitle: '01_epithelium.png',
      driveFileId: 'drive_img_01',
      driveVersion: '1',
    });
    expect(first.status).toBe('created');
    expect(first.specimen.verificationStatus).toBe('unverified_gallery_only');

    // Add a user annotation & confirmed answer mask
    const withMask: LabSlideSpecimen = {
      ...first.specimen,
      hasEmbeddedAnswerText: true,
      answerMaskConfirmed: true,
      verificationStatus: 'mask_confirmed_exam_ready',
      annotations: [
        {
          id: 'ann_mask_1',
          kind: 'answer_mask',
          u: 0.7,
          v: 0.85,
          w: 0.25,
          h: 0.12,
          color: '#0f172a',
        },
      ],
    };
    await testDb.labSpecimens.put(withMask);

    // Duplicate exact same bytes -> duplicate_skipped, no extra row
    const dup = await importRealImageSpecimen({
      database: testDb,
      bytes: bytes1,
      mimeType: 'image/png',
      courseId: 'histology',
      unitName: '上皮組織',
      sourceType: 'local_upload',
      sourceMaterialTitle: '01_epithelium_copy.png',
    });
    expect(dup.status).toBe('duplicate_skipped');
    expect(await testDb.labSpecimens.count()).toBe(1);

    // New Drive version of same fileId -> updates bytes/version but PRESERVES annotations & mask confirmation
    const bytes2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 99, 88, 77, 66]);
    const updated = await importRealImageSpecimen({
      database: testDb,
      bytes: bytes2,
      mimeType: 'image/png',
      courseId: 'histology',
      unitName: '上皮組織',
      sourceType: 'gdrive_image',
      sourceMaterialTitle: '01_epithelium_v2.png',
      driveFileId: 'drive_img_01',
      driveVersion: '2',
    });
    expect(updated.status).toBe('updated_version');
    expect(updated.specimen.annotations).toHaveLength(1);
    expect(updated.specimen.answerMaskConfirmed).toBe(true);
    expect(await testDb.labSpecimens.count()).toBe(1);
  });
});

describe('Stage 5: PPTX / DOCX Embedded Media & Drive Lab Classifier', () => {
  it('extracts embedded images and slide text from a real PPTX archive', async () => {
    const zip = new JSZip();
    zip.file(
      'ppt/slides/slide1.xml',
      `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>上皮組織 Simple columnar epithelium</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
    );
    zip.file(
      'ppt/slides/_rels/slide1.xml.rels',
      `<Relationships><Relationship Id="rId1" Target="../media/image1.jpg"/></Relationships>`
    );
    zip.file('ppt/media/image1.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    const pptxBytes = await zip.generateAsync({ type: 'uint8array' });

    const extracted = await extractPptxSlidesAndImages(pptxBytes);
    expect(extracted).toHaveLength(1);
    expect(extracted[0].pageOrSlideNum).toBe(1);
    expect(extracted[0].associatedText).toContain('Simple columnar epithelium');
    expect(extracted[0].mimeType).toBe('image/jpeg');
  });

  it('extracts embedded images and document text from a real DOCX archive', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<w:document><w:body><w:p><w:r><w:t>結締組織 Collagen fiber vs Elastic fiber</w:t></w:r></w:p></w:body></w:document>`
    );
    zip.file('word/media/image1.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]));
    const docxBytes = await zip.generateAsync({ type: 'uint8array' });

    const { documentText, images } = await extractDocxTextAndImages(docxBytes);
    expect(documentText).toContain('Collagen fiber');
    expect(images).toHaveLength(1);
    expect(images[0].mimeType).toBe('image/png');
  });

  it('classifies Histology Drive items including practice JPEG shortcuts and separates broken/view-only items', () => {
    const histoConfig = createDefaultLabCourseConfigs().find((c) => c.id === 'histology')!;
    const items = [
      {
        id: 'sc_1',
        fileId: 'real_jpeg_1',
        name: '01_practice_shortcut.jpg',
        mimeType: 'image/jpeg',
        folderPath: '5. 大二下 / 1. 組織學實驗(二下~三上) / 第一次考試',
        isShortcut: true,
        shortcutResolutionStatus: 'resolved',
        canDownload: true,
        viewOnlyRestricted: false,
        formatKind: 'image',
        courseBucket: 'INT',
        subject: 'INT',
        category: 'lab_materials',
        credibilityTier: 'C',
        accessPolicy: 'campus_restricted',
      },
      {
        id: 'broken_1',
        fileId: 'missing_target',
        name: 'missing_slide.jpg',
        mimeType: 'application/vnd.google-apps.shortcut',
        folderPath: '5. 大二下 / 1. 組織學實驗(二下~三上) / 第一次考試',
        isShortcut: true,
        shortcutResolutionStatus: 'broken_or_unauthorized',
        canDownload: false,
        viewOnlyRestricted: true,
        formatKind: 'other',
        courseBucket: 'INT',
        subject: 'INT',
        category: 'lab_materials',
        credibilityTier: 'C',
        accessPolicy: 'view_only',
      },
    ] as unknown as DriveInventoryItem[];

    const fakeInventory = {
      scannedAt: new Date().toISOString(),
      rootFolderId: 'root',
      rootFolderLabel: '考古共筆彙整',
      authMode: 'drive_readonly',
      totalItems: items.length,
      items,
      pendingExternalFolderShortcuts: [],
      gapsAndWarnings: [],
    } as unknown as DriveInventoryReport;

    const grouped = classifyDriveLabResources(fakeInventory, histoConfig);
    expect(grouped.practiceImages).toHaveLength(1);
    expect(grouped.inaccessibleOrRestricted).toHaveLength(1);
  });
});

describe('Stage 5: OSPE Anti-Leak, Mask Coordinates, Grading, Unseen Transfer, SRS & Offline Integrity', () => {
  it('blocks unverified or unmasked embedded-answer images from formal OSPE and strips all answer leaks', () => {
    const unmasked = makeSpecimen({
      hasEmbeddedAnswerText: true,
      answerMaskConfirmed: false,
    });
    expect(isSpecimenEligibleForFormalOspe(unmasked).eligible).toBe(false);

    const unverified = makeSpecimen({
      verificationStatus: 'unverified_gallery_only',
    });
    expect(isSpecimenEligibleForFormalOspe(unverified).eligible).toBe(false);

    const masked = makeSpecimen({
      hasEmbeddedAnswerText: true,
      answerMaskConfirmed: true,
      verificationStatus: 'mask_confirmed_exam_ready',
    });
    expect(isSpecimenEligibleForFormalOspe(masked).eligible).toBe(true);

    const sanitized = sanitizeSpecimenForFormalOspe(masked, 3);
    const serialized = JSON.stringify(sanitized);
    expect(sanitized.stationNumber).toBe(3);
    expect(serialized).not.toContain('Simple_Squamous_Epithelium');
    expect(serialized).not.toContain('單層扁平上皮');
    expect(serialized).not.toContain('drive.google.com');
    expect(serialized).not.toContain('Bowman');
  });

  it('evaluates normalized 0..1 mask/target coordinates accurately regardless of zoom', () => {
    const box = { u: 0.4, v: 0.3, w: 0.2, h: 0.2 };
    expect(isPointInsideNormalizedBox(0.5, 0.4, box)).toBe(true);
    expect(isPointInsideNormalizedBox(0.1, 0.1, box)).toBe(false);
    expect(hammingDistanceHex64('ffffffffffffffff', 'fffffffffffffffe')).toBe(1);
  });

  it('grades bilingual synonyms and flags ambiguous answers for manual review', () => {
    const exact = gradeOspeTextAnswer('Simple Squamous Epithelium', ['單層扁平上皮', 'Simple squamous epithelium']);
    expect(exact.outcome).toBe('correct');
    expect(exact.needsManualReview).toBe(false);

    const partial = gradeOspeTextAnswer('扁平上皮', ['單層扁平上皮', 'Simple squamous epithelium']);
    expect(partial.outcome).toBe('partial');
    expect(partial.needsManualReview).toBe(true);

    const blank = gradeOspeTextAnswer('   ', ['單層扁平上皮']);
    expect(blank.outcome).toBe('blank');
  });

  it('prevents crops of the same original image from counting as unseen transfer specimens', () => {
    const original = makeSpecimen({ id: 's1', originImageGroupId: 'orig_A' });
    const sameImageCrop = makeSpecimen({ id: 's2', originImageGroupId: 'orig_A' });
    const differentSlide = makeSpecimen({ id: 's3', originImageGroupId: 'orig_B' });

    const priorAttempt: LabPracticeAttempt = {
      id: 'att_prev',
      specimenId: original.id,
      originImageGroupId: original.originImageGroupId,
      structureKey: 'histology::Simple squamous epithelium',
      courseId: 'histology',
      unitName: '上皮組織',
      mode: 'closed_book',
      isUnseenImage: true,
      userAnswer: 'Simple squamous epithelium',
      expectedAnswer: 'Simple squamous epithelium',
      outcome: 'correct',
      confidence: 3,
      usedHintsCount: 0,
      durationMs: 6000,
      createdAt: new Date().toISOString(),
    };

    expect(isUnseenTransferSpecimen(sameImageCrop, [priorAttempt])).toBe(false);
    expect(isUnseenTransferSpecimen(differentSlide, [priorAttempt])).toBe(true);
  });

  it('tracks FSRS visual schedule, confusion matrix, high-confidence wrongs, and Safari offline eviction', async () => {
    const s1 = makeSpecimen({ id: 's1', nameZh: '單層扁平上皮' });
    const s2 = makeSpecimen({ id: 's2', nameZh: '單層立方上皮', originImageGroupId: 'orig_2' });

    const attempt: LabPracticeAttempt = {
      id: 'att_1',
      specimenId: s1.id,
      originImageGroupId: s1.originImageGroupId,
      structureKey: 'histology::Simple squamous epithelium',
      courseId: 'histology',
      unitName: '上皮組織',
      mode: 'ospe_exam',
      isUnseenImage: true,
      userAnswer: '單層立方上皮',
      expectedAnswer: '單層扁平上皮',
      confusedWithLabel: '單層立方上皮',
      outcome: 'incorrect',
      confidence: 3,
      usedHintsCount: 0,
      durationMs: 20_000,
      createdAt: new Date().toISOString(),
    };

    const srs1 = updateLabVisualSrs(undefined, s1, attempt);
    expect(srs1.unseenAttempts).toBe(1);
    expect(srs1.unseenCorrect).toBe(0);
    expect(srs1.confusedWithCounts['單層立方上皮']).toBe(1);

    const analytics = computeLabWeaknessAnalytics([s1, s2], [attempt], [srs1]);
    expect(analytics.highConfidenceWrongs).toHaveLength(1);
    expect(analytics.confusionMatrix[0]).toMatchObject({
      expected: '單層扁平上皮',
      confusedWith: '單層立方上皮',
      count: 1,
    });
    expect(analytics.weaknessRanking[0].specimenId).toBe('s1');

    // Offline pack integrity check detects missing/evicted blobs
    const testDb = new MedAtlasDatabase();
    await testDb.delete();
    await testDb.open();
    await testDb.labSpecimens.put(s1);
    await testDb.labSpecimens.put(makeSpecimen({ id: 's_evicted', imageBlob: undefined }));

    const pack: LabOfflinePack = {
      id: 'pack_1',
      name: '明日組織學實驗離線包',
      courseId: 'histology',
      unitNames: ['上皮組織'],
      specimenIds: ['s1', 's_evicted'],
      questionIds: [],
      includeTeachingNotes: true,
      estimatedBytes: 1024,
      downloadedBytes: 1024,
      failedSpecimenIds: [],
      status: 'ready',
      updatedAt: new Date().toISOString(),
    };
    const integrity = await verifyOfflinePackIntegrity(pack, testDb);
    expect(integrity.intactCount).toBe(1);
    expect(integrity.missingOrEvictedIds).toEqual(['s_evicted']);
    expect(integrity.isComplete).toBe(false);
  });
});

describe('Stage 5.2: 8-Role Image Classifier, Drive Folder Tree, Sibling DOCX Pairing & Safe Batch Rollback', () => {
  it('excludes answer sheets and frequency tables from default slide bank while identifying Exam-1 practice spotters', () => {
    const answerImg = classifyLabImageAsset({
      id: 'f_ans',
      fileId: 'f_ans',
      name: 'M123_組織實_第四次考試_答案.jpg',
      folderPath: '考古共筆彙整 / 5. 大二下 / 1. 組織學實驗(二下~三上) / 2. 考古 / 第四次考試',
      formatKind: 'image',
      isShortcut: false,
    } as unknown as DriveInventoryItem);
    expect(answerImg.role).toBe('answer_sheet');
    expect(answerImg.examNumberTag).toBe('exam_4');
    expect(answerImg.cohortYear).toBe('M123');
    expect(answerImg.likelyContainsAnswer).toBe(true);
    expect(answerImg.defaultEligibleForSlideBank).toBe(false);

    const freqTable = classifyLabImageAsset({
      id: 'f_stat',
      fileId: 'f_stat',
      name: '歷屆跑台考題頻率統計表.png',
      folderPath: '考古共筆彙整 / 5. 大二下 / 1. 組織學實驗(二下~三上)',
      formatKind: 'image',
      isShortcut: false,
    } as unknown as DriveInventoryItem);
    expect(freqTable.role).toBe('frequency_table');
    expect(freqTable.defaultEligibleForSlideBank).toBe(false);

    const exam1Spotter = classifyLabImageAsset({
      id: 'f_p01',
      fileId: 'f_p01',
      name: '01.jpg',
      folderPath: '考古共筆彙整 / 5. 大二下 / 1. 組織學實驗(二下~三上) / 2. 考古 / 第一次考試 / 品寬_組織實_第一次考試_練習_題目圖檔',
      formatKind: 'image',
      isShortcut: true,
    } as unknown as DriveInventoryItem);
    expect(exam1Spotter.role).toBe('spotter_question');
    expect(exam1Spotter.examNumberTag).toBe('exam_1');
    expect(exam1Spotter.defaultEligibleForSlideBank).toBe(true);

    // Dynamic folder tree accurately counts both folders without hardcoded totals
    const tree = buildDriveFolderTree([answerImg, freqTable, exam1Spotter]);
    expect(tree[0].totalImageCount).toBe(3);
    expect(tree[0].eligibleSlideOrQuestionCount).toBe(1);
    expect(tree[0].nonSlideExcludedCount).toBe(2);
  });

  it('finds sibling answer DOCX, parses numbered candidates, and keeps all pairings unverified until user confirms', async () => {
    const folderPath = '考古共筆彙整 / 5. 大二下 / 1. 組織學實驗(二下~三上) / 2. 考古 / 第一次考試 / 品寬_組織實_第一次考試_練習_題目圖檔';
    const inv = {
      items: [
        {
          id: 'doc_ans',
          fileId: 'doc_ans',
          name: '品寬_組織實_第一次考試_練習_答案.docx',
          folderPath: '考古共筆彙整 / 5. 大二下 / 1. 組織學實驗(二下~三上) / 2. 考古 / 第一次考試',
          formatKind: 'docx',
        },
      ],
    } as unknown as DriveInventoryReport;

    const siblings = findSiblingAnswerDocs(inv, folderPath);
    expect(siblings).toHaveLength(1);
    expect(siblings[0].name).toContain('答案.docx');

    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<w:document><w:body>
        <w:p><w:r><w:t>1. Simple squamous epithelium (單層扁平上皮)</w:t></w:r></w:p>
        <w:p><w:r><w:t>2. Dense regular connective tissue (緻密規則結締組織)</w:t></w:r></w:p>
      </w:body></w:document>`
    );
    const docxBytes = await zip.generateAsync({ type: 'uint8array' });
    const parsed = await parseAnswerDocxCandidates(docxBytes);
    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.candidates[0].questionNumber).toBe(1);
    expect(parsed.candidates[0].suggestedUnit).toContain('上皮');
    expect(parsed.candidates[1].suggestedUnit).toContain('結締');

    const imgCand = classifyLabImageAsset({
      id: 'img_1',
      fileId: 'img_1',
      name: '01.jpg',
      folderPath,
      formatKind: 'image',
      isShortcut: true,
    } as unknown as DriveInventoryItem);
    const pairings = proposeImageAnswerPairings([imgCand], parsed.candidates);
    expect(pairings).toHaveLength(1);
    expect(pairings[0].verifiedByUser).toBe(false);
    expect(pairings[0].proposedQuestionNumber).toBe(1);
  });

  it('defaults imported unitName to 未分類／待核對 and rolls back batch while preserving edited specimens', async () => {
    const testDb = new MedAtlasDatabase();
    await testDb.delete();
    await testDb.open();

    const batchId = 'batch_test_rollback';
    const r1 = await importRealImageSpecimen({
      database: testDb,
      bytes: new Uint8Array([1, 2, 3, 4, 5]),
      mimeType: 'image/jpeg',
      courseId: 'histology',
      importBatchId: batchId,
      sourceType: 'gdrive_image',
      sourceMaterialTitle: 'slide_unedited.jpg',
    });
    expect(r1.specimen.unitName).toBe('未分類／待核對');

    const r2 = await importRealImageSpecimen({
      database: testDb,
      bytes: new Uint8Array([9, 8, 7, 6, 5]),
      mimeType: 'image/jpeg',
      courseId: 'histology',
      importBatchId: batchId,
      sourceType: 'gdrive_image',
      sourceMaterialTitle: 'slide_with_notes.jpg',
    });
    // User adds personal notes to r2 -> rollback MUST preserve r2!
    await testDb.labSpecimens.put({ ...r2.specimen, personalNotes: '重要切片筆記不可刪' });

    const rb = await rollbackImportBatch(batchId, testDb);
    expect(rb.deletedCount).toBe(1);
    expect(rb.preservedCount).toBe(1);
    expect(await testDb.labSpecimens.count()).toBe(1);
    const remaining = await testDb.labSpecimens.get(r2.specimen.id);
    expect(remaining?.personalNotes).toBe('重要切片筆記不可刪');
  });
});

