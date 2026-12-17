/**
 * MedAtlas Unified Drive Inventory & Real Material Knowledge Index Engine
 *
 * 1. Single source of truth in IndexedDB (`db.driveInventories`) shared instantaneously between
 *    SyncSettingsCenter / DriveMaterialSourcePanel and CourseKnowledgeBase, with safe one-time
 *    migration from legacy localStorage keys (`v2` & `v1`).
 * 2. Real per-page PDF.js + optional local OCR knowledge index stored in IndexedDB
 *    (`db.materialKnowledgeIndices`), skipping unchanged files via modifiedTime/version/md5Checksum.
 * 3. Bilingual Chinese/English + medical synonym full-text retrieval returning real file name,
 *    version, page number, and verbatim evidence snippet (ZERO hardcoded page numbers!).
 * 4. Strict 11-state material verification model separating:
 *    OAuth authorization, Drive file presence, opened/downloaded copy, text indexing,
 *    passage matching, and verified original evidence.
 * 5. Background batch indexer with progress, pause/resume/cancel, and failed-item retry.
 */

import {activeWindowsInventory,boundary} from './windowsCatalog';
import * as pdfjsLib from 'pdfjs-dist';
import {
  db,
  type ManualUnitOverrideRecord,
  type MaterialKnowledgeIndexRecord,
  type MedAtlasDatabase,
} from '../db/medatlasDb';
import type {
  CourseUnitKnowledgeGraph,
  DriveCourseBucket,
  DriveInventoryItem,
  DriveInventoryReport,
  MaterialResourceCategory,
} from './driveMaterialLibrary';
import { fetchAuthorizedDriveMaterialContent } from './driveMaterialLibrary';
import type { AuthChannelSnapshot } from './googleAuthManager';
import type {
  AnkiCardRecord,
  AttemptRecord,
  Material,
  MaterialVersion,
  PageTextEntry,
  Question,
  SrsState,
} from '../types/models';
import { buildPdfPageTextIndex, pageNeedsLocalOcr, runLocalBrowserOcr } from './pdfTextEngine';

// Legacy localStorage keys safely migrated into IndexedDB without deleting user data
const LEGACY_INVENTORY_V2_KEY = 'medatlas_drive_material_inventory_v2';
const LEGACY_INVENTORY_V1_KEY = 'medatlas_drive_inventory_report_v1';

// ============================================================================
// 1. Unified IndexedDB Drive Inventory Store & Pub/Sub
// ============================================================================

type InventoryListener = (report: DriveInventoryReport | null) => void;
const inventoryListeners = new Set<InventoryListener>();

export function subscribeUnifiedDriveInventory(listener: InventoryListener): () => void {
  inventoryListeners.add(listener);
  return () => {
    inventoryListeners.delete(listener);
  };
}

export function notifyInventoryListeners(report: DriveInventoryReport | null): void {
  for (const fn of inventoryListeners) {
    try {
      fn(report);
    } catch {
      // ignore listener errors
    }
  }
}

export async function loadUnifiedDriveInventory(
  database: MedAtlasDatabase = db,
  storage?: Pick<Storage, 'getItem'>
): Promise<DriveInventoryReport | null> {
  if (database === db && typeof window !== 'undefined') {
    const b=boundary()
    if(!b)return null
    const row=await database.driveInventories.get('drive:'+b.scope)
    const manual=row?.migratedFrom===b.match?row:undefined
    const win=await activeWindowsInventory(manual)
    if(b.match!==boundary()?.match)return null
    if(win!==undefined)return win
    return manual?.report as DriveInventoryReport??null
  }
  const existing = await database.driveInventories.get('singleton');
  if (existing?.report) {
    return existing.report as DriveInventoryReport;
  }

  // Safe migration from legacy localStorage keys (pick newest scannedAt if both exist)
  const s = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!s) return null;

  const candidates: Array<{ key: string; report: DriveInventoryReport }> = [];
  for (const key of [LEGACY_INVENTORY_V2_KEY, LEGACY_INVENTORY_V1_KEY]) {
    try {
      const raw = s.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as DriveInventoryReport;
      if (parsed && Array.isArray(parsed.items)) {
        candidates.push({ key, report: parsed });
      }
    } catch {
      // ignore corrupt legacy JSON
    }
  }
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => (b.report.scannedAt || '').localeCompare(a.report.scannedAt || ''));
  const winner = candidates[0];
  await database.driveInventories.put({
    id: 'singleton',
    updatedAt: winner.report.scannedAt || new Date().toISOString(),
    migratedFrom: winner.key,
    report: winner.report,
  });
  return winner.report;
}

export async function saveUnifiedDriveInventory(
  report: DriveInventoryReport,
  database: MedAtlasDatabase = db
): Promise<void> {
  if(database===db && typeof window!=='undefined'){
    const b=boundary()
    if(!b||b.config.rootFolderId!==report.rootFolderId)return
    await database.transaction('rw',database.driveInventories,async()=>{
      if(boundary()?.match!==b.match)throw Error('教材範圍已變更')
      await database.driveInventories.put({id:`drive:${b.scope}`,migratedFrom:b.match,updatedAt:report.scannedAt,report})
      if(boundary()?.match!==b.match)throw Error('教材範圍已變更')
    })
    if(boundary()?.match===b.match)notifyInventoryListeners(report)
    return
  }
  await database.driveInventories.put({
    id: 'singleton',
    updatedAt: report.scannedAt || new Date().toISOString(),
    report,
  });
  // Keep lightweight mirror in v2 key only if quota permits (never blocks IndexedDB)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LEGACY_INVENTORY_V2_KEY, JSON.stringify(report));
    } catch {
      // ignore localStorage quota; IndexedDB is authoritative
    }
  }
  notifyInventoryListeners(report);
}

// ============================================================================
// 2. 11-State Material Verification Model
// ============================================================================

export type MaterialLinkStatus =
  | 'unauthorized'            // 尚未授權
  | 'authorized_pending_scan' // 已授權待掃描
  | 'material_found'          // 已找到教材
  | 'material_opened'         // 已開啟教材
  | 'text_indexed'            // 已完成文字索引
  | 'passages_found'          // 已找到相關段落
  | 'verified_evidence'       // 已核對原文及頁碼
  | 'view_only'               // 僅供檢視
  | 'inaccessible'            // 檔案無法存取
  | 'source_conflict'         // 來源有衝突
  | 'not_found';              // 尚未找到教材

export const MATERIAL_LINK_STATUS_META: Record<
  MaterialLinkStatus,
  { label: string; badgeClass: string; description: string }
> = {
  unauthorized: {
    label: '尚未授權',
    badgeClass: 'badge-warn',
    description: '尚未連結 Google Drive 教材唯讀權限，且本機尚未載入此單元真實檔案。',
  },
  authorized_pending_scan: {
    label: '已授權待掃描',
    badgeClass: 'badge-navy',
    description: '已完成 Google Drive 唯讀授權，尚未執行教材資料夾掃描建立清冊。',
  },
  material_found: {
    label: '已找到教材',
    badgeClass: 'badge-navy',
    description: '已在 Drive 清冊找到相符檔案，尚未開啟讀取內文或建立逐頁文字索引。',
  },
  material_opened: {
    label: '已開啟教材',
    badgeClass: 'badge-navy',
    description: '已開啟並保存本機版本，尚未完成全份逐頁文字索引。',
  },
  text_indexed: {
    label: '已完成文字索引',
    badgeClass: 'badge-navy',
    description: '已完成 PDF.js／OCR 逐頁文字索引，但尚未命中本單元核心關鍵詞段落。',
  },
  passages_found: {
    label: '已找到相關段落',
    badgeClass: 'badge-ok',
    description: '已從真實 PDF 文字索引命中相關段落與頁碼，待確認核心名詞齊全或手動核可。',
  },
  verified_evidence: {
    label: '已核對原文及頁碼',
    badgeClass: 'badge-ok',
    description: '已從真實教材解析出完整原文段落與精確頁碼（或經本人手動核對確認）。',
  },
  view_only: {
    label: '僅供檢視',
    badgeClass: 'badge-warn',
    description: 'Google Drive 目標檔案禁止下載（canDownload=false），僅提供官方原頁連結。',
  },
  inaccessible: {
    label: '檔案無法存取',
    badgeClass: 'badge-danger',
    description: '捷徑失效、權限受限（403/404）或文字索引解析失敗。',
  },
  source_conflict: {
    label: '來源有衝突',
    badgeClass: 'badge-warn',
    description: '找到多份不同年度或來源教材內容存在差異，需並列核對。',
  },
  not_found: {
    label: '尚未找到教材',
    badgeClass: 'badge-warn',
    description: '已掃描 Drive 清冊，但尚未在已核准目錄中找到對應教材（可能位於待確認外部捷徑中）。',
  },
};

// ============================================================================
// 3. Bilingual & Medical Synonym Full-Text Search
// ============================================================================

export const MEDICAL_SYNONYM_GROUPS: string[][] = [
  ['mhc class i', 'mhc i', 'mhc-i', 'class i mhc', 'β2-microglobulin', 'b2m', 'beta-2-microglobulin'],
  ['mhc class ii', 'mhc ii', 'mhc-ii', 'class ii mhc'],
  ['major histocompatibility complex', 'hla', '主要組織相容性複合體'],
  ['tap1/2', 'tap1', 'tap2', 'tap 1/2', 'transporter associated with antigen processing'],
  ['cd74', 'invariant chain', '不變鏈'],
  ['clip', 'class ii-associated invariant chain peptide'],
  ['hla-dm', 'hladm', 'hla dm'],
  ['antigen presentation', 'antigen processing', '抗原呈現', '抗原提呈', '抗原處理'],
  ['bcr', 'tcr', 'b cell receptor', 't cell receptor'],
  ['cross-presentation', 'cross presentation', '交叉呈現'],
  ['apc', 'antigen-presenting cell', 'dendritic cell', '專業抗原呈現細胞', '樹突細胞'],
  ['connective tissue', '結締組織', 'ecm', 'extracellular matrix', '細胞外基質'],
  ['collagen', '膠原蛋白', '膠原纖維', 'type i collagen', 'type ii collagen', 'type iii collagen', 'type iv collagen'],
  ['fibroblast', '纖維母細胞', 'mast cell', '肥大細胞', 'reticular fiber', '網狀纖維'],
  ['scurvy', '壞血病', 'vitamin c', 'prolyl hydroxylase', 'osteogenesis imperfecta', 'ehlers-danlos', 'marfan'],
  ['interossei', 'dorsal interossei', 'palmar interossei', '骨間肌', 'dab', 'pad', '手指外展'],
  ['ulnar nerve', '尺神經', 'median nerve', '正中神經', 'radial nerve', '橈神經', 'froment', 'lumbricals', '蚓狀肌'],
  ['forearm', '前臂', 'hand', '手掌', '腕隧道', 'carpal tunnel', 'guyon'],
];

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Exact boundary-aware medical term matcher:
 * 1. Prevents "MHC Class I" / "MHC I" / "MHC-I" from falsely matching "MHC Class II" / "MHC II".
 * 2. Prevents short tokens like "Ii" from matching inside unrelated words (e.g. "radii", "ASCII")
 *    or Roman numeral "II" (requires exact case-sensitive `\bIi\b` for "ii").
 * 3. Enforces ASCII word boundaries for any short (<=4 char) alphanumeric abbreviation.
 */
export function matchMedicalTermPrecisely(rawText: string, rawTerm: string): number {
  const term = rawTerm.trim();
  if (!term) return -1;
  const lowerTerm = term.toLowerCase();

  // Case A: "Ii" (Invariant chain) MUST match exact case-sensitive token `Ii` (NOT Roman numeral `II`, NOT inside words)
  if (lowerTerm === 'ii') {
    const m = rawText.match(/(?<![A-Za-z0-9])Ii(?![A-Za-z0-9])/);
    return m?.index ?? -1;
  }

  // Case B: Roman numeral "I" terms (MHC Class I / MHC I / MHC-I / Type I) must NOT match "II" / "III" / "IV"
  if (/(?:class|mhc|type)[\s-]+i$/i.test(lowerTerm) || lowerTerm === 'class i mhc') {
    const pattern = escapeRegexLiteral(lowerTerm).replace(/\\ /g, '[\\s-]+');
    const rx = new RegExp(`(?<![A-Za-z0-9])${pattern}(?![IiVv0-9A-Za-z])`, 'i');
    const m = rawText.match(rx);
    return m?.index ?? -1;
  }

  // Case C: Pure ASCII alphanumeric/hyphen/slash terms -> enforce word boundaries so short terms never substring-match unrelated words
  if (/^[a-z0-9/.\-\s]+$/i.test(lowerTerm)) {
    const pattern = escapeRegexLiteral(lowerTerm);
    const rx = new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, 'i');
    const m = rawText.match(rx);
    return m?.index ?? -1;
  }

  // Case D: CJK or mixed CJK terms -> direct case-insensitive substring match
  return rawText.toLowerCase().indexOf(lowerTerm);
}

export function expandMedicalQueryTerms(rawQuery: string): string[] {
  const fullTrimmed = rawQuery.trim();
  if (!fullTrimmed) return [];
  const fullLower = fullTrimmed.toLowerCase();

  // Preserve multi-word medical phrases BEFORE splitting on whitespace!
  const phrases: string[] = [];
  const phraseMatchers = [
    /mhc[\s-]+class[\s-]+ii(?![i\w])/gi,
    /mhc[\s-]+class[\s-]+i(?![iv\w])/gi,
    /mhc[\s-]+ii(?![i\w])/gi,
    /mhc[\s-]+i(?![iv\w])/gi,
    /type[\s-]+iv[\s-]+collagen/gi,
    /type[\s-]+iii[\s-]+collagen/gi,
    /type[\s-]+ii[\s-]+collagen/gi,
    /type[\s-]+i[\s-]+collagen/gi,
    /invariant[\s-]+chain/gi,
    /antigen[\s-]+presentation/gi,
    /connective[\s-]+tissue/gi,
    /dorsal[\s-]+interossei/gi,
    /palmar[\s-]+interossei/gi,
  ];

  let remainder = fullLower;
  for (const rx of phraseMatchers) {
    const matches = remainder.match(rx);
    if (matches) {
      for (const m of matches) {
        phrases.push(m.replace(/\s+/g, ' ').trim());
      }
      remainder = remainder.replace(rx, ' ');
    }
  }

  const baseTokens = remainder
    .split(/[\s,，、；;|()（）]+/)
    .map((t) => t.trim())
    .filter((t) => {
      if (t.length < 2) return false;
      // Avoid generic filler words from polluting search
      if (['and', 'the', 'for', 'with', 'class', 'type', 'of', 'in', 'to'].includes(t)) return false;
      return true;
    });

  const expanded = new Set<string>([...phrases, ...baseTokens]);

  for (const group of MEDICAL_SYNONYM_GROUPS) {
    const groupHit = group.some((syn) => {
      const s = syn.toLowerCase();
      if (expanded.has(s)) return true;
      // Only match multi-word phrase inside fullQuery with exact boundary check (so "MHC Class I" never triggers "MHC Class II"!)
      return matchMedicalTermPrecisely(fullTrimmed, s) !== -1;
    });
    if (groupHit) {
      for (const syn of group) {
        expanded.add(syn.toLowerCase());
      }
    }
  }

  // Special case: if user explicitly queried "Ii", add CD74 & Invariant chain synonyms as well
  if (expanded.has('ii')) {
    expanded.add('cd74');
    expanded.add('invariant chain');
    expanded.add('不變鏈');
  }

  return [...expanded];
}

export interface PassageEvidenceHit {
  fileId: string;
  materialId: string;
  fileName: string;
  folderPath: string;
  versionLabel: string;
  cohortYear?: string;
  category: string;
  pageNum: number;
  matchedTerms: string[];
  score: number;
  excerpt: string;
  sourceType: PageTextEntry['source'];
}

export function searchMaterialKnowledgeIndices(params: {
  indices: MaterialKnowledgeIndexRecord[];
  query: string;
  courseBucket?: DriveCourseBucket;
  categories?: MaterialResourceCategory[];
  maxHits?: number;
}): PassageEvidenceHit[] {
  const terms = expandMedicalQueryTerms(params.query);
  if (terms.length === 0) return [];
  const maxHits = params.maxHits ?? 20;
  const hits: PassageEvidenceHit[] = [];

  for (const idx of params.indices) {
    if (idx.status !== 'indexed') continue;
    if (params.courseBucket && idx.courseBucket !== params.courseBucket) continue;
    if (params.categories && params.categories.length > 0 && !params.categories.includes(idx.category as MaterialResourceCategory)) {
      continue;
    }

    for (const entry of Object.values(idx.pageTextIndex ?? {})) {
      if (!entry.text || entry.charCount === 0) continue;
      const matchedTerms: string[] = [];
      let score = 0;
      let firstPos = -1;

      for (const term of terms) {
        const pos = matchMedicalTermPrecisely(entry.text, term);
        if (pos !== -1) {
          matchedTerms.push(term);
          score += term.length >= 5 ? 3 : 2;
          if (firstPos === -1 || pos < firstPos) firstPos = pos;
        }
      }

      if (matchedTerms.length > 0) {
        const start = Math.max(0, firstPos - 70);
        const end = Math.min(entry.text.length, firstPos + 190);
        const excerpt = entry.text.slice(start, end).replace(/\s+/g, ' ').trim();
        hits.push({
          fileId: idx.fileId,
          materialId: idx.materialId,
          fileName: idx.name,
          folderPath: idx.folderPath,
          versionLabel: idx.version ? `v${idx.version}` : idx.modifiedTime?.slice(0, 10) ?? '目前版本',
          cohortYear: idx.cohortYear,
          category: idx.category,
          pageNum: entry.pageNum,
          matchedTerms,
          score,
          excerpt: (start > 0 ? '…' : '') + excerpt + (end < entry.text.length ? '…' : ''),
          sourceType: entry.source,
        });
      }
    }
  }

  return hits
    .sort((a, b) => b.score - a.score || b.matchedTerms.length - a.matchedTerms.length || a.pageNum - b.pageNum)
    .slice(0, maxHits);
}

// ============================================================================
// 4. Background Batch Knowledge Indexer (Pause / Resume / Cancel / Dedupe)
// ============================================================================

export interface BatchIndexingProgress {
  processedFiles: number;
  totalFiles: number;
  skippedUnchanged: number;
  indexedSuccess: number;
  failedCount: number;
  currentFileName: string;
  currentPage: number;
  totalPages: number;
  paused: boolean;
  message: string;
}

export interface BatchIndexingController {
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  isPaused: () => boolean;
  isCancelled: () => boolean;
}

export function createBatchIndexingController(): BatchIndexingController {
  let paused = false;
  let cancelled = false;
  return {
    pause: () => {
      paused = true;
    },
    resume: () => {
      paused = false;
    },
    cancel: () => {
      cancelled = true;
      paused = false;
    },
    isPaused: () => paused,
    isCancelled: () => cancelled,
  };
}

export function isKnowledgeIndexUpToDate(
  existing: MaterialKnowledgeIndexRecord | undefined,
  item: DriveInventoryItem
): boolean {
  if (!existing || existing.status !== 'indexed') return false;
  if (item.md5Checksum && existing.md5Checksum && item.md5Checksum !== existing.md5Checksum) return false;
  if (item.version && existing.version && item.version !== existing.version) return false;
  if (item.modifiedTime && existing.modifiedTime && item.modifiedTime !== existing.modifiedTime) return false;
  return existing.pageCount > 0 && Object.keys(existing.pageTextIndex).length > 0;
}

/**
 * Extract & persist per-page text index from raw PDF bytes into `db.materialKnowledgeIndices`.
 * Works both for freshly opened PDFs in ReaderWorkspace and background Drive batch indexing.
 */
export async function indexPdfBytesToKnowledgeStore(params: {
  fileId: string;
  materialId: string;
  name: string;
  folderPath: string;
  courseBucket: string;
  cohortYear?: string;
  instructorHint?: string;
  chapterHint?: string;
  category: string;
  modifiedTime?: string;
  version?: string;
  md5Checksum?: string;
  contentSha256?: string;
  pdfBytes: Uint8Array;
  enableOcrForScannedPages?: boolean;
  maxOcrPages?: number;
  onPageProgress?: (done: number, total: number) => void;
  database?: MedAtlasDatabase;
}): Promise<MaterialKnowledgeIndexRecord> {
  const database = params.database ?? db;
  const loadingTask = pdfjsLib.getDocument({ data: params.pdfBytes.slice() });
  const pdf = await loadingTask.promise;
  const { pageTextIndex } = await buildPdfPageTextIndex(pdf, params.onPageProgress);

  const ocrPageNums: number[] = [];
  if (params.enableOcrForScannedPages && typeof document !== 'undefined') {
    const maxOcr = params.maxOcrPages ?? 5;
    for (let p = 1; p <= pdf.numPages && ocrPageNums.length < maxOcr; p++) {
      if (!pageNeedsLocalOcr(pageTextIndex[p])) continue;
      try {
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
          const ocrText = await runLocalBrowserOcr(canvas);
          if (ocrText.trim().length > 0) {
            pageTextIndex[p] = {
              pageNum: p,
              text: ocrText.trim(),
              source: 'local_ocr',
              charCount: ocrText.trim().length,
              extractedAt: new Date().toISOString(),
            };
            ocrPageNums.push(p);
          }
        }
      } catch {
        // Keep pdfjs_text entry on OCR error
      }
    }
  }

  const rec: MaterialKnowledgeIndexRecord = {
    fileId: params.fileId,
    materialId: params.materialId,
    name: params.name,
    folderPath: params.folderPath,
    courseBucket: params.courseBucket,
    cohortYear: params.cohortYear,
    instructorHint: params.instructorHint,
    chapterHint: params.chapterHint,
    category: params.category,
    modifiedTime: params.modifiedTime,
    version: params.version,
    md5Checksum: params.md5Checksum,
    contentSha256: params.contentSha256,
    pageCount: pdf.numPages,
    pageTextIndex,
    ocrPageNums,
    indexedAt: new Date().toISOString(),
    status: 'indexed',
  };
  await database.materialKnowledgeIndices.put(rec);
  return rec;
}

/**
 * Background batch knowledge indexer for authorized Google Drive PDF / Google Docs / Slides items.
 * - Skips unchanged already-indexed files automatically.
 * - Respects `canDownload=false` (marks `view_only` without downloading).
 * - Supports pause, resume, cancel, and retrying failed items.
 */
export async function runBatchKnowledgeIndexing(params: {
  accessToken: string;
  items: DriveInventoryItem[];
  enableOcrForScannedPages?: boolean;
  controller?: BatchIndexingController;
  onProgress?: (progress: BatchIndexingProgress) => void;
  database?: MedAtlasDatabase;
  fetchImpl?: typeof fetch;
}): Promise<{
  indexedCount: number;
  skippedUnchanged: number;
  failedItems: DriveInventoryItem[];
  cancelled: boolean;
}> {
  const database = params.database ?? db;
  const totalFiles = params.items.length;
  let processedFiles = 0;
  let skippedUnchanged = 0;
  let indexedSuccess = 0;
  const failedItems: DriveInventoryItem[] = [];

  const emit = (currentFileName: string, currentPage = 0, totalPages = 0, msg?: string) => {
    const paused = Boolean(params.controller?.isPaused());
    params.onProgress?.({
      processedFiles,
      totalFiles,
      skippedUnchanged,
      indexedSuccess,
      failedCount: failedItems.length,
      currentFileName,
      currentPage,
      totalPages,
      paused,
      message:
        msg ??
        (paused
          ? `索引已暫停（${processedFiles}/${totalFiles}）`
          : `建立真實教材索引中（${processedFiles}/${totalFiles}）：${currentFileName}`),
    });
  };

  for (const item of params.items) {
    while (params.controller?.isPaused() && !params.controller.isCancelled()) {
      emit(item.name);
      await new Promise((r) => setTimeout(r, 250));
    }
    if (params.controller?.isCancelled()) {
      return { indexedCount: indexedSuccess, skippedUnchanged, failedItems, cancelled: true };
    }

    const existing = await database.materialKnowledgeIndices.get(item.id);
    if (isKnowledgeIndexUpToDate(existing, item)) {
      skippedUnchanged += 1;
      processedFiles += 1;
      emit(item.name, existing?.pageCount ?? 0, existing?.pageCount ?? 0, `略過未變更已索引教材：${item.name}`);
      continue;
    }

    if (item.viewOnlyRestricted || !item.canDownload) {
      await database.materialKnowledgeIndices.put({
        fileId: item.id,
        materialId: `mat_gdrive_${item.id}`,
        name: item.name,
        folderPath: item.folderPath,
        courseBucket: item.courseBucket,
        cohortYear: item.cohortYear,
        instructorHint: item.instructorHint,
        chapterHint: item.chapterHint,
        category: item.category,
        modifiedTime: item.modifiedTime,
        version: item.version,
        md5Checksum: item.md5Checksum,
        pageCount: 0,
        pageTextIndex: {},
        ocrPageNums: [],
        indexedAt: new Date().toISOString(),
        status: 'view_only',
      });
      processedFiles += 1;
      emit(item.name, 0, 0, `標記僅供檢視（不下載原檔）：${item.name}`);
      continue;
    }

    emit(item.name, 0, 0, `正在讀取並建立逐頁文字索引：${item.name}`);
    try {
      const fetched = await fetchAuthorizedDriveMaterialContent({
        accessToken: params.accessToken,
        item,
        fetchImpl: params.fetchImpl,
      });

      if (fetched.mode === 'view_only_external_link' || fetched.mode === 'external_link') {
        await database.materialKnowledgeIndices.put({
          fileId: item.id,
          materialId: `mat_gdrive_${item.id}`,
          name: item.name,
          folderPath: item.folderPath,
          courseBucket: item.courseBucket,
          cohortYear: item.cohortYear,
          instructorHint: item.instructorHint,
          chapterHint: item.chapterHint,
          category: item.category,
          modifiedTime: fetched.modifiedTime ?? item.modifiedTime,
          version: fetched.version ?? item.version,
          md5Checksum: fetched.md5Checksum ?? item.md5Checksum,
          pageCount: 0,
          pageTextIndex: {},
          ocrPageNums: [],
          indexedAt: new Date().toISOString(),
          status: 'view_only',
        });
        processedFiles += 1;
        continue;
      }

      if (fetched.bytes && fetched.mimeType === 'application/pdf') {
        await indexPdfBytesToKnowledgeStore({
          fileId: item.id,
          materialId: `mat_gdrive_${item.id}`,
          name: item.name,
          folderPath: item.folderPath,
          courseBucket: item.courseBucket,
          cohortYear: item.cohortYear,
          instructorHint: item.instructorHint,
          chapterHint: item.chapterHint,
          category: item.category,
          modifiedTime: fetched.modifiedTime ?? item.modifiedTime,
          version: fetched.version ?? item.version,
          md5Checksum: fetched.md5Checksum ?? item.md5Checksum,
          contentSha256: fetched.contentSha256,
          pdfBytes: fetched.bytes,
          enableOcrForScannedPages: params.enableOcrForScannedPages,
          onPageProgress: (done, total) => emit(item.name, done, total),
          database,
        });
        indexedSuccess += 1;
      } else if (fetched.extractedText) {
        const now = new Date().toISOString();
        await database.materialKnowledgeIndices.put({
          fileId: item.id,
          materialId: `mat_gdrive_${item.id}`,
          name: item.name,
          folderPath: item.folderPath,
          courseBucket: item.courseBucket,
          cohortYear: item.cohortYear,
          instructorHint: item.instructorHint,
          chapterHint: item.chapterHint,
          category: item.category,
          modifiedTime: fetched.modifiedTime ?? item.modifiedTime,
          version: fetched.version ?? item.version,
          contentSha256: fetched.contentSha256,
          pageCount: 1,
          pageTextIndex: {
            1: {
              pageNum: 1,
              text: fetched.extractedText,
              source: 'pdfjs_text',
              charCount: fetched.extractedText.length,
              extractedAt: now,
            },
          },
          ocrPageNums: [],
          indexedAt: now,
          status: 'indexed',
        });
        indexedSuccess += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        throw err;
      }
      failedItems.push(item);
      await database.materialKnowledgeIndices.put({
        fileId: item.id,
        materialId: `mat_gdrive_${item.id}`,
        name: item.name,
        folderPath: item.folderPath,
        courseBucket: item.courseBucket,
        cohortYear: item.cohortYear,
        instructorHint: item.instructorHint,
        chapterHint: item.chapterHint,
        category: item.category,
        modifiedTime: item.modifiedTime,
        version: item.version,
        pageCount: 0,
        pageTextIndex: {},
        ocrPageNums: [],
        indexedAt: new Date().toISOString(),
        status: 'failed',
        errorMessage: msg,
      });
    } finally {
      processedFiles += 1;
    }
  }

  emit('完成', 0, 0, `批次索引完成：成功 ${indexedSuccess} 份、略過未變更 ${skippedUnchanged} 份、失敗 ${failedItems.length} 份`);
  return { indexedCount: indexedSuccess, skippedUnchanged, failedItems, cancelled: false };
}

// ============================================================================
// 5. Dynamic Unit Knowledge Graph Resolver (ZERO Hardcoded Verification!)
// ============================================================================

export interface UnitStageSearchRule {
  stage: CourseUnitKnowledgeGraph['nodes'][number]['stage'];
  categories: MaterialResourceCategory[];
  fileNameKeywords: string[];
  /** Core content concepts to verify dynamically via real PDF.js/OCR text search (NEVER hardcoded page numbers!) */
  contentEvidenceTerms: string[];
  /** Minimum distinct concept hits required to promote from 'passages_found' to 'verified_evidence' */
  minConceptsForVerified?: number;
}

export const UNIT_DYNAMIC_SEARCH_RULES: Record<string, UnitStageSearchRule[]> = {
  unit_immuno_mhc: [
    {
      stage: 'teacher_slide',
      categories: ['teacher_slides', 'study_guide'],
      fileNameKeywords: ['mhc', 'antigen presentation', '微免免疫04', '免疫04', '抗原呈現', '免疫'],
      contentEvidenceTerms: ['tap1/2', 'tap', 'ii', 'cd74', 'clip', 'hla-dm', 'mhc class i', 'mhc class ii'],
      minConceptsForVerified: 3,
    },
    {
      stage: 'co_note',
      categories: ['co_notes'],
      fileNameKeywords: ['m120', '共筆04', 'bcr', 'tcr', '抗原呈現', 'mhc', '免疫'],
      contentEvidenceTerms: ['bcr', 'tcr', 'mhc', '抗原呈現', 'hla-dm', 'clip', 'tap'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'personal_note',
      categories: ['personal_notes', 'giraffe_notes', 'notion_review'],
      fileNameKeywords: ['免疫', 'mhc', '長頸鹿', '筆記', '抗原呈現'],
      contentEvidenceTerms: ['mhc', 'hla-dm', 'clip', 'tap', 'cd4', 'cd8'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'school_past_exam',
      categories: ['past_exams', 'exam_solutions', 'exam_appeals'],
      fileNameKeywords: ['微免', '免疫', '考古', '期中', '期末'],
      contentEvidenceTerms: ['mhc', 'hla-dm', 'clip', 'tap', '抗原呈現'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'moex_exam',
      categories: ['moex_prep'],
      fileNameKeywords: ['國考', 'moex', '醫學二', '免疫'],
      contentEvidenceTerms: ['mhc', 'tap', 'hla-dm', 'bare lymphocyte'],
      minConceptsForVerified: 2,
    },
  ],
  unit_int_connective_tissue: [
    {
      stage: 'teacher_slide',
      categories: ['teacher_slides', 'study_guide'],
      fileNameKeywords: ['組織學', '結締組織', 'connective', 'collagen', 'm123', '人導'],
      contentEvidenceTerms: ['connective tissue', '結締組織', 'collagen', 'fibroblast', 'mast cell', 'type iv'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'co_note',
      categories: ['co_notes'],
      fileNameKeywords: ['結締組織', '組織', '共筆', '人導', 'collagen'],
      contentEvidenceTerms: ['結締組織', '膠原', 'collagen', 'reticular', 'fibroblast'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'personal_note',
      categories: ['personal_notes', 'giraffe_notes', 'notion_review'],
      fileNameKeywords: ['組織', '結締', '人導', '長頸鹿', '筆記'],
      contentEvidenceTerms: ['collagen', 'type i', 'type iv', 'scurvy', '結締組織'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'school_past_exam',
      categories: ['past_exams', 'exam_solutions', 'exam_appeals'],
      fileNameKeywords: ['人導', 'int', '組織', '考古'],
      contentEvidenceTerms: ['collagen', '結締組織', 'fibroblast', 'vitamin c'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'moex_exam',
      categories: ['moex_prep'],
      fileNameKeywords: ['國考', 'moex', '醫學一', '組織'],
      contentEvidenceTerms: ['collagen', 'marfan', 'ehlers-danlos', 'osteogenesis imperfecta'],
      minConceptsForVerified: 2,
    },
  ],
  unit_mus_forearm_hand: [
    {
      stage: 'teacher_slide',
      categories: ['teacher_slides', 'study_guide'],
      fileNameKeywords: ['前臂', '手掌', '上肢', '解剖', 'forearm', 'hand', '肌骨'],
      contentEvidenceTerms: ['interossei', 'ulnar nerve', 'median nerve', 'radial nerve', 'forearm', '前臂'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'co_note',
      categories: ['co_notes'],
      fileNameKeywords: ['m120', '共筆08', '上肢', '前臂', '手掌', '解剖', '肌骨'],
      contentEvidenceTerms: ['interossei', '骨間肌', '尺神經', '正中神經', 'froment', 'lumbricals'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'personal_note',
      categories: ['personal_notes', 'giraffe_notes', 'notion_review'],
      fileNameKeywords: ['肌骨', '解剖', '上肢', '長頸鹿', '筆記'],
      contentEvidenceTerms: ['loaf', 'dab', 'pad', 'ulnar', 'median'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'school_past_exam',
      categories: ['past_exams', 'exam_solutions', 'exam_appeals'],
      fileNameKeywords: ['肌骨', 'mus', '解剖', '考古', '申覆'],
      contentEvidenceTerms: ['interossei', 'ulnar', 'froment', '骨間肌'],
      minConceptsForVerified: 2,
    },
    {
      stage: 'moex_exam',
      categories: ['moex_prep'],
      fileNameKeywords: ['國考', 'moex', '醫學一', '解剖'],
      contentEvidenceTerms: ['ulnar', 'median', 'radial', 'interossei', 'froment'],
      minConceptsForVerified: 2,
    },
  ],
};

export interface ResolvedDynamicUnitNode {
  stage: CourseUnitKnowledgeGraph['nodes'][number]['stage'];
  stageLabel: string;
  credibilityTier: CourseUnitKnowledgeGraph['nodes'][number]['credibilityTier'];
  status: MaterialLinkStatus;
  title: string;
  cohortOrYear: string;
  summary: string;
  /** Matched Drive inventory candidates (for manual override picker) */
  matchedDriveCandidates: DriveInventoryItem[];
  selectedDriveItem?: DriveInventoryItem;
  selectedMaterialId?: string;
  selectedVersionLabel?: string;
  evidenceHits: PassageEvidenceHit[];
  bestPageNum?: number;
  verifiedByManualOverride: boolean;
  isTestFixtureFallback: boolean;
  notice?: string;
  targetQuestionId?: string;
}

export interface ResolvedDynamicUnitGraph {
  unit: CourseUnitKnowledgeGraph;
  nodes: ResolvedDynamicUnitNode[];
  realMaterialCount: number;
  indexedMaterialCount: number;
  verifiedNodeCount: number;
}

function scoreDriveCandidate(item: DriveInventoryItem, rule: UnitStageSearchRule, course: DriveCourseBucket): number {
  if (!rule.categories.includes(item.category)) return 0;
  const hay = `${item.folderPath} ${item.name}`.toLowerCase();
  // Only the same course can be assigned automatically. Shared references
  // remain searchable and can be explicitly linked by the reviewer.
  if (item.courseBucket !== course || !rule.fileNameKeywords.some(kw=>hay.includes(kw.toLowerCase()))) return 0;
  let score = 45;
  for (const kw of rule.fileNameKeywords) {
    if (hay.includes(kw.toLowerCase())) {
      score += kw.length >= 4 ? 12 : 7;
    }
  }
  // Prefer PDFs and Google Docs/Slides over raw images/unknown
  if (item.formatKind === 'pdf' || item.formatKind === 'google_doc' || item.formatKind === 'google_slides') {
    score += 5;
  }
  return score;
}

export function resolveDynamicUnitGraph(params: {
  unit: CourseUnitKnowledgeGraph;
  authSnapshot: AuthChannelSnapshot;
  inventory: DriveInventoryReport | null;
  materials: Material[];
  versions: MaterialVersion[];
  knowledgeIndices: MaterialKnowledgeIndexRecord[];
  manualOverrides: ManualUnitOverrideRecord[];
  questions: Question[];
  attempts: AttemptRecord[];
  srsStates: SrsState[];
  ankiCards: AnkiCardRecord[];
  showTestFixtures?: boolean;
}): ResolvedDynamicUnitGraph {
  const { unit, authSnapshot, inventory, materials, versions, knowledgeIndices, manualOverrides } = params;
  const rules = UNIT_DYNAMIC_SEARCH_RULES[unit.unitId] ?? [];
  const ruleByStage = new Map(rules.map((r) => [r.stage, r]));
  const overrideByStage = new Map(
    manualOverrides.filter((o) => o.unitId === unit.unitId).map((o) => [o.stage, o])
  );
  const indexByFileId = new Map(knowledgeIndices.map((k) => [k.fileId, k]));
  const indexByMatId = new Map(knowledgeIndices.map((k) => [k.materialId, k]));
  const realMaterials = materials.filter((m) => !m.isTestFixture);
  const realMatByExternalId = new Map(
    realMaterials.filter((m) => m.externalItemId).map((m) => [m.externalItemId!, m])
  );
  const realMatById = new Map(realMaterials.map((m) => [m.id, m]));

  const hasAuth = authSnapshot.hasValidToken || authSnapshot.everAuthorized;
  const hasScannedInventory = Boolean(inventory && inventory.items.length > 0);

  const resolvedNodes: ResolvedDynamicUnitNode[] = unit.nodes.map((templateNode) => {
    const rule = ruleByStage.get(templateNode.stage);
    const manual = overrideByStage.get(templateNode.stage);

    // Special stage: AI variant & Active Recall SRS depend on real personal data / indexed materials
    if (templateNode.stage === 'ai_variant') {
      const courseIndexed = knowledgeIndices.filter(
        (k) => k.courseBucket === unit.course && k.status === 'indexed'
      );
      return {
        stage: templateNode.stage,
        stageLabel: templateNode.stageLabel,
        credibilityTier: templateNode.credibilityTier,
        status: courseIndexed.length > 0 ? 'text_indexed' : hasScannedInventory ? 'material_found' : hasAuth ? 'authorized_pending_scan' : 'unauthorized',
        title: courseIndexed.length > 0 ? `即時 AI 變化題（已就緒 ${courseIndexed.length} 份已索引真實教材）` : '即時 AI 變化題（待開啟真實教材頁後生成）',
        cohortOrYear: '本機 Ollama 即時生成',
        summary: templateNode.summary,
        matchedDriveCandidates: [],
        selectedMaterialId: courseIndexed[0]?.materialId,
        evidenceHits: [],
        bestPageNum: 1,
        verifiedByManualOverride: false,
        isTestFixtureFallback: false,
        notice: courseIndexed.length === 0 ? '開啟並索引任一份本單元真實 PDF 後，即可依實際頁碼即時出題。' : undefined,
      };
    }

    if (templateNode.stage === 'active_recall_srs') {
      const realAttempts = params.attempts.filter((a) => a.knowledgePointIds.includes(unit.knowledgePointId));
      const realSrs = params.srsStates.find((s) => s.knowledgePointId === unit.knowledgePointId);
      const realAnki = params.ankiCards.filter(
        (c) => c.materialId && realMatById.has(c.materialId)
      );
      const hasRealRecord = realAttempts.length > 0 || realAnki.length > 0;
      return {
        stage: templateNode.stage,
        stageLabel: templateNode.stageLabel,
        credibilityTier: templateNode.credibilityTier,
        status: hasRealRecord ? 'verified_evidence' : 'not_found',
        title: hasRealRecord
          ? `個人學習紀錄：已作答 ${realAttempts.length} 次 · Anki 卡 ${realAnki.length} 張`
          : '個人錯題與間隔複習（尚無真實作答紀錄）',
        cohortOrYear: realSrs ? `下次複習：${realSrs.dueAt.slice(0, 10)}` : '尚無排程',
        summary: hasRealRecord
          ? `FSRS 穩定度 ${realSrs?.stabilityDays ?? 0} 天，正確 ${realAttempts.filter((a) => a.isCorrect).length}/${realAttempts.length} 題。`
          : '正式模式下不以測試熟練度取代個人進度；完成一次真實作答或建立 Anki 卡片後自動開始排程。',
        matchedDriveCandidates: [],
        evidenceHits: [],
        verifiedByManualOverride: false,
        isTestFixtureFallback: false,
      };
    }

    // Standard material stages: teacher_slide, co_note, personal_note, school_past_exam, moex_exam
    const driveItems = inventory?.items ?? [];
    const scoredCandidates = rule
      ? driveItems
          .map((item) => ({ item, score: scoreDriveCandidate(item, rule, unit.course) }))
          .filter((x) => x.score >= 25)
          .sort((a, b) => b.score - a.score)
          .map((x) => x.item)
      : [];

    let selectedDriveItem: DriveInventoryItem | undefined;
    if (manual?.driveFileId) {
      selectedDriveItem = driveItems.find((i) => i.id === manual.driveFileId);
    }
    if (!selectedDriveItem && !manual) {
      selectedDriveItem = scoredCandidates[0];
    }

    // Also check real locally imported materials (non-fixture) if Drive item wasn't selected
    let selectedMaterial: Material | undefined =
      (manual?.materialId ? realMatById.get(manual.materialId) : undefined) ??
      (selectedDriveItem ? realMatByExternalId.get(selectedDriveItem.id) : undefined);

    const exam = templateNode.stage === 'school_past_exam' || templateNode.stage === 'moex_exam'
    let unknownSource = false
    if (!manual && !selectedMaterial && !selectedDriveItem) {
      const localRealForCourse = realMaterials.filter((m) => m.subject === unit.course);
      if (localRealForCourse.length > 0 && rule) {
        // Subject terms identify the topic, never the document's role.
        const eligible=localRealForCourse.filter(m=>rule.fileNameKeywords.some(kw=>m.title.toLowerCase().includes(kw.toLowerCase())))
        const role=(m: Material)=>{
          const index=indexByMatId.get(m.id)
          if(index?.category)return index.category
          const title=m.title
          if(/國考|MOEX/i.test(title))return 'moex_prep'
          if(/考古|考題|歷屆試題|past.exam/i.test(title))return 'past_exams'
          if(/共筆|co.notes/i.test(title))return 'co_notes'
          if(/筆記|長頸鹿|notion/i.test(title))return 'personal_notes'
          if(/簡報|投影片|slides?|教授/i.test(title))return 'teacher_slides'
          return undefined
        }
        selectedMaterial=eligible.find(m=>rule.categories.some(c=>c===role(m)))
        if(!selectedMaterial&&templateNode.stage==='teacher_slide'){
          selectedMaterial=eligible.find(m=>!role(m))
          unknownSource=!!selectedMaterial
        }
      }
    }

    const matVer = selectedMaterial
      ? versions.find((v) => v.versionId === selectedMaterial!.currentVersionId)
      : undefined;

    const index = selectedDriveItem ? indexByFileId.get(selectedDriveItem.id) :
      selectedMaterial ? indexByMatId.get(selectedMaterial.id) : undefined;
    // Avoid attributing pages from an earlier Drive revision to a new one.
    const staleIndex = !!selectedDriveItem && index?.status === 'indexed' &&
      (!isKnowledgeIndexUpToDate(index,selectedDriveItem) ||
       index.category !== selectedDriveItem.category || index.courseBucket !== selectedDriveItem.courseBucket);
    const kIndex = staleIndex ? undefined : index;

    // Search real text index for unit concepts (also falls back to version.pageTextIndex if opened in reader)
    let effectiveIndexRecord: MaterialKnowledgeIndexRecord | undefined = kIndex;
    if (
      !staleIndex && (!effectiveIndexRecord || effectiveIndexRecord.status !== 'indexed') &&
      matVer?.pageTextIndex &&
      Object.keys(matVer.pageTextIndex).length > 0
    ) {
      effectiveIndexRecord = {
        fileId: selectedDriveItem?.id ?? selectedMaterial!.id,
        materialId: selectedMaterial!.id,
        name: matVer.fileName || selectedMaterial!.title,
        folderPath: selectedDriveItem?.folderPath ?? '本機已匯入教材',
        courseBucket: unit.course,
        cohortYear: selectedDriveItem?.cohortYear,
        category: selectedDriveItem?.category ?? (rule?.categories[0] ?? 'teacher_slides'),
        version: String(matVer.versionNum),
        pageCount: Object.keys(matVer.pageTextIndex).length,
        pageTextIndex: matVer.pageTextIndex,
        ocrPageNums: [],
        indexedAt: matVer.parsedAt ?? matVer.discoveredAt,
        status: 'indexed',
      };
    }

    const evidenceHits =
      effectiveIndexRecord && rule
        ? searchMaterialKnowledgeIndices({
            indices: [effectiveIndexRecord],
            query: rule.contentEvidenceTerms.join(' '),
            maxHits: 8,
          })
        : [];

    // Also count distinct matched concepts across all pages of this material
    const distinctConcepts = new Set<string>();
    for (const h of evidenceHits) {
      for (const t of h.matchedTerms) distinctConcepts.add(t);
    }

    // Check real (non-fixture) questions in IndexedDB for past_exam / moex_exam stages
    const realQuestionsForUnit = params.questions.filter(
      (q) =>
        !q.isTestFixture && q.reviewStatus==='approved' && !q.parentQuestionId &&
        q.knowledgePointIds.includes(unit.knowledgePointId) &&
        ((templateNode.stage === 'school_past_exam' && q.sourceCategory === 'school_past') ||
          (templateNode.stage === 'moex_exam' && q.sourceCategory === 'moex_official'))
    );

    // Determine exact 11-state status strictly from live evidence (NEVER hardcoded!)
    let status: MaterialLinkStatus;
    let notice: string | undefined;

    if (selectedDriveItem?.shortcutResolutionStatus === 'broken_or_unauthorized' || kIndex?.status === 'failed') {
      status = 'inaccessible';
      notice = kIndex?.errorMessage ?? '檔案捷徑失效或目前帳號無權限讀取。';
    } else if (selectedDriveItem?.viewOnlyRestricted || selectedMaterial?.accessPolicy === 'view_only' || kIndex?.status === 'view_only') {
      status = 'view_only';
      notice = '此檔案於 Google Drive 設為僅供檢視（canDownload=false），無法建立文字索引，請點原頁連結檢視。';
    } else if (staleIndex) {
      status = 'material_found';
      notice = '教材版本或類別已變更，請重新建立索引並核對原頁。';
    } else if (manual?.verifiedByUser && (selectedDriveItem || selectedMaterial)) {
      status = 'verified_evidence';
    } else if (evidenceHits.length > 0) {
      const minConcepts = rule?.minConceptsForVerified ?? 2;
      status = distinctConcepts.size >= minConcepts ? 'verified_evidence' : 'passages_found';
    } else if (effectiveIndexRecord?.status === 'indexed') {
      status = 'text_indexed';
      notice = '已完成全份文字索引，但未在此檔命中本單元核心關鍵字（可手動切換正確配對檔案）。';
    } else if (selectedMaterial && matVer?.localBlob) {
      status = 'material_opened';
      notice = '已開啟本機快取檔案，點擊「建立本檔文字索引」或於閱讀器開啟即可核對頁碼。';
    } else if (selectedDriveItem) {
      status = 'material_found';
      notice = '已在 Drive 清冊找到檔案，尚未讀取內文；點擊「建立索引並核對頁碼」或「開啟閱讀」即可驗證原文。';
    } else if (realQuestionsForUnit.length > 0) {
      status = 'verified_evidence';
    } else if (!hasAuth && !hasScannedInventory) {
      status = 'unauthorized';
      notice = '尚未連結 Google Drive 教材唯讀權限，請至「同步與獨立啟用」完成授權與掃描。';
    } else if (hasAuth && !hasScannedInventory) {
      status = 'authorized_pending_scan';
      notice = '已完成 Google Drive 唯讀授權，尚未掃描教材資料夾建立清冊。';
    } else {
      status = 'not_found';
      notice =
        (inventory?.pendingExternalFolderShortcuts.length ?? 0) > 0
          ? `已在已掃描目錄中搜尋但尚未找到此類教材（目前尚有 ${inventory?.pendingExternalFolderShortcuts.length} 個待確認外部資料夾捷徑，可能包含此教材）。`
          : '已掃描目前核准的 Drive 目錄，但尚未找到符合此階段的真實教材（可手動指定檔案或上傳本機 PDF）。';
    }

    if(exam&&!realQuestionsForUnit.length&&(status==='verified_evidence'||status==='passages_found')){
      status='passages_found'
      notice='此處僅供查閱對照，尚無已核對原題。'
    }
    if(unknownSource&&evidenceHits.length)status='passages_found'
    const bestPageNum = staleIndex ? undefined : manual?.pageNum ?? evidenceHits[0]?.pageNum;
    const displayTitle =
      manual?.customTitle ??
      selectedDriveItem?.name ??
      selectedMaterial?.title ??
      (realQuestionsForUnit.length > 0 ? `已匯入 ${realQuestionsForUnit.length} 題真實考題` : templateNode.stageLabel);

    const displayCohort =
      selectedDriveItem?.cohortYear ??
      (selectedDriveItem ? selectedDriveItem.folderPath : selectedMaterial ? '本機匯入真實教材' : '待匹配真實來源');

    const summary =
      evidenceHits.length > 0
        ? `於真實教材命中 ${evidenceHits.length} 處段落（涵蓋頁碼：${[...new Set(evidenceHits.map((h) => `p.${h.pageNum}`))].slice(0, 6).join('、')}）；命中詞：${[...distinctConcepts].slice(0, 6).join(', ')}。`
        : manual?.customNote ??
          (selectedDriveItem
            ? `路徑：${selectedDriveItem.folderPath}（尚未解析內文，絕不推測頁碼）。`
            : notice ?? templateNode.summary);

    return {
      stage: templateNode.stage,
      stageLabel: unknownSource?'本機參考 · 類型待核':templateNode.stageLabel,
      credibilityTier: templateNode.credibilityTier,
      status,
      title: displayTitle,
      cohortOrYear: displayCohort,
      summary,
      matchedDriveCandidates: scoredCandidates.slice(0, 12),
      selectedDriveItem,
      selectedMaterialId: selectedMaterial?.id ?? (selectedDriveItem ? `mat_gdrive_${selectedDriveItem.id}` : undefined),
      selectedVersionLabel:
        effectiveIndexRecord?.version
          ? `v${effectiveIndexRecord.version}`
          : selectedDriveItem?.version
            ? `v${selectedDriveItem.version}`
            : selectedDriveItem?.modifiedTime?.slice(0, 10),
      evidenceHits,
      bestPageNum,
      verifiedByManualOverride: Boolean(!staleIndex && manual?.verifiedByUser && (selectedMaterial || selectedDriveItem)),
      isTestFixtureFallback: false,
      notice,
      targetQuestionId: realQuestionsForUnit[0]?.id,
    };
  });

  const realMaterialCount =
    (inventory?.items.filter((i) => i.courseBucket === unit.course).length ?? 0) +
    realMaterials.filter((m) => m.subject === unit.course && m.sourceType !== 'gdrive').length;
  const indexedMaterialCount = knowledgeIndices.filter(
    (k) => k.courseBucket === unit.course && k.status === 'indexed'
  ).length;
  const verifiedNodeCount = resolvedNodes.filter(
    (n) => n.stage==='school_past_exam'||n.stage==='moex_exam' ? !!n.targetQuestionId :
      n.status === 'verified_evidence' || n.status === 'passages_found'
  ).length;

  return {
    unit,
    nodes: resolvedNodes,
    realMaterialCount,
    indexedMaterialCount,
    verifiedNodeCount,
  };
}
