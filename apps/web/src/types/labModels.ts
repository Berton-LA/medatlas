/**
 * MedAtlas Stage 5 — Medical Lab Center, Real Histology/Pathology Slide Gallery,
 * Active Recall Image Recognition, OSPE Timed Spotter & Personalized Visual Memory Models.
 *
 * STRICT DATA INTEGRITY & PRIVACY RULES:
 * - Completely separated from test schematic SVGs in InteractiveLabs.
 * - Optical microscope magnification is strictly separated from digital zoom.
 * - Images with embedded answer labels CANNOT enter formal OSPE exam until `answerMaskConfirmed === true`.
 * - Same original image crops share `originImageGroupId` and NEVER count as independent unseen images.
 */

export type LabCourseId =
  | 'histology'
  | 'pathology'
  | 'immuno_micro'
  | 'gross_anatomy'
  | 'neuro_anatomy'
  | 'physiology';

export type LabCredibilityTier = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export interface LabExamScope {
  id: string;
  name: string;
  unitNames: string[];
  targetDate?: string;
  notes?: string;
}

export interface LabDigitalSlidePortal {
  id: string;
  label: string;
  url: string;
  requiresCampusNetwork: boolean;
  networkNote: string;
}

export interface LabCourseConfig {
  id: LabCourseId;
  titleZh: string;
  titleEn: string;
  driveFolderKeywords: string[];
  examScopes: LabExamScope[];
  digitalSlidePortals: LabDigitalSlidePortal[];
  studyTips: string[];
  updatedAt: string;
}

export type LabAnnotationKind =
  | 'arrow'
  | 'box'
  | 'circle'
  | 'text'
  | 'answer_mask'
  | 'freehand';

export interface LabImageAnnotation {
  id: string;
  kind: LabAnnotationKind;
  /** Normalized 0..1 coordinates relative to original image dimensions (zoom/rotation invariant) */
  u: number;
  v: number;
  u2?: number;
  v2?: number;
  w?: number;
  h?: number;
  points?: Array<{ u: number; v: number }>;
  label?: string;
  color: string;
  /** True for teacher annotations vs personal annotations */
  isTeacherAnnotation?: boolean;
  /** For answer_mask: temporarily revealed during study */
  revealed?: boolean;
}

export type LabSpecimenSourceType =
  | 'gdrive_image'
  | 'gdrive_pdf_page'
  | 'gdrive_pptx_image'
  | 'gdrive_docx_image'
  | 'local_upload';

export type LabSpecimenVerificationStatus =
  | 'unverified_gallery_only'
  | 'answer_verified'
  | 'mask_confirmed_exam_ready';

export type LabImageAssetRole =
  | 'real_slide'
  | 'spotter_question'
  | 'answer_sheet'
  | 'teacher_annotated'
  | 'past_exam_screenshot'
  | 'frequency_table'
  | 'handout_figure'
  | 'unclassified_image';

export type LabExamNumberTag = 'exam_1' | 'exam_2' | 'exam_3' | 'exam_4' | 'other';

export interface LabSlideSpecimen {
  id: string;
  courseId: LabCourseId;
  yearOrCohort: string;
  unitName: string;
  examScopeId?: string;
  examNumberTag?: LabExamNumberTag;
  imageAssetRole?: LabImageAssetRole;
  importBatchId?: string;
  knowledgePointIds?: string[];
  suggestedUnitName?: string;
  /** Origin source metadata (NEVER exposed during formal OSPE exam!) */
  sourceType: LabSpecimenSourceType;
  driveFileId?: string;
  driveShortcutId?: string;
  driveResourceKey?: string;
  driveVersion?: string;
  driveModifiedTime?: string;
  driveWebViewLink?: string;
  sourceMaterialId?: string;
  sourceMaterialTitle: string;
  sourcePageOrSlideNum?: number;
  sourceFolderPath?: string;
  /** Deduplication & transfer-learning integrity */
  sha256: string;
  dhash64?: string;
  /** Crops of the same original photo share originImageGroupId so they NEVER count as unseen transfer images */
  originImageGroupId: string;
  /** Verified multi-magnification group ID (linked ONLY when source confirms same slide) */
  multiMagGroupId?: string;
  /** Real microscope optical magnification (strictly separate from digital zoom!) */
  opticalMagnification: string; // e.g. '4×', '10×', '40×', '100× (oil)', '未標示'
  /** Medical taxonomy & study metadata */
  organ: string;
  tissueType: string;
  nameZh: string;
  nameEn: string;
  acceptedSynonyms: string[];
  stainMethod: string; // e.g. H&E, Masson trichrome, PAS, Silver stain, Gram stain
  keyStructures: string[];
  teacherNotes: string;
  personalNotes: string;
  highYieldExamSpots: string;
  differentialPoints: string;
  credibilityTier: LabCredibilityTier;
  verificationStatus: LabSpecimenVerificationStatus;
  /** Embedded answer protection */
  hasEmbeddedAnswerText: boolean;
  answerMaskConfirmed: boolean;
  /** Reviewed raw image and masks, including pre-existing arrows. */
  spotterSafety?: {sha:string; masks:string; safe:boolean;
    held?: string[];
    correction?: {layout:string; excluded:number[]; cut?:'shrink'|'split'; combine?:boolean; tips?:{u:number;v:number}[]};
  };
  annotations: LabImageAnnotation[];
  /** Stored image binary inside IndexedDB for offline iPad use */
  imageBlob?: Blob;
  mimeType: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  /** True when marked as reference-only (kept in gallery, excluded from formal OSPE scoring by default) */
  isReferenceOnly?: boolean;
  /** Optional slide number from CSV/notes — strictly for reference display, NEVER treated as question number */
  slideNumberHint?: string;
  createdAt: string;
  updatedAt: string;
}

export type OspeQuestionType =
  | 'identify_organ'
  | 'identify_tissue'
  | 'identify_cell'
  | 'identify_arrow_structure'
  | 'click_target_structure'
  | 'identify_stain'
  | 'explain_function'
  | 'differentiate_similar'
  | 'identify_pathology'
  | 'cross_magnification';

export interface OspeLocationSpot {
  id: string;
  label?: string;
  /** Normalized 0..1 coordinates on original image */
  u: number;
  v: number;
}

export interface OspeSubQuestion {
  topic?: string; // independent of the image gallery unit
  id: string;
  arrowLabel?: string; // e.g. 'A', 'B', '箭頭 1'
  /** Original question number from parsed DOCX answer sheet (strictly separate from slide_number!) */
  sourceQuestionNumber?: number;
  /** Stable provenance linking this sub-question to an answer document + version */
  answerDocId?: string;
  answerDocVersion?: string;
  promptZh: string;
  /** Optional target hit-box (normalized 0..1) for click_target_structure */
  targetBox?: { u: number; v: number; w: number; h: number };
  /** Confirmed multi-box / polygon hit regions for reverse-locate auto-grading */
  acceptedRegions?: OspeAcceptedRegion[];
  /** Multiple locations on the same image for a single question (同號多處) */
  locationSpots?: OspeLocationSpot[];
  /** Shared arrow/spot group ID when multiple questions share the same arrow (多題共用一位置) */
  sharedLocationGroupId?: string;
  acceptedAnswers: string[];
  explanation: string;
  verifiedByUser: boolean;
}

export interface LabOspeQuestion {
  imageVersionHash?: string;
  id: string;
  courseId: LabCourseId;
  examScopeId?: string;
  unitName: string;
  specimenId: string;
  questionType: OspeQuestionType;
  subQuestions: OspeSubQuestion[];
  yearOrCohort?: string;
  sourceRef?: string;
  answerDocId?: string;
  answerDocVersion?: string;
  slideNumberHint?: string;
  csvNote?: string;
  createdAt: string;
  updatedAt: string;
}

export type LabPracticeMode =
  | 'guided'
  | 'closed_book'
  | 'unseen_transfer'
  | 'ospe_practice'
  | 'ospe_exam';

export type OspePracticeDrillMode =
  | 'verified_pins'
  | 'original_exam'
  | 'same_image_alt_structure'
  | 'reverse_locate'
  | 'mixed_bidirectional';

export type LabSpotterOrigin =
  | 'teacher_original'
  | 'past_exam'
  | 'textbook_extension'
  | 'ai_suggested';

export interface OspeAcceptedRegion {
  id: string;
  kind: 'box' | 'polygon';
  box?: { u: number; v: number; w: number; h: number };
  polygon?: Array<{ u: number; v: number }>;
  confirmedByUser: boolean;
}

export interface LabExtendedSpotterPoint {
  structureId?: string;
  topic?: string; // independent of the image gallery unit
  id: string;
  specimenId: string;
  /** SHA-256 of the specimen image version this point was placed on */
  imageVersionHash: string;
  courseId: LabCourseId;
  unitName: string;
  /** Strictly separates teacher original vs past exam vs textbook extension vs AI suggestion */
  origin: LabSpotterOrigin;
  /** Unverified / AI suggestions are ALWAYS 'pending' — never formal answers until user confirms */
  verificationStatus: 'pending' | 'verified' | 'revoked';
  nameZh: string;
  nameEn: string;
  aliases: string[];
  identificationClues: string;
  differentialPoints: string;
  functionAndExtension?: string;
  sourceRef: string;
  sourcePageNum?: number;
  needsHigherMagOriginal?: boolean;
  /** Normalized 0..1 display points (a single structure can have multiple valid spots on one image) */
  points: OspeLocationSpot[];
  /** Confirmed acceptable hit regions for reverse-locate auto-grading (box or polygon) */
  acceptedRegions: OspeAcceptedRegion[];
  /** Private, unverified reference overlays. Ignored by grading. */
  lectureDraft?: {region:{u:number;v:number;w:number;h:number};masks:{u:number;v:number;w:number;h:number}[]};
  sharedLocationGroupId?: string;
  linkedQuestionId?: string;
  linkedMoexQuestionIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export type LabAttemptOutcome = 'correct' | 'partial' | 'incorrect' | 'blank' | 'timeout';

export type LabAssessmentKind =
  | 'naming'
  | 'reverse_locate'
  | 'reasoning'
  | 'formal_ospe'
  | 'self_eval';

export interface OspeReviewSnapshot {
  sha: string
  pins: Array<{u:number;v:number}>
  click?: {u:number;v:number}
  explanation: string
  regions: OspeAcceptedRegion[]
  target?: OspeSubQuestion['targetBox']
  prompt: string
}

export interface LabPracticeAttempt {
  reviewSnapshot?: OspeReviewSnapshot
  id: string;
  specimenId: string;
  originImageGroupId: string;
  structureKey: string; // e.g. `${courseId}::${nameEn || nameZh}`
  questionId?: string;
  extendedSpotterPointId?: string;
  courseId: LabCourseId;
  unitName: string;
  mode: LabPracticeMode;
  drillMode?: OspePracticeDrillMode;
  assessmentKind?: LabAssessmentKind;
  origin?: LabSpotterOrigin;
  /** True when the user had NEVER previously practiced this originImageGroupId */
  isUnseenImage: boolean;
  userAnswer: string;
  expectedAnswer: string;
  /** Recorded when user confuses structure A with structure B */
  confusedWithLabel?: string;
  errorReason?: string;
  outcome: LabAttemptOutcome;
  needsManualReview?: boolean;
  confidence: 1 | 2 | 3 | null;
  usedHintsCount: number;
  durationMs: number;
  createdAt: string;
}

export interface LabVisualSrsState {
  /** Keyed by specimenId or structureKey */
  id: string;
  courseId: LabCourseId;
  specimenId: string;
  structureKey: string;
  structureLabel: string;
  stabilityDays: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReviewedAt?: string;
  dueAt: string;
  familiarAttempts: number;
  familiarCorrect: number;
  unseenAttempts: number;
  unseenCorrect: number;
  avgDurationMs: number;
  lastConfidence: 1 | 2 | 3 | null;
  totalHintsUsed: number;
  confusedWithCounts: Record<string, number>;
}

export interface LabOfflinePack {
  id: string;
  name: string;
  courseId: LabCourseId;
  examScopeId?: string;
  unitNames: string[];
  specimenIds: string[];
  questionIds: string[];
  includeTeachingNotes: boolean;
  estimatedBytes: number;
  downloadedBytes: number;
  failedSpecimenIds: string[];
  status: 'draft' | 'downloading' | 'ready' | 'incomplete_evicted';
  lastVerifiedAt?: string;
  updatedAt: string;
}
