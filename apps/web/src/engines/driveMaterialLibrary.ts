/**
 * MedAtlas P0 Independent Google Drive Material Library Engine (`drive.readonly`)
 *
 * STRICT ISOLATION FROM `drive.appdata`:
 * - Uses its OWN Google Identity Services OAuth Token Client with `include_granted_scopes: false`.
 * - Requests ONLY `https://www.googleapis.com/auth/drive.readonly` (or optional `drive.file` / `drive.metadata.readonly`).
 * - NEVER touches `assertOnlyAppDataScope()` in `googleDriveSync.ts`.
 * - Access token is kept IN MEMORY ONLY — NEVER written to localStorage, IndexedDB, GitHub, or build bundles.
 * - Private folder URL/ID is stored ONLY in browser local private settings — NEVER hardcoded in Git.
 *
 * Google Drive API v3 Full Compliance:
 * - Recursive `files.list` with `'<folderId>' in parents and trashed = false`
 * - `nextPageToken`, `supportsAllDrives=true`, `includeItemsFromAllDrives=true`
 * - Shortcut resolution: `shortcutDetails.targetId`, `targetMimeType`, `targetResourceKey`
 * - `X-Goog-Drive-Resource-Keys` header propagation
 * - HTTP 401 (reauth), 403 (forbidden), 404 (missing), 429 (exponential backoff retry)
 * - Duplicate shortcut deduplication, circular shortcut protection, external folder shortcut whitelist
 * - Strictly scoped to user-selected root folder (NEVER scans entire personal Google Drive!)
 * - Inventory-first (0 bulk downloads); on-demand PDF / Google Docs / Google Slides fetch ONLY after
 *   verifying target `capabilities.canDownload === true`
 * - Update detection via `fileId`, `modifiedTime`, `version`, `md5Checksum`, and content SHA-256
 */

import type { EpistemicCredibilityTier } from './aiTutorEngine';
import type { MaterialClassification, SubjectCode } from '../types/models';
import { computeBytesSha256 } from './materialBlobSync';

export const DRIVE_MATERIAL_SCOPE_READONLY = 'https://www.googleapis.com/auth/drive.readonly';
export const DRIVE_MATERIAL_SCOPE_FILE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_MATERIAL_SCOPE_METADATA_RO = 'https://www.googleapis.com/auth/drive.metadata.readonly';

import {catalogue,m125Code} from './m125'
type Expanded='BCAR'|'BGAS'|'BNEU'|'BNEP'|'BREP'|'BEND'|'ANAT_LAB'
export type DriveCourseBucket = Expanded | SubjectCode | 'INF' | 'PUL' | 'YEAR3' | 'MOEX_GENERAL' | 'SCHEDULE_INFO' | 'UNCLASSIFIED';

export type MaterialResourceCategory =
  | 'teacher_slides'       // 教師上課簡報
  | 'co_notes'             // 歷屆共筆
  | 'personal_notes'       // 學長姊個人筆記
  | 'giraffe_notes'        // 長頸鹿筆記
  | 'syllabus_grading'     // 課程須知
  | 'notion_review'        // 修課心得
  | 'study_guide'          // 學習指引
  | 'schedule_exam_dates'  // 歷年課表
  | 'past_exams'           // 考古題
  | 'exam_solutions'       // 詳解
  | 'exam_appeals'         // 申覆
  | 'moex_prep'            // 國考題
  | 'lab_materials'        // 實驗課
  | 'digital_slides';      // 數位玻片

export const MATERIAL_CATEGORY_LABELS: Record<MaterialResourceCategory, string> = {
  teacher_slides: '教師上課簡報',
  co_notes: '歷屆共筆',
  personal_notes: '學長姊個人筆記',
  giraffe_notes: '長頸鹿筆記',
  syllabus_grading: '課程須知',
  notion_review: '修課心得',
  study_guide: '學習指引',
  schedule_exam_dates: '歷年課表',
  past_exams: '考古題',
  exam_solutions: '詳解',
  exam_appeals: '申覆',
  moex_prep: '國考題',
  lab_materials: '實驗課',
  digital_slides: '數位玻片',
};

export const CREDIBILITY_TIER_META: Record<
  EpistemicCredibilityTier,
  { label: string; description: string; badgeClass: string }
> = {
  A: {
    label: 'A｜本學期正式教師公告與教材',
    description: '最高優先：以本學期官方 ee-class／教師公告與簡報為準',
    badgeClass: 'badge-ok',
  },
  B: {
    label: 'B｜官方考試規則及更正答案',
    description: '正式計分、申覆更正與考選部官方答案標準',
    badgeClass: 'badge-ok',
  },
  C: {
    label: 'C｜歷年教師簡報與正式課程指引',
    description: '歷屆教師教材，不可直接視為本學期考試範圍（須核對本學期公告）',
    badgeClass: 'badge-navy',
  },
  D: {
    label: 'D｜歷屆共筆',
    description: '學長姊整理之課堂逐字與重點，須對照教師原文並標註年份版本',
    badgeClass: 'badge-navy',
  },
  E: {
    label: 'E｜學長姊個人筆記與修課心得',
    description: '個人經驗分享（如長頸鹿筆記／Notion 心得），絕不可當成官方規定',
    badgeClass: 'badge-warn',
  },
  F: {
    label: 'F｜AI 生成內容',
    description: '由本機／授權 AI 依教材輔助整理，須回查原始頁碼或題號核實',
    badgeClass: 'badge-warn',
  },
};

export type DriveFileFormatKind =
  | 'pdf'
  | 'google_doc'
  | 'google_slides'
  | 'ppt'
  | 'doc'
  | 'image'
  | 'external_link'
  | 'other';

export interface DriveInventoryItem {
  /** Resolved target fileId (or shortcut id if target cannot be resolved) */
  id: string;
  name: string;
  originalSourceName: string;
  mimeType: string;
  formatKind: DriveFileFormatKind;
  /** Rich auto-classification metadata */
  gradeTerm?: string;         // e.g. 大二下, 大三上
  cohortYear?: string;        // e.g. M120, M123, M124
  courseBucket: DriveCourseBucket;
  discipline?: string;        // e.g. 免疫, 組織學, 解剖學, 微生物
  instructorHint?: string;
  chapterHint?: string;       // e.g. 共筆08, Ch.3
  category: MaterialResourceCategory;
  credibilityTier: EpistemicCredibilityTier;
  /** Google Drive read auth != External AI auth; restricted materials default to campus_restricted */
  classification: MaterialClassification;
  folderPath: string;
  /** All folder paths referencing this same target file (duplicate shortcut tracking) */
  duplicatePaths?: string[];
  sizeBytes?: number;
  modifiedTime?: string;
  version?: string;
  md5Checksum?: string;
  contentSha256?: string;
  resourceKey?: string;
  webViewLink?: string;
  canDownload: boolean;
  viewOnlyRestricted: boolean;
  /** Shortcut audit trail */
  isShortcut: boolean;
  shortcutId?: string;
  resolvedTargetId?: string;
  resolvedTargetMimeType?: string;
  resolvedTargetResourceKey?: string;
  shortcutResolutionStatus: 'not_shortcut' | 'resolved' | 'broken_or_unauthorized' | 'cycle_blocked' | 'duplicate_merged';
  /** Revision / lifecycle status across rescans */
  indexStatus?: 'active' | 'updated' | 'missing_or_revoked';
  contentVerified: boolean;
  linkedKnowledgePointIds: string[];
  verifiedLocationRef?: string;
  sourceOrigin: 'google_drive_api' | 'local_folder_scan';
}

export interface PendingExternalFolderShortcut {
  shortcutId: string;
  shortcutName: string;
  folderPath: string;
  targetFolderId: string;
  targetFolderName: string;
  targetResourceKey?: string;
  targetWebViewLink: string;
  courseBucket: DriveCourseBucket;
  sourceFolderGroup: string;
  membershipStatus: 'outside_root' | 'unknown';
  /** Multiple shortcuts pointing to the same targetFolderId are deduplicated into one confirmation row */
  duplicateShortcutIds?: string[];
  duplicateSourcePaths?: string[];
  /** True when the same shortcutId previously pointed to a different targetFolderId */
  targetChangedFromPrevious?: boolean;
  previousTargetFolderId?: string;
}

export interface DriveScanQueueEntry {
  folderId: string;
  pathLabel: string;
  depth: number;
  resourceKey?: string;
}

export interface FailedScanFolder {
  folderId: string;
  pathLabel: string;
  depth: number;
  resourceKey?: string;
  statusCode?: number;
  reason: string;
}

export interface DriveScanProgress {
  currentPath: string;
  processedFolders: number;
  remainingFolders: number;
  indexedItems: number;
  failedFolderCount: number;
  paused: boolean;
  message: string;
}

export interface DriveScanController {
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  isPaused: () => boolean;
  isCancelled: () => boolean;
  signal: AbortSignal;
}

export function createDriveScanController(): DriveScanController {
  const abortController = new AbortController();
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
      abortController.abort();
    },
    isPaused: () => paused,
    isCancelled: () => cancelled,
    signal: abortController.signal,
  };
}

export interface DriveFolderPreviewItem {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  isShortcut: boolean;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface DriveFolderPreviewResult {
  folderId: string;
  items: DriveFolderPreviewItem[];
  hasMore: boolean;
  error?: string;
  authExpired?: boolean;
}

export interface DriveAccountIdentity {
  accountKey: string;
  displayName?: string;
}

export interface DriveInventoryReport {
  scannedAt: string;
  rootFolderId?: string;
  rootFolderLabel: string;
  authMode: 'drive_readonly' | 'drive_file_picker' | 'drive_metadata_readonly' | 'local_folder_scan';
  totalItems: number;
  shortcutCount: number;
  resolvedShortcutCount: number;
  duplicateShortcutCount: number;
  brokenShortcutCount: number;
  viewOnlyCount: number;
  downloadedCount: number; // Always 0 during inventory-first scan!
  updatedCount?: number;
  missingOrDeadCount?: number;
  byCourse: Record<Exclude<DriveCourseBucket,Expanded>,number>&Partial<Record<Expanded,number>>;
  byCategory: Record<MaterialResourceCategory, number>;
  items: DriveInventoryItem[];
  pendingExternalFolderShortcuts: PendingExternalFolderShortcut[];
  gapsAndWarnings: string[];
  /** Folder IDs already scanned in this root scope (enables incremental scan & cache reuse) */
  scannedFolderIds?: string[];
  /** Known folder IDs confirmed to belong inside rootFolderId */
  knownInternalFolderIds?: string[];
  /** Failed folders with reason so user can retry ONLY failed folders */
  failedFolders?: FailedScanFolder[];
  /** Non-empty when scan was paused/cancelled/interrupted, allowing seamless resume */
  resumeQueue?: DriveScanQueueEntry[];
  /** True if scan stopped early due to pause/cancel/error */
  isPartial?: boolean;
  /** True when scan hit maxFiles safety cap — NEVER display truncated inventory as complete! */
  isTruncatedByLimit?: boolean;
  maxFilesLimit?: number;
  truncatedWarning?: string;
  /** Latest shortcutId -> targetFolderId mapping for change detection */
  observedShortcutTargets?: Record<string, string>;
}

export interface DriveFolderVerifyResult {
  accessible: boolean;
  folderId: string;
  name?: string;
  mimeType?: string;
  resourceKey?: string;
  authExpired?: boolean;
  error?: string;
}

export interface FetchedDriveMaterialResult {
  mode: 'pptx_bytes' | 'docx_bytes' | 'pdf_bytes' | 'google_doc_pdf_and_text' | 'image_bytes' | 'view_only_external_link' | 'external_link';
  fileId: string;
  fileName: string;
  mimeType: string;
  canDownload: boolean;
  bytes?: Uint8Array;
  extractedText?: string;
  contentSha256?: string;
  webViewLink?: string;
  version?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  notice: string;
}

export interface SourceConflictRecord {
  id: string;
  topic: string;
  course: DriveCourseBucket;
  leftSource: {
    tier: EpistemicCredibilityTier;
    year: string;
    version: string;
    label: string;
    claim: string;
  };
  rightSource: {
    tier: EpistemicCredibilityTier;
    year: string;
    version: string;
    label: string;
    claim: string;
  };
  pendingVerificationNote: string;
}

export interface CourseUnitLinkNode {
  stage:
    | 'teacher_slide'
    | 'co_note'
    | 'personal_note'
    | 'school_past_exam'
    | 'moex_exam'
    | 'ai_variant'
    | 'active_recall_srs';
  stageLabel: string;
  title: string;
  cohortOrYear: string;
  credibilityTier: EpistemicCredibilityTier;
  verifiedLocation: string;
  contentVerified: boolean;
  summary: string;
  targetMaterialId?: string;
  targetPageNum?: number;
  targetQuestionId?: string;
  missingFromDriveNotice?: string;
}

export interface CourseUnitKnowledgeGraph {
  unitId: string;
  course: SubjectCode;
  knowledgePointId: string;
  unitTitleZh: string;
  unitTitleEn: string;
  coreQuestion: string;
  nodes: CourseUnitLinkNode[];
  conflicts: SourceConflictRecord[];
  activeRecallPrompt: string;
  activeRecallKeyPoints: string[];
}

export interface CourseHomepageProfile {
  courseCode: DriveCourseBucket;
  titleZh: string;
  titleEn: string;
  semesterTag: string;
  isStage1Priority: boolean;
  introduction: string;
  currentTermInstructorAndSchedule: {
    status: 'pending_official_term_input';
    notice: string;
    historicalReferenceNote: string;
  };
  examScope: {
    currentTermStatus: 'pending_official_announcement';
    notice: string;
    historicalTopics: string[];
  };
  gradingPolicy: {
    currentTermStatus: 'pending_official_syllabus';
    notice: string;
    historicalReference: string;
  };
  seniorReflections: Array<{
    tier: 'E';
    cohort: string;
    source: string;
    summary: string;
    disclaimer: string;
  }>;
  recommendedStudyMethods: string[];
  labAndSpotterGuide: string[];
  featuredUnitIds: string[];
}

// ============================================================================
// In-Memory-Only OAuth Token Store (NEVER persisted to localStorage / IndexedDB / Git)
// ============================================================================
interface InMemoryMaterialToken {
  accessToken: string;
  grantedScope: string;
  expiresAtMs: number;
}

let inMemoryMaterialToken: InMemoryMaterialToken | null = null;

export function getInMemoryMaterialReadToken(): InMemoryMaterialToken | null {
  if (!inMemoryMaterialToken) return null;
  if (Date.now() >= inMemoryMaterialToken.expiresAtMs - 15_000) {
    inMemoryMaterialToken = null;
    return null;
  }
  return inMemoryMaterialToken;
}

export function clearInMemoryMaterialReadToken(): void {
  inMemoryMaterialToken = null;
}

/**
 * Validate actual granted OAuth scope returned by Google GIS for Material Reader.
 * Ensures the required read-only scope was genuinely granted and does NOT silently accept write scopes.
 */
export function validateMaterialReadGrantedScope(
  grantedScopeRaw: string | undefined,
  expectedScope: string
): { valid: boolean; grantedScopes: string[]; reason?: string } {
  const grantedScopes = (grantedScopeRaw ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!grantedScopes.includes(expectedScope)) {
    return {
      valid: false,
      grantedScopes,
      reason: `Google 實際授權的 scope 未包含 ${expectedScope}（實際回傳：${grantedScopes.join(', ') || '空白'}）。`,
    };
  }
  const forbiddenWriteScopes = [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/drive.scripts',
  ];
  const hitForbidden = grantedScopes.find((s) => forbiddenWriteScopes.includes(s));
  if (hitForbidden) {
    return {
      valid: false,
      grantedScopes,
      reason: `安全攔截：偵測到非預期之寫入權限（${hitForbidden}），教材模組僅允許唯讀存取。`,
    };
  }
  return { valid: true, grantedScopes };
}

/**
 * Independent GIS OAuth Token Client strictly for Google Drive Material Library reading.
 * Sets `include_granted_scopes: false` so it NEVER mixes with `drive.appdata` private sync!
 */
export async function requestDriveMaterialReadToken(
  clientId: string,
  scope:
    | typeof DRIVE_MATERIAL_SCOPE_READONLY
    | typeof DRIVE_MATERIAL_SCOPE_FILE
    | typeof DRIVE_MATERIAL_SCOPE_METADATA_RO = DRIVE_MATERIAL_SCOPE_READONLY,
  promptMode: '' | 'consent' = ''
): Promise<InMemoryMaterialToken> {
  if (!clientId) throw new Error('尚未設定 VITE_GOOGLE_CLIENT_ID。');
  const g = (window as unknown as {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            include_granted_scopes?: boolean;
            callback: (resp: {
              access_token?: string;
              scope?: string;
              expires_in?: number;
              error?: string;
            }) => void;
          }) => { requestAccessToken: (opts?: { prompt?: '' | 'consent' }) => void };
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }).google;

  if (!g?.accounts?.oauth2) {
    throw new Error('Google Identity Services (GIS) 尚未載入，請確認網路連線後重試。');
  }

  return new Promise((resolve, reject) => {
    const client = g.accounts!.oauth2!.initTokenClient({
      client_id: clientId,
      scope,
      include_granted_scopes: false, // STRICTLY isolated from drive.appdata!
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(`Google Drive 教材唯讀授權未完成：${resp.error ?? '使用者取消'}`));
          return;
        }
        const check = validateMaterialReadGrantedScope(resp.scope, scope);
        if (!check.valid) {
          g.accounts?.oauth2?.revoke?.(resp.access_token);
          reject(new Error(check.reason ?? '授權範圍不符'));
          return;
        }
        const tokenObj: InMemoryMaterialToken = {
          accessToken: resp.access_token,
          grantedScope: check.grantedScopes.join(' '),
          expiresAtMs: Date.now() + (resp.expires_in ?? 3500) * 1000,
        };
        inMemoryMaterialToken = tokenObj;
        resolve(tokenObj);
      },
    });
    client.requestAccessToken({ prompt: promptMode });
  });
}

export async function revokeDriveMaterialReadToken(): Promise<void> {
  const current = inMemoryMaterialToken;
  inMemoryMaterialToken = null;
  if (!current) return;
  const g = (window as unknown as {
    google?: { accounts?: { oauth2?: { revoke?: (token: string, done?: () => void) => void } } };
  }).google;
  await new Promise<void>((resolve) => {
    if (g?.accounts?.oauth2?.revoke) {
      g.accounts.oauth2.revoke(current.accessToken, () => resolve());
    } else {
      resolve();
    }
  });
}

// ============================================================================
// Parsing, Resource Keys, & 14-Category Automatic Classification
// ============================================================================

export function parseGoogleDriveFolderRef(input: string): { folderId: string; resourceKey?: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const rkMatch = trimmed.match(/[?&]resourcekey=([a-zA-Z0-9_-]+)/i);
  const resourceKey = rkMatch?.[1];
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return { folderId: folderMatch[1], resourceKey };
  const idParam = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParam) return { folderId: idParam[1], resourceKey };
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return { folderId: trimmed, resourceKey };
  return null;
}

export function parseGoogleDriveFolderId(input: string): string | null {
  return parseGoogleDriveFolderRef(input)?.folderId ?? null;
}

export function buildResourceKeysHeader(keys: Record<string, string>): string | undefined {
  const entries = Object.entries(keys).filter(([id, rk]) => Boolean(id && rk));
  if (entries.length === 0) return undefined;
  return entries.map(([id, rk]) => `${id}/${rk}`).join(',');
}

export function detectFileFormatKind(mimeType: string, name: string): DriveFileFormatKind {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = name.toLowerCase();
  if (lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) return 'pdf';
  if (lowerMime === 'application/vnd.google-apps.document') return 'google_doc';
  if (lowerMime === 'application/vnd.google-apps.presentation') return 'google_slides';
  if (lowerMime.includes('presentation') || /\.(ppt|pptx|key)$/.test(lowerName)) return 'ppt';
  if (lowerMime.includes('wordprocessing') || lowerMime.includes('msword') || /\.(doc|docx)$/.test(lowerName)) return 'doc';
  if (lowerMime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|tif|tiff)$/.test(lowerName)) return 'image';
  if (/notion|youtube|youtu\.be|vimeo|\.url$|\.webloc$/i.test(lowerName)) return 'external_link';
  return 'other';
}

export function detectGradeTerm(folderPath: string, name: string): string | undefined {
  const hay = `${folderPath} ${name}`;
  const m = hay.match(/(大一上|大一下|大二上|大二下|大三上|大三下|大四上|大四下|二下|二上|三上|三下)/);
  if (!m) return undefined;
  if (m[1] === '二下') return '大二下';
  if (m[1] === '二上') return '大二上';
  if (m[1] === '三上') return '大三上';
  if (m[1] === '三下') return '大三下';
  return m[1];
}

export function detectCourseBucket(folderPath: string, name: string): DriveCourseBucket {
  const hay = `${folderPath} ${name}`.toLowerCase();
  const code=m125Code('',folderPath+' '+name)
  if(code)return ({MICRO:'IMMUNO_MICRO',BINT:'INT',BMUS:'MUS',BINF:'INF',BPUL:'PUL'}[code]||code) as DriveCourseBucket
  if (/微免|微生物|免疫|immuno|micro|mhc|bcr|tcr|抗原呈現|細菌|病毒/.test(hay)) return 'IMMUNO_MICRO';
  if (/\bmus\b|肌骨|肌肉骨骼|上肢|下肢|前臂|手掌|臂神經叢|大體解剖|解剖/.test(hay)) return 'MUS';
  if (/\bint\b|人導|人體導論|基礎醫學整合|整合|組織學|胚胎|結締組織|histology|embryology|皮膚|上皮/.test(hay)) return 'INT';
  if (/\binf\b|感染|infectious/.test(hay)) return 'INF';
  if (/\bpul\b|呼吸|肺|pulmonary/.test(hay)) return 'PUL';
  if (/大三|藥理|病理|病生|neuro|cvs|gi|renal|endo/.test(hay)) return 'YEAR3';
  if (/課表|課程說明|課程須知|行事曆|修課指南/.test(hay)) return 'SCHEDULE_INFO';
  if (/國考|醫師一階|moex|考選部|first aid/.test(hay)) return 'MOEX_GENERAL';
  return 'UNCLASSIFIED';
}

export function detectDiscipline(folderPath: string, name: string): string | undefined {
  const hay = `${folderPath} ${name}`;
  const map: Array<[RegExp, string]> = [
    [/免疫|immuno|mhc/i, '免疫學'],
    [/微生物|細菌|病毒|黴菌|micro/i, '微生物學'],
    [/組織學|histology|結締組織/i, '組織學'],
    [/胚胎|embryology/i, '胚胎學'],
    [/解剖|anatomy|大體/i, '解剖學'],
    [/生理|physiology/i, '生理學'],
    [/生化|biochem/i, '生物化學'],
    [/病理|pathology/i, '病理學'],
    [/藥理|pharm/i, '藥理學'],
  ];
  for (const [rx, label] of map) {
    if (rx.test(hay)) return label;
  }
  return undefined;
}

export function detectChapterHint(name: string): string | undefined {
  const m = name.match(/(共筆\s*\d+|第\s*\d+\s*[章節週回]|Ch\.?\s*\d+|Lec\.?\s*\d+|W\d{1,2}|#\d+)/i);
  return m ? m[1] : undefined;
}

export function detectMaterialCategoryAndCredibility(
  folderPath: string,
  name: string
): {
  category: MaterialResourceCategory;
  credibilityTier: EpistemicCredibilityTier;
  classification: MaterialClassification;
} {
  // Strip root collection label "考古共筆彙整" so its name doesn't misclassify every child file as past_exams/co_notes!
  const cleanedPath = folderPath.replace(/考古共筆彙整/g, '');
  const hay = `${cleanedPath} ${name}`.toLowerCase();
  const lowerName = name.toLowerCase();

  if (/長頸鹿|giraffe/.test(hay)) {
    return { category: 'giraffe_notes', credibilityTier: 'E', classification: 'campus_restricted' };
  }
  if (/數位玻片|玻片|virtual\s*slide|histology\s*slide/.test(hay)) {
    return { category: 'digital_slides', credibilityTier: 'C', classification: 'campus_restricted' };
  }
  if (/申覆|更正答案|釋疑|appeal/.test(hay)) {
    return { category: 'exam_appeals', credibilityTier: 'B', classification: 'campus_restricted' };
  }
  if (/詳解|解答|解析|solution/.test(hay)) {
    return { category: 'exam_solutions', credibilityTier: 'D', classification: 'campus_restricted' };
  }
  if (/國考|moex|考選部|醫師一階/.test(hay)) {
    return { category: 'moex_prep', credibilityTier: 'B', classification: 'open_licensed' };
  }
  if (/學習指引|study\s*guide|指引/.test(hay)) {
    return { category: 'study_guide', credibilityTier: 'C', classification: 'campus_restricted' };
  }
  if (/課程須知|課程說明|評分|計分|syllabus|grading/.test(hay)) {
    return { category: 'syllabus_grading', credibilityTier: 'B', classification: 'campus_restricted' };
  }
  if (/notion|修課心得|心得/.test(hay)) {
    return { category: 'notion_review', credibilityTier: 'E', classification: 'campus_restricted' };
  }
  if (/共筆|co-?note/.test(lowerName) || /共筆|co-?note/.test(cleanedPath.toLowerCase())) {
    return { category: 'co_notes', credibilityTier: 'D', classification: 'campus_restricted' };
  }
  if (/簡報|講義|slide|ppt|上課/.test(lowerName) || /簡報|講義|slide|上課/.test(cleanedPath.toLowerCase())) {
    return { category: 'teacher_slides', credibilityTier: 'C', classification: 'campus_restricted' };
  }
  if (/考古|期中|期末|小考|exam|past/.test(hay)) {
    return { category: 'past_exams', credibilityTier: 'D', classification: 'campus_restricted' };
  }
  if (/實驗|跑台|lab|spotter|dissection/.test(hay)) {
    return { category: 'lab_materials', credibilityTier: 'C', classification: 'campus_restricted' };
  }
  if (/課表|考程|時程|schedule/.test(hay)) {
    return { category: 'schedule_exam_dates', credibilityTier: 'C', classification: 'campus_restricted' };
  }
  if (/筆記|note|summary/.test(hay)) {
    return { category: 'personal_notes', credibilityTier: 'E', classification: 'campus_restricted' };
  }
  return { category: 'teacher_slides', credibilityTier: 'C', classification: 'campus_restricted' };
}

export function extractCohortYear(folderPath: string, name: string): string | undefined {
  const hay = `${folderPath} ${name}`;
  const m = hay.match(/\b(M1\d{2}|11[0-9]-[12]|202[0-9])\b/i);
  return m ? m[1].toUpperCase() : undefined;
}

// ============================================================================
// Google Drive API v3 Resilient Fetcher (401/403/404/429 + X-Goog-Drive-Resource-Keys)
// ============================================================================

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function driveApiFetchWithRetry(
  url: string,
  accessToken: string,
  options?: {
    resourceKeys?: Record<string, string>;
    fetchImpl?: typeof fetch;
    maxRetries?: number;
    baseDelayMs?: number;
    signal?: AbortSignal;
  }
): Promise<Response> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const maxRetries = options?.maxRetries ?? 4;
  const baseDelayMs = options?.baseDelayMs ?? 300;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (options?.resourceKeys) {
    const rkHeader = buildResourceKeysHeader(options.resourceKeys);
    if (rkHeader) headers['X-Goog-Drive-Resource-Keys'] = rkHeader;
  }

  let attempt = 0;
  while (true) {
    if (options?.signal?.aborted) {
      throw new DOMException('Scan aborted', 'AbortError');
    }
    const res = await fetchFn(url, { method: 'GET', headers, signal: options?.signal });
    if (res.status === 429 && attempt < maxRetries) {
      const retryAfterSec = Number(res.headers.get('Retry-After') ?? '0');
      const jitter = Math.floor(Math.random() * 120);
      const waitMs =
        retryAfterSec > 0
          ? retryAfterSec * 1000
          : Math.min(baseDelayMs * Math.pow(2, attempt) + jitter, 8000);
      await sleepWithAbort(waitMs, options?.signal);
      attempt += 1;
      continue;
    }
    return res;
  }
}

export function buildWhitelistScopeKey(accountKey: string, rootFolderId: string): string {
  const safeAcc = (accountKey || 'default_account').trim() || 'default_account';
  const safeRoot = (rootFolderId || 'unknown_root').trim() || 'unknown_root';
  return `${safeAcc}::${safeRoot}`;
}

/**
 * Fetch a stable non-sensitive Google Drive account key (`user.permissionId`) using the existing
 * `drive.readonly` token — requires ZERO extra OAuth scopes and NEVER stores raw email in Git.
 */
export async function fetchDriveAccountIdentity(params: {
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<DriveAccountIdentity> {
  try {
    const res = await driveApiFetchWithRetry(
      'https://www.googleapis.com/drive/v3/about?fields=user(permissionId,displayName)',
      params.accessToken,
      { fetchImpl: params.fetchImpl, maxRetries: 1 }
    );
    if (!res.ok) return { accountKey: 'default_account' };
    const data = (await res.json()) as {
      user?: { permissionId?: string; displayName?: string };
    };
    const pid = data.user?.permissionId?.trim();
    return {
      accountKey: pid ? `acct_${pid}` : 'default_account',
      displayName: data.user?.displayName,
    };
  } catch {
    return { accountKey: 'default_account' };
  }
}

/**
 * Preview immediate children (first 25 items, non-recursive, 0 downloads) of a target folder
 * so users can inspect what an external folder shortcut actually points to BEFORE approving it.
 */
export async function previewDriveFolderChildren(params: {
  accessToken: string;
  folderId: string;
  resourceKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DriveFolderPreviewResult> {
  const rkMap: Record<string, string> = {};
  if (params.resourceKey) rkMap[params.folderId] = params.resourceKey;
  const q = encodeURIComponent(`'${params.folderId}' in parents and trashed = false`);
  const fields = encodeURIComponent(
    'nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink)'
  );
  const res = await driveApiFetchWithRetry(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=25&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    params.accessToken,
    { resourceKeys: rkMap, fetchImpl: params.fetchImpl, maxRetries: 2 }
  );
  if (res.status === 401) {
    return {
      folderId: params.folderId,
      items: [],
      hasMore: false,
      authExpired: true,
      error: 'Google Drive 授權已過期（HTTP 401），請重新連線。',
    };
  }
  if (!res.ok) {
    return {
      folderId: params.folderId,
      items: [],
      hasMore: false,
      error: `無法預覽目標資料夾（HTTP ${res.status}）。`,
    };
  }
  const data = (await res.json()) as { files?: RawDriveFile[]; nextPageToken?: string };
  return {
    folderId: params.folderId,
    items: (data.files ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      isFolder: f.mimeType === 'application/vnd.google-apps.folder',
      isShortcut: f.mimeType === 'application/vnd.google-apps.shortcut',
      modifiedTime: f.modifiedTime,
      webViewLink: f.webViewLink,
    })),
    hasMore: Boolean(data.nextPageToken),
  };
}

interface RawDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  version?: string;
  md5Checksum?: string;
  resourceKey?: string;
  webViewLink?: string;
  parents?: string[];
  capabilities?: { canDownload?: boolean };
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
    targetResourceKey?: string;
  };
}

/**
 * Verify access to a user-provided root folder before scanning.
 */
export async function verifyDriveFolderAccess(params: {
  accessToken: string;
  folderId: string;
  resourceKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DriveFolderVerifyResult> {
  const fields = encodeURIComponent(
    'id,name,mimeType,resourceKey,shortcutDetails(targetId,targetMimeType,targetResourceKey)'
  );
  const rkMap: Record<string, string> = {};
  if (params.resourceKey) rkMap[params.folderId] = params.resourceKey;

  const res = await driveApiFetchWithRetry(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(params.folderId)}?fields=${fields}&supportsAllDrives=true`,
    params.accessToken,
    { resourceKeys: rkMap, fetchImpl: params.fetchImpl }
  );

  if (res.status === 401) {
    return {
      accessible: false,
      folderId: params.folderId,
      authExpired: true,
      error: 'Google Drive 授權已過期（HTTP 401），請重新授權教材唯讀存取。',
    };
  }
  if (res.status === 403) {
    return {
      accessible: false,
      folderId: params.folderId,
      error: '無權限存取此資料夾（HTTP 403），請確認已登入擁有「考古共筆彙整」讀取權限的 Google 帳號。',
    };
  }
  if (res.status === 404) {
    return {
      accessible: false,
      folderId: params.folderId,
      error: '找不到此資料夾（HTTP 404），請檢查連結或是否需要附帶 resourcekey。',
    };
  }
  if (!res.ok) {
    return {
      accessible: false,
      folderId: params.folderId,
      error: `驗證資料夾失敗 (HTTP ${res.status})`,
    };
  }

  const data = (await res.json()) as RawDriveFile;
  if (
    data.mimeType === 'application/vnd.google-apps.shortcut' &&
    data.shortcutDetails?.targetId &&
    data.shortcutDetails.targetMimeType === 'application/vnd.google-apps.folder'
  ) {
    return verifyDriveFolderAccess({
      accessToken: params.accessToken,
      folderId: data.shortcutDetails.targetId,
      resourceKey: data.shortcutDetails.targetResourceKey,
      fetchImpl: params.fetchImpl,
    });
  }

  if (data.mimeType !== 'application/vnd.google-apps.folder') {
    return {
      accessible: false,
      folderId: data.id,
      name: data.name,
      mimeType: data.mimeType,
      error: `此連結指向單一檔案（${data.mimeType}），並非教材根資料夾。`,
    };
  }

  return {
    accessible: true,
    folderId: data.id,
    name: data.name,
    mimeType: data.mimeType,
    resourceKey: data.resourceKey ?? params.resourceKey,
  };
}

function buildDriveFolderWebUrl(folderId: string, resourceKey?: string): string {
  const base = `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
  return resourceKey ? `${base}?resourcekey=${encodeURIComponent(resourceKey)}` : base;
}

export interface ScanDriveFolderParams {
  restrictFileShortcuts?: boolean;
  accessToken: string;
  rootFolderId: string;
  rootResourceKey?: string;
  rootFolderLabel?: string;
  authMode: 'drive_readonly' | 'drive_file_picker' | 'drive_metadata_readonly';
  /** Explicitly confirmed external folder shortcut target IDs allowed to be traversed */
  whitelistedExternalFolderIds?: string[];
  /** Previous shortcutId -> targetFolderId mapping to detect target changes and require re-confirmation */
  previousShortcutTargets?: Record<string, string>;
  /** Optional course/grade filter: skip top-level subfolders that don't match selected buckets when specified */
  selectedCourseFilter?: DriveCourseBucket[];
  /** Previous inventory to detect updated/missing files or merge during incremental scans */
  previousInventory?: DriveInventoryReport | null;
  /** When provided, scan ONLY these seed folders (used for incremental whitelist approval, resume, or failed-folder retry) */
  seedQueue?: DriveScanQueueEntry[];
  /** If true, preserve previousInventory items & visited folders (incremental mode — never re-scans unrelated folders) */
  mergeWithPreviousInventory?: boolean;
  /** Folder IDs already confirmed to belong inside rootFolderId */
  seedInternalFolderIds?: string[];
  /** Bounded parallel folder requests (default 3 to stay safe from 429) */
  concurrency?: number;
  maxDepth?: number;
  maxFiles?: number;
  controller?: DriveScanController;
  onProgress?: (msg: string) => void;
  onProgressDetail?: (progress: DriveScanProgress) => void;
  fetchImpl?: typeof fetch;
}

/**
 * Recursively inventory a user-specified Google Drive root folder (READ-ONLY metadata ONLY; 0 bulk downloads).
 * Supports bounded concurrency, ancestor-chain root membership verification, deduplicated external shortcuts,
 * pause/resume/cancel checkpoints, failed-folder retry, and incremental whitelist-only scanning.
 */
export async function scanDriveFolderRecursive(
  params: ScanDriveFolderParams
): Promise<DriveInventoryReport> {
  const maxDepth = params.maxDepth ?? 8;
  const maxFiles = params.maxFiles ?? 10000;
  const concurrency = Math.max(1, Math.min(params.concurrency ?? 3, 5));
  const whitelistedSet = new Set(params.whitelistedExternalFolderIds ?? []);
  const prevShortcutTargets: Record<string, string> = {
    ...(params.previousInventory?.observedShortcutTargets ?? {}),
    ...(params.previousShortcutTargets ?? {}),
  };
  const observedShortcutTargets: Record<string, string> = { ...prevShortcutTargets };

  const itemsByTargetId = new Map<string, DriveInventoryItem>();
  const pendingExtByTargetId = new Map<string, PendingExternalFolderShortcut>();
  const gapsAndWarnings: string[] = [];
  const failedFoldersMap = new Map<string, FailedScanFolder>();
  const visitedFolderIds = new Set<string>();
  const queuedFolderIds = new Set<string>();

  // Accurate root membership cache: walks ancestor chain instead of relying solely on DFS order
  const knownInternalFolderIds = new Set<string>([
    params.rootFolderId,
    ...(params.seedInternalFolderIds ?? []),
    ...(params.previousInventory?.knownInternalFolderIds ?? []),
  ]);
  const ancestryCache = new Map<string, 'inside_root' | 'outside_root' | 'unknown'>();
  for (const id of knownInternalFolderIds) {
    ancestryCache.set(id, 'inside_root');
  }

  const resourceKeyStore: Record<string, string> = {};
  if (params.rootResourceKey) resourceKeyStore[params.rootFolderId] = params.rootResourceKey;

  let shortcutCount = params.mergeWithPreviousInventory ? (params.previousInventory?.shortcutCount ?? 0) : 0;
  let resolvedShortcutCount = params.mergeWithPreviousInventory
    ? (params.previousInventory?.resolvedShortcutCount ?? 0)
    : 0;
  let duplicateShortcutCount = params.mergeWithPreviousInventory
    ? (params.previousInventory?.duplicateShortcutCount ?? 0)
    : 0;
  let brokenShortcutCount = params.mergeWithPreviousInventory
    ? (params.previousInventory?.brokenShortcutCount ?? 0)
    : 0;
  let viewOnlyCount = params.mergeWithPreviousInventory ? (params.previousInventory?.viewOnlyCount ?? 0) : 0;

  if (params.authMode === 'drive_file_picker') {
    gapsAndWarnings.push(
      '注意：drive.file 無法自動遞迴深層子資料夾或跨資料夾 Shortcut，建議改用獨立唯讀授權（drive.readonly）。'
    );
  }

  const prevById = new Map<string, DriveInventoryItem>();
  for (const old of params.previousInventory?.items ?? []) {
    prevById.set(old.id, old);
  }

  // Incremental mode: preserve all existing items, pending external shortcuts (except newly whitelisted / seeded), and scanned folders
  const seedTargetIds = new Set((params.seedQueue ?? []).map((e) => e.folderId));
  if (params.mergeWithPreviousInventory && params.previousInventory) {
    for (const old of params.previousInventory.items) {
      itemsByTargetId.set(old.id, { ...old });
    }
    for (const scannedId of params.previousInventory.scannedFolderIds ?? []) {
      if (!seedTargetIds.has(scannedId)) {
        visitedFolderIds.add(scannedId);
      }
    }
    for (const oldPending of params.previousInventory.pendingExternalFolderShortcuts ?? []) {
      if (!whitelistedSet.has(oldPending.targetFolderId) && !seedTargetIds.has(oldPending.targetFolderId)) {
        pendingExtByTargetId.set(oldPending.targetFolderId, { ...oldPending });
      }
    }
    for (const oldFail of params.previousInventory.failedFolders ?? []) {
      if (!seedTargetIds.has(oldFail.folderId)) {
        failedFoldersMap.set(oldFail.folderId, { ...oldFail });
      }
    }
  }

  const metadataCache = new Map<string, { file: RawDriveFile | null; status: number }>();

  async function fetchTargetMetadata(
    targetId: string,
    targetRk?: string
  ): Promise<{ file: RawDriveFile | null; status: number }> {
    const cached = metadataCache.get(targetId);
    if (cached) return cached;

    const fields = encodeURIComponent(
      'id,name,mimeType,size,modifiedTime,version,md5Checksum,resourceKey,webViewLink,parents,capabilities(canDownload),shortcutDetails(targetId,targetMimeType,targetResourceKey)'
    );
    const rkMap: Record<string, string> = { ...resourceKeyStore };
    if (targetRk) rkMap[targetId] = targetRk;

    const res = await driveApiFetchWithRetry(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetId)}?fields=${fields}&supportsAllDrives=true`,
      params.accessToken,
      { resourceKeys: rkMap, fetchImpl: params.fetchImpl, signal: params.controller?.signal }
    );
    if (res.status === 401) {
      throw new Error('AUTH_EXPIRED_401: Google Drive 教材授權已過期，請點「重新授權」。');
    }
    if (!res.ok) {
      const result = { file: null, status: res.status };
      metadataCache.set(targetId, result);
      return result;
    }
    const data = (await res.json()) as RawDriveFile;
    if (data.resourceKey) resourceKeyStore[data.id] = data.resourceKey;
    const result = { file: data, status: 200 };
    metadataCache.set(targetId, result);
    return result;
  }

  /**
   * Accurate Root Membership Verification:
   * Walks up the parent chain (up to 12 hops) with memoization so a folder inside `rootFolderId`
   * is NEVER misclassified as an external shortcut merely because its parent branch wasn't visited yet.
   * When membership cannot be confirmed (403/404 or depth > 12), returns `'unknown'` so manual approval is preserved.
   */
  async function resolveRootMembership(
    targetFile: RawDriveFile
  ): Promise<'inside_root' | 'outside_root' | 'unknown'> {
    const startId = targetFile.id;
    const cached = ancestryCache.get(startId);
    if (cached) return cached;

    const chain: string[] = [startId];
    const seen = new Set<string>([startId]);
    let currentParents = targetFile.parents ?? [];

    for (let hop = 0; hop < 12; hop++) {
      if (currentParents.length === 0) {
        for (const id of chain) ancestryCache.set(id, 'outside_root');
        return 'outside_root';
      }
      for (const p of currentParents) {
        if (p === params.rootFolderId || knownInternalFolderIds.has(p) || ancestryCache.get(p) === 'inside_root') {
          for (const id of chain) {
            knownInternalFolderIds.add(id);
            ancestryCache.set(id, 'inside_root');
          }
          return 'inside_root';
        }
      }
      // If all parents are already known outside_root, short-circuit
      if (currentParents.every((p) => ancestryCache.get(p) === 'outside_root')) {
        for (const id of chain) ancestryCache.set(id, 'outside_root');
        return 'outside_root';
      }

      const nextParentId = currentParents.find((p) => !seen.has(p));
      if (!nextParentId) break;
      seen.add(nextParentId);
      chain.push(nextParentId);

      const parentRes = await fetchTargetMetadata(nextParentId);
      if (!parentRes.file) {
        // 403/404 when checking parent: cannot confirm inside root -> keep manual confirmation ('unknown')
        ancestryCache.set(startId, 'unknown');
        return 'unknown';
      }
      currentParents = parentRes.file.parents ?? [];
    }

    ancestryCache.set(startId, 'unknown');
    return 'unknown';
  }

  async function listFolderChildren(
    entry: DriveScanQueueEntry
  ): Promise<{ files: RawDriveFile[]; failed?: FailedScanFolder }> {
    const out: RawDriveFile[] = [];
    let pageToken: string | undefined;
    if (entry.resourceKey) resourceKeyStore[entry.folderId] = entry.resourceKey;

    try {
      do {
        if (params.controller?.isCancelled()) {
          return { files: out };
        }
        const q = encodeURIComponent(`'${entry.folderId}' in parents and trashed = false`);
        const fields = encodeURIComponent(
          'nextPageToken,files(id,name,mimeType,size,modifiedTime,version,md5Checksum,resourceKey,webViewLink,parents,capabilities(canDownload),shortcutDetails(targetId,targetMimeType,targetResourceKey))'
        );
        const tokenPart = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const res = await driveApiFetchWithRetry(
          `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true${tokenPart}`,
          params.accessToken,
          { resourceKeys: resourceKeyStore, fetchImpl: params.fetchImpl, signal: params.controller?.signal }
        );
        if (res.status === 401) {
          throw new Error('AUTH_EXPIRED_401: Google Drive 授權已過期（HTTP 401），請點「重新授權教材讀取」。');
        }
        if (res.status === 403) {
          const reason = `權限受限（HTTP 403），已跳過未授權內容。`;
          gapsAndWarnings.push(`資料夾「${entry.pathLabel}」${reason}`);
          return {
            files: out,
            failed: { ...entry, statusCode: 403, reason },
          };
        }
        if (res.status === 404) {
          const reason = `不存在或已失效（HTTP 404）。`;
          gapsAndWarnings.push(`資料夾「${entry.pathLabel}」${reason}`);
          return {
            files: out,
            failed: { ...entry, statusCode: 404, reason },
          };
        }
        if (!res.ok) {
          const reason = `Google Drive files.list 失敗（HTTP ${res.status}）`;
          gapsAndWarnings.push(`資料夾「${entry.pathLabel}」${reason}`);
          return {
            files: out,
            failed: { ...entry, statusCode: res.status, reason },
          };
        }
        const data = (await res.json()) as { files?: RawDriveFile[]; nextPageToken?: string };
        const parentIsInternal = knownInternalFolderIds.has(entry.folderId);
        for (const f of data.files ?? []) {
          if (f.resourceKey) resourceKeyStore[f.id] = f.resourceKey;
          if (f.mimeType === 'application/vnd.google-apps.folder' && parentIsInternal) {
            knownInternalFolderIds.add(f.id);
            ancestryCache.set(f.id, 'inside_root');
          }
          out.push(f);
        }
        pageToken = data.nextPageToken;
      } while (pageToken && itemsByTargetId.size + out.length < maxFiles);
      return { files: out };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { files: out };
      }
      if (err instanceof Error && err.message.includes('AUTH_EXPIRED_401')) {
        throw err;
      }
      const reason = err instanceof Error ? err.message : String(err);
      return {
        files: out,
        failed: { ...entry, reason },
      };
    }
  }

  function registerFileItem(item: DriveInventoryItem): void {
    const existing = itemsByTargetId.get(item.id);
    if (existing) {
      duplicateShortcutCount += 1;
      const mergedPaths = new Set<string>([
        existing.folderPath,
        ...(existing.duplicatePaths ?? []),
        item.folderPath,
      ]);
      existing.duplicatePaths = [...mergedPaths];
      return;
    }

    const prev = prevById.get(item.id);
    if (prev) {
      const changed =
        (item.modifiedTime && prev.modifiedTime && item.modifiedTime !== prev.modifiedTime) ||
        (item.version && prev.version && item.version !== prev.version) ||
        (item.md5Checksum && prev.md5Checksum && item.md5Checksum !== prev.md5Checksum);
      item.indexStatus = changed ? 'updated' : 'active';
      if (prev.contentSha256 && !changed) item.contentSha256 = prev.contentSha256;
    } else {
      item.indexStatus = 'active';
    }
    itemsByTargetId.set(item.id, item);
  }

  function registerPendingExternalShortcut(entry: PendingExternalFolderShortcut): void {
    const existing = pendingExtByTargetId.get(entry.targetFolderId);
    if (existing) {
      const ids = new Set([existing.shortcutId, ...(existing.duplicateShortcutIds ?? []), entry.shortcutId]);
      const paths = new Set([
        `${existing.folderPath}/${existing.shortcutName}`,
        ...(existing.duplicateSourcePaths ?? []),
        `${entry.folderPath}/${entry.shortcutName}`,
      ]);
      existing.duplicateShortcutIds = [...ids];
      existing.duplicateSourcePaths = [...paths];
      if (entry.targetChangedFromPrevious) {
        existing.targetChangedFromPrevious = true;
        existing.previousTargetFolderId = entry.previousTargetFolderId;
      }
      return;
    }
    pendingExtByTargetId.set(entry.targetFolderId, entry);
  }

  const queue: DriveScanQueueEntry[] = [];
  function enqueueFolder(entry: DriveScanQueueEntry): void {
    if (entry.depth > maxDepth) return;
    if (visitedFolderIds.has(entry.folderId) || queuedFolderIds.has(entry.folderId)) return;
    queuedFolderIds.add(entry.folderId);
    queue.push(entry);
  }

  if (params.seedQueue && params.seedQueue.length > 0) {
    for (const s of params.seedQueue) {
      enqueueFolder(s);
    }
  } else {
    enqueueFolder({
      folderId: params.rootFolderId,
      pathLabel: params.rootFolderLabel ?? '考古共筆彙整',
      depth: 0,
      resourceKey: params.rootResourceKey,
    });
  }

  let processedFolders = 0;
  let currentPath = queue[0]?.pathLabel ?? params.rootFolderLabel ?? '考古共筆彙整';
  let abortedEarly = false;
  let fatalAuthError: Error | null = null;

  function emitProgress(pathLabel: string): void {
    currentPath = pathLabel;
    const paused = Boolean(params.controller?.isPaused());
    const msg = paused
      ? `掃描已暫停｜${pathLabel}（已處理 ${processedFolders} 資料夾、剩餘 ${queue.length}、已索引 ${itemsByTargetId.size} 份）`
      : `掃描中：${pathLabel}（已處理 ${processedFolders} 資料夾、剩餘 ${queue.length}、已索引 ${itemsByTargetId.size} 份）`;
    params.onProgress?.(msg);
    params.onProgressDetail?.({
      currentPath: pathLabel,
      processedFolders,
      remainingFolders: queue.length,
      indexedItems: itemsByTargetId.size,
      failedFolderCount: failedFoldersMap.size,
      paused,
      message: msg,
    });
  }

  async function processSingleFolder(entry: DriveScanQueueEntry): Promise<void> {
    if (entry.depth > maxDepth || itemsByTargetId.size >= maxFiles) return;
    if (visitedFolderIds.has(entry.folderId)) {
      gapsAndWarnings.push(`偵測到循環資料夾捷徑（已安全攔截防無窮迴圈）：${entry.pathLabel}`);
      return;
    }
    visitedFolderIds.add(entry.folderId);
    emitProgress(entry.pathLabel);

    const { files: children, failed } = await listFolderChildren(entry);
    processedFolders += 1;
    if (failed) {
      failedFoldersMap.set(entry.folderId, failed);
      // Remove from visitedFolderIds so a future "retry failed folders" can re-scan it
      visitedFolderIds.delete(entry.folderId);
    } else {
      failedFoldersMap.delete(entry.folderId);
    }

    for (const child of children) {
      if (itemsByTargetId.size >= maxFiles || params.controller?.isCancelled()) break;

      if (child.mimeType === 'application/vnd.google-apps.folder') {
        enqueueFolder({
          folderId: child.id,
          pathLabel: `${entry.pathLabel}/${child.name}`,
          depth: entry.depth + 1,
          resourceKey: child.resourceKey,
        });
        continue;
      }

      if (child.mimeType === 'application/vnd.google-apps.shortcut') {
        shortcutCount += 1;
        const targetId = child.shortcutDetails?.targetId;
        const targetMime = child.shortcutDetails?.targetMimeType;
        const targetRk = child.shortcutDetails?.targetResourceKey;
        if (targetId && targetRk) resourceKeyStore[targetId] = targetRk;

        if (!targetId) {
          brokenShortcutCount += 1;
          gapsAndWarnings.push(`捷徑「${entry.pathLabel}/${child.name}」缺少 targetId（失效捷徑）。`);
          continue;
        }

        if (targetMime === 'application/vnd.google-apps.folder') {
          const prevBoundTarget = prevShortcutTargets[child.id];
          const targetChanged = Boolean(prevBoundTarget && prevBoundTarget !== targetId);
          observedShortcutTargets[child.id] = targetId;

          if (visitedFolderIds.has(targetId) || queuedFolderIds.has(targetId)) {
            if (visitedFolderIds.has(targetId)) {
              gapsAndWarnings.push(`循環資料夾捷徑已攔截：${entry.pathLabel}/${child.name}`);
            }
            continue;
          }

          const targetCheck = await fetchTargetMetadata(targetId, targetRk);
          if (!targetCheck.file) {
            brokenShortcutCount += 1;
            gapsAndWarnings.push(
              `外部資料夾捷徑「${entry.pathLabel}/${child.name}」無法讀取（HTTP ${targetCheck.status}）。`
            );
            continue;
          }

          const membership = await resolveRootMembership(targetCheck.file);
          const isApprovedWhitelist = whitelistedSet.has(targetId) && !targetChanged;

          if (membership !== 'inside_root' && !isApprovedWhitelist) {
            const targetName = targetCheck.file.name || child.name;
            const targetLink =
              targetCheck.file.webViewLink || buildDriveFolderWebUrl(targetId, targetRk ?? targetCheck.file.resourceKey);
            registerPendingExternalShortcut({
              shortcutId: child.id,
              shortcutName: child.name,
              folderPath: entry.pathLabel,
              targetFolderId: targetId,
              targetFolderName: targetName,
              targetResourceKey: targetRk ?? targetCheck.file.resourceKey,
              targetWebViewLink: targetLink,
              courseBucket: detectCourseBucket(entry.pathLabel, `${child.name} ${targetName}`),
              sourceFolderGroup: entry.pathLabel,
              membershipStatus: membership,
              targetChangedFromPrevious: targetChanged || undefined,
              previousTargetFolderId: targetChanged ? prevBoundTarget : undefined,
            });
            gapsAndWarnings.push(
              targetChanged
                ? `捷徑「${entry.pathLabel}/${child.name}」目標已變更（原 ${prevBoundTarget?.slice(0, 8)}… → 新 ${targetId.slice(0, 8)}…），已要求重新確認。`
                : `發現外部或無法確認歸屬之資料夾捷徑：${entry.pathLabel}/${child.name} →「${targetName}」（需批次核准後增量掃描）。`
            );
            continue;
          }

          resolvedShortcutCount += 1;
          enqueueFolder({
            folderId: targetId,
            pathLabel: `${entry.pathLabel}/${child.name} [捷徑]`,
            depth: entry.depth + 1,
            resourceKey: targetRk ?? targetCheck.file.resourceKey,
          });
          continue;
        }

        // File shortcut: resolve REAL target metadata (never treat shortcut stub as raw PDF!)
        const targetRes = await fetchTargetMetadata(targetId, targetRk);
        if (!targetRes.file) {
          brokenShortcutCount += 1;
          gapsAndWarnings.push(
            `檔案捷徑「${entry.pathLabel}/${child.name}」目標失效或無權限（HTTP ${targetRes.status}，未偽裝為 PDF）。`
          );
          registerFileItem(
            buildItem(child, entry.pathLabel, {
              isShortcut: true,
              shortcutId: child.id,
              resolvedTargetId: targetId,
              resolvedTargetMimeType: targetMime,
              resolvedTargetResourceKey: targetRk,
              shortcutResolutionStatus: 'broken_or_unauthorized',
              canDownload: false,
            })
          );
          continue;
        }

        if(params.restrictFileShortcuts && await resolveRootMembership(targetRes.file)!=='inside_root'){
          gapsAndWarnings.push('檔案捷徑不在已核准根目錄，未自動下載。')
          continue
        }
        resolvedShortcutCount += 1;
        const canDl = targetRes.file.capabilities?.canDownload === true;
        if (!canDl) viewOnlyCount += 1;
        registerFileItem(
          buildItem(targetRes.file, entry.pathLabel, {
            overrideName: child.name,
            isShortcut: true,
            shortcutId: child.id,
            resolvedTargetId: targetRes.file.id,
            resolvedTargetMimeType: targetRes.file.mimeType,
            resolvedTargetResourceKey: targetRk ?? targetRes.file.resourceKey,
            shortcutResolutionStatus: 'resolved',
            canDownload: canDl,
          })
        );
        continue;
      }

      const canDl = child.capabilities?.canDownload === true;
      if (!canDl) viewOnlyCount += 1;
      registerFileItem(
        buildItem(child, entry.pathLabel, {
          isShortcut: false,
          shortcutResolutionStatus: 'not_shortcut',
          canDownload: canDl,
        })
      );
    }

    emitProgress(entry.pathLabel);
  }

  // Bounded-concurrency worker pool with pause/resume/cancel support
  let activeWorkers = 0;
  await new Promise<void>((resolve) => {
    const pump = () => {
      if (fatalAuthError || params.controller?.isCancelled() || itemsByTargetId.size >= maxFiles) {
        abortedEarly = Boolean(fatalAuthError || params.controller?.isCancelled());
        if (activeWorkers === 0) resolve();
        return;
      }
      if (params.controller?.isPaused()) {
        emitProgress(currentPath);
        setTimeout(pump, 200);
        return;
      }
      while (activeWorkers < concurrency && queue.length > 0 && itemsByTargetId.size < maxFiles) {
        const nextEntry = queue.shift()!;
        activeWorkers += 1;
        processSingleFolder(nextEntry)
          .catch((err) => {
            if (err instanceof Error && err.message.includes('AUTH_EXPIRED_401')) {
              fatalAuthError = err;
              // Put folder back at front of resumeQueue so user can seamlessly continue after reauth
              queue.unshift(nextEntry);
              visitedFolderIds.delete(nextEntry.folderId);
            } else {
              failedFoldersMap.set(nextEntry.folderId, {
                ...nextEntry,
                reason: err instanceof Error ? err.message : String(err),
              });
              visitedFolderIds.delete(nextEntry.folderId);
            }
          })
          .finally(() => {
            activeWorkers -= 1;
            pump();
          });
      }
      if (activeWorkers === 0 && queue.length === 0) {
        resolve();
      }
    };
    pump();
  });

  if (fatalAuthError) {
    throw fatalAuthError;
  }

  let items = [...itemsByTargetId.values()];
  if (params.selectedCourseFilter && params.selectedCourseFilter.length > 0 && !params.mergeWithPreviousInventory) {
    const allowed = new Set(params.selectedCourseFilter);
    items = items.filter((it) => allowed.has(it.courseBucket));
  }

  // Detect disappeared / revoked files ONLY on full complete scans (never falsely flag during partial or incremental scans!)
  let missingOrDeadCount = 0;
  if (!abortedEarly && !params.mergeWithPreviousInventory) {
    for (const [oldId, oldItem] of prevById.entries()) {
      if (!itemsByTargetId.has(oldId)) {
        missingOrDeadCount += 1;
        gapsAndWarnings.push(`先前教材「${oldItem.name}」本次掃描已消失或權限被撤銷（保留既有筆記不刪除）。`);
      }
    }
  }

  const updatedCount = items.filter((i) => i.indexStatus === 'updated').length;

  const isTruncatedByLimit = itemsByTargetId.size >= maxFiles;
  const truncatedWarning = isTruncatedByLimit
    ? `清冊掃描達到單次安全上限（${maxFiles} 份），尚有未掃描完畢的檔案或 ${queue.length} 個待續掃資料夾，目前並非完整教材庫；請點「繼續中斷的掃描」接續完成。`
    : undefined;
  if (truncatedWarning) {
    gapsAndWarnings.push(truncatedWarning);
  }

  return summarizeInventoryReport({
    rootFolderId: params.rootFolderId,
    rootFolderLabel: params.rootFolderLabel ?? '考古共筆彙整',
    authMode: params.authMode,
    items,
    shortcutCount,
    resolvedShortcutCount,
    duplicateShortcutCount,
    brokenShortcutCount,
    viewOnlyCount,
    updatedCount,
    missingOrDeadCount,
    pendingExternalFolderShortcuts: [...pendingExtByTargetId.values()],
    gapsAndWarnings,
    scannedFolderIds: [...visitedFolderIds],
    knownInternalFolderIds: [...knownInternalFolderIds],
    failedFolders: [...failedFoldersMap.values()],
    resumeQueue: queue.length > 0 ? [...queue] : [],
    isPartial: abortedEarly || queue.length > 0 || isTruncatedByLimit,
    isTruncatedByLimit,
    maxFilesLimit: maxFiles,
    truncatedWarning,
    observedShortcutTargets,
  });
}

/**
 * Incrementally scan ONLY newly approved external folder shortcuts (and their subfolders),
 * preserving the entire existing material index without ever re-scanning unrelated root folders.
 */
export async function incrementalScanApprovedShortcuts(params: {
  accessToken: string;
  previousInventory: DriveInventoryReport;
  approvedShortcuts: PendingExternalFolderShortcut[];
  allWhitelistedExternalFolderIds: string[];
  concurrency?: number;
  controller?: DriveScanController;
  onProgress?: (msg: string) => void;
  onProgressDetail?: (progress: DriveScanProgress) => void;
  fetchImpl?: typeof fetch;
}): Promise<DriveInventoryReport> {
  const dedupedSeeds = new Map<string, DriveScanQueueEntry>();
  for (const sc of params.approvedShortcuts) {
    if (!dedupedSeeds.has(sc.targetFolderId)) {
      dedupedSeeds.set(sc.targetFolderId, {
        folderId: sc.targetFolderId,
        pathLabel: `${sc.folderPath}/${sc.shortcutName} [白名單]`,
        depth: 1,
        resourceKey: sc.targetResourceKey,
      });
    }
  }

  return scanDriveFolderRecursive({
    accessToken: params.accessToken,
    rootFolderId: params.previousInventory.rootFolderId ?? 'root',
    rootFolderLabel: params.previousInventory.rootFolderLabel,
    authMode:
      params.previousInventory.authMode === 'local_folder_scan'
        ? 'drive_readonly'
        : params.previousInventory.authMode,
    whitelistedExternalFolderIds: params.allWhitelistedExternalFolderIds,
    previousInventory: params.previousInventory,
    seedQueue: [...dedupedSeeds.values()],
    mergeWithPreviousInventory: true,
    concurrency: params.concurrency ?? 3,
    controller: params.controller,
    onProgress: params.onProgress,
    onProgressDetail: params.onProgressDetail,
    fetchImpl: params.fetchImpl,
  });
}

/**
 * On-demand authorized content fetch for a single selected Drive item.
 * - ALWAYS verifies target file's `capabilities.canDownload` first.
 * - PDF: fetches binary via `alt=media` + computes SHA-256.
 * - Google Docs: official Export API (`application/pdf` + `text/plain`).
 * - Google Slides: official Export API (`application/pdf`).
 * - `canDownload === false`: strictly blocks download and returns official `webViewLink` only.
 */
export async function fetchAuthorizedDriveMaterialContent(params: {
  accessToken: string;
  item: DriveInventoryItem;
  /** Opt in only from the answer sheet reader, never the PDF viewer. */
  answerDocxOnly?: boolean;
  prepareOnDevice?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<FetchedDriveMaterialResult> {
  const targetId = params.item.resolvedTargetId ?? params.item.id;
  const rkMap: Record<string, string> = {};
  if (params.item.resourceKey) rkMap[targetId] = params.item.resourceKey;

  // Step 1: Re-verify live metadata & capabilities.canDownload on the final target file
  const metaFields = encodeURIComponent(
    'id,name,mimeType,version,size,modifiedTime,md5Checksum,webViewLink,capabilities(canDownload)'
  );
  const metaRes = await driveApiFetchWithRetry(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetId)}?fields=${metaFields}&supportsAllDrives=true`,
    params.accessToken,
    { resourceKeys: rkMap, fetchImpl: params.fetchImpl }
  );
  if (metaRes.status === 401) {
    throw new Error('AUTH_EXPIRED_401: Google Drive 教材授權已過期，請重新授權。');
  }
  if (!metaRes.ok) {
    throw new Error(`無法核對目標檔案權限（HTTP ${metaRes.status}）。`);
  }
  const liveMeta = (await metaRes.json()) as RawDriveFile;
  const canDownload = liveMeta.capabilities?.canDownload === true;
  if(params.prepareOnDevice && (liveMeta.id!==targetId || !params.item.version || liveMeta.version!==params.item.version ||
      (Number(liveMeta.size)||0)>48*1024**2))throw Error('原檔已變更或檔案過大')
  if(params.answerDocxOnly&&!canDownload&&liveMeta.capabilities?.canDownload===undefined)throw Error('無法確認答案檔下載權限，請重新核對。')

  if (!canDownload) {
    return {
      mode: 'view_only_external_link',
      fileId: liveMeta.id,
      fileName: params.item.name,
      mimeType: liveMeta.mimeType,
      canDownload: false,
      webViewLink: liveMeta.webViewLink ?? params.item.webViewLink,
      version: liveMeta.version,
      modifiedTime: liveMeta.modifiedTime,
      notice: '此檔案於 Google Drive 設為「禁止下載（canDownload=false）」，依合規規則未下載原檔，僅提供官方原頁連結開啟。',
    };
  }

  if (params.answerDocxOnly) {
    if (liveMeta.capabilities?.canDownload !== true) {
      throw new Error('無法確認答案檔下載權限，請到 Drive 核對原檔。');
    }
    if (liveMeta.mimeType !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      throw new Error('此功能只支援 Word DOCX 答案檔，請勿選擇 PDF 或舊版 DOC。');
    }
  }

  // Step 2: Official Export API for Google Docs & Google Slides
  if (liveMeta.mimeType === 'application/vnd.google-apps.document') {
    const [pdfRes, txtRes] = await Promise.all([
      driveApiFetchWithRetry(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(liveMeta.id)}/export?mimeType=application/pdf`,
        params.accessToken,
        { resourceKeys: rkMap, fetchImpl: params.fetchImpl }
      ),
      driveApiFetchWithRetry(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(liveMeta.id)}/export?mimeType=text/plain`,
        params.accessToken,
        { resourceKeys: rkMap, fetchImpl: params.fetchImpl }
      ),
    ]);
    if (!pdfRes.ok) {
      return {
        mode: 'view_only_external_link',
        fileId: liveMeta.id,
        fileName: params.item.name,
        mimeType: liveMeta.mimeType,
        canDownload: false,
        webViewLink: liveMeta.webViewLink,
        notice: `Google Docs 官方匯出 API 回傳 HTTP ${pdfRes.status}，請改以官方原頁預覽開啟。`,
      };
    }
    const bytes = new Uint8Array(await pdfRes.arrayBuffer());
    const extractedText = txtRes.ok ? await txtRes.text() : undefined;
    const sha256 = await computeBytesSha256(bytes);
    return {
      mode: 'google_doc_pdf_and_text',
      fileId: liveMeta.id,
      fileName: `${params.item.name}.pdf`,
      mimeType: 'application/pdf',
      canDownload: true,
      bytes,
      extractedText,
      contentSha256: sha256,
      webViewLink: liveMeta.webViewLink,
      version: liveMeta.version,
      modifiedTime: liveMeta.modifiedTime,
      notice: `已透過 Google Docs 官方 Export API 取得 PDF 與純文字索引（SHA-256: ${sha256.slice(0, 10)}…）。`,
    };
  }

  if (liveMeta.mimeType === 'application/vnd.google-apps.presentation') {
    const pdfRes = await driveApiFetchWithRetry(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(liveMeta.id)}/export?mimeType=application/pdf`,
      params.accessToken,
      { resourceKeys: rkMap, fetchImpl: params.fetchImpl }
    );
    if (!pdfRes.ok) {
      return {
        mode: 'view_only_external_link',
        fileId: liveMeta.id,
        fileName: params.item.name,
        mimeType: liveMeta.mimeType,
        canDownload: false,
        webViewLink: liveMeta.webViewLink,
        notice: `Google Slides 官方匯出 API 回傳 HTTP ${pdfRes.status}，請改以官方原頁預覽開啟。`,
      };
    }
    const bytes = new Uint8Array(await pdfRes.arrayBuffer());
    const sha256 = await computeBytesSha256(bytes);
    return {
      mode: 'pdf_bytes',
      fileId: liveMeta.id,
      fileName: `${params.item.name}.pdf`,
      mimeType: 'application/pdf',
      canDownload: true,
      bytes,
      contentSha256: sha256,
      webViewLink: liveMeta.webViewLink,
      version: liveMeta.version,
      modifiedTime: liveMeta.modifiedTime,
      notice: `已透過 Google Slides 官方 Export API 匯出為 PDF（SHA-256: ${sha256.slice(0, 10)}…）。`,
    };
  }

  // Step 3: Binary PDF / Image fetch via `alt=media`
  const presentation=params.prepareOnDevice && liveMeta.mimeType==='application/vnd.openxmlformats-officedocument.presentationml.presentation'
  if (presentation || params.answerDocxOnly || liveMeta.mimeType === 'application/pdf' || liveMeta.mimeType.startsWith('image/')) {
    const mediaRes = await driveApiFetchWithRetry(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(liveMeta.id)}?alt=media&supportsAllDrives=true`,
      params.accessToken,
      { resourceKeys: rkMap, fetchImpl: params.fetchImpl }
    );
    if (!mediaRes.ok) {
      if (mediaRes.status === 401) throw new Error('AUTH_EXPIRED_401: 教材授權已過期，請恢復連線。');
      throw new Error(`讀取檔案內容失敗 (HTTP ${mediaRes.status})。`);
    }
    if(params.prepareOnDevice&&Number(mediaRes.headers.get('content-length'))>48*1024**2)throw Error('檔案過大')
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());
    if(params.prepareOnDevice){
      const confirm=await driveApiFetchWithRetry(
        'https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(targetId)+'?fields=id,version,capabilities(canDownload)&supportsAllDrives=true',
        params.accessToken,{resourceKeys:rkMap,fetchImpl:params.fetchImpl})
      const meta=confirm.ok?await confirm.json():null
      if(meta?.id!==targetId||meta.version!==liveMeta.version||meta.capabilities?.canDownload!==true)throw Error('教材版本或權限已變更')
    }
    const sha256 = await computeBytesSha256(bytes);
    return {
      mode: presentation?'pptx_bytes':params.answerDocxOnly ? 'docx_bytes' : liveMeta.mimeType === 'application/pdf' ? 'pdf_bytes' : 'image_bytes',
      fileId: liveMeta.id,
      fileName: params.item.name,
      mimeType: liveMeta.mimeType,
      canDownload: true,
      bytes,
      contentSha256: sha256,
      webViewLink: liveMeta.webViewLink,
      version: liveMeta.version,
      modifiedTime: liveMeta.modifiedTime,
      md5Checksum: liveMeta.md5Checksum,
      notice: `已由 Google Drive 唯讀讀取原檔並通過 SHA-256 驗證（${sha256.slice(0, 10)}…）。`,
    };
  }

  // PPTX / DOCX / external links: open official Drive preview rather than pretending PDF.js can render raw docx/pptx
  return {
    mode: 'external_link',
    fileId: liveMeta.id,
    fileName: params.item.name,
    mimeType: liveMeta.mimeType,
    canDownload: true,
    webViewLink: liveMeta.webViewLink,
    version: liveMeta.version,
    modifiedTime: liveMeta.modifiedTime,
    notice: `格式為 ${liveMeta.mimeType}（PPTX/DOCX/其他），可透過官方 Google Drive 預覽開啟，或轉存 PDF 後由 MedAtlas 閱讀器手寫與 AI 索引。`,
  };
}

/**
 * Offline/Windows Local Folder Scanner (`webkitdirectory`) for Google Drive for Desktop mirrors.
 */
export function scanLocalFolderFileList(
  files: Array<{ name: string; webkitRelativePath?: string; size?: number; type?: string; lastModified?: number }>,
  rootLabel = '本機同步教材資料夾'
): DriveInventoryReport {
  const items: DriveInventoryItem[] = [];
  const gapsAndWarnings: string[] = [];
  let shortcutCount = 0;

  for (const f of files) {
    const relPath = f.webkitRelativePath || f.name;
    const parts = relPath.split('/');
    const folderPath = parts.length > 1 ? parts.slice(0, -1).join('/') : rootLabel;
    const isGdriveShortcut = /\.gdoc$|\.gsheet$|\.gslides$|\.lnk$|\.url$/i.test(f.name);
    if (isGdriveShortcut) {
      shortcutCount += 1;
      gapsAndWarnings.push(`本機檔案「${relPath}」為雲端捷徑／連結檔，請使用 Google Drive 唯讀 API 解析真實目標。`);
    }

    const mime = f.type || (f.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
    const courseBucket = detectCourseBucket(folderPath, f.name);
    const { category, credibilityTier, classification } = detectMaterialCategoryAndCredibility(folderPath, f.name);
    items.push({
      id: `local_${relPath.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}`,
      name: f.name,
      originalSourceName: f.name,
      mimeType: mime,
      formatKind: detectFileFormatKind(mime, f.name),
      gradeTerm: detectGradeTerm(folderPath, f.name),
      cohortYear: extractCohortYear(folderPath, f.name),
      courseBucket,
      discipline: detectDiscipline(folderPath, f.name),
      chapterHint: detectChapterHint(f.name),
      category,
      credibilityTier,
      classification,
      folderPath,
      sizeBytes: f.size,
      modifiedTime: f.lastModified ? new Date(f.lastModified).toISOString() : undefined,
      canDownload: !isGdriveShortcut,
      viewOnlyRestricted: isGdriveShortcut,
      isShortcut: isGdriveShortcut,
      shortcutResolutionStatus: isGdriveShortcut ? 'broken_or_unauthorized' : 'not_shortcut',
      contentVerified: false,
      linkedKnowledgePointIds: [],
      sourceOrigin: 'local_folder_scan',
    });
  }

  return summarizeInventoryReport({
    rootFolderLabel: rootLabel,
    authMode: 'local_folder_scan',
    items,
    shortcutCount,
    resolvedShortcutCount: 0,
    duplicateShortcutCount: 0,
    brokenShortcutCount: shortcutCount,
    viewOnlyCount: shortcutCount,
    pendingExternalFolderShortcuts: [],
    gapsAndWarnings,
  });
}

export function summarizeInventoryReport(params: {
  rootFolderId?: string;
  rootFolderLabel: string;
  authMode: DriveInventoryReport['authMode'];
  items: DriveInventoryItem[];
  shortcutCount: number;
  resolvedShortcutCount: number;
  duplicateShortcutCount: number;
  brokenShortcutCount: number;
  viewOnlyCount: number;
  updatedCount?: number;
  missingOrDeadCount?: number;
  pendingExternalFolderShortcuts: PendingExternalFolderShortcut[];
  gapsAndWarnings: string[];
  scannedFolderIds?: string[];
  knownInternalFolderIds?: string[];
  failedFolders?: FailedScanFolder[];
  resumeQueue?: DriveScanQueueEntry[];
  isPartial?: boolean;
  isTruncatedByLimit?: boolean;
  maxFilesLimit?: number;
  truncatedWarning?: string;
  observedShortcutTargets?: Record<string, string>;
}): DriveInventoryReport {
  const byCourse: DriveInventoryReport['byCourse'] = {
    INT: 0,
    MUS: 0,
    IMMUNO_MICRO: 0,
    INF: 0,
    PUL: 0,
    YEAR3: 0,
    MOEX_GENERAL: 0,
    SCHEDULE_INFO: 0,
    UNCLASSIFIED: 0,
  };
  const byCategory: Record<MaterialResourceCategory, number> = {
    teacher_slides: 0,
    co_notes: 0,
    personal_notes: 0,
    giraffe_notes: 0,
    syllabus_grading: 0,
    notion_review: 0,
    study_guide: 0,
    schedule_exam_dates: 0,
    past_exams: 0,
    exam_solutions: 0,
    exam_appeals: 0,
    moex_prep: 0,
    lab_materials: 0,
    digital_slides: 0,
  };
  for (const item of params.items) {
    byCourse[item.courseBucket] = (byCourse[item.courseBucket] ?? 0) + 1;
    byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
  }

  return {
    scannedAt: new Date().toISOString(),
    rootFolderId: params.rootFolderId,
    rootFolderLabel: params.rootFolderLabel,
    authMode: params.authMode,
    totalItems: params.items.length,
    shortcutCount: params.shortcutCount,
    resolvedShortcutCount: params.resolvedShortcutCount,
    duplicateShortcutCount: params.duplicateShortcutCount,
    brokenShortcutCount: params.brokenShortcutCount,
    viewOnlyCount: params.viewOnlyCount,
    downloadedCount: 0,
    updatedCount: params.updatedCount ?? 0,
    missingOrDeadCount: params.missingOrDeadCount ?? 0,
    byCourse,
    byCategory,
    items: params.items,
    pendingExternalFolderShortcuts: params.pendingExternalFolderShortcuts,
    gapsAndWarnings: params.gapsAndWarnings,
    scannedFolderIds: params.scannedFolderIds ?? [],
    knownInternalFolderIds: params.knownInternalFolderIds ?? [],
    failedFolders: params.failedFolders ?? [],
    resumeQueue: params.resumeQueue ?? [],
    isPartial: params.isPartial ?? false,
    isTruncatedByLimit: params.isTruncatedByLimit ?? false,
    maxFilesLimit: params.maxFilesLimit,
    truncatedWarning: params.truncatedWarning,
    observedShortcutTargets: params.observedShortcutTargets ?? {},
  };
}

// ============================================================================
// Scoped Persistent External Folder Whitelist (Account + Root Folder Isolation)
// ============================================================================

export type ScopedWhitelistStore = Record<string, Record<string, import('../types/models').DriveExternalWhitelistEntry>>;

const WHITELIST_STORE_V2_KEY = 'medatlas_drive_ext_folder_whitelist_v2';
const LEGACY_WHITELIST_V1_KEY = 'medatlas_drive_ext_folder_whitelist_v1';

export function loadScopedWhitelistStore(storage?: Pick<Storage, 'getItem'>): ScopedWhitelistStore {
  const s = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!s) return {};
  try {
    const raw = s.getItem(WHITELIST_STORE_V2_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ScopedWhitelistStore;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore corrupt JSON
  }
  return {};
}

export function saveScopedWhitelistStore(
  store: ScopedWhitelistStore,
  storage?: Pick<Storage, 'setItem'>
): void {
  const s = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!s) return;
  try {
    s.setItem(WHITELIST_STORE_V2_KEY, JSON.stringify(store));
  } catch {
    // ignore quota
  }
}

/**
 * Migrate legacy v1 string[] whitelist into the scoped v2 store without losing previously approved IDs.
 */
export function migrateLegacyWhitelistIfNeeded(
  scopeKey: string,
  store: ScopedWhitelistStore,
  storage?: Pick<Storage, 'getItem' | 'setItem'>
): ScopedWhitelistStore {
  const s = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!s || !scopeKey) return store;
  try {
    const legacyRaw = s.getItem(LEGACY_WHITELIST_V1_KEY);
    if (!legacyRaw) return store;
    const legacyIds = JSON.parse(legacyRaw) as unknown;
    if (!Array.isArray(legacyIds) || legacyIds.length === 0) return store;

    const now = new Date().toISOString();
    const bucket = { ...(store[scopeKey] ?? {}) };
    let changed = false;
    for (const id of legacyIds) {
      if (typeof id === 'string' && id.trim() && !bucket[id]) {
        bucket[id] = {
          targetFolderId: id,
          targetFolderName: `已核准資料夾 (${id.slice(0, 8)}…)`,
          sourcePath: '既有白名單（自動遷移保留）',
          courseBucket: 'UNCLASSIFIED',
          approvedAt: now,
          updatedAt: now,
          revoked: false,
        };
        changed = true;
      }
    }
    if (!changed) return store;
    const nextStore: ScopedWhitelistStore = { ...store, [scopeKey]: bucket };
    saveScopedWhitelistStore(nextStore, s);
    return nextStore;
  } catch {
    return store;
  }
}

/**
 * Merge two scoped whitelist maps (e.g., local + appDataFolder cloud sync) using latest `updatedAt` wins.
 */
export function mergeScopedWhitelistStores(
  localStore: ScopedWhitelistStore,
  remoteStore?: ScopedWhitelistStore
): ScopedWhitelistStore {
  if (!remoteStore) return localStore;
  const merged: ScopedWhitelistStore = { ...localStore };
  for (const [scopeKey, remoteBucket] of Object.entries(remoteStore)) {
    const localBucket = { ...(merged[scopeKey] ?? {}) };
    for (const [targetId, remoteEntry] of Object.entries(remoteBucket ?? {})) {
      const existing = localBucket[targetId];
      if (!existing || (remoteEntry.updatedAt && remoteEntry.updatedAt > existing.updatedAt)) {
        localBucket[targetId] = remoteEntry;
      }
    }
    merged[scopeKey] = localBucket;
  }
  return merged;
}

export function getActiveWhitelistedFolderIds(store: ScopedWhitelistStore, scopeKey: string): string[] {
  const bucket = store[scopeKey] ?? {};
  return Object.values(bucket)
    .filter((entry) => !entry.revoked)
    .map((entry) => entry.targetFolderId);
}

// ============================================================================
// Curated Course Homepages & 3 Verified Core Knowledge Point Unit Graphs
// ============================================================================

export const COURSE_HOMEPAGE_PROFILES: CourseHomepageProfile[] = [
  {
    courseCode: 'IMMUNO_MICRO',
    titleZh: '微生物暨免疫學（微免）',
    titleEn: 'Microbiology & Immunology',
    semesterTag: '大二下核心優先',
    isStage1Priority: true,
    introduction:
      '整合先天免疫、適應性免疫（MHC / BCR / TCR / 抗原呈現）、補體系統與重要病原致病機轉，直接對應醫師一階國考「醫學（二）」高佔分科目。',
    currentTermInstructorAndSchedule: {
      status: 'pending_official_term_input',
      notice: '尚未連結本學期 ee-class 官方課表（待本人登入同步或手動匯入，系統嚴禁以歷屆課表冒充本學期授課教師與進度）。',
      historicalReferenceNote: '歷屆參考結構：免疫基礎導論 → 抗原呈現與淋巴球發育 → 效應免疫與過敏反應 → 細菌／病毒／黴菌。',
    },
    examScope: {
      currentTermStatus: 'pending_official_announcement',
      notice: '本學期正式期中／期末範圍待 ee-class 官方公告確認；下方僅列歷屆高頻單元供預習參考。',
      historicalTopics: ['MHC Class I/II 與抗原呈現路徑', 'BCR/TCR V(D)J 重組與胸腺正負篩選', '補體三大活化路徑與免疫缺陷'],
    },
    gradingPolicy: {
      currentTermStatus: 'pending_official_syllabus',
      notice: '本學期配分比例須以校方正式「課程須知（可信度 B）」為準，不得直接沿用學長姊心得。',
      historicalReference: '歷屆多含期中考、期末考與實驗跑台／小考（待匯入本學期課程須知確認）。',
    },
    seniorReflections: [
      {
        tier: 'E',
        cohort: '歷屆參考（待匯入真實 Notion／長頸鹿心得）',
        source: '可信度 E｜學長姊經驗區（非官方規定）',
        summary: '建議免疫路徑先畫出「細胞內 vs 細胞外抗原」分子流向圖（TAP / CLIP / HLA-DM），再刷歷屆考古驗證陷阱選項。',
        disclaimer: '此欄屬可信度 E 個人修課經驗，絕非官方考試範圍或評分規定。',
      },
    ],
    recommendedStudyMethods: [
      '步驟 1：先看免疫機轉互動圖（MHC Class I vs II 路徑分流）建立空間直覺',
      '步驟 2：閱讀本學期教師簡報並標註英文關鍵縮寫（TAP、Ii、CLIP、HLA-DM）',
      '步驟 3：切換「只看老師簡報 → 加入歷屆共筆 → 加入考古考點」比對考點差異',
    ],
    labAndSpotterGuide: ['革蘭氏染色與培養基判讀', 'ELISA / 流式細胞儀免疫檢驗判讀'],
    featuredUnitIds: ['unit_immuno_mhc'],
  },
  {
    courseCode: 'INT',
    titleZh: '整合基礎醫學（INT／人導：組織與胚胎）',
    titleEn: 'Integrated Basic Sciences — Histology & Embryology',
    semesterTag: '大二下核心優先',
    isStage1Priority: true,
    introduction:
      '涵蓋組織學（上皮、結締組織、軟骨硬骨、神經肌肉組織）與早期胚胎發育，強調顯微切片辨識、膠原纖維型別與臨床結締組織疾病連結。',
    currentTermInstructorAndSchedule: {
      status: 'pending_official_term_input',
      notice: '本學期教師名單與週次課表待本人自 ee-class 同步確認（絕不以歷年課表取代）。',
      historicalReferenceNote: '歷屆核心單元：上皮組織、結締組織與細胞外基質（ECM）、軟硬骨形成、早期胚胎三胚層分化。',
    },
    examScope: {
      currentTermStatus: 'pending_official_announcement',
      notice: '本學期正式考程範圍待官方公告；以下為歷屆高頻重點供架構預習。',
      historicalTopics: ['結締組織細胞（Fibroblast / Mast cell / Macrophage）', 'Type I–IV Collagen 合成與臨床疾病（Scurvy / OI / EDS）', '胚胎摺疊與體節分化'],
    },
    gradingPolicy: {
      currentTermStatus: 'pending_official_syllabus',
      notice: '實際成績比重須待本學期課程須知（可信度 B）匯入核對。',
      historicalReference: '歷屆常分筆試與組織數位玻片跑台兩大部分（待官方文件確認）。',
    },
    seniorReflections: [
      {
        tier: 'E',
        cohort: '歷屆參考（待匯入真實 Notion／長頸鹿心得）',
        source: '可信度 E｜學長姊經驗區（非官方規定）',
        summary: '組織學切忌只背文字，必須搭配數位玻片看 H&E／Masson trichrome 染色特徵與膠原排列方向。',
        disclaimer: '此欄屬可信度 E 個人修課經驗，絕非官方考試規定。',
      },
    ],
    recommendedStudyMethods: [
      '先整理 Type I / II / III / IV 膠原蛋白分佈與染色特性（網狀纖維嗜銀染色）',
      '將生化合成步驟（Prolyl hydroxylase 需 Vitamin C）與臨床疾病（壞血病、成骨不全、Ehlers-Danlos）串聯',
      '以遮罩自測（Occlusion）遮住數位玻片標示進行主動回憶',
    ],
    labAndSpotterGuide: ['H&E 疏鬆 vs 緻密規則結締組織辨識', '嗜銀染色（Silver stain）辨識 Type III 網狀纖維', '彈性纖維 Verhoeff 染色'],
    featuredUnitIds: ['unit_int_connective_tissue'],
  },
  {
    courseCode: 'MUS',
    titleZh: '肌肉骨骼系統（MUS／肌骨：大體解剖與骨科基礎）',
    titleEn: 'Musculoskeletal System — Gross Anatomy',
    semesterTag: '大二下核心優先',
    isStage1Priority: true,
    introduction:
      '深入學習上肢、下肢與背部骨骼、肌肉起止點、周圍神經支配、血管通道與高頻神經損傷臨床表現，對應醫學（一）大體解剖重點。',
    currentTermInstructorAndSchedule: {
      status: 'pending_official_term_input',
      notice: '本學期授課進度與解剖實驗分組待匯入本學期官方課表（禁止沿用舊學年度時程）。',
      historicalReferenceNote: '歷屆涵蓋肩胛帶、臂神經叢、前臂屈伸室、手部內在肌（DAB/PAD）、下肢與背部。',
    },
    examScope: {
      currentTermStatus: 'pending_official_announcement',
      notice: '本學期正式考點範圍以校方正式公告（可信度 A/B）為準。',
      historicalTopics: ['旋轉肌袖與四邊空間', '前臂前側室（Median/Ulnar）與後側室（Radial/PIN）', '手部骨間肌 DAB/PAD、蚓狀肌與 Froment sign'],
    },
    gradingPolicy: {
      currentTermStatus: 'pending_official_syllabus',
      notice: '實際筆試與大體跑台計分規則待本學期正式文件確認。',
      historicalReference: '歷屆常含筆試、解剖跑台（Pin test）與申覆規則（如多重正解擇一給分）。',
    },
    seniorReflections: [
      {
        tier: 'E',
        cohort: '歷屆參考（待匯入真實 Notion／長頸鹿心得）',
        source: '可信度 E｜學長姊經驗區（非官方規定）',
        summary: '上肢神經支配抓準「例外原則」：前臂前室除 FCU 與尺側半 FDP 外全歸正中神經；手部內在肌除 LOAF 外全歸尺神經。',
        disclaimer: '此欄屬可信度 E 個人經驗，絕非官方規則。',
      },
    ],
    recommendedStudyMethods: [
      '先開啟「解剖與機轉」3D 上肢圖譜（已整合官方 BodyParts3D 4.0 共 88 個雙側模型含前臂與手部骨間肌）確認空間層次',
      '用 3D 解剖跑台模式自測神經支配與臨床神經損傷題',
      '比對校內申覆題（如 M123 #44）確認老師口徑與國考標準差異',
    ],
    labAndSpotterGuide: ['3D 上肢骨骼／前臂肌／手部骨間肌跑台（已內建 88 GLB）', '神經通道（肘隧道、腕隧道、Guyon canal、解剖鼻煙壺）實作定位'],
    featuredUnitIds: ['unit_mus_forearm_hand'],
  },
  {
    courseCode: 'INF',
    titleZh: '感染醫學（INF）',
    titleEn: 'Infectious Diseases',
    semesterTag: '後續擴充排程',
    isStage1Priority: false,
    introduction: '預留架構：銜接微免與臨床抗生素／感染內科，待完成 Drive 清冊盤點後自動匯入對應教材。',
    currentTermInstructorAndSchedule: {
      status: 'pending_official_term_input',
      notice: '尚未進入該學期課程，待後續授權盤點匯入。',
      historicalReferenceNote: '預留欄位。',
    },
    examScope: { currentTermStatus: 'pending_official_announcement', notice: '待開課後填入。', historicalTopics: [] },
    gradingPolicy: { currentTermStatus: 'pending_official_syllabus', notice: '待開課後填入。', historicalReference: '待匯入。' },
    seniorReflections: [],
    recommendedStudyMethods: ['可先完成微免核心單元，未來自動跨科串聯病原與抗生素。'],
    labAndSpotterGuide: [],
    featuredUnitIds: [],
  },
  {
    courseCode: 'PUL',
    titleZh: '呼吸系統（PUL）',
    titleEn: 'Pulmonary System',
    semesterTag: '後續擴充排程',
    isStage1Priority: false,
    introduction: '預留架構：胸腔解剖、肺生理與呼吸病理整合課程。',
    currentTermInstructorAndSchedule: {
      status: 'pending_official_term_input',
      notice: '尚未進入該學期課程，待後續授權盤點匯入。',
      historicalReferenceNote: '預留欄位。',
    },
    examScope: { currentTermStatus: 'pending_official_announcement', notice: '待開課後填入。', historicalTopics: [] },
    gradingPolicy: { currentTermStatus: 'pending_official_syllabus', notice: '待開課後填入。', historicalReference: '待匯入。' },
    seniorReflections: [],
    recommendedStudyMethods: ['預留肺通氣灌流比（V/Q）與血氣分析模組掛鉤。'],
    labAndSpotterGuide: [],
    featuredUnitIds: [],
  },
  {
    courseCode: 'YEAR3',
    titleZh: '大三整合課程（藥理／病理／各系統）',
    titleEn: 'Year 3 Integrated Blocks',
    semesterTag: '後續擴充排程',
    isStage1Priority: false,
    introduction: '長期延續架構：大二下建立之 Knowledge Point 與 SRS 間隔複習將無縫延續至大三與醫師一階國考。',
    currentTermInstructorAndSchedule: {
      status: 'pending_official_term_input',
      notice: '預留大三課程空間。',
      historicalReferenceNote: '預留欄位。',
    },
    examScope: { currentTermStatus: 'pending_official_announcement', notice: '待大三開課後填入。', historicalTopics: [] },
    gradingPolicy: { currentTermStatus: 'pending_official_syllabus', notice: '待大三開課後填入。', historicalReference: '待匯入。' },
    seniorReflections: [],
    recommendedStudyMethods: ['透過既有 Knowledge Point 跨學期串聯大二基礎與大三病理藥理。'],
    labAndSpotterGuide: [],
    featuredUnitIds: [],
  },
];

for(const c of catalogue){
 const old=COURSE_HOMEPAGE_PROFILES.find(p=>p.courseCode===c.alias&&c.id!=='ANAT_LAB')
 const base=old||COURSE_HOMEPAGE_PROFILES.find(p=>p.courseCode==='YEAR3')!
 const profile:CourseHomepageProfile={...base,courseCode:old?.courseCode||c.id as DriveCourseBucket,
  titleZh:c.title,titleEn:c.en,semesterTag:c.term,
  introduction:c.id+' · '+c.term+' · 週數／學分 '+c.credits+' · '+(old?.isStage1Priority?old.introduction:'課表與考程請見首頁 M125。'),
  currentTermInstructorAndSchedule:{...base.currentTermInstructorAndSchedule,notice:'課表請見首頁 M125，授課教師以校方公告為準。'}}
 if(old)Object.assign(old,profile)
 else COURSE_HOMEPAGE_PROFILES.push(profile)
}
export function courseView(i:Pick<DriveInventoryItem,'courseBucket'|'folderPath'|'name'>){
 return i.courseBucket==='YEAR3'?m125Code('YEAR3',i.folderPath+' '+i.name):i.courseBucket
}
export const CORE_THREE_UNIT_GRAPHS: CourseUnitKnowledgeGraph[] = [
  {
    unitId: 'unit_immuno_mhc',
    course: 'IMMUNO_MICRO',
    knowledgePointId: 'kp_immuno_mhc_presentation',
    unitTitleZh: '微免｜MHC 與抗原呈現（MHC & Antigen Presentation）',
    unitTitleEn: 'MHC Class I / II & Antigen Processing Pathways',
    coreQuestion: '為何內源性抗原（病毒／腫瘤）經 TAP1/2 走 MHC Class I 活化 CD8+ T，而外源性抗原經 Invariant chain (Ii/CD74) / CLIP / HLA-DM 走 MHC Class II 活化 CD4+ T？',
    nodes: [
      {
        stage: 'teacher_slide',
        stageLabel: '教師簡報（A/C）',
        title: '教師上課簡報（動態比對 Drive 真實簡報與逐頁文字索引）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'C',
        verifiedLocation: '由真實 PDF.js／OCR 逐頁檢索動態產生',
        contentVerified: false,
        summary: '比對微免免疫簡報中之 MHC Class I/II、TAP1/2、Ii/CD74、CLIP、HLA-DM 原文段落與頁碼。',
      },
      {
        stage: 'co_note',
        stageLabel: '歷屆共筆（D）',
        title: '歷屆免疫共筆（動態比對 BCR / TCR / 抗原呈現共筆）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'D',
        verifiedLocation: '由真實 PDF.js／OCR 逐頁檢索動態產生',
        contentVerified: false,
        summary: '比對歷屆微免共筆中之抗原呈現路徑、重點整理與對應頁碼。',
      },
      {
        stage: 'personal_note',
        stageLabel: '精華／個人筆記（E）',
        title: '精華／個人筆記（長頸鹿或個人免疫整理）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'E',
        verifiedLocation: '由真實教材索引動態產生',
        contentVerified: false,
        summary: '比對可信度 E 輔助整理與口訣筆記，絕不當作官方考試範圍。',
      },
      {
        stage: 'school_past_exam',
        stageLabel: '歷年校內考古（B/D）',
        title: '校內微免考古題與詳解（動態比對真實考古清冊與題庫）',
        cohortOrYear: '依實際匯入考古動態判定',
        credibilityTier: 'B',
        verifiedLocation: '由真實考古索引與題庫動態產生',
        contentVerified: false,
        summary: '僅串聯已授權匯入之真實校內微免考古題與詳解。',
      },
      {
        stage: 'moex_exam',
        stageLabel: '國考相關題（B）',
        title: '醫師一階國考相關題（醫學二・免疫）',
        cohortOrYear: '依實際匯入國考題動態判定',
        credibilityTier: 'B',
        verifiedLocation: '由真實國考索引與題庫動態產生',
        contentVerified: false,
        summary: '對應醫師一階國考免疫與抗原呈現缺陷相關試題。',
      },
      {
        stage: 'ai_variant',
        stageLabel: 'AI 變化題（F）',
        title: '即時本機 AI 變化題與推理批改',
        cohortOrYear: '本機 Ollama 即時生成',
        credibilityTier: 'F',
        verifiedLocation: '依已開啟且完成索引之真實教材頁即時生成',
        contentVerified: false,
        summary: '根據真實已讀教材頁即時生成未見變化題並診斷錯誤推理。',
      },
      {
        stage: 'active_recall_srs',
        stageLabel: '錯題與間隔複習',
        title: '個人錯題與 FSRS 間隔複習排程',
        cohortOrYear: '個人學習紀錄',
        credibilityTier: 'F',
        verifiedLocation: 'KP: kp_immuno_mhc_presentation',
        contentVerified: false,
        summary: '依真實作答紀錄與 Anki 知識卡動態更新複習排程（不含測試熟練度）。',
      },
    ],
    conflicts: [
      {
        id: 'conf_immuno_cross_presentation',
        topic: '樹突細胞交叉呈現（Cross-presentation）是否納入期中必考範圍',
        course: 'IMMUNO_MICRO',
        leftSource: {
          tier: 'C',
          year: '歷屆簡報',
          version: '歷年免疫簡報',
          label: '歷年教師簡報',
          claim: '歷年簡報僅於備註提及 Dendritic cell 可將外源性病毒抗原經 MHC Class I 交叉呈現給 CD8+ T。',
        },
        rightSource: {
          tier: 'E',
          year: '歷屆心得',
          version: '學長姊心得',
          label: '學長姊修課心得（可信度 E）',
          claim: '提及近年國考與校內進階題常考 Cross-presentation 與病毒逃脫（CMV/HSV 抑制 TAP）。',
        },
        pendingVerificationNote: '待確認：請對照「本學期正式教師簡報（可信度 A）」是否將 Cross-presentation 列入本次考試範圍，不可直接將歷屆範圍當成本學期範圍。',
      },
    ],
    activeRecallPrompt: '請閉卷口述：為何外源性胜肽不會在 ER 內就與 MHC Class II 結合？進入酸化內體後哪一個分子負責移除 CLIP？',
    activeRecallKeyPoints: [
      'ER 中 Invariant chain (Ii / CD74) 佔據 MHC Class II 的胜肽結合槽，防止內源胜肽提早結合。',
      '在 MIIC（酸化內體）中蛋白酶將 Ii 切割殘留 CLIP 片段。',
      'HLA-DM 催化移除 CLIP 並促進高親和力外源胜肽載入 MHC Class II，再送往細胞膜呈現給 CD4+ T 細胞。',
    ],
  },
  {
    unitId: 'unit_int_connective_tissue',
    course: 'INT',
    knowledgePointId: 'kp_int_anatomical_planes',
    unitTitleZh: 'INT／人導｜結締組織（Connective Tissue & Collagen / ECM）',
    unitTitleEn: 'Connective Tissue Proper, Collagen Types I–IV & ECM',
    coreQuestion: '疏鬆與緻密結締組織、Type I–IV 膠原蛋白分佈與生合成關鍵酵素（Vitamin C 依賴羥化）如何對應臨床結締組織疾病？',
    nodes: [
      {
        stage: 'teacher_slide',
        stageLabel: '教師簡報（A/C）',
        title: '組織學教師簡報（動態比對 Drive 真實簡報與頁碼）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'C',
        verifiedLocation: '由真實 PDF.js／OCR 逐頁檢索動態產生',
        contentVerified: false,
        summary: '比對組織學簡報中之 Fibroblast、Mast cell、Collagen Type I–IV 原文與頁碼。',
      },
      {
        stage: 'co_note',
        stageLabel: '歷屆共筆（D）',
        title: '歷屆 INT 組織學與結締組織共筆',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'D',
        verifiedLocation: '由真實 PDF.js／OCR 逐頁檢索動態產生',
        contentVerified: false,
        summary: '實際解析共筆內文確認染色對照表（H&E、Masson trichrome、Silver stain）頁碼。',
      },
      {
        stage: 'personal_note',
        stageLabel: '精華／個人筆記（E）',
        title: '精華／個人筆記（結締組織與膠原整理）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'E',
        verifiedLocation: '由真實教材索引動態產生',
        contentVerified: false,
        summary: '比對可信度 E 輔助筆記。',
      },
      {
        stage: 'school_past_exam',
        stageLabel: '歷年校內考古（B/D）',
        title: '歷年 INT 組織學考古與詳解',
        cohortOrYear: '依實際匯入考古動態判定',
        credibilityTier: 'B',
        verifiedLocation: '由真實考古索引與題庫動態產生',
        contentVerified: false,
        summary: '僅串聯已授權匯入之真實校內組織學考古與詳解。',
      },
      {
        stage: 'moex_exam',
        stageLabel: '國考相關題（B）',
        title: '醫師一階國考整合（組織／生化結締組織疾病）',
        cohortOrYear: '依實際匯入國考題動態判定',
        credibilityTier: 'B',
        verifiedLocation: '由真實國考索引與題庫動態產生',
        contentVerified: false,
        summary: '對應 Marfan、Ehlers-Danlos、Osteogenesis imperfecta 等真實國考題。',
      },
      {
        stage: 'ai_variant',
        stageLabel: 'AI 變化題（F）',
        title: '即時本機 AI 變化題與玻片圖表解釋',
        cohortOrYear: '本機 Ollama 即時生成',
        credibilityTier: 'F',
        verifiedLocation: '依已開啟且完成索引之真實教材頁即時生成',
        contentVerified: false,
        summary: '根據真實已讀教材頁即時產出組織學變化題。',
      },
      {
        stage: 'active_recall_srs',
        stageLabel: '錯題與間隔複習',
        title: 'INT 個人錯題與 FSRS 排程',
        cohortOrYear: '個人學習紀錄',
        credibilityTier: 'F',
        verifiedLocation: 'KP: kp_int_anatomical_planes',
        contentVerified: false,
        summary: '依真實作答紀錄與 Anki 卡片排程。',
      },
    ],
    conflicts: [
      {
        id: 'conf_int_collagen_detail',
        topic: '膠原蛋白合成步驟之生化細節深度（INT 組織學 vs 生物化學）',
        course: 'INT',
        leftSource: {
          tier: 'C',
          year: '歷年 INT 組織簡報',
          version: 'INT 結締組織單元',
          label: 'INT 組織學簡報',
          claim: '著重細胞內（RER 羥化、糖化、前膠原三螺旋）與細胞外（前肽切除、Lysyl oxidase 交聯）兩處定位。',
        },
        rightSource: {
          tier: 'D',
          year: '歷屆共筆',
          version: '生化／組織共筆',
          label: '歷屆共筆補充（可信度 D）',
          claim: '額外列出 Menkes disease（銅缺乏影響 Lysyl oxidase）與具體 Gly-X-Y 重複序列考題。',
        },
        pendingVerificationNote: '待確認：請核對本學期 INT 教師是否將 Menkes disease 納入組織考題或留待生化考核。',
      },
    ],
    activeRecallPrompt: '請閉卷回答：Type I、II、III、IV 膠原蛋白各自最主要的分布組織與代表疾病為何？維生素 C 缺乏影響哪一個細胞內步驟？',
    activeRecallKeyPoints: [
      'Type I：骨、肌腱、真皮、角膜（缺陷 → Osteogenesis imperfecta）。',
      'Type II：透明與彈性軟骨、玻璃體。',
      'Type III：網狀纖維（嗜銀染色陽性）、血管、皮膚（缺陷 → Vascular Ehlers-Danlos）。',
      'Type IV：基底膜網狀結構（非纖維狀；缺陷 → Alport syndrome / Goodpasture syndrome 標靶）。',
      'Vitamin C 為 RER 內 Prolyl / Lysyl hydroxylase 之輔助因子，缺乏時氫鍵無法穩定三股螺旋（Scurvy）。',
    ],
  },
  {
    unitId: 'unit_mus_forearm_hand',
    course: 'MUS',
    knowledgePointId: 'kp_mus_hand_abduction',
    unitTitleZh: 'MUS／肌骨｜前臂、手掌及手指外展（Forearm, Hand & DAB/PAD）',
    unitTitleEn: 'Forearm Compartments, Intrinsic Hand Muscles & Finger Abduction',
    coreQuestion: '前臂前／後室神經支配例外、手部骨間肌（DAB/PAD）、蚓狀肌與拇收肌（Froment sign）如何構成正中／尺／橈神經損傷鑑別？',
    nodes: [
      {
        stage: 'teacher_slide',
        stageLabel: '教師簡報（A/C）',
        title: '肌骨解剖教師簡報（動態比對 Drive 真實簡報 + 3D 上肢圖譜）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'C',
        verifiedLocation: '由真實 PDF.js／OCR 逐頁檢索動態產生',
        contentVerified: false,
        summary: '比對前臂與手部解剖簡報原文與頁碼，並可對應 3D 上肢圖譜。',
      },
      {
        stage: 'co_note',
        stageLabel: '歷屆共筆（D）',
        title: '歷屆肌骨解剖共筆（動態比對 M120 共筆08 等真實檔案）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'D',
        verifiedLocation: '由真實 PDF.js／OCR 逐頁檢索動態產生',
        contentVerified: false,
        summary: '比對真實共筆內文之骨間肌（DAB/PAD）、尺／正中／橈神經支配與頁碼。',
      },
      {
        stage: 'personal_note',
        stageLabel: '精華／個人筆記（E）',
        title: '精華／個人筆記（上肢神經與肌肉整理）',
        cohortOrYear: '依實際掃描教材動態判定',
        credibilityTier: 'E',
        verifiedLocation: '由真實教材索引動態產生',
        contentVerified: false,
        summary: '比對可信度 E 輔助筆記。',
      },
      {
        stage: 'school_past_exam',
        stageLabel: '歷年校內考古（B/D）',
        title: '歷年肌骨解剖考古與申覆紀錄',
        cohortOrYear: '依實際匯入考古動態判定',
        credibilityTier: 'B',
        verifiedLocation: '由真實考古索引與題庫動態產生',
        contentVerified: false,
        summary: '僅串聯已授權匯入之真實校內肌骨考古與申覆更正紀錄。',
      },
      {
        stage: 'moex_exam',
        stageLabel: '國考相關題（B）',
        title: '醫師一階國考相關題（醫學一・大體解剖）',
        cohortOrYear: '依實際匯入國考題動態判定',
        credibilityTier: 'B',
        verifiedLocation: '由真實國考索引與題庫動態產生',
        contentVerified: false,
        summary: '對應高位／低位尺神經、正中神經與 PIN 損傷相關國考題。',
      },
      {
        stage: 'ai_variant',
        stageLabel: 'AI 變化題（F）',
        title: '即時本機 AI 變化題＋ 3D 上肢跑台驗證',
        cohortOrYear: '本機 Ollama + 3D GLB',
        credibilityTier: 'F',
        verifiedLocation: '依已開啟且完成索引之真實教材頁即時生成',
        contentVerified: false,
        summary: '根據真實已讀教材頁與 3D 上肢模型即時出題。',
      },
      {
        stage: 'active_recall_srs',
        stageLabel: '錯題與間隔複習',
        title: 'MUS 個人錯題與 FSRS 排程',
        cohortOrYear: '個人學習紀錄',
        credibilityTier: 'F',
        verifiedLocation: 'KP: kp_mus_hand_abduction',
        contentVerified: false,
        summary: '依真實作答紀錄與影片書籤動態排程。',
      },
    ],
    conflicts: [
      {
        id: 'conf_mus_fpb_innervation',
        topic: '拇短屈肌（Flexor pollicis brevis, FPB）神經支配描述差異',
        course: 'MUS',
        leftSource: {
          tier: 'C',
          year: "標準教科書 / Gray's 42nd Ed.",
          version: "Moore / Gray's",
          label: '標準解剖參考（可信度 C）',
          claim: 'FPB 具雙重支配：淺頭由正中神經反支（Recurrent branch of median n.）支配，深頭由尺神經深支支配。',
        },
        rightSource: {
          tier: 'E',
          year: '歷屆速記口訣',
          version: 'LOAF 簡記',
          label: '學長姊速記口訣（可信度 E）',
          claim: '以 LOAF 統稱 FPB 歸正中神經，未特別拆開深頭由尺神經支配。',
        },
        pendingVerificationNote: '待確認：考題若僅問「大魚際肌主要由哪條神經支配」答正中神經；若細問「FPB 深頭」或「常見變異雙重支配」，須依標準解剖口徑作答。',
      },
    ],
    activeRecallPrompt: '請閉卷回答：為何尺神經在腕部 Guyon canal 受損時，患者捏紙會出現 Froment sign 陽性？哪一條肌肉被拿來代償？',
    activeRecallKeyPoints: [
      '尺神經深支支配拇收肌（Adductor pollicis）與全部骨間肌（DAB/PAD）。',
      '尺神經受損後拇收肌無力，無法以拇指內收夾緊紙張。',
      '患者改由正中神經前骨間分支（AIN）支配的拇長屈肌（FPL）用力屈曲拇指 IP 關節代償，即為 Froment sign 陽性。',
    ],
  },
];

  function buildItem(
    file: RawDriveFile,
    folderPath: string,
    opts: {
      overrideName?: string;
      isShortcut: boolean;
      shortcutId?: string;
      resolvedTargetId?: string;
      resolvedTargetMimeType?: string;
      resolvedTargetResourceKey?: string;
      shortcutResolutionStatus: DriveInventoryItem['shortcutResolutionStatus'];
      canDownload: boolean;
    }
  ): DriveInventoryItem {
    const displayName = opts.overrideName ?? file.name;
    const mime = opts.resolvedTargetMimeType ?? file.mimeType;
    const courseBucket = detectCourseBucket(folderPath, displayName);
    const { category, credibilityTier, classification } = detectMaterialCategoryAndCredibility(folderPath, displayName);
    const finalCls: MaterialClassification = opts.canDownload ? classification : 'view_only';
    return {
      id: opts.resolvedTargetId ?? file.id,
      name: displayName,
      originalSourceName: file.name,
      mimeType: mime,
      formatKind: detectFileFormatKind(mime, displayName),
      gradeTerm: detectGradeTerm(folderPath, displayName),
      cohortYear: extractCohortYear(folderPath, displayName),
      courseBucket,
      discipline: detectDiscipline(folderPath, displayName),
      chapterHint: detectChapterHint(displayName),
      category,
      credibilityTier,
      classification: finalCls,
      folderPath,
      sizeBytes: file.size ? Number(file.size) : undefined,
      modifiedTime: file.modifiedTime,
      version: file.version,
      md5Checksum: file.md5Checksum,
      resourceKey: opts.resolvedTargetResourceKey ?? file.resourceKey,
      webViewLink: file.webViewLink,
      canDownload: opts.canDownload,
      viewOnlyRestricted: !opts.canDownload,
      isShortcut: opts.isShortcut,
      shortcutId: opts.shortcutId,
      resolvedTargetId: opts.resolvedTargetId,
      resolvedTargetMimeType: opts.resolvedTargetMimeType,
      resolvedTargetResourceKey: opts.resolvedTargetResourceKey,
      shortcutResolutionStatus: opts.shortcutResolutionStatus,
      contentVerified: false,
      linkedKnowledgePointIds: [],
      sourceOrigin: 'google_drive_api',
    };
  }


// Walk down from the authorized root. Shared Drive metadata can omit parents.
export async function findNearbyWordFiles(params:{
  accessToken:string; account:string; root:string; rootKey?:string
  imageId:string; shortcutId?:string; inventory?:DriveInventoryReport|null; path:string
}):Promise<DriveInventoryItem[]> {
  const {accessToken,root,imageId,shortcutId,path}=params
  const api='https://www.googleapis.com/drive/v3/files'
  const folderMime='application/vnd.google-apps.folder'
  const docMime='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  const fields='id,name,parents,trashed,mimeType,resourceKey,version,modifiedTime,capabilities(canDownload),shortcutDetails(targetId,targetMimeType,targetResourceKey)'
  const scope=buildWhitelistScopeKey(params.account,root)
  const approved=new Set(getActiveWhitelistedFolderIds(loadScopedWhitelistStore(),scope))
  const valid=(id:string)=>/^[\w-]+$/.test(id)
  const keys:Record<string,string>={}
  if(params.rootKey)keys[root]=params.rootKey
  async function get(url:string,id:string){
    if(!valid(id))throw Error('教材識別碼有誤')
    const res=await driveApiFetchWithRetry(url,accessToken,{
      resourceKeys:keys[id]?{[id]:keys[id]}:{},maxRetries:2
    })
    if(!res.ok)throw Error(res.status===401?'請重新連線唯讀教材庫':'無法查找解答（Drive '+res.status+'）')
    return res.json()
  }

  const parts=path.split('/')
  if(parts.length>18)throw Error('資料夾層級過多，請手動載入解答')
  const result:DriveInventoryItem[]=[]
  let id=root
  const seen=new Set([id])
  for(let depth=0;depth<parts.length;depth++){
    if(!valid(id))throw Error('資料夾識別碼有誤')
    const last=depth===parts.length-1
    const docs=depth>=parts.length-2
    const types=["mimeType = 'application/vnd.google-apps.shortcut'",last?"mimeType contains 'image/'":"mimeType = '"+folderMime+"'"]
    if(docs)types.push("mimeType = '"+docMime+"'")
    const query="'"+id+"' in parents and trashed = false and ("+types.join(' or ')+")"
    const folder={id,path:parts.slice(0,depth+1).join('/')}
    const files:RawDriveFile[]=[]
    const search=new URLSearchParams({q:query,fields:'nextPageToken,incompleteSearch,files('+fields+')',
      pageSize:'200',supportsAllDrives:'true',includeItemsFromAllDrives:'true'})
    for(let page=0; ;page++){
      if(page>=20)throw Error('資料夾過大，請改用手動選擇 DOCX')
      const data:{files?:RawDriveFile[];nextPageToken?:string;incompleteSearch?:boolean}=await get(api+'?'+search,folder.id)
      if(data.incompleteSearch)throw Error('Drive 搜尋不完整，請重試')
      files.push(...(data.files||[]))
      if(docs)for(const file of data.files||[]){
        const link=file.shortcutDetails
        if((link?.targetMimeType||file.mimeType)!==docMime)continue
        if(link&&!link.targetId)continue
        // A shortcut's version and download flags do not describe its target.
        result.push(buildItem(link?{id:link.targetId!,name:file.name,mimeType:docMime}:file,folder.path,{
          isShortcut:!!link,shortcutId:link?file.id:undefined,resolvedTargetId:link?.targetId,
          resolvedTargetResourceKey:link?.targetResourceKey,shortcutResolutionStatus:link?'resolved':'not_shortcut',
          canDownload:link?true:file.capabilities?.canDownload===true
        }))
      }
      if(!data.nextPageToken)break
      search.set('pageToken',data.nextPageToken)
    }
    if(last){
      if(!files.some(f=>shortcutId?f.id===shortcutId&&f.shortcutDetails?.targetId===imageId:
        f.id===imageId||f.shortcutDetails?.targetId===imageId))throw Error('找不到原圖或捷徑已變更，請更新清冊')
      break
    }
    const next=parts[depth+1].replace(/ \[捷徑\]$/,'')
    const matches=files.filter(f=>(f.shortcutDetails?.targetMimeType||f.mimeType)===folderMime&&f.name.trim()===next)
    if(matches.length!==1)throw Error('找不到唯一的圖片資料夾，請更新清冊或手動選擇解答')
    const child=matches[0],link=child.shortcutDetails
    id=link?.targetId||child.id
    if(link){
      const previous=params.inventory?.observedShortcutTargets?.[child.id]
      if(!link.targetId||(previous&&previous!==id)||(!approved.has(id)&&!params.inventory?.knownInternalFolderIds?.includes(id)))
        throw Error('資料夾捷徑尚未核准或目標已變更，請到教材庫重新確認')
    }
    if(seen.has(id))throw Error('資料夾捷徑循環')
    seen.add(id)
    const key=link?.targetResourceKey||child.resourceKey
    if(key)keys[id]=key
  }
  return result
}
