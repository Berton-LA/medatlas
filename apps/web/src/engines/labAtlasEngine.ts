/**
 * MedAtlas Stage 5 — Real Medical Lab Atlas, Multi-Format Image Importer,
 * OSPE Anti-Leak Grader, Confusion Matrix, Visual FSRS & Offline Pack Engine.
 *
 * ZERO extra cost (NT$0): 100% browser-local processing (JSZip, PDF.js, Web Crypto, IndexedDB).
 */

import JSZip from 'jszip';
import type {
  LabCourseConfig,
  LabCourseId,
  LabExamNumberTag,
  LabImageAssetRole,
  LabOfflinePack,
  LabPracticeAttempt,
  LabSlideSpecimen,
  LabVisualSrsState,
  OspeQuestionType,
} from '../types/labModels';
import type { DriveInventoryItem, DriveInventoryReport } from './driveMaterialLibrary';
import { computeBytesSha256 } from './materialBlobSync';
import { scheduleKnowledgePointReview } from './srsEngine';
import { db, type MedAtlasDatabase } from '../db/medatlasDb';

// ============================================================================
// 1. Six Medical Lab Courses (User-Editable Courses, Units & Exam Scopes)
// ============================================================================

export const OSPE_QUESTION_TYPE_LABELS: Record<OspeQuestionType, string> = {
  identify_organ: '1. 辨認器官',
  identify_tissue: '2. 辨認組織',
  identify_cell: '3. 辨認細胞',
  identify_arrow_structure: '4. 辨認箭頭所指構造',
  click_target_structure: '5. 點選指定構造',
  identify_stain: '6. 說明染色方式',
  explain_function: '7. 說明功能',
  differentiate_similar: '8. 區分相似組織',
  identify_pathology: '9. 辨認病理變化',
  cross_magnification: '10. 跨倍率辨識',
};

export function createDefaultLabCourseConfigs(): LabCourseConfig[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'histology',
      titleZh: '組織學實驗',
      titleEn: 'Histology Lab',
      driveFolderKeywords: ['組織學實驗', '組織實驗', 'histology', '組織學', '數位玻片'],
      examScopes: [
        {
          id: 'histo_exam_1',
          name: '第一次考試（MVP 驗收範圍）',
          unitNames: ['上皮組織', '結締組織'],
          notes: '優先串接 M123 組織實驗簡報、上皮組織、結締組織與第一次考試 28 個練習圖片捷徑。',
        },
        {
          id: 'histo_exam_2',
          name: '第二次考試（可自行編輯）',
          unitNames: ['軟骨與硬骨', '肌肉組織', '神經組織'],
        },
      ],
      digitalSlidePortals: [
        {
          id: 'histo_campus_portal',
          label: '校內數位玻片系統（請於設定填入校方網址）',
          url: '',
          requiresCampusNetwork: true,
          networkNote: '校內數位玻片系統通常需連接校園網路或校內 VPN 才能瀏覽全玻片影像（WSI）；MedAtlas 絕不宣稱已完成離線全玻片下載。',
        },
      ],
      studyTips: [
        '先由低倍（4× / 10×）看整體排列與腔室輪廓，再切高倍（40×）確認細胞核型態、纖毛／微絨毛與基底膜。',
        '每張真實切片先確認是否含有內嵌文字答案，並完成答案遮罩確認後再加入正式 OSPE 模擬跑台。',
      ],
      updatedAt: now,
    },
    {
      id: 'pathology',
      titleZh: '病理學實驗',
      titleEn: 'Pathology Lab',
      driveFolderKeywords: ['病理學實驗', '病理實驗', 'pathology'],
      examScopes: [
        {
          id: 'patho_exam_1',
          name: '期中跑台範圍（可自行編輯）',
          unitNames: ['細胞傷害與適應', '急性與慢性發炎', '組織修復與血栓'],
        },
      ],
      digitalSlidePortals: [],
      studyTips: ['對照正常組織與病變組織並排比較，抓住壞死型態、發炎細胞浸潤與細胞核異型性。'],
      updatedAt: now,
    },
    {
      id: 'immuno_micro',
      titleZh: '微生物及免疫學實驗',
      titleEn: 'Microbiology & Immunology Lab',
      driveFolderKeywords: ['微免實驗', '微生物實驗', '免疫實驗', 'microbiology'],
      examScopes: [
        {
          id: 'micro_exam_1',
          name: '實驗跑台範圍（可自行編輯）',
          unitNames: ['革蘭氏染色與鏡檢', '培養基與生化反應', 'ELISA 與免疫檢驗'],
        },
      ],
      digitalSlidePortals: [],
      studyTips: ['結合染色結果、菌落形態與溶血／發酵反應做鑑別流程樹。'],
      updatedAt: now,
    },
    {
      id: 'gross_anatomy',
      titleZh: '大體解剖學實驗',
      titleEn: 'Gross Anatomy Lab',
      driveFolderKeywords: ['大體解剖', '解剖實驗', '解剖學', '跑台', 'gross'],
      examScopes: [
        {
          id: 'gross_exam_1',
          name: '上肢與背部跑台（可自行編輯）',
          unitNames: ['臂神經叢與上肢神經', '前臂與手部肌群', '背部與肩胛帶'],
        },
      ],
      digitalSlidePortals: [],
      studyTips: ['搭配「解剖與機轉」3D 上肢圖譜確認肌肉起止點與神經血管相對關係。'],
      updatedAt: now,
    },
    {
      id: 'neuro_anatomy',
      titleZh: '神經解剖學實驗',
      titleEn: 'Neuroanatomy Lab',
      driveFolderKeywords: ['神經解剖', '神解', 'neuroanatomy'],
      examScopes: [
        {
          id: 'neuro_exam_1',
          name: '腦幹與脊髓切面（可自行編輯）',
          unitNames: ['脊髓橫切面', '腦幹核團與路徑', '大腦皮質與基底核'],
        },
      ],
      digitalSlidePortals: [],
      studyTips: ['辨認腦幹切面層級（延腦／橋腦／中腦）後再標記腦神經核與上下行傳導徑。'],
      updatedAt: now,
    },
    {
      id: 'physiology',
      titleZh: '生理學實驗',
      titleEn: 'Physiology Lab',
      driveFolderKeywords: ['生理學實驗', '生理實驗', 'physiology'],
      examScopes: [
        {
          id: 'physio_exam_1',
          name: '實驗波形與判讀（可自行編輯）',
          unitNames: ['心電圖 ECG 判讀', '肺功能與呼吸曲線', '神經肌肉動作電位'],
        },
      ],
      digitalSlidePortals: [],
      studyTips: ['重點記錄實驗波形異常判讀、導程變化與生理代償機轉。'],
      updatedAt: now,
    },
  ];
}

export async function loadOrSeedLabCourseConfigs(
  database: MedAtlasDatabase = db
): Promise<LabCourseConfig[]> {
  const existing = await database.labCourseConfigs.toArray();
  const defaults = createDefaultLabCourseConfigs();
  if (existing.length === 0) {
    await database.labCourseConfigs.bulkPut(defaults);
    return defaults;
  }
  const existingIds = new Set(existing.map((c) => c.id));
  const missing = defaults.filter((d) => !existingIds.has(d.id));
  if (missing.length > 0) {
    await database.labCourseConfigs.bulkPut(missing);
    return [...existing, ...missing];
  }
  return existing;
}

// ============================================================================
// 2. Drive Lab Resource Classifier (Reuses Unified Inventory + Shortcut Audit)
// ============================================================================

export interface ClassifiedLabDriveResources {
  teacherSlides: DriveInventoryItem[];
  labHandouts: DriveInventoryItem[];
  practiceImages: DriveInventoryItem[]; // Includes resolved JPEG/PNG/WebP shortcuts (e.g. 28 exam-1 images!)
  coNotes: DriveInventoryItem[];
  prePostTests: DriveInventoryItem[];
  pastSpotters: DriveInventoryItem[];
  digitalSlideLinks: DriveInventoryItem[];
  prepGuides: DriveInventoryItem[];
  /** Broken shortcuts & view-only / unauthorized files listed SEPARATELY — never marked imported! */
  inaccessibleOrRestricted: DriveInventoryItem[];
}

export function classifyDriveLabResources(
  inventory: DriveInventoryReport | null,
  courseConfig: LabCourseConfig
): ClassifiedLabDriveResources {
  const result: ClassifiedLabDriveResources = {
    teacherSlides: [],
    labHandouts: [],
    practiceImages: [],
    coNotes: [],
    prePostTests: [],
    pastSpotters: [],
    digitalSlideLinks: [],
    prepGuides: [],
    inaccessibleOrRestricted: [],
  };
  if (!inventory || inventory.items.length === 0) return result;

  const keywords = courseConfig.driveFolderKeywords.map((k) => k.toLowerCase());

  for (const item of inventory.items) {
    const hay = `${item.folderPath} ${item.name}`.toLowerCase();
    const matchesCourse = keywords.some((kw) => hay.includes(kw));
    if (!matchesCourse) continue;

    if (item.shortcutResolutionStatus === 'broken_or_unauthorized' || item.viewOnlyRestricted || !item.canDownload) {
      result.inaccessibleOrRestricted.push(item);
      if (item.shortcutResolutionStatus === 'broken_or_unauthorized') {
        continue;
      }
    }

    if (item.formatKind === 'image') {
      result.practiceImages.push(item);
    } else if (/數位玻片|virtual\s*slide|wsi|玻片連結|aperio|ndpi/i.test(hay) || item.category === 'digital_slides') {
      result.digitalSlideLinks.push(item);
    } else if (/前後測|前測|後測|pre-?test|post-?test/i.test(hay)) {
      result.prePostTests.push(item);
    } else if (/準備方法|實驗準備|跑台技巧|修課心得|心得/i.test(hay)) {
      result.prepGuides.push(item);
    } else if (/跑台|考古|期中|期末|spotter|ospe|考題/i.test(hay) || item.category === 'past_exams') {
      result.pastSpotters.push(item);
    } else if (/共筆|co-?note/i.test(hay) || item.category === 'co_notes') {
      result.coNotes.push(item);
    } else if (/講義|手冊|manual|handout/i.test(hay)) {
      result.labHandouts.push(item);
    } else {
      result.teacherSlides.push(item);
    }
  }

  return result;
}

// ============================================================================
// 3. Multi-Format Importer: PPTX / DOCX Embedded Images + Hashing & Dedupe
// ============================================================================

export interface ExtractedEmbeddedMedia {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  pageOrSlideNum?: number;
  associatedText?: string;
}

function guessImageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'application/octet-stream';
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<a:br\s*\/>/gi, '\n')
    .replace(/<\/a:p>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract embedded images AND their associated slide numbers & slide text from a real `.pptx` file.
 */
export async function extractPptxSlidesAndImages(pptxBytes: Uint8Array): Promise<ExtractedEmbeddedMedia[]> {
  const zip = await JSZip.loadAsync(pptxBytes);
  const slideTextByNum = new Map<number, string>();
  const mediaToSlide = new Map<string, number>();

  // Parse slide XML texts & slide rels -> media mapping
  const slideFiles = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p));
  for (const slidePath of slideFiles) {
    const numMatch = slidePath.match(/slide(\d+)\.xml$/i);
    const slideNum = numMatch ? Number(numMatch[1]) : 1;
    const xml = await zip.files[slidePath].async('string');
    slideTextByNum.set(slideNum, stripXmlTags(xml));

    const relPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    if (zip.files[relPath]) {
      const relXml = await zip.files[relPath].async('string');
      const targetMatches = relXml.matchAll(/Target="\.\.\/(media\/[^"]+)"/gi);
      for (const m of targetMatches) {
        mediaToSlide.set(`ppt/${m[1]}`, slideNum);
      }
    }
  }

  const out: ExtractedEmbeddedMedia[] = [];
  const mediaPaths = Object.keys(zip.files).filter((p) =>
    /^ppt\/media\/.+\.(jpe?g|png|webp|gif|bmp)$/i.test(p)
  );
  for (const mediaPath of mediaPaths) {
    const bytes = await zip.files[mediaPath].async('uint8array');
    const slideNum = mediaToSlide.get(mediaPath);
    out.push({
      fileName: mediaPath.split('/').pop() ?? 'slide_image.png',
      mimeType: guessImageMime(mediaPath),
      bytes,
      pageOrSlideNum: slideNum,
      associatedText: slideNum ? slideTextByNum.get(slideNum)?.slice(0, 400) : undefined,
    });
  }
  return out;
}

/**
 * Extract embedded images and document text from a real `.docx` file.
 */
export async function extractDocxTextAndImages(docxBytes: Uint8Array): Promise<{
  documentText: string;
  images: ExtractedEmbeddedMedia[];
}> {
  const zip = await JSZip.loadAsync(docxBytes);
  let documentText = '';
  if (zip.files['word/document.xml']) {
    documentText = stripXmlTags(await zip.files['word/document.xml'].async('string'));
  }

  const images: ExtractedEmbeddedMedia[] = [];
  const mediaPaths = Object.keys(zip.files).filter((p) =>
    /^word\/media\/.+\.(jpe?g|png|webp|gif|bmp)$/i.test(p)
  );
  for (const mediaPath of mediaPaths) {
    const bytes = await zip.files[mediaPath].async('uint8array');
    images.push({
      fileName: mediaPath.split('/').pop() ?? 'docx_image.png',
      mimeType: guessImageMime(mediaPath),
      bytes,
      associatedText: documentText.slice(0, 300),
    });
  }
  return { documentText, images };
}

/**
 * Compute 64-bit difference hash (dHash) on a 9x8 grayscale downsample for near-duplicate candidate detection.
 * Gracefully returns undefined in headless environments without Canvas 2D image decoding.
 */
export async function computeImageDHash64(blob: Blob): Promise<string | undefined> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return undefined;
  try {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 9;
    canvas.height = 8;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return undefined;
    }
    ctx.drawImage(bmp, 0, 0, 9, 8);
    bmp.close();
    const data = ctx.getImageData(0, 0, 9, 8).data;
    let hex = '';
    for (let y = 0; y < 8; y++) {
      let byte = 0;
      for (let x = 0; x < 8; x++) {
        const i1 = (y * 9 + x) * 4;
        const i2 = (y * 9 + x + 1) * 4;
        const g1 = data[i1] * 0.299 + data[i1 + 1] * 0.587 + data[i1 + 2] * 0.114;
        const g2 = data[i2] * 0.299 + data[i2 + 1] * 0.587 + data[i2 + 2] * 0.114;
        if (g1 > g2) byte |= 1 << (7 - x);
      }
      hex += byte.toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return undefined;
  }
}

export function hammingDistanceHex64(a?: string, b?: string): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i += 2) {
    let x = parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16);
    while (x > 0) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export interface SpecimenImportOutcome {
  status: 'created' | 'updated_version' | 'duplicate_skipped';
  specimen: LabSlideSpecimen;
  similarCandidateIds: string[];
}

/**
 * Import a real image binary into `db.labSpecimens` with:
 * - SHA-256 exact deduplication (never creates duplicate copies of identical bytes)
 * - Drive fileId version tracking (updates blob/version while preserving user annotations & masks!)
 * - Perceptual dHash near-duplicate candidate detection (Hamming distance <= 8)
 */
export async function importRealImageSpecimen(params: {
  bytes: Uint8Array;
  mimeType: string;
  courseId: LabCourseId;
  unitName?: string;
  examScopeId?: string;
  examNumberTag?: LabExamNumberTag;
  imageAssetRole?: LabImageAssetRole;
  importBatchId?: string;
  knowledgePointIds?: string[];
  yearOrCohort?: string;
  sourceType: LabSlideSpecimen['sourceType'];
  sourceMaterialTitle: string;
  sourcePageOrSlideNum?: number;
  sourceFolderPath?: string;
  driveFileId?: string;
  driveShortcutId?: string;
  driveResourceKey?: string;
  driveVersion?: string;
  driveModifiedTime?: string;
  driveWebViewLink?: string;
  initialNotes?: string;
  hasEmbeddedAnswerText?: boolean;
  /** Read a permission-bound image without putting its pixels into the synced gallery. */
  previewOnly?: boolean;
  database?: MedAtlasDatabase;
}): Promise<SpecimenImportOutcome> {
  const database = params.database ?? db;
  const indexLater = (s: LabSlideSpecimen) => {
    if(database===db && !params.previewOnly && typeof window!=='undefined' && !import.meta.env?.MODE?.includes('test'))
      void import('../components/importScan').then(m=>m.queueImage(s)).catch(()=>{})
  };
  const sha256 = await computeBytesSha256(params.bytes);
  const blob = new Blob([new Uint8Array(params.bytes)], { type: params.mimeType });
  const dhash64 = await computeImageDHash64(blob);
  const now = new Date().toISOString();

  // 1. Exact SHA-256 dedupe
  const exactMatch = params.previewOnly ? undefined : await database.labSpecimens.where('sha256').equals(sha256).filter(s=>s.courseId===params.courseId).first();
  if (exactMatch) {
    // If blob was evicted by Safari, restore blob silently without duplicating record!
    if (!exactMatch.imageBlob) {
      const restored = { ...exactMatch, imageBlob: blob, sizeBytes: params.bytes.byteLength, updatedAt: now };
      await database.labSpecimens.put(restored);indexLater(restored);
      return { status: 'updated_version', specimen: restored, similarCandidateIds: [] };
    }
    return { status: 'duplicate_skipped', specimen: exactMatch, similarCandidateIds: [] };
  }

  // 2. Drive fileId version update (preserves user annotations, answer masks, notes, and verification!)
  if (!params.previewOnly && params.driveFileId) {
    const existingByDrive = await database.labSpecimens
      .where('driveFileId')
      .equals(params.driveFileId)
      .filter(s=>s.courseId===params.courseId && s.sourcePageOrSlideNum===params.sourcePageOrSlideNum)
      .first();
    if (existingByDrive) {
      const updated: LabSlideSpecimen = {
        ...existingByDrive,
        // Keep annotations for manual comparison, quarantine the new pixels from scoring.
        verificationStatus: 'unverified_gallery_only',
        spotterSafety: {safe:false,sha:sha256,masks:''},
        sha256,
        dhash64: dhash64 ?? existingByDrive.dhash64,
        driveVersion: params.driveVersion ?? existingByDrive.driveVersion,
        driveModifiedTime: params.driveModifiedTime ?? existingByDrive.driveModifiedTime,
        imageBlob: blob,
        sizeBytes: params.bytes.byteLength,
        updatedAt: now,
      };
      await database.labSpecimens.put(updated);indexLater(updated);
      return { status: 'updated_version', specimen: updated, similarCandidateIds: [] };
    }
  }

  // 3. Find near-duplicate candidates via perceptual dHash (distance <= 8)
  const existingCourseSpecimens = params.previewOnly ? [] : await database.labSpecimens
    .where('courseId')
    .equals(params.courseId)
    .toArray();
  const similarCandidateIds = dhash64
    ? existingCourseSpecimens
        .filter((s) => hammingDistanceHex64(s.dhash64, dhash64) <= 8)
        .map((s) => s.id)
    : [];

  const id = `spec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const effectiveUnitName = params.unitName?.trim() || '未分類／待核對';
  const suggestedUnit = suggestUnitFromSourceAndAnswer(
    `${params.sourceFolderPath ?? ''} ${params.sourceMaterialTitle}`,
    params.initialNotes
  );
  const specimen: LabSlideSpecimen = {
    id,
    courseId: params.courseId,
    yearOrCohort: params.yearOrCohort ?? '待標註屆別',
    unitName: effectiveUnitName,
    examScopeId: params.examScopeId,
    examNumberTag: params.examNumberTag,
    imageAssetRole: params.imageAssetRole ?? 'unclassified_image',
    importBatchId: params.importBatchId,
    knowledgePointIds: params.knowledgePointIds ?? [],
    suggestedUnitName: suggestedUnit,
    sourceType: params.sourceType,
    driveFileId: params.driveFileId,
    driveShortcutId: params.driveShortcutId,
    driveResourceKey: params.driveResourceKey,
    driveVersion: params.driveVersion,
    driveModifiedTime: params.driveModifiedTime,
    driveWebViewLink: params.driveWebViewLink,
    sourceMaterialTitle: params.sourceMaterialTitle,
    sourcePageOrSlideNum: params.sourcePageOrSlideNum,
    sourceFolderPath: params.sourceFolderPath,
    sha256,
    dhash64,
    originImageGroupId: `orig_${sha256.slice(0, 16)}`,
    opticalMagnification: '未標示（請依原簡報確認）',
    organ: '',
    tissueType: '',
    nameZh: '',
    nameEn: '',
    acceptedSynonyms: [],
    stainMethod: 'H&E（待確認）',
    keyStructures: [],
    teacherNotes: params.initialNotes ?? '',
    personalNotes: '',
    highYieldExamSpots: '',
    differentialPoints: '',
    credibilityTier: 'C',
    // Strictly gallery-only until user verifies actual answer mapping (never auto-guess from filename!)
    verificationStatus: 'unverified_gallery_only',
    hasEmbeddedAnswerText: Boolean(params.hasEmbeddedAnswerText),
    answerMaskConfirmed: !params.hasEmbeddedAnswerText,
    annotations: [],
    imageBlob: blob,
    mimeType: params.mimeType,
    sizeBytes: params.bytes.byteLength,
    createdAt: now,
    updatedAt: now,
  };

  if(params.previewOnly)specimen.id='device_'+params.courseId+'_'+sha256
  else {await database.labSpecimens.put(specimen);indexLater(specimen)}
  return { status: 'created', specimen, similarCandidateIds };
}

// ============================================================================
// 4. OSPE Anti-Leak Guard, Eligibility & Bilingual Synonym Grading
// ============================================================================

export function isSpecimenEligibleForFormalOspe(specimen: LabSlideSpecimen): {
  eligible: boolean;
  reason?: string;
} {
  if (['answer_sheet','frequency_table'].includes(specimen.imageAssetRole||''))return {eligible:false,reason:'解答卷與統計表不出題'}
  if (specimen.isReferenceOnly) {
    return { eligible: false, reason: '此圖片標記為參考圖（reference），預設排除於計分與正式跑台。' };
  }
  if (!specimen.imageBlob) {
    return { eligible: false, reason: '缺少離線圖片原檔，請先下載切片圖片。' };
  }
  if (specimen.verificationStatus === 'unverified_gallery_only') {
    return {
      eligible: false,
      reason: '此切片尚未完成「圖片與答案核對」，依規定目前僅供圖庫瀏覽，不得直接加入正式模擬跑台。',
    };
  }
  if (specimen.hasEmbeddedAnswerText && !specimen.answerMaskConfirmed) {
    return {
      eligible: false,
      reason: '此原圖含有內嵌文字答案且尚未確認遮罩完整，嚴禁進入正式模擬考！',
    };
  }
  return { eligible: true };
}

export interface SanitizedOspeExamStationView {
  stationNumber: number;
  specimenId: string;
  imageBlob?: Blob;
  mimeType: string;
  /** Strictly ONLY confirmed answer masks & exam arrows — ZERO titles, filenames, URLs, or answers! */
  examAnnotations: LabSlideSpecimen['annotations'];
  opticalMagnification: string;
}

/**
 * Strips filename, Drive URL, material title, organ/tissue name, and notes so formal OSPE exam
 * NEVER leaks answers through DOM text, alt attributes, or tooltips.
 */
export function sanitizeSpecimenForFormalOspe(
  specimen: LabSlideSpecimen,
  stationNumber: number
): SanitizedOspeExamStationView {
  return {
    stationNumber,
    specimenId: specimen.id,
    imageBlob: specimen.imageBlob,
    mimeType: specimen.mimeType,
    examAnnotations: specimen.annotations.filter(
      (a) => a.kind === 'answer_mask' || a.kind === 'arrow'
    ),
    opticalMagnification: specimen.opticalMagnification,
  };
}

function normalizeAnswerToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[（）()[\]【】,.，。、;:；：'"`]/g, ' ')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function gradeOspeTextAnswer(
  userInput: string,
  acceptedAnswers: string[]
): {
  outcome: 'correct' | 'partial' | 'incorrect' | 'blank';
  needsManualReview: boolean;
  matchedAnswer?: string;
} {
  const normUser = normalizeAnswerToken(userInput);
  if (!normUser) {
    return { outcome: 'blank', needsManualReview: false };
  }

  const normalizedTargets = acceptedAnswers
    .map((a) => ({ raw: a, norm: normalizeAnswerToken(a) }))
    .filter((x) => x.norm.length > 0);

  for (const t of normalizedTargets) {
    if (normUser === t.norm) {
      return { outcome: 'correct', needsManualReview: false, matchedAnswer: t.raw };
    }
  }

  // Partial / token overlap check -> flag for user manual review when uncertain
  const userTokens = new Set(normUser.split(' ').filter((w) => w.length >= 2));
  for (const t of normalizedTargets) {
    if (normUser.includes(t.norm) || (normUser.length >= 4 && t.norm.includes(normUser))) {
      return { outcome: 'partial', needsManualReview: true, matchedAnswer: t.raw };
    }
    const targetTokens = t.norm.split(' ').filter((w) => w.length >= 2);
    const overlap = targetTokens.filter((w) => userTokens.has(w)).length;
    if (targetTokens.length > 0 && overlap / targetTokens.length >= 0.5) {
      return { outcome: 'partial', needsManualReview: true, matchedAnswer: t.raw };
    }
  }

  return { outcome: 'incorrect', needsManualReview: false };
}

export function isPointInsideNormalizedBox(
  u: number,
  v: number,
  box: { u: number; v: number; w: number; h: number }
): boolean {
  return u >= box.u && u <= box.u + box.w && v >= box.v && v <= box.v + box.h;
}

// ============================================================================
// 5. Unseen Transfer Tracking, Visual FSRS Integration & Confusion Matrix
// ============================================================================

/**
 * Returns true ONLY if the user has NEVER practiced any image sharing `originImageGroupId`.
 * Different crops of the same original photo share `originImageGroupId` and NEVER count as unseen!
 */
export function isUnseenTransferSpecimen(
  specimen: LabSlideSpecimen,
  priorAttempts: LabPracticeAttempt[]
): boolean {
  return !priorAttempts.some((a) => a.originImageGroupId === specimen.originImageGroupId);
}

/**
 * Updates per-specimen visual SRS state using the EXISTING tested `scheduleKnowledgePointReview` FSRS engine,
 * while tracking familiar vs unseen accuracy, reaction speed, hints, and confusion partners separately.
 */
export function updateLabVisualSrs(
  prev: LabVisualSrsState | undefined,
  specimen: LabSlideSpecimen,
  attempt: LabPracticeAttempt
): LabVisualSrsState {
  const structureKey = attempt.structureKey;
  const structureLabel = specimen.nameZh || specimen.nameEn || specimen.unitName || '未命名構造';

  const mappedPrev = prev
    ? {
        knowledgePointId: structureKey,
        stabilityDays: prev.stabilityDays,
        difficulty: prev.difficulty,
        reps: prev.reps,
        lapses: prev.lapses,
        lastReviewedAt: prev.lastReviewedAt,
        dueAt: prev.dueAt,
        lastRecallPassed: attempt.outcome === 'correct',
        delayedCorrectCount: 0,
        resolvedHighConfidenceMisconceptions: 0,
      }
    : undefined;

  const isCorrect = attempt.outcome === 'correct';
  const scheduled = scheduleKnowledgePointReview(mappedPrev, {
    knowledgePointId: structureKey,
    recallPassed: isCorrect || attempt.outcome === 'partial',
    variantQuestionCorrect: isCorrect,
    usedHint: attempt.usedHintsCount > 0,
    // Unseen transfer or closed-book OSPE advances mastery; repeated familiar drill uses unseen_variant only on fresh recall
    exposureType: attempt.isUnseenImage ? 'unseen' : 'seen_similar',
    creditType: isCorrect ? 'earned' : 'incorrect',
    nowIso: attempt.createdAt,
  });

  const prevTotal = (prev?.familiarAttempts ?? 0) + (prev?.unseenAttempts ?? 0);
  const nextTotal = prevTotal + 1;
  const avgDurationMs = Math.round(
    ((prev?.avgDurationMs ?? 0) * prevTotal + attempt.durationMs) / nextTotal
  );

  const confusedWithCounts = { ...(prev?.confusedWithCounts ?? {}) };
  if (attempt.outcome !== 'correct' && attempt.confusedWithLabel) {
    const key = attempt.confusedWithLabel.trim();
    if (key) confusedWithCounts[key] = (confusedWithCounts[key] ?? 0) + 1;
  }

  return {
    id: specimen.id,
    courseId: specimen.courseId,
    specimenId: specimen.id,
    structureKey,
    structureLabel,
    stabilityDays: scheduled.nextState.stabilityDays,
    difficulty: scheduled.nextState.difficulty,
    reps: scheduled.nextState.reps,
    lapses: scheduled.nextState.lapses,
    lastReviewedAt: attempt.createdAt,
    dueAt: scheduled.nextState.dueAt,
    familiarAttempts: (prev?.familiarAttempts ?? 0) + (attempt.isUnseenImage ? 0 : 1),
    familiarCorrect: (prev?.familiarCorrect ?? 0) + (!attempt.isUnseenImage && isCorrect ? 1 : 0),
    unseenAttempts: (prev?.unseenAttempts ?? 0) + (attempt.isUnseenImage ? 1 : 0),
    unseenCorrect: (prev?.unseenCorrect ?? 0) + (attempt.isUnseenImage && isCorrect ? 1 : 0),
    avgDurationMs,
    lastConfidence: attempt.confidence,
    totalHintsUsed: (prev?.totalHintsUsed ?? 0) + attempt.usedHintsCount,
    confusedWithCounts,
  };
}

export interface ConfusionPairSummary {
  expected: string;
  confusedWith: string;
  count: number;
}

export interface LabWeaknessAnalytics {
  confusionMatrix: ConfusionPairSummary[];
  slowSpecimens: Array<{ specimenId: string; label: string; avgDurationMs: number }>;
  highConfidenceWrongs: LabPracticeAttempt[];
  familiarGoodUnseenWeak: Array<{ specimenId: string; label: string; familiarPct: number; unseenPct: number }>;
  forgotNextDay: Array<{ structureKey: string; label: string }>;
  dueTodayCount: number;
  yesterdayWrongCount: number;
  unseenSpecimenCount: number;
  weaknessRanking: Array<{ specimenId: string; label: string; score: number; reason: string }>;
}

export function computeLabWeaknessAnalytics(
  specimens: LabSlideSpecimen[],
  attempts: LabPracticeAttempt[],
  srsStates: LabVisualSrsState[],
  nowMs = Date.now()
): LabWeaknessAnalytics {
  const specById = new Map(specimens.map((s) => [s.id, s]));
  const confusionCounts = new Map<string, ConfusionPairSummary>();
  const highConfidenceWrongs: LabPracticeAttempt[] = [];
  const oneDayMs = 24 * 60 * 60 * 1000;
  let yesterdayWrongCount = 0;

  // Group attempts by structureKey ordered by time to detect "correct day 1, wrong day 2+"
  const attemptsByStruct = new Map<string, LabPracticeAttempt[]>();

  for (const a of attempts) {
    const arr = attemptsByStruct.get(a.structureKey) ?? [];
    arr.push(a);
    attemptsByStruct.set(a.structureKey, arr);

    if (a.outcome !== 'correct') {
      if (a.confidence === 3) highConfidenceWrongs.push(a);
      const age = nowMs - new Date(a.createdAt).getTime();
      if (age >= 0 && age <= 2 * oneDayMs) yesterdayWrongCount += 1;
      const confused = (a.confusedWithLabel || a.userAnswer || '').trim();
      if (confused && a.expectedAnswer && confused.toLowerCase() !== a.expectedAnswer.toLowerCase()) {
        const pairKey = `${a.expectedAnswer}|||${confused}`;
        const cur = confusionCounts.get(pairKey) ?? { expected: a.expectedAnswer, confusedWith: confused, count: 0 };
        cur.count += 1;
        confusionCounts.set(pairKey, cur);
      }
    }
  }

  const forgotNextDay: Array<{ structureKey: string; label: string }> = [];
  for (const [structKey, list] of attemptsByStruct.entries()) {
    const sorted = [...list].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    for (let i = 0; i < sorted.length - 1; i++) {
      const a1 = sorted[i];
      const a2 = sorted[i + 1];
      const gap = new Date(a2.createdAt).getTime() - new Date(a1.createdAt).getTime();
      if (a1.outcome === 'correct' && a2.outcome !== 'correct' && gap >= 12 * 60 * 60 * 1000) {
        forgotNextDay.push({ structureKey: structKey, label: a2.expectedAnswer || structKey });
        break;
      }
    }
  }

  const slowSpecimens = srsStates
    .filter((s) => s.avgDurationMs >= 15_000)
    .sort((a, b) => b.avgDurationMs - a.avgDurationMs)
    .map((s) => ({ specimenId: s.specimenId, label: s.structureLabel, avgDurationMs: s.avgDurationMs }));

  const familiarGoodUnseenWeak = srsStates
    .filter((s) => s.familiarAttempts > 0 && s.unseenAttempts > 0)
    .map((s) => ({
      specimenId: s.specimenId,
      label: s.structureLabel,
      familiarPct: Math.round((s.familiarCorrect / s.familiarAttempts) * 100),
      unseenPct: Math.round((s.unseenCorrect / s.unseenAttempts) * 100),
    }))
    .filter((x) => x.familiarPct >= 70 && x.unseenPct < 60);

  const dueTodayCount = srsStates.filter((s) => new Date(s.dueAt).getTime() <= nowMs).length;
  const practicedOriginGroups = new Set(attempts.map((a) => a.originImageGroupId));
  const unseenSpecimenCount = specimens.filter((s) => !practicedOriginGroups.has(s.originImageGroupId)).length;

  const weaknessRanking = srsStates
    .map((s) => {
      const total = s.familiarAttempts + s.unseenAttempts;
      const wrong = total - (s.familiarCorrect + s.unseenCorrect);
      const spec = specById.get(s.specimenId);
      const label = spec?.nameZh || spec?.nameEn || s.structureLabel;
      const score = wrong * 10 + s.lapses * 8 + (s.avgDurationMs >= 15_000 ? 5 : 0);
      const reasons: string[] = [];
      if (s.lapses > 0) reasons.push(`遺忘 ${s.lapses} 次`);
      if (s.unseenAttempts > 0 && s.unseenCorrect < s.unseenAttempts) reasons.push('陌生圖易錯');
      if (s.avgDurationMs >= 15_000) reasons.push(`反應較慢 ${(s.avgDurationMs / 1000).toFixed(1)}s`);
      return { specimenId: s.specimenId, label, score, reason: reasons.join(' · ') || '需加強複習' };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  return {
    confusionMatrix: [...confusionCounts.values()].sort((a, b) => b.count - a.count),
    slowSpecimens,
    highConfidenceWrongs,
    familiarGoodUnseenWeak,
    forgotNextDay,
    dueTodayCount,
    yesterdayWrongCount,
    unseenSpecimenCount,
    weaknessRanking,
  };
}

// ============================================================================
// 6. Tomorrow's Lab Offline Pack Integrity & Storage Estimate (Safari-Safe)
// ============================================================================

export interface OfflinePackIntegrityReport {
  packId: string;
  totalSpecimens: number;
  intactCount: number;
  missingOrEvictedIds: string[];
  totalStoredBytes: number;
  storageQuotaBytes?: number;
  storageUsageBytes?: number;
  isComplete: boolean;
  checkedAt: string;
}

export async function verifyOfflinePackIntegrity(
  pack: LabOfflinePack,
  database: MedAtlasDatabase = db
): Promise<OfflinePackIntegrityReport> {
  const missingOrEvictedIds: string[] = [];
  let intactCount = 0;
  let totalStoredBytes = 0;

  for (const specId of pack.specimenIds) {
    const spec = await database.labSpecimens.get(specId);
    if (!spec || !spec.imageBlob || spec.imageBlob.size === 0) {
      missingOrEvictedIds.push(specId);
    } else {
      intactCount += 1;
      totalStoredBytes += spec.imageBlob.size;
    }
  }

  let storageQuotaBytes: number | undefined;
  let storageUsageBytes: number | undefined;
  try {
    const est = await navigator.storage?.estimate?.();
    storageQuotaBytes = est?.quota;
    storageUsageBytes = est?.usage;
  } catch {
    // ignore in non-browser test env
  }

  const isComplete = missingOrEvictedIds.length === 0 && pack.specimenIds.length > 0;
  const checkedAt = new Date().toISOString();

  await database.labOfflinePacks.put({
    ...pack,
    downloadedBytes: totalStoredBytes,
    failedSpecimenIds: missingOrEvictedIds,
    status: isComplete ? 'ready' : 'incomplete_evicted',
    lastVerifiedAt: checkedAt,
    updatedAt: checkedAt,
  });

  return {
    packId: pack.id,
    totalSpecimens: pack.specimenIds.length,
    intactCount,
    missingOrEvictedIds,
    totalStoredBytes,
    storageQuotaBytes,
    storageUsageBytes,
    isComplete,
    checkedAt,
  };
}

// ============================================================================
// 7. Stage 5.2: 8-Category Image Asset Classifier, Drive Folder Tree,
//    Sibling Answer DOCX Candidate Pairing & Safe Batch Rollback
// ============================================================================

export interface LabImageAssetRoleMeta {
  labelZh: string;
  badgeClass: string;
  /** Answer sheets, frequency tables, handouts, and exam screenshots MUST NOT default into OSPE slide bank! */
  defaultEligibleForSlideBank: boolean;
}

export const IMAGE_ASSET_ROLE_META: Record<LabImageAssetRole, LabImageAssetRoleMeta> = {
  real_slide: {
    labelZh: '真實切片圖片',
    badgeClass: 'badge-ok',
    defaultEligibleForSlideBank: true,
  },
  spotter_question: {
    labelZh: '跑台題目圖片',
    badgeClass: 'badge-navy',
    defaultEligibleForSlideBank: true,
  },
  answer_sheet: {
    labelZh: '答案圖片（非切片題庫）',
    badgeClass: 'badge-danger',
    defaultEligibleForSlideBank: false,
  },
  teacher_annotated: {
    labelZh: '教師標註圖片',
    badgeClass: 'badge-warn',
    defaultEligibleForSlideBank: true,
  },
  past_exam_screenshot: {
    labelZh: '考古題截圖',
    badgeClass: 'badge-warn',
    defaultEligibleForSlideBank: false,
  },
  frequency_table: {
    labelZh: '表格與考題頻率統計',
    badgeClass: 'badge-danger',
    defaultEligibleForSlideBank: false,
  },
  handout_figure: {
    labelZh: '講義與教材插圖',
    badgeClass: 'badge',
    defaultEligibleForSlideBank: false,
  },
  unclassified_image: {
    labelZh: '尚待辨識圖片',
    badgeClass: 'badge',
    defaultEligibleForSlideBank: true,
  },
};

export const LAB_EXAM_NUMBER_LABELS: Record<LabExamNumberTag, string> = {
  exam_1: '第一次考試',
  exam_2: '第二次考試',
  exam_3: '第三次考試',
  exam_4: '第四次考試',
  other: '未分考次／其他',
};

export interface ClassifiedLabImageCandidate {
  item: DriveInventoryItem;
  role: LabImageAssetRole;
  examNumberTag: LabExamNumberTag;
  cohortYear: string;
  likelyContainsAnswer: boolean;
  defaultEligibleForSlideBank: boolean;
  reason: string;
  /** Optional numeric sequence hint extracted from filename ONLY as a display hint (NEVER assumed as official question number!) */
  filenameOrderHint?: number;
}

export function detectLabExamNumberTag(folderPath: string, fileName: string): LabExamNumberTag {
  const hay = `${folderPath} ${fileName}`;
  if (/第一次|一考|第1次|exam[\s_-]*1|midterm[\s_-]*1/i.test(hay)) return 'exam_1';
  if (/第二次|二考|第2次|exam[\s_-]*2|midterm[\s_-]*2/i.test(hay)) return 'exam_2';
  if (/第三次|三考|第3次|exam[\s_-]*3/i.test(hay)) return 'exam_3';
  if (/第四次|四考|第4次|exam[\s_-]*4|final/i.test(hay)) return 'exam_4';
  return 'other';
}

export function detectCohortYearFromPath(folderPath: string, fileName: string): string {
  const hay = `${folderPath} ${fileName}`;
  const mMatch = hay.match(/(?:^|[^A-Za-z0-9])(M\d{2,3})(?=$|[^A-Za-z0-9])/i);
  if (mMatch) return mMatch[1].toUpperCase();
  const yMatch = hay.match(/(?:^|[^0-9])(20\d{2}|11[0-9])(?=$|[^0-9])/);
  if (yMatch) return yMatch[1];
  return '未標註屆別';
}

/**
 * Strictly classifies a Drive image candidate into one of 8 asset roles.
 * Ensures answer sheets (e.g. `M123_組織實_第四次考試_答案.jpg`), frequency tables,
 * exam screenshots, and handout diagrams NEVER default into the formal OSPE slide bank!
 */
export function classifyLabImageAsset(item: DriveInventoryItem): ClassifiedLabImageCandidate {
  const name = item.name || '';
  const folder = item.folderPath || '';
  const hay = `${folder} ${name}`;
  const examNumberTag = detectLabExamNumberTag(folder, name);
  const cohortYear = detectCohortYearFromPath(folder, name);
  const numMatch = name.match(/(?:^|[\s_-])(\d{1,3})(?=[.\s_-]|$)/);
  const filenameOrderHint = numMatch ? Number(numMatch[1]) : undefined;

  let role: LabImageAssetRole = 'unclassified_image';
  let likelyContainsAnswer = false;
  let reason = '依檔名與路徑尚無法確定類型，建議預覽後分類';

  // Priority 1: Answer sheets (NEVER default into slide bank!)
  if (/(?:答案|解答|詳解|參考答案|answer|ans(?:wer)?[_\s-]|_ans\.|key)/i.test(name)) {
    role = 'answer_sheet';
    likelyContainsAnswer = true;
    reason = '檔名含「答案／解答／Answer／Key」，歸類為答案圖片，預設排除於正式切片題庫';
  }
  // Priority 2: Frequency tables, score sheets, schedules, statistics
  else if (/(?:統計|頻率|配分|表格|總覽|出題率|範圍表|課表|進度表|frequency|stat|table|schedule)/i.test(hay)) {
    role = 'frequency_table';
    likelyContainsAnswer = /答案|解答/.test(hay);
    reason = '檔名或路徑含統計／頻率／表格關鍵字，非顯微鏡切片';
  }
  // Priority 3: Teacher annotated slides/images
  else if (/(?:標註|註解|老師畫|annotated|labeled|labelled|with[\s_-]*label|有標)/i.test(hay)) {
    role = 'teacher_annotated';
    likelyContainsAnswer = true;
    reason = '含教師標註或文字標籤，進正式跑台前須確認答案遮罩';
  }
  // Priority 4: Past exam screenshots (non-clean photo captures of written/mixed exam pages)
  else if (/(?:截圖|screenshot|screen[\s_-]*shot|擷取|考古題頁|考卷)/i.test(name)) {
    role = 'past_exam_screenshot';
    likelyContainsAnswer = /詳解|答案|解/.test(hay);
    reason = '檔名為螢幕截圖或考卷影像，非純切片原圖';
  }
  // Priority 5: Spotter practice / exam question images (e.g. `品寬_組織實_第一次考試_練習_題目圖檔`)
  else if (/(?:題目圖|題目|練習|跑台|spotter|ospe|quiz|test|question|考題圖)/i.test(hay)) {
    role = 'spotter_question';
    likelyContainsAnswer = false;
    reason = '位於練習／跑台題目圖檔目錄，適合作為跑台候選題圖（答案須另行核對）';
  }
  // Priority 6: Handout / textbook schematic figures
  else if (/(?:講義|示意圖|模式圖|插圖|圖解|diagram|schematic|illustration|figure)/i.test(hay)) {
    role = 'handout_figure';
    likelyContainsAnswer = true;
    reason = '講義或教材示意插圖，非真實組織切片';
  }
  // Priority 7: Real microscope slides
  else if (/(?:切片|玻片|顯微|slide|histo|h&e|pas|masson|4x|10x|40x|100x|epithel|connective|muscle|nerve)/i.test(hay)) {
    role = 'real_slide';
    likelyContainsAnswer = false;
    reason = '符合真實切片／組織染色命名特徵';
  }

  return {
    item,
    role,
    examNumberTag,
    cohortYear,
    likelyContainsAnswer,
    defaultEligibleForSlideBank: IMAGE_ASSET_ROLE_META[role].defaultEligibleForSlideBank,
    reason,
    filenameOrderHint,
  };
}

export interface DriveFolderTreeNode {
  fullPath: string;
  name: string;
  depth: number;
  directImageCount: number;
  totalImageCount: number;
  eligibleSlideOrQuestionCount: number;
  nonSlideExcludedCount: number;
  shortcutCount: number;
  children: DriveFolderTreeNode[];
}

/**
 * Dynamically builds an expandable hierarchical folder tree from classified Drive image candidates.
 * Zero hardcoded folder counts or paths!
 */
export function buildDriveFolderTree(candidates: ClassifiedLabImageCandidate[]): DriveFolderTreeNode[] {
  const nodeMap = new Map<string, DriveFolderTreeNode>();

  const ensureNode = (segments: string[]): DriveFolderTreeNode => {
    const fullPath = segments.join(' / ');
    let node = nodeMap.get(fullPath);
    if (!node) {
      node = {
        fullPath,
        name: segments[segments.length - 1] || '根目錄',
        depth: segments.length - 1,
        directImageCount: 0,
        totalImageCount: 0,
        eligibleSlideOrQuestionCount: 0,
        nonSlideExcludedCount: 0,
        shortcutCount: 0,
        children: [],
      };
      nodeMap.set(fullPath, node);
      if (segments.length > 1) {
        const parent = ensureNode(segments.slice(0, -1));
        if (!parent.children.some((c) => c.fullPath === node!.fullPath)) {
          parent.children.push(node);
        }
      }
    }
    return node;
  };

  for (const c of candidates) {
    const rawPath = (c.item.folderPath || '未分類資料夾').trim();
    const segments = rawPath
      .split(/\s*\/\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const effectiveSegs = segments.length > 0 ? segments : ['未分類資料夾'];
    const leaf = ensureNode(effectiveSegs);
    leaf.directImageCount += 1;

    // Bubble aggregate counts up to all ancestors
    for (let i = 1; i <= effectiveSegs.length; i++) {
      const anc = ensureNode(effectiveSegs.slice(0, i));
      anc.totalImageCount += 1;
      if (c.defaultEligibleForSlideBank) {
        anc.eligibleSlideOrQuestionCount += 1;
      } else {
        anc.nonSlideExcludedCount += 1;
      }
      if (c.item.isShortcut) {
        anc.shortcutCount += 1;
      }
    }
  }

  const sortNodes = (list: DriveFolderTreeNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }));
    for (const n of list) sortNodes(n.children);
  };

  const roots = [...nodeMap.values()].filter((n) => n.depth === 0);
  sortNodes(roots);
  return roots;
}

/**
 * Dynamically finds sibling/parent answer documents (e.g. `*_答案.docx` / `.pdf` / Google Docs)
 * relative to a selected image folder path.
 */
export function findSiblingAnswerDocs(
  inventory: DriveInventoryReport | null,
  selectedFolderPath: string
): DriveInventoryItem[] {
  if (!inventory || !selectedFolderPath.trim()) return [];
  const norm = (p: string) =>
    p
      .split(/\s*\/\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  const selSegs = norm(selectedFolderPath);
  const parentPath = selSegs.slice(0, -1).join(' / ');
  const exactPath = selSegs.join(' / ');

  return inventory.items.filter((it) => {
    if (it.formatKind === 'image') return false;
    const itPath = norm(it.folderPath || '').join(' / ');
    const inSameOrParent = itPath === exactPath || (parentPath.length > 0 && itPath === parentPath);
    if (!inSameOrParent) return false;
    const isDoc =
      it.formatKind === 'doc' ||
      it.formatKind === 'google_doc' ||
      it.formatKind === 'pdf' ||
      /\.docx?$/i.test(it.name);
    const looksLikeAnswer = /(?:答案|解答|詳解|answer|key|題解)/i.test(it.name);
    return isDoc && looksLikeAnswer;
  });
}

export interface ParsedDocxAnswerCandidate {
  questionNumber: number;
  rawAnswerText: string;
  suggestedUnit?: string;
  suggestedStructures: string[];
}

// Only restore an unambiguous, single top-level decimal Word list.
// Never derive question numbers from slide references, filenames or image order.
function restoreLabList(xml: string, numbering: string): string {
  const paras = xml.match(/<w:p(?=[\s>])[^>]*>[\s\S]*?<\/w:p>/g) ?? [];
  const attr = (s: string, tag: string) =>
    s.match(new RegExp('<w:' + tag + '\\b[^>]*\\bw:val="([^"]+)"'))?.[1];
  const rows = paras.map(p => ({
    text: Array.from(p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g), t => t[1]).join('').trim(),
    num: p.match(/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/)?.[1] ?? '',
  })).filter(row => row.text && row.num);
  if (!rows.length) return xml;
  const bad = () => new Error('這份 Word 清單含未支援的編號格式，請開啟原檔核對。');
  const id = attr(rows[0].num, 'numId');
  if (!id || id === '0' || rows.some(r => attr(r.num, 'numId') !== id ||
      (attr(r.num, 'ilvl') ?? '0') !== '0')) throw bad();
  const num = Array.from(numbering.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g))
    .find(m => m[1] === id)?.[2];
  if (!num || /<w:lvlOverride\b/.test(num)) throw bad();
  const absId = attr(num, 'abstractNumId');
  const def = Array.from(numbering.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g))
    .find(m => m[1] === absId)?.[2];
  const level = def?.match(/<w:lvl\b[^>]*w:ilvl="0"[^>]*>([\s\S]*?)<\/w:lvl>/)?.[1];
  if (!level || attr(level, 'numFmt') !== 'decimal' || !/^%1[.)、：:]?$/.test(attr(level, 'lvlText') ?? '')) throw bad();
  const start = Number(attr(level, 'start'));
  if (!Number.isSafeInteger(start) || start < 1 || start + rows.length > 1000) throw bad();
  return rows.map((r, i) => String(start + i) + '. ' + r.text).join('\n');
}

/**
 * Parses a real `.docx` answer sheet (e.g. `品寬_組織實_第一次考試_練習_答案.docx`)
 * extracting numbered lines/table rows as UNVERIFIED candidate answers.
 */
export async function parseAnswerDocxCandidates(docxBytes: Uint8Array): Promise<{
  rawLines: string[];
  candidates: ParsedDocxAnswerCandidate[];
}> {
  const zip = await JSZip.loadAsync(docxBytes);
  const xml = zip.files['word/document.xml']
    ? await zip.files['word/document.xml'].async('string')
    : '';
  if (!xml) throw new Error('缺少 word/document.xml，請確認檔案為有效的 DOCX。');
  const numbering = await zip.files['word/numbering.xml']?.async('string') ?? '';

  // Split by paragraph </w:p> or table row </w:tr> so numbered items stay cleanly separated
  const rawLines = restoreLabList(xml, numbering)
    .replace(/<\/w:tc>/gi, ' | ')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').replace(/^\|\s*|\s*\|$/g, '').trim())
    .filter((line) => line.length > 0);

  const candidates: ParsedDocxAnswerCandidate[] = [];
  const seenNums = new Set<number>();

  for (const raw of rawLines) {
    const line = raw.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    // Match "1. Simple squamous epithelium", "01) 單層扁平上皮", "第1題：...", "1 | 單層扁平上皮"
    const m = line.match(/^(?:第\s*)?(\d{1,3})\s*(?:題)?\s*[.、:：)\]\|]\s*(.+)$/);
    if (!m) continue;
    const qNum = Number(m[1]);
    const answerText = m[2].trim();
    if (!Number.isInteger(qNum) || qNum <= 0 || !answerText || seenNums.has(qNum)) continue;
    seenNums.add(qNum);

    const structures = answerText
      .split(/[,，、;；/|]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 6);

    candidates.push({
      questionNumber: qNum,
      rawAnswerText: answerText,
      suggestedUnit: suggestUnitFromSourceAndAnswer('', answerText),
      suggestedStructures: structures,
    });
  }

  candidates.sort((a, b) => a.questionNumber - b.questionNumber);
  return { rawLines, candidates };
}

export interface ImageAnswerPairingCandidate {
  id: string;
  imageItem: DriveInventoryItem;
  /** Proposed question number — ALWAYS unverified until user confirms! */
  proposedQuestionNumber?: number;
  proposedAnswerText: string;
  suggestedUnit?: string;
  matchingBasis: 'filename_number_hint_unverified' | 'manual_selection_required';
  verifiedByUser: boolean;
}

/**
 * Generates UNVERIFIED pairing candidates between folder images and parsed DOCX answer items.
 * Strictly NEVER assumes filename order or array index is the official answer!
 */
export function proposeImageAnswerPairings(
  images: ClassifiedLabImageCandidate[],
  answerCandidates: ParsedDocxAnswerCandidate[]
): ImageAnswerPairingCandidate[] {
  const byQNum = new Map(answerCandidates.map((a) => [a.questionNumber, a]));
  return images.map((img, idx) => {
    const hinted =
      typeof img.filenameOrderHint === 'number' ? byQNum.get(img.filenameOrderHint) : undefined;
    return {
      id: `pair_${img.item.id}_${idx}`,
      imageItem: img.item,
      proposedQuestionNumber: hinted?.questionNumber,
      proposedAnswerText: hinted?.rawAnswerText ?? '',
      suggestedUnit: hinted?.suggestedUnit,
      matchingBasis: hinted ? 'filename_number_hint_unverified' : 'manual_selection_required',
      // ALWAYS false until user explicitly inspects image & confirms!
      verifiedByUser: false,
    };
  });
}

/**
 * Suggests a unit name from source path or verified answer text (ONLY as an optional suggestion, NEVER forced!).
 */
export function suggestUnitFromSourceAndAnswer(
  sourceText: string,
  answerText = ''
): string | undefined {
  const hay = `${sourceText} ${answerText}`.toLowerCase();
  if (/上皮|epithel|squamous|cuboidal|columnar|transitional|urothel|pseudostratified|goblet/.test(hay)) {
    return '上皮組織 (Epithelial Tissue)';
  }
  if (/結締|connective|collagen|elastic|reticular|fibroblast|mast cell|adipose|mesenchym|mucoid/.test(hay)) {
    return '結締組織 (Connective Tissue)';
  }
  if (/軟骨|硬骨|骨組織|cartilage|hyaline|fibrocartilage|bone|osteon|chondrocyte/.test(hay)) {
    return '軟骨與骨組織 (Cartilage & Bone)';
  }
  if (/肌|muscle|skeletal|cardiac|smooth muscle|intercalated/.test(hay)) {
    return '肌肉組織 (Muscle Tissue)';
  }
  if (/神經|nerve|neuron|axon|myelin|astrocyte|purkinje|ganglion/.test(hay)) {
    return '神經組織 (Nervous Tissue)';
  }
  if (/血液|骨髓|blood|erythrocyte|neutrophil|eosinophil|basophil|lymphocyte|monocyte|megakaryocyte/.test(hay)) {
    return '血液與造血 (Blood & Hematopoiesis)';
  }
  return undefined;
}

export interface BatchRollbackResult {
  batchId: string;
  deletedCount: number;
  preservedCount: number;
  preservedReasons: string[];
}

/**
 * Safely rolls back an import batch while strictly preserving any specimen
 * that already has user notes, annotations, verification, or practice attempts!
 */
export async function rollbackImportBatch(
  batchId: string,
  database: MedAtlasDatabase = db
): Promise<BatchRollbackResult> {
  const allSpecs = await database.labSpecimens.toArray();
  const batchSpecs = allSpecs.filter((s) => s.importBatchId === batchId);
  const allAttempts = await database.labPracticeAttempts.toArray();
  const attemptedIds = new Set(allAttempts.map((a) => a.specimenId));

  let deletedCount = 0;
  let preservedCount = 0;
  const preservedReasons: string[] = [];

  for (const spec of batchSpecs) {
    const hasUserWork =
      Boolean(spec.personalNotes?.trim()) ||
      spec.annotations.length > 0 ||
      spec.verificationStatus !== 'unverified_gallery_only' ||
      attemptedIds.has(spec.id);

    if (hasUserWork) {
      preservedCount += 1;
      preservedReasons.push(`已保留「${spec.nameZh || spec.sourceMaterialTitle}」（已有筆記、標註、核對或作答紀錄）`);
      continue;
    }

    await database.labSpecimens.delete(spec.id);
    deletedCount += 1;
  }

  return { batchId, deletedCount, preservedCount, preservedReasons };
}

