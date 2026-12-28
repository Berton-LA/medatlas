// MedAtlas v2 Core Domain Models
// Strict separation of original read-only materials and user learning records.
// Includes FutureExtensionHook for research reading (disabled in v1).

export type SubjectCode = 'INT' | 'IMMUNO_MICRO' | 'MUS';

export type MoexSubject = '醫學（一）' | '醫學（二）';

export type MaterialSyncStatus =
  | 'discovered'
  | 'downloaded'
  | 'parsed'
  | 'pending_sync'
  | 'synced_to_ipad'
  | 'auth_required'
  | 'view_only'
  | 'failed';

export type AccessPolicy =
  | 'downloadable'
  | 'view_only'
  | 'restricted_no_cloud_ai';

/**
 * Explicit user-assigned material classification for AI privacy governance.
 * Default when unknown is 'unclassified' which strictly blocks external cloud egress.
 */
export type MaterialClassification =
  | 'personal_authored'   // 個人自製教材
  | 'open_licensed'       // 公開授權教材
  | 'campus_restricted'   // 校內受限教材
  | 'view_only'           // 僅供檢視教材
  | 'unclassified';       // 權限不明（預設禁止外送）

export interface PageTextEntry {
  pageNum: number;
  text: string;
  source: 'pdfjs_text' | 'local_ocr' | 'pptx_text' | 'empty';
  charCount: number;
  extractedAt: string;
}

export interface AnkiCardRecord {
  id: string;
  materialId?: string;
  versionId?: string;
  pageNum?: number;
  front: string;
  back: string;
  tags: string[];
  sourceModel: string;
  createdAt: string;
}

export type QuestionSourceCategory =
  | 'school_past'        // 校內考古
  | 'school_recall'      // 回憶重建題
  | 'school_variant'     // 校內考點變化題
  | 'note_concept'       // 共筆觀念題
  | 'moex_official'      // 國考官方原題
  | 'moex_extension'     // 國考高頻觀念延伸題
  | 'clinical_integrated'// 臨床整合題
  | 'image_spotter';     // 圖片與跑台題

export type ScoringRuleType =
  | 'single'        // 單一正解 e.g. ["B"]
  | 'any_of'        // 多重正解擇一即給分 e.g. M123 肌骨 #44: ["B", "D"]
  | 'any_or_combo'  // 單選其一或組合均給分 e.g. 115-2 醫一 #63: ["B", "D", "BD"]
  | 'all_credit';   // 一律給分 / 送分題 e.g. 115-2 醫一 #66

export type ErrorReason =
  | 'unread'             // 未讀
  | 'forgetting'         // 遺忘
  | 'confusion'          // 概念混淆
  | 'misread'            // 誤解題意
  | 'careless'           // 粗心
  | 'english_term'       // 英文術語
  | 'visual_spatial'     // 影像辨識困難／圖像空間
  | 'application'        // 應用困難
  | 'clinical_reasoning' // 臨床推論
  | 'speed'              // 速度不足
  | 'disputed';          // 爭議

export type ExposureType = 'unseen' | 'seen_exact' | 'seen_similar';

export type VideoCaptionStatus =
  | 'unchecked'
  | 'no_captions'
  | 'network_error'
  | 'permission_denied'
  | 'time_pending_review'
  | 'verified_by_user';

export type BookmarkTag = 'teacher_emphasized' | 'confused' | 'make_question';

export interface KnowledgePoint {
  id: string;
  titleZh: string;
  titleEn: string;
  subject: SubjectCode;
  moexSubject: MoexSubject;
  courseIds: string[];
  blockIds: string[];
  examScopeIds: string[];
  whyItWorks: string;        // 步驟 1 圖解導入：先說何以如此
  keyTermsEn: string[];      // 英文術語
  confusablePoints: string[];// 易混淆點
  readingGoals: string[];    // 閱讀目標
  /** Reserved for future research-reading extension (strictly disabled in v1) */
  externalRefsReserved?: never[];
}

export interface MaterialVersion {
  versionId: string;
  materialId: string;
  versionNum: number;
  sha256: string;
  fileName: string;
  pageCount: number;
  pageFingerprints: string[]; // per-page hash/text digest for revision alignment
  /** Real per-page extracted text index (PDF.js / local OCR) for grounded AI & cross-page search */
  pageTextIndex?: Record<number, PageTextEntry>;
  discoveredAt: string;
  downloadedAt?: string;
  parsedAt?: string;
  syncedToIpadAt?: string;
  diffSummary?: {
    addedPages: number[];
    removedPages: number[];
    changedPages: number[];
    pageMapping: Record<number, number>; // oldPage -> newPage
    conflicts: string[];
    affectedQuestionIds: string[];
  };
  /** Optional local PDF blob stored in IndexedDB (never bundled in public build) */
  localBlob?: Blob;
  /** Verified SHA-256 once cross-device blob upload/download succeeds */
  syncedBlobHash?: string;
  isTestFixture?: boolean;
}

export interface Material {
  id: string;
  title: string;
  subject: SubjectCode;
  courseId: string;
  sourceType: 'eeclass' | 'gdrive' | 'local';
  externalItemId?: string;
  attachmentId?: string;
  originalUrl?: string;
  syncStatus: MaterialSyncStatus;
  accessPolicy: AccessPolicy;
  /** Explicit copyright/privacy classification; defaults to 'unclassified' (no cloud egress) */
  classification?: MaterialClassification;
  /** Must be explicitly confirmed by the user before non-restricted text can go to cloud AI */
  cloudEgressConfirmedByUser?: boolean;
  currentVersionId: string;
  lastError?: string;
  isTestFixture?: boolean;
  updatedAt: string;
}

/** Normalized PDF coordinate [0, 1] x [0, 1] anchored to MediaBox to avoid zoom/rotation drift */
export interface NormalizedPoint {
  u: number;
  v: number;
  pressure: number;
}

export type InkTool = 'pen' | 'highlighter';

export interface InkStroke {
  strokeId: string;
  tool: InkTool;
  color: string;
  widthNorm: number; // normalized stroke width relative to page width
  points: NormalizedPoint[];
  createdAt: string;
}

export interface OcclusionMask {
  maskId: string;
  u: number;
  v: number;
  w: number;
  h: number;
  labelHint?: string;
  revealed?: boolean;
}

export interface InkLayer {
  id: string; // `${materialId}::${versionId}::p${pageNum}`
  materialId: string;
  versionId: string;
  pageNum: number;
  strokes: InkStroke[];
  occlusions: OcclusionMask[];
  isBlankNotePage?: boolean;
  migratedFromVersionId?: string;
  updatedAt: string;
}

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  textOriginal: string;
  textEdited?: string;
  confidence?: number;
  source: 'official_caption' | 'manual_vtt_srt' | 'local_whisper_authorized' | 'candidate_inferred';
  needsReview: boolean;
}

export interface VideoAsset {
  lecture?: import('../engines/media15').LectureInfo;
  id: string;
  title: string;
  subject: SubjectCode;
  platform: 'youtube' | 'local_authorized' | 'campus_link';
  videoRef: string; // YouTube video ID or local handle (never private URL in public bundle)
  durationSec?: number;
  captionStatus: VideoCaptionStatus;
  captionStatusNote?: string;
  lastCheckedAt?: string;
  segments: TranscriptSegment[];
  isTestFixture?: boolean;
}

export interface VideoBookmark {
  version?:string;
  id: string;
  eventId: string;
  videoId: string;
  timestampSec: number;
  materialId?: string;
  pageNum?: number;
  knowledgePointIds: string[];
  tag: BookmarkTag;
  note: string;
  inkSnapshotNote?: string;
  createdAt: string;
}

export interface QuestionOption {
  /** Immutable stable option ID so shuffling options never creates a new question or breaks stats */
  optionId: string;
  label: 'A' | 'B' | 'C' | 'D' | 'E';
  text: string;
  explanation: string;
}

export interface ScoringRule {
  type: ScoringRuleType;
  /** Option IDs or canonical labels accepted by the official appeal/answer key */
  acceptedOptionLabels: string[];
  officialNote?: string;
  sourceRef?: string;
}

export interface ExamPaper {
  id: string;
  /** Unique exam sitting ID so blank/annotated/scanned copies of the same exam count ONLY once */
  examInstanceId: string;
  title: string;
  year: number;
  termOrSession: string;
  subject: SubjectCode | MoexSubject;
  category: 'school' | 'moex';
  /** If true, reserved exclusively for mock exams; blocked from routine practice & AI variant generation */
  holdoutForMock: boolean;
  totalPoints: number;
  durationMinutes: number;
  isTestFixture?: boolean;
}

export interface Question {
  officialEvidence?:{page?:number;group?:string;figure:boolean;missing:boolean;files:Partial<Record<'Q'|'S'|'M',string>>;hash?:string;history:{rule:ScoringRule;until:string;hash?:string}[]};
  id: string;
  examPaperId: string;
  examInstanceId: string;
  originalNumber: number;
  yearSessionLabel: string;
  subject: SubjectCode;
  sourceCategory: QuestionSourceCategory;
  /** Links variant/rewritten question back to original question ID */
  parentQuestionId?: string;
  knowledgePointIds: string[];
  stem: string;
  options: QuestionOption[];
  studyPaths?: string[]; // subject / unit / chapter / concept
  imageDataUrl?: string;
  originalAnswerLabels: string[];
  scoringRule: ScoringRule;
  difficulty: 1 | 2 | 3;
  reviewStatus: 'draft' | 'approved';
  sourceMaterialId?: string;
  sourcePageNum?: number;
  linkedBookmarkId?: string;
  linkedInteractiveModule?: 'mus-hand' | 'mus-shoulder' | 'int-planes' | 'immuno-mhc';
  pointsWeight?: number;
  isTestFixture?: boolean;
}

export interface AttemptRecord {
  id: string;
  eventId: string; // globally unique idempotency key
  deviceId: string;
  questionId: string;
  knowledgePointIds: string[];
  selectedLabels: string[];
  isCorrect: boolean;
  /** 'bonus_all_credit' awards exam points for all_credit questions WITHOUT marking mastery */
  creditType: 'earned' | 'bonus_all_credit' | 'incorrect';
  pointsEarned: number;
  pointsPossible: number;
  confidence: 1 | 2 | 3 | null; // 1=低, 2=中, 3=高
  usedHint: boolean;
  /** Answer marked with a star (e.g. correct but uncertain -> confirmation queue) */
  isStarred?: boolean;
  /** User explicitly marked this attempt as a guess */
  isGuessed?: boolean;
  /** Optional custom error reason note */
  customErrorNote?: string;
  exposureType: ExposureType;
  errorReasons: ErrorReason[];
  durationMs: number;
  measured?: boolean;
  firstOpened?: number;
  questionVersion: string;
  mode: 'study' | 'recall' | 'mock_exam' | 'wrong_review' | 'spotter';
  mockSessionId?: string;
  createdAt: string;
}

export interface SrsState {
  fsrsState?: number;
  fsrsSteps?: number;
  knowledgePointId: string;
  stabilityDays: number;
  difficulty: number; // 1..10
  reps: number;
  lapses: number;
  lastReviewedAt?: string;
  dueAt: string;
  lastRecallPassed: boolean;
  delayedCorrectCount: number;
  resolvedHighConfidenceMisconceptions: number;
}

export interface RealExamRecord {
  id: string;
  title: string;
  examDate: string;
  subject: SubjectCode | MoexSubject;
  actualScore: number;
  maxScore: number;
  actualRank?: number;
  classSize?: number;
  relatedMockScore?: number;
  notes?: string;
}

export interface SyncEvent {
  eventId: string;
  deviceId: string;
  entityType:
    | 'attempt'
    | 'ink_layer'
    | 'bookmark'
    | 'srs_state'
    | 'real_exam'
    | 'material_meta'
    | 'material_version'
    | 'subtitle'
    | 'pending_tutor_question'
    | 'anki_card'
    | 'coach'
    | 'drive_whitelist';
  entityId: string;
  op: 'upsert' | 'delete';
  payload: unknown;
  createdAt: string;
  syncedAt?: string;
}

export interface DriveExternalWhitelistEntry {
  targetFolderId: string;
  targetFolderName: string;
  targetResourceKey?: string;
  targetWebViewLink?: string;
  shortcutId?: string;
  shortcutName?: string;
  sourcePath: string;
  courseBucket: string;
  approvedAt: string;
  updatedAt: string;
  revoked?: boolean;
}

export interface SyncConflict {
  id: string;
  entityType: string;
  entityId: string;
  localVersion: unknown;
  remoteVersion: unknown;
  detectedAt: string;
  resolved: boolean;
}

export interface PendingTutorQuestion {
  id: string;
  materialId?: string;
  pageNum?: number;
  selectedText: string;
  action:
    | 'explain_m2'
    | 'compare_confusable'
    | 'hint'
    | 'new_scenario'
    | 'clinical_app'
    | 'free_question'
    | 'explain_region_figure'
    | 'active_recall_quiz'
    | 'grade_reasoning'
    | 'generate_anki_cards';
  createdAt: string;
  status: 'pending_local_ai' | 'answered';
  answer?: string;
}

export interface LocalBackupRecord {
  id: string;
  createdAt: string;
  reason: 'pre_first_sync' | 'manual';
  payload: unknown;
}

export type CloudAiProviderId = 'none' | 'gemini_free' | 'groq_free' | 'openrouter_free';

export interface AppSettings {
  id: 'singleton';
  deviceId: string;
  theme: 'light' | 'dark';
  fontScale: 'sm' | 'md' | 'lg' | 'xl';
  dailyMinutesTarget: number;
  fatigueMode: boolean;
  pencilOnlyLock: boolean;
  cloudAiEnabled: boolean; // default false (NT$0 + privacy first)
  /** Local Ollama base URL (localhost or private LAN/Tailscale only; never public internet) */
  localAiBaseUrl?: string;
  /** Selected local Ollama model tag (e.g., qwen2.5:7b-instruct, qwen2.5:1.5b) */
  localAiModel?: string;
  /** Request timeout in ms for local Ollama calls */
  localAiTimeoutMs?: number;
  /** Optional official free-tier cloud provider (API key is NEVER stored in AppSettings/Git/Drive sync) */
  cloudAiProvider?: CloudAiProviderId;
  cloudAiModel?: string;
  /** Opt-in flag: user explicitly consents to sync approved external Drive folder whitelists via private appDataFolder */
  syncExternalWhitelistToAppData?: boolean;
  /** Scoped external folder whitelists keyed by `${accountKey}::${rootFolderId}` -> `targetFolderId` -> entry */
  driveExternalFolderWhitelists?: Record<string, Record<string, DriveExternalWhitelistEntry>>;
  lastSession?: {
    materialId: string;
    pageNum: number;
    zoom: number;
    step: 1 | 2 | 3 | 4 | 5;
    updatedAt: string;
  };
  lastSyncAt?: string;
  lastCloudRevision?: number;
  lastCloudModifiedTime?: string;
  driveConnected: boolean;
  /** MedAtlas 2.0: Explore vs Focus mode (shares all data, preserves active state) */
  uiMode?: 'explore' | 'focus';
  /** Original closable learning assistant (MedAtlas Study Buddy — 小脈 Pulso) */
  studyBuddyEnabled?: boolean;
  /** Toggle decorative achievement animations */
  animationsEnabled?: boolean;
  /** Knowledge Atlas explored node IDs (strictly separate from mastery) */
  exploredNodeIds?: string[];
  /** Optional next exam title and ISO date (Asia/Taipei countdown on Home) */
  nextExamTitle?: string;
  nextExamDate?: string;
}
