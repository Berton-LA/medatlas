/**
 * MedAtlas Stage 7 — Grant's Dissection Videos, Anatomy Structure Cards,
 * Cross-Material Structure Hub & Multi-Layer PDF Completeness Models.
 *
 * STRICT INTEGRITY & COPYRIGHT RULES:
 * - Zero fabricated official URLs, durations, or timestamps.
 * - Institutional authentication (LWW Clinical Context) is NEVER bypassed; no passwords/cookies stored.
 * - Text-only AI models NEVER claim to have watched videos or recognized video frames.
 */

export type GrantsBodyRegion =
  | 'Back'
  | 'Upper Limb'
  | 'Thorax'
  | 'Abdomen'
  | 'Pelvis and Perineum'
  | 'Lower Limb'
  | 'Head and Neck'
  | 'Other';

export type GrantsVideoAccessStatus =
  | 'institutional_auth_required'
  | 'verified_accessible'
  | 'offline_unavailable'
  | 'unverified';

export interface GrantsVideoTimestamp {
  id: string;
  timeSec: number;
  timeLabel: string; // e.g. '03:45'
  labelZh: string;
  labelEn?: string;
  note: string;
  linkedStructureIds: string[];
  verifiedByUser: boolean;
  createdAt: string;
}

export interface GrantsDissectionVideoRecord {
  videoId: string;
  officialTitle: string;
  titleZh: string;
  chapterNumber: string;
  bodyRegion: GrantsBodyRegion;
  duration: string; // Blank until verified from official institutional view
  officialUrl: string;
  relatedStructures: string[];
  relatedKnowledgePointIds: string[];
  relatedHistologyUnits: string[];
  related3DModelIds: string[];
  relatedOspeQuestionIds: string[];
  timestamps: GrantsVideoTimestamp[];
  accessStatus: GrantsVideoAccessStatus;
  contentVerified: boolean;
  lastVerifiedAt?: string;

  // Personal study & offline-safe tracking (stored locally in IndexedDB)
  watchProgressPercent: number;
  lastManualTimeSec?: number;
  personalNotes: string;
  isFavorite: boolean;
  needsReview: boolean;
  /** Strictly false by default; only true if official platform explicitly permits iframe embedding */
  embedAllowed?: boolean;
  /** Only populated if user lawfully provides authorized subtitles/transcript; NEVER sent to cloud AI */
  authorizedSubtitleText?: string;
  sourceOrigin: 'official_collection_root' | 'official_region_index' | 'user_verified_import';
  updatedAt: string;
}

export interface AnatomyStructureCard {
  id: string;
  nameZh: string;
  nameEn: string;
  aliases: string[];
  bodyRegion: GrantsBodyRegion;
  anatomicalLocation: string;
  adjacentStructures: string;
  superficialDeepRelation: string;
  bloodSupply: string;
  innervation: string;
  physiologicalFunction: string;
  confusedWith: string[];
  clinicalCorrelation: string;
  videoReferences: Array<{
    videoId: string;
    officialTitle: string;
    timeLabel: string;
    note: string;
  }>;
  slideAndNoteRefs: Array<{
    sourceTitle: string;
    pageNum?: number;
    sourceTier: 'teacher_slide' | 'co_note' | 'personal_note';
  }>;
  relatedHistologyUnits: string[];
  related3DModelIds: string[];
  relatedKnowledgePointIds: string[];
  verifiedByUser: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PdfPageCompletenessItem {
  pageNum: number;
  textCharCount: number;
  isBlankText: boolean;
  isImageHeavy: boolean;
  detectedUrls: string[];
  labelHints: string[];
  failedError?: string;
}

export interface PdfCompletenessReport {
  materialId: string;
  fileName: string;
  expectedPages: number;
  processedPages: number;
  blankTextPages: number[];
  imageHeavyPages: number[];
  failedPages: Array<{ pageNum: number; reason: string }>;
  detectedUrls: string[];
  extractedLabelHints: string[];
  markdownIndex: string;
  isTruncatedOrCorrupt: boolean;
  warnings: string[];
  checkedAt: string;
}
