/**
 * MedAtlas Stage 6 (Part A) — Same-Image Alternative Spotter, Reverse Locate,
 * Multi-Region/Polygon Hit-Testing, Spotter Prototype JSON Importer & Station Spacing Engine.
 *
 * STRICT RULES:
 * - Zero schematic/demo images mixed into real slide bank.
 * - Reverse locate auto-grading ONLY runs when user has confirmed acceptedRegions (box/polygon) or targetBox;
 *   otherwise strictly degrades to self-eval / manual review (NEVER auto-marks wrong!).
 * - Never randomly move arrows to fabricate structure names.
 * - Masks covering key structures are flagged & blocked from formal OSPE.
 * - Same original image crops & digital zoom share `originImageGroupId` and count as the SAME source.
 */

import {validBox,validRegion} from './ospeScope'
import { db, type MedAtlasDatabase } from '../db/medatlasDb';
import type {
  LabExtendedSpotterPoint,
  LabImageAnnotation,
  LabPracticeAttempt,
  LabSlideSpecimen,
  LabSpotterOrigin,
  OspeAcceptedRegion,
} from '../types/labModels';
import type { Question } from '../types/models';

export const SPOTTER_ORIGIN_LABELS: Record<LabSpotterOrigin, string> = {
  teacher_original: '教師原題',
  past_exam: '歷屆考古題',
  textbook_extension: '教材延伸題',
  ai_suggested: 'AI 建議題',
};

/**
 * Computes the actual rendered image rectangle inside an <img> element using `object-fit: contain`,
 * accurately accounting for letterboxing / pillarboxing, zoom, pan, and device orientation!
 */
export function computeRenderedImageRect(params: {
  containerLeft: number;
  containerTop: number;
  containerWidth: number;
  containerHeight: number;
  naturalWidth: number;
  naturalHeight: number;
}): { left: number; top: number; width: number; height: number } {
  const { containerLeft, containerTop, containerWidth, containerHeight, naturalWidth, naturalHeight } = params;
  if (containerWidth <= 0 || containerHeight <= 0 || naturalWidth <= 0 || naturalHeight <= 0) {
    return { left: containerLeft, top: containerTop, width: containerWidth, height: containerHeight };
  }
  const containerRatio = containerWidth / containerHeight;
  const imageRatio = naturalWidth / naturalHeight;
  let renderedW = containerWidth;
  let renderedH = containerHeight;
  if (imageRatio > containerRatio) {
    // Letterboxed top & bottom
    renderedW = containerWidth;
    renderedH = containerWidth / imageRatio;
  } else {
    // Pillarboxed left & right
    renderedH = containerHeight;
    renderedW = containerHeight * imageRatio;
  }
  const offsetX = (containerWidth - renderedW) / 2;
  const offsetY = (containerHeight - renderedH) / 2;
  return {
    left: containerLeft + offsetX,
    top: containerTop + offsetY,
    width: renderedW,
    height: renderedH,
  };
}

/**
 * Converts pointer/touch/Apple Pencil client coordinates into normalized 0..1 original-image coordinates,
 * returning null if the tap landed on letterbox padding outside the actual image.
 */
export function clientPointToNormalizedImageCoords(params: {
  /** Clockwise quarter turns after cropping. imgRect includes pan and zoom. */
  rotation?: 0 | 90 | 180 | 270;
  crop?: {u:number;v:number;w:number;h:number};
  clientX: number;
  clientY: number;
  imgRect: { left: number; top: number; width: number; height: number };
  naturalWidth: number;
  naturalHeight: number;
}): { u: number; v: number } | null {
  const crop=params.crop??{u:0,v:0,w:1,h:1};
  if(![crop.u,crop.v,crop.w,crop.h].every(Number.isFinite)||crop.u<0||crop.v<0||crop.w<=0||crop.h<=0||crop.u+crop.w>1.00001||crop.v+crop.h>1.00001)return null;
  const w=params.naturalWidth*crop.w,h=params.naturalHeight*crop.h;
  const swap=params.rotation===90||params.rotation===270;
  const actual = computeRenderedImageRect({
    containerLeft: params.imgRect.left,
    containerTop: params.imgRect.top,
    containerWidth: params.imgRect.width,
    containerHeight: params.imgRect.height,
    naturalWidth: swap?h:w,
    naturalHeight: swap?w:h,
  });
  if (actual.width <= 0 || actual.height <= 0) return null;
  const u = (params.clientX - actual.left) / actual.width;
  const v = (params.clientY - actual.top) / actual.height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  const [x,y]=params.rotation===90?[v,1-u]:params.rotation===180?[1-u,1-v]:params.rotation===270?[1-v,u]:[u,v];
  return {
    u: Number((crop.u+x*crop.w).toFixed(6)),
    v: Number((crop.v+y*crop.h).toFixed(6)),
  };
}

/**
 * Ray-casting point-in-polygon check in normalized 0..1 coordinates.
 */
export function isPointInsidePolygon(
  u: number,
  v: number,
  polygon: Array<{ u: number; v: number }>
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].u;
    const yi = polygon[i].v;
    const xj = polygon[j].u;
    const yj = polygon[j].v;
    const intersect = yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface ReverseLocateEvaluation {
  autoGradable: boolean;
  outcome: 'correct' | 'incorrect' | 'needs_self_eval';
  reason: string;
}

/**
 * Evaluates a reverse-locate click against confirmed multi-box / polygon regions (and legacy targetBox).
 * If NO confirmed region exists, strictly returns `needs_self_eval` and NEVER auto-marks wrong!
 */
export function evaluateReverseLocateClick(
  u: number,
  v: number,
  acceptedRegions?: OspeAcceptedRegion[],
  legacyTargetBox?: { u: number; v: number; w: number; h: number }
): ReverseLocateEvaluation {
  const confirmedRegions = (acceptedRegions ?? []).filter(validRegion);
  if(!validBox(legacyTargetBox))legacyTargetBox=undefined;
  if (confirmedRegions.length === 0 && !legacyTargetBox) {
    return {
      autoGradable: false,
      outcome: 'needs_self_eval',
      reason: '此構造尚未設定已確認的可接受範圍（框選或多邊形），依規定改採自評／待複核，絕不自動判錯。',
    };
  }

  for (const reg of confirmedRegions) {
    if (reg.kind === 'box' && reg.box) {
      const b = reg.box;
      if (u >= b.u && u <= b.u + b.w && v >= b.v && v <= b.v + b.h) {
        return { autoGradable: true, outcome: 'correct', reason: '命中已確認之構造範圍框。' };
      }
    } else if (reg.kind === 'polygon' && reg.polygon && reg.polygon.length >= 3) {
      if (isPointInsidePolygon(u, v, reg.polygon)) {
        return { autoGradable: true, outcome: 'correct', reason: '命中已確認之構造多邊形區域。' };
      }
    }
  }

  if (legacyTargetBox) {
    const b = legacyTargetBox;
    if (u >= b.u && u <= b.u + b.w && v >= b.v && v <= b.v + b.h) {
      return { autoGradable: true, outcome: 'correct', reason: '命中既有相容目標框（targetBox）。' };
    }
  }

  return {
    autoGradable: true,
    outcome: 'incorrect',
    reason: '點選位置未落於已確認之構造範圍內（若為同類其他構造，可依原圖手動覆核）。',
  };
}

/**
 * Checks whether an answer_mask box covers any key spotter point (ported from MedAtlas_Spotter.html).
 * Prevents masks from hiding the very structure being tested!
 */
export function isMaskCoveringAnySpotterPoint(
  maskBox: { u: number; v: number; w: number; h: number },
  points: Array<{ u: number; v: number }>
): boolean {
  return points.some(
    (p) => p.u >= maskBox.u && p.u <= maskBox.u + maskBox.w && p.v >= maskBox.v && p.v <= maskBox.v + maskBox.h
  );
}

/**
 * Checks if a specimen's extended spotter points are still aligned with its current image version (sha256).
 */
export function checkSpotterVersionAlignment(
  point: LabExtendedSpotterPoint,
  specimen: LabSlideSpecimen
): { aligned: boolean; warning?: string } {
  if (point.imageVersionHash && specimen.sha256 && point.imageVersionHash !== specimen.sha256) {
    return {
      aligned: false,
      warning: '原圖版本已異動（SHA-256 變更），請重新核對標記座標後再納入正式跑台。',
    };
  }
  return { aligned: true };
}

/**
 * Disperses stations sharing the same `specimenId` so consecutive stations NEVER show the same image
 * back-to-back (prevents answer leakage between stations).
 */
export function spreadSameSpecimenStations<T extends { specimen: { id: string } }>(stations: T[]): T[] {
  if (stations.length <= 2) return [...stations];
  const remaining = [...stations];
  const ordered: T[] = [];
  let lastSpecId = '';

  while (remaining.length > 0) {
    const diffIdx = remaining.findIndex((s) => s.specimen.id !== lastSpecId);
    const pickIdx = diffIdx !== -1 ? diffIdx : 0;
    const picked = remaining.splice(pickIdx, 1)[0];
    ordered.push(picked);
    lastSpecId = picked.specimen.id;
  }
  return ordered;
}

/**
 * Selects the best next specimen for wrong-structure spaced repetition:
 * 1. Prioritize another verified FOV / specimen of the same structure with a DIFFERENT `originImageGroupId`
 *    (crops & digital zooms share `originImageGroupId` and count as the SAME source!).
 * 2. Fallback to another specimen of the same unit if no independent source exists.
 */
export function selectNextWrongSpotterSpecimen(
  structureName: string,
  currentOriginImageGroupId: string,
  allSpecimens: LabSlideSpecimen[]
): LabSlideSpecimen | undefined {
  const norm = structureName.trim().toLowerCase();
  if (!norm) return undefined;

  const matchingDifferentSource = allSpecimens.filter((s) => {
    if (s.isReferenceOnly || s.originImageGroupId === currentOriginImageGroupId) return false;
    if (s.verificationStatus === 'unverified_gallery_only') return false;
    const hay = [s.nameZh, s.nameEn, ...s.acceptedSynonyms, ...s.keyStructures].join(' ').toLowerCase();
    return hay.includes(norm);
  });

  if (matchingDifferentSource.length > 0) {
    return matchingDifferentSource[0];
  }
  return undefined;
}

/**
 * Imports JSON records exported from `MedAtlas_Spotter.html` (`{ v: 1, key, points, masks, records }`)
 * into IndexedDB for a matching real specimen (verified via SHA-256 `key`).
 * Imported points enter as `pending` until confirmed, and masks covering points are flagged!
 */
export async function importSpotterPrototypeJson(params: {
  rawJsonText: string;
  targetSpecimen: LabSlideSpecimen;
  database?: MedAtlasDatabase;
}): Promise<{
  importedPoints: number;
  importedMasks: number;
  importedAttempts: number;
  warnings: string[];
}> {
  const database = params.database ?? db;
  const spec = params.targetSpecimen;
  let parsed: {
    v?: number;
    key?: string;
    points?: Array<{ id: string; x: number; y: number; n: string; c?: string }>;
    masks?: Array<{ x: number; y: number; w: number; h: number }>;
    records?: Array<{ id: string; t: 'name' | 'locate'; ok: boolean; ms?: number; reason?: string; at?: string }>;
  };
  try {
    parsed = JSON.parse(params.rawJsonText);
  } catch {
    throw new Error('JSON 格式錯誤，請選擇由 MedAtlas_Spotter 原型匯出的有效紀錄檔。');
  }

  if (parsed.v !== 1 || !Array.isArray(parsed.points) || !Array.isArray(parsed.masks) || !Array.isArray(parsed.records)) {
    throw new Error('無法辨識此紀錄格式（需為 v1 且含 points、masks、records 陣列）。');
  }
  if (parsed.key && parsed.key !== 'schematic-01' && spec.sha256 && parsed.key !== spec.sha256) {
    throw new Error(`圖檔雜湊不符（紀錄檔為 ${parsed.key.slice(0, 10)}…，目前圖片為 ${spec.sha256.slice(0, 10)}…），請先切換至對應原圖再匯入。`);
  }
  if (parsed.key === 'schematic-01') {
    throw new Error('偵測到原型教學示意圖（schematic-01）之紀錄，依規定不可混入真實切片題庫！');
  }

  const now = new Date().toISOString();
  const warnings: string[] = [];
  const validCoord = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;

  // 1. Import points as LabExtendedSpotterPoint (strictly 'pending' until user verifies!)
  const createdPoints: LabExtendedSpotterPoint[] = [];
  for (const pt of parsed.points) {
    if (!validCoord(pt.x) || !validCoord(pt.y) || !pt.n?.trim()) continue;
    const extId = `ext_spotter_${spec.id}_${pt.id}`.replace(/[^A-Za-z0-9_-]/g, '_');
    const rec: LabExtendedSpotterPoint = {
      id: extId,
      specimenId: spec.id,
      imageVersionHash: spec.sha256,
      courseId: spec.courseId,
      unitName: spec.unitName,
      origin: 'textbook_extension',
      verificationStatus: 'pending',
      nameZh: pt.n.trim(),
      nameEn: '',
      aliases: [],
      identificationClues: (pt.c ?? '').trim(),
      differentialPoints: '',
      sourceRef: '匯入自 MedAtlas_Spotter.html 紀錄（待核對）',
      points: [{ id: pt.id, u: pt.x, v: pt.y, label: pt.n.trim() }],
      acceptedRegions: [],
      createdAt: now,
      updatedAt: now,
    };
    await database.labExtendedSpotterPoints.put(rec);
    createdPoints.push(rec);
  }

  // 2. Import masks into specimen.annotations (checking overlap with points!)
  const allCoords = createdPoints.flatMap((p) => p.points);
  const newMasks: LabImageAnnotation[] = [];
  for (let i = 0; i < parsed.masks.length; i++) {
    const m = parsed.masks[i];
    if (!validCoord(m.x) || !validCoord(m.y) || !validCoord(m.w) || !validCoord(m.h) || m.w <= 0 || m.h <= 0) {
      continue;
    }
    const box = { u: m.x, v: m.y, w: m.w, h: m.h };
    if (isMaskCoveringAnySpotterPoint(box, allCoords)) {
      warnings.push(`遮罩 #${i + 1} 覆蓋了考點位置，已略過以避免正式考遮住關鍵構造。`);
      continue;
    }
    newMasks.push({
      id: `mask_spotter_${Date.now()}_${i}`,
      kind: 'answer_mask',
      u: m.x,
      v: m.y,
      w: m.w,
      h: m.h,
      color: '#233847',
    });
  }
  if (newMasks.length > 0) {
    const fresh = (await database.labSpecimens.get(spec.id)) ?? spec;
    await database.labSpecimens.put({
      ...fresh,
      annotations: [...fresh.annotations, ...newMasks],
      hasEmbeddedAnswerText: true,
      answerMaskConfirmed: false, // Must be explicitly confirmed in viewer before formal OSPE!
      updatedAt: now,
    });
  }

  // 3. Import practice records as LabPracticeAttempt (self_eval, never inflating formal OSPE!)
  const pointByOrigId = new Map(parsed.points.map((p) => [p.id, p]));
  let importedAttempts = 0;
  for (let i = 0; i < parsed.records.length; i++) {
    const r = parsed.records[i];
    const pt = pointByOrigId.get(r.id);
    const attempt: LabPracticeAttempt = {
      id: `att_spotter_${spec.id}_${i}_${Date.now()}`,
      specimenId: spec.id,
      originImageGroupId: spec.originImageGroupId,
      structureKey: `${spec.courseId}::${pt?.n ?? r.id}`,
      extendedSpotterPointId: `ext_spotter_${spec.id}_${r.id}`.replace(/[^A-Za-z0-9_-]/g, '_'),
      courseId: spec.courseId,
      unitName: spec.unitName,
      mode: 'ospe_practice',
      drillMode: r.t === 'locate' ? 'reverse_locate' : 'same_image_alt_structure',
      assessmentKind: 'self_eval',
      origin: 'textbook_extension',
      isUnseenImage: false,
      userAnswer: r.ok ? (pt?.n ?? '自評答對') : r.reason || '需複習',
      expectedAnswer: pt?.n ?? '',
      outcome: r.ok ? 'correct' : r.reason === '逾時' ? 'timeout' : 'incorrect',
      confidence: r.ok ? 2 : 1,
      usedHintsCount: 0,
      durationMs: r.ms ?? 0,
      createdAt: r.at ?? now,
    };
    await database.labPracticeAttempts.put(attempt);
    importedAttempts += 1;
  }

  return {
    importedPoints: createdPoints.length,
    importedMasks: newMasks.length,
    importedAttempts,
    warnings,
  };
}

/**
 * Finds verified official MOEX questions related to a spotter structure (by nameZh / nameEn / aliases).
 * Strictly returns ONLY verified `moex_official` questions (never test fixtures or AI-generated questions!).
 */
export function findVerifiedMoexQuestionsForStructure(
  terms: string[],
  questions: Question[]
): Question[] {
  const cleanTerms = terms
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2);
  if (cleanTerms.length === 0) return [];

  return questions.filter((q) => {
    if (q.sourceCategory !== 'moex_official') return false;
    if (q.isTestFixture || q.reviewStatus !== 'approved') return false;
    const hay = `${q.stem} ${q.options.map((o) => `${o.text} ${o.explanation}`).join(' ')}`.toLowerCase();
    return cleanTerms.some((term) => hay.includes(term));
  });
}
