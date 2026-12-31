import { wholeSeconds } from './wholeSeconds';
/**
 * MedAtlas Stage 7 — Grant's Dissection Videos Index, Anatomy Structure Cards,
 * Cross-Material A-J Structure Hub & AI Source-Attribution Guard.
 *
 * STRICT RULES:
 * - Official portal: https://clinicalcontext.lww.com/en/grants-dissection-videos
 * - Official product info: https://www.wolterskluwer.com/en/solutions/lippincott-clinical-context/grants-dissection-video-collection
 * - Official catalog lists 77 high-resolution videos (>14 hours, narrated by Dr. Alan Detton).
 * - Because clinicalcontext.lww.com requires institutional login, we NEVER fabricate individual
 *   deep URLs, durations, or timestamps. Unverified fields remain blank / pending!
 * - Duplicate imports deduplicate idempotently while preserving user notes, timestamps, and progress.
 */

import { db, type MedAtlasDatabase, type MaterialKnowledgeIndexRecord } from '../db/medatlasDb';
import type {
  AnatomyStructureCard,
  GrantsBodyRegion,
  GrantsDissectionVideoRecord,
} from '../types/anatomyVideoModels';
import type {
  LabCourseConfig,
  LabPracticeAttempt,
  LabSlideSpecimen,
} from '../types/labModels';
import type { AttemptRecord, ExamPaper, Question, SrsState } from '../types/models';

export const GRANTS_OFFICIAL_PORTAL_URL =
  'https://clinicalcontext.lww.com/en/grants-dissection-videos';

export const GRANTS_OFFICIAL_PRODUCT_URL =
  'https://www.wolterskluwer.com/en/solutions/lippincott-clinical-context/grants-dissection-video-collection';

export const GRANTS_OFFICIAL_TOTAL_VIDEOS = 77;
export const GRANTS_OFFICIAL_TOTAL_HOURS_NOTE = '超過 14 小時（共 77 部高解析度大體解剖影片，Dr. Alan Detton 旁白）';

export const GRANTS_BODY_REGIONS: ReadonlyArray<{
  region: GrantsBodyRegion;
  labelZh: string;
  chapterHint: string;
}> = [
  { region: 'Back', labelZh: '背部 (Back)', chapterHint: 'Chapter 1' },
  { region: 'Upper Limb', labelZh: '上肢 (Upper Limb)', chapterHint: 'Chapter 2' },
  { region: 'Thorax', labelZh: '胸部 (Thorax)', chapterHint: 'Chapter 3' },
  { region: 'Abdomen', labelZh: '腹部 (Abdomen)', chapterHint: 'Chapter 4' },
  { region: 'Pelvis and Perineum', labelZh: '骨盆與會陰 (Pelvis and Perineum)', chapterHint: 'Chapter 5' },
  { region: 'Lower Limb', labelZh: '下肢 (Lower Limb)', chapterHint: 'Chapter 6' },
  { region: 'Head and Neck', labelZh: '頭頸部 (Head and Neck)', chapterHint: 'Chapter 7' },
  { region: 'Other', labelZh: '其他官方單元 (Other)', chapterHint: 'Other' },
];

/**
 * Builds the honest baseline catalog containing ONLY officially verified collection-level
 * & 7 body-region directory entries (0 fabricated deep URLs, 0 fabricated durations).
 */
export function buildBaselineGrantsCatalog(): GrantsDissectionVideoRecord[] {
  const now = new Date().toISOString();
  return GRANTS_BODY_REGIONS.filter((r) => r.region !== 'Other').map((r, idx) => ({
    videoId: `grants_region_${r.region.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    officialTitle: `Grant's Dissection Videos — ${r.region} (Official Region Directory)`,
    titleZh: `Grant's 大體解剖影片 — ${r.labelZh}（官方分區入口，個別影片連結待登入校內授權後匯入）`,
    chapterNumber: r.chapterHint,
    bodyRegion: r.region,
    duration: '',
    officialUrl: GRANTS_OFFICIAL_PORTAL_URL,
    relatedStructures: [],
    relatedKnowledgePointIds: [],
    relatedHistologyUnits: [],
    related3DModelIds: r.region === 'Upper Limb' ? ['mus-shoulder', 'mus-hand', 'z-anatomy-upper-limb'] : [],
    relatedOspeQuestionIds: [],
    timestamps: [],
    accessStatus: 'institutional_auth_required',
    contentVerified: false,
    lastVerifiedAt: undefined,
    watchProgressPercent: 0,
    personalNotes: '',
    isFavorite: false,
    needsReview: false,
    embedAllowed: false,
    sourceOrigin: idx === 0 ? 'official_collection_root' : 'official_region_index',
    updatedAt: now,
  }));
}

export async function loadOrSeedGrantsVideos(
  database: MedAtlasDatabase = db
): Promise<GrantsDissectionVideoRecord[]> {
  const existing = await database.grantsVideos.toArray();
  if (existing.length > 0) return existing;
  const baseline = buildBaselineGrantsCatalog();
  await database.grantsVideos.bulkPut(baseline);
  return baseline;
}

export interface GrantsVideoImportInput {
  videoId?: string;
  officialTitle: string;
  titleZh?: string;
  chapterNumber?: string;
  bodyRegion: GrantsBodyRegion;
  duration?: string;
  officialUrl: string;
  relatedStructures?: string[];
  relatedKnowledgePointIds?: string[];
  relatedHistologyUnits?: string[];
  related3DModelIds?: string[];
  relatedOspeQuestionIds?: string[];
  contentVerified?: boolean;
}

/**
 * Validates and idempotently imports verified Grant's Dissection Video entries into IndexedDB.
 * - Rejects non-HTTPS URLs or unsafe schemes (javascript:, file:, data:).
 * - Deduplicates by `videoId` OR normalized `officialUrl` (re-importing NEVER creates duplicates!).
 * - Preserves existing personal notes, timestamps, watch progress, and favorites.
 */
export async function importGrantsVideoEntries(
  entries: GrantsVideoImportInput[],
  database: MedAtlasDatabase = db
): Promise<{ added: number; updated: number; skippedInvalid: number; errors: string[] }> {
  const now = new Date().toISOString();
  let added = 0;
  let updated = 0;
  let skippedInvalid = 0;
  const errors: string[] = [];

  const existing = await database.grantsVideos.toArray();
  const byId = new Map(existing.map((v) => [v.videoId, v]));
  const byUrl = new Map(
    existing
      .filter((v) => v.sourceOrigin === 'user_verified_import')
      .map((v) => [v.officialUrl.trim().toLowerCase(), v])
  );

  for (const item of entries) {
    const title = (item.officialTitle ?? '').trim();
    const rawUrl = (item.officialUrl ?? '').trim();
    if (!title || !rawUrl) {
      skippedInvalid += 1;
      errors.push('略過缺少標題或官方網址的項目。');
      continue;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      skippedInvalid += 1;
      errors.push(`無效網址已略過：${rawUrl}`);
      continue;
    }
    if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
      skippedInvalid += 1;
      errors.push(`僅接受安全 HTTPS 官方連結（禁止內含帳密）：${rawUrl}`);
      continue;
    }

    const normUrl = parsedUrl.toString();
    const derivedId =
      (item.videoId ?? '').trim() ||
      `grants_vid_${title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 48)}`;

    const prev = byId.get(derivedId) ?? byUrl.get(normUrl.toLowerCase());
    const merged: GrantsDissectionVideoRecord = {
      videoId: prev?.videoId ?? derivedId,
      officialTitle: title,
      titleZh: (item.titleZh ?? '').trim() || prev?.titleZh || '',
      chapterNumber: (item.chapterNumber ?? '').trim() || prev?.chapterNumber || '',
      bodyRegion: item.bodyRegion || prev?.bodyRegion || 'Other',
      duration: (item.duration ?? '').trim() || prev?.duration || '',
      officialUrl: normUrl,
      relatedStructures: item.relatedStructures?.length
        ? [...new Set([...(prev?.relatedStructures ?? []), ...item.relatedStructures])]
        : prev?.relatedStructures ?? [],
      relatedKnowledgePointIds: item.relatedKnowledgePointIds?.length
        ? [...new Set([...(prev?.relatedKnowledgePointIds ?? []), ...item.relatedKnowledgePointIds])]
        : prev?.relatedKnowledgePointIds ?? [],
      relatedHistologyUnits: item.relatedHistologyUnits?.length
        ? [...new Set([...(prev?.relatedHistologyUnits ?? []), ...item.relatedHistologyUnits])]
        : prev?.relatedHistologyUnits ?? [],
      related3DModelIds: item.related3DModelIds?.length
        ? [...new Set([...(prev?.related3DModelIds ?? []), ...item.related3DModelIds])]
        : prev?.related3DModelIds ?? [],
      relatedOspeQuestionIds: item.relatedOspeQuestionIds?.length
        ? [...new Set([...(prev?.relatedOspeQuestionIds ?? []), ...item.relatedOspeQuestionIds])]
        : prev?.relatedOspeQuestionIds ?? [],
      timestamps: prev?.timestamps ?? [],
      accessStatus: 'institutional_auth_required',
      contentVerified: Boolean(item.contentVerified ?? prev?.contentVerified ?? false),
      lastVerifiedAt: item.contentVerified ? now : prev?.lastVerifiedAt,
      watchProgressPercent: prev?.watchProgressPercent ?? 0,
      lastManualTimeSec: prev?.lastManualTimeSec,
      personalNotes: prev?.personalNotes ?? '',
      isFavorite: prev?.isFavorite ?? false,
      needsReview: prev?.needsReview ?? false,
      embedAllowed: false,
      authorizedSubtitleText: prev?.authorizedSubtitleText,
      sourceOrigin: 'user_verified_import',
      updatedAt: now,
    };

    await database.grantsVideos.put(merged);
    if (prev) {
      updated += 1;
    } else {
      added += 1;
      byId.set(merged.videoId, merged);
      byUrl.set(normUrl.toLowerCase(), merged);
    }
  }

  return { added, updated, skippedInvalid, errors };
}

export function formatSecondsToTimeLabel(sec: number): string {
  const safe = wholeSeconds(sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function parseTimeLabelToSeconds(label: string): number | null {
  const trimmed = label.trim();
  const m = trimmed.match(/^(\d{1,3}):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export interface CrossMaterial3DMatch {
  id: string;
  labelZh: string;
  labTab: 'mus' | 'int' | 'immuno';
  keywords: string[];
}

export const MEDATLAS_3D_MODELS: CrossMaterial3DMatch[] = [
  {
    id: 'mus-shoulder',
    labelZh: '3D 上肢肩部與臂神經叢（Z-Anatomy CC BY 4.0）',
    labTab: 'mus',
    keywords: ['shoulder', 'brachial', 'upper limb', 'humerus', 'deltoid', 'median', 'ulnar', 'radial', '臂神經叢', '肩', '上肢', '前臂'],
  },
  {
    id: 'mus-hand',
    labelZh: '3D 手部骨間肌與周圍神經（Z-Anatomy CC BY 4.0）',
    labTab: 'mus',
    keywords: ['hand', 'interossei', 'lumbrical', 'thenar', 'carpal', '手', '骨間肌', '外展'],
  },
  {
    id: 'int-planes',
    labelZh: '解剖切面與體腔空間定位模組',
    labTab: 'int',
    keywords: ['heart', 'stomach', 'thorax', 'abdomen', 'plane', 'sagittal', 'coronal', '心臟', '胃', '胸腔', '腹腔', '切面'],
  },
  {
    id: 'immuno-mhc',
    labelZh: 'MHC 與抗原呈現機轉互動模組',
    labTab: 'immuno',
    keywords: ['mhc', 'hla', 'tap', 'clip', 'antigen', '抗原呈現', '免疫'],
  },
];

export interface CrossMaterialBundle {
  query: string;
  lectureSlides: Array<{ fileId: string; materialId: string; name: string; matchedPage?: number }>;
  coNotes: Array<{ fileId: string; materialId: string; name: string; matchedPage?: number }>;
  grantsVideos: GrantsDissectionVideoRecord[];
  models3D: CrossMaterial3DMatch[];
  histologySlides: LabSlideSpecimen[];
  digitalSlidePortals: Array<{ courseTitle: string; label: string; url: string; requiresCampusNetwork: boolean }>;
  schoolPastQuestions: Question[];
  moexOfficialQuestions: Question[];
  wrongAttemptsCount: number;
  dueSrsCount: number;
  structureCards: AnatomyStructureCard[];
}

/**
 * Unified A-J Cross-Material Structure Hub lookup.
 * Strictly returns ONLY real stored data; missing tracks stay empty so UI displays「尚未取得真實教材」.
 */
export function resolveCrossMaterialStructureBundle(
  rawQuery: string,
  sources: {
    materialIndices: MaterialKnowledgeIndexRecord[];
    grantsVideos: GrantsDissectionVideoRecord[];
    specimens: LabSlideSpecimen[];
    courseConfigs: LabCourseConfig[];
    questions: Question[];
    examPapers: ExamPaper[];
    attempts: AttemptRecord[];
    labAttempts: LabPracticeAttempt[];
    srsStates: SrsState[];
    structureCards: AnatomyStructureCard[];
  }
): CrossMaterialBundle {
  const q = rawQuery.trim().toLowerCase();
  const terms = q
    .split(/[\s,，、/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 1);

  if (terms.length === 0) {
    return {
      query: '',
      lectureSlides: [],
      coNotes: [],
      grantsVideos: [],
      models3D: [],
      histologySlides: [],
      digitalSlidePortals: [],
      schoolPastQuestions: [],
      moexOfficialQuestions: [],
      wrongAttemptsCount: 0,
      dueSrsCount: 0,
      structureCards: [],
    };
  }

  // Bilingual synonym expansion for common anatomy queries (Heart/心臟, Stomach/胃, etc.)
  const synonymGroups: string[][] = [
    ['heart', 'cardiac', 'myocardium', 'endocardium', 'epicardium', 'coronary', '心臟', '心肌', '心內膜', '心外膜', '冠狀動脈'],
    ['stomach', 'gastric', 'fundus', 'pylorus', '胃', '胃腺', '消化道'],
    ['brachial', 'median', 'ulnar', 'radial', 'upper limb', 'forearm', '臂神經叢', '上肢', '前臂'],
    ['connective', 'collagen', 'fibroblast', '結締組織', '膠原纖維'],
    ['epithelium', 'epithelial', '上皮', '上皮組織'],
    ['liver', 'hepatic', 'hepatocyte', '肝', '肝臟', '消化腺'],
    ['kidney', 'renal', 'nephron', 'glomerulus', '腎', '腎臟', '泌尿'],
    ['lung', 'alveoli', 'bronchus', '肺', '呼吸'],
  ];

  const expandedTerms = new Set<string>(terms);
  for (const grp of synonymGroups) {
    if (terms.some((t) => grp.some((g) => g.includes(t) || t.includes(g)))) {
      for (const g of grp) expandedTerms.add(g);
    }
  }
  const matchAny = (text: string) => {
    const low = text.toLowerCase();
    for (const t of expandedTerms) {
      if (low.includes(t)) return true;
    }
    return false;
  };

  // A & B: Lecture slides & Co-notes from real materialKnowledgeIndex
  const lectureSlides: CrossMaterialBundle['lectureSlides'] = [];
  const coNotes: CrossMaterialBundle['coNotes'] = [];
  for (const idx of sources.materialIndices) {
    let matchedPage: number | undefined;
    for (const [pStr, entry] of Object.entries(idx.pageTextIndex ?? {})) {
      if (matchAny(entry.text ?? '')) {
        matchedPage = Number(pStr);
        break;
      }
    }
    if (matchedPage !== undefined || matchAny(`${idx.name} ${idx.folderPath} ${idx.chapterHint ?? ''}`)) {
      const item = { fileId: idx.fileId, materialId: idx.materialId, name: idx.name, matchedPage };
      if (idx.category === 'co_notes' || idx.name.includes('共筆')) {
        coNotes.push(item);
      } else {
        lectureSlides.push(item);
      }
    }
  }

  // C: Grant's Dissection Videos
  const grantsVideos = sources.grantsVideos.filter((v) =>
    matchAny(
      `${v.officialTitle} ${v.titleZh} ${v.bodyRegion} ${v.relatedStructures.join(' ')} ${v.personalNotes} ${v.timestamps.map((t) => `${t.labelZh} ${t.labelEn ?? ''} ${t.note}`).join(' ')}`
    )
  );

  // D: 3D Models
  const models3D = MEDATLAS_3D_MODELS.filter((m) =>
    m.keywords.some((k) => expandedTerms.has(k) || matchAny(k))
  );

  // E: Real Histology / Lab Specimens
  const histologySlides = sources.specimens.filter(
    (s) =>
      !s.isReferenceOnly &&
      matchAny(
        `${s.nameZh} ${s.nameEn} ${s.organ} ${s.tissueType} ${s.unitName} ${s.keyStructures.join(' ')} ${s.sourceMaterialTitle}`
      )
  );

  // F: Campus Digital Slide Portals (real configured URLs only)
  const digitalSlidePortals: CrossMaterialBundle['digitalSlidePortals'] = [];
  for (const cfg of sources.courseConfigs) {
    for (const p of cfg.digitalSlidePortals) {
      if (p.url.trim()) {
        digitalSlidePortals.push({
          courseTitle: cfg.titleZh,
          label: p.label,
          url: p.url,
          requiresCampusNetwork: p.requiresCampusNetwork,
        });
      }
    }
  }

  // G & H: School Past Exams & Verified Official MOEX (ROC 100+) Questions
  const paperMap = new Map(sources.examPapers.map((p) => [p.id, p]));
  const schoolPastQuestions = sources.questions.filter(
    (item) =>
      (item.sourceCategory === 'school_past' || item.sourceCategory === 'school_recall') &&
      matchAny(`${item.stem} ${item.options.map((o) => o.text).join(' ')}`)
  );
  const moexOfficialQuestions = sources.questions.filter((item) => {
    if (item.sourceCategory !== 'moex_official' || item.isTestFixture || item.reviewStatus !== 'approved') {
      return false;
    }
    const paper = paperMap.get(item.examPaperId);
    if (paper && paper.year < 100) return false;
    return matchAny(`${item.stem} ${item.options.map((o) => o.text).join(' ')}`);
  });

  // I: Personal wrong attempts & due SRS
  const matchedQIds = new Set([...schoolPastQuestions, ...moexOfficialQuestions].map((x) => x.id));
  const matchedSpecIds = new Set(histologySlides.map((s) => s.id));
  const wrongQAttempts = sources.attempts.filter(
    (a) => matchedQIds.has(a.questionId) && a.creditType === 'incorrect'
  ).length;
  const wrongLabAttempts = sources.labAttempts.filter(
    (a) => (matchedSpecIds.has(a.specimenId) || matchAny(a.structureKey)) && a.outcome !== 'correct'
  ).length;
  const nowIso = new Date().toISOString();
  const dueSrsCount = sources.srsStates.filter((s) => s.dueAt <= nowIso).length;

  // Structure cards
  const structureCards = sources.structureCards.filter((c) =>
    matchAny(`${c.nameZh} ${c.nameEn} ${c.aliases.join(' ')} ${c.bodyRegion} ${c.anatomicalLocation}`)
  );

  return {
    query: rawQuery.trim(),
    lectureSlides,
    coNotes,
    grantsVideos,
    models3D,
    histologySlides,
    digitalSlidePortals,
    schoolPastQuestions,
    moexOfficialQuestions,
    wrongAttemptsCount: wrongQAttempts + wrongLabAttempts,
    dueSrsCount,
    structureCards,
  };
}

/**
 * Builds a strict AI Tutor context prompt for a Grant's video, enforcing Task 6 rules:
 * - Strictly separates Official Verified Content vs Personal Notes vs AI Supplement.
 * - If only title/catalog exists, explicitly instructs the model NEVER to claim it watched the video.
 */
export function buildGrantsVideoAiTutorPrompt(
  video: GrantsDissectionVideoRecord,
  userQuestion: string
): { prompt: string; hasVerifiedVideoContent: boolean; honestyNotice: string } {
  const hasSubtitles = Boolean(video.authorizedSubtitleText?.trim());
  const hasNotes = Boolean(video.personalNotes.trim() || video.timestamps.length > 0);
  const hasVerifiedVideoContent = video.contentVerified && (hasSubtitles || video.timestamps.some((t) => t.verifiedByUser));

  const honestyNotice = hasVerifiedVideoContent
    ? '已附帶本人核對之影片筆記／合法字幕，回答將明確區分來源層級。'
    : '注意：目前僅具備影片標題與目錄資訊，AI 並未觀看此影片，純文字模型亦不具影像辨識能力；以下僅能依本人筆記與醫學基礎知識提供補充參考。';

  const sections: string[] = [
    `【影片來源】${video.officialTitle}${video.titleZh ? `（${video.titleZh}）` : ''}｜區域：${video.bodyRegion}`,
    hasVerifiedVideoContent
      ? '【官方影片已核對內容】' +
        [
          video.timestamps
            .filter((t) => t.verifiedByUser)
            .map((t) => `- ${t.timeLabel} ${t.labelZh}：${t.note}`)
            .join('\n'),
          hasSubtitles ? `合法字幕節錄：${video.authorizedSubtitleText!.slice(0, 1800)}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '【官方影片已核對內容】尚未取得／未核對（禁止宣稱 AI 已觀看影片或描述未核實畫面；純文字模型亦不具影像辨識能力）。',
    hasNotes
      ? `【個人筆記】\n${video.personalNotes}\n${video.timestamps.map((t) => `- ${t.timeLabel} ${t.labelZh}: ${t.note}`).join('\n')}`
      : '【個人筆記】尚無。',
    `【學生提問】${userQuestion}`,
    '請以醫學系大二程度回答，並明確分段標示：【官方影片已核對內容】、【個人筆記】、【AI 補充知識】。',
  ];

  return {
    prompt: sections.join('\n\n'),
    hasVerifiedVideoContent,
    honestyNotice,
  };
}
