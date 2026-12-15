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
  unitName: string;
  examScopeId?: string;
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
  database?: MedAtlasDatabase;
}): Promise<SpecimenImportOutcome> {
  const database = params.database ?? db;
  const sha256 = await computeBytesSha256(params.bytes);
  const blob = new Blob([new Uint8Array(params.bytes)], { type: params.mimeType });
  const dhash64 = await computeImageDHash64(blob);
  const now = new Date().toISOString();

  // 1. Exact SHA-256 dedupe
  const exactMatch = await database.labSpecimens.where('sha256').equals(sha256).first();
  if (exactMatch) {
    // If blob was evicted by Safari, restore blob silently without duplicating record!
    if (!exactMatch.imageBlob) {
      const restored = { ...exactMatch, imageBlob: blob, sizeBytes: params.bytes.byteLength, updatedAt: now };
      await database.labSpecimens.put(restored);
      return { status: 'updated_version', specimen: restored, similarCandidateIds: [] };
    }
    return { status: 'duplicate_skipped', specimen: exactMatch, similarCandidateIds: [] };
  }

  // 2. Drive fileId version update (preserves user annotations, answer masks, notes, and verification!)
  if (params.driveFileId) {
    const existingByDrive = await database.labSpecimens
      .where('driveFileId')
      .equals(params.driveFileId)
      .first();
    if (existingByDrive) {
      const updated: LabSlideSpecimen = {
        ...existingByDrive,
        sha256,
        dhash64: dhash64 ?? existingByDrive.dhash64,
        driveVersion: params.driveVersion ?? existingByDrive.driveVersion,
        driveModifiedTime: params.driveModifiedTime ?? existingByDrive.driveModifiedTime,
        imageBlob: blob,
        sizeBytes: params.bytes.byteLength,
        updatedAt: now,
      };
      await database.labSpecimens.put(updated);
      return { status: 'updated_version', specimen: updated, similarCandidateIds: [] };
    }
  }

  // 3. Find near-duplicate candidates via perceptual dHash (distance <= 8)
  const existingCourseSpecimens = await database.labSpecimens
    .where('courseId')
    .equals(params.courseId)
    .toArray();
  const similarCandidateIds = dhash64
    ? existingCourseSpecimens
        .filter((s) => hammingDistanceHex64(s.dhash64, dhash64) <= 8)
        .map((s) => s.id)
    : [];

  const id = `spec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const specimen: LabSlideSpecimen = {
    id,
    courseId: params.courseId,
    yearOrCohort: params.yearOrCohort ?? '待標註屆別',
    unitName: params.unitName,
    examScopeId: params.examScopeId,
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

  await database.labSpecimens.put(specimen);
  return { status: 'created', specimen, similarCandidateIds };
}

// ============================================================================
// 4. OSPE Anti-Leak Guard, Eligibility & Bilingual Synonym Grading
// ============================================================================

export function isSpecimenEligibleForFormalOspe(specimen: LabSlideSpecimen): {
  eligible: boolean;
  reason?: string;
} {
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
