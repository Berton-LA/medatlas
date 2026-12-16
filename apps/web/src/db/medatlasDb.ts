import Dexie, { type Table } from 'dexie';
import type {
  AnkiCardRecord,
  AppSettings,
  AttemptRecord,
  ExamPaper,
  InkLayer,
  KnowledgePoint,
  LocalBackupRecord,
  Material,
  MaterialVersion,
  PendingTutorQuestion,
  Question,
  RealExamRecord,
  SrsState,
  SyncConflict,
  SyncEvent,
  VideoAsset,
  VideoBookmark,
} from '../types/models';

export interface StoredDriveInventoryRecord {
  id: 'singleton' | `windows:${string}` | `drive:${string}`;
  generation?: number;
  through?: number;
  updatedAt: string;
  migratedFrom?: string;
  report: unknown;
}

export interface MaterialKnowledgeIndexRecord {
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
  pageCount: number;
  pageTextIndex: Record<number, import('../types/models').PageTextEntry>;
  ocrPageNums: number[];
  indexedAt: string;
  status: 'indexed' | 'view_only' | 'failed';
  errorMessage?: string;
}

export interface ManualUnitOverrideRecord {
  id: string; // `${unitId}::${stage}`
  unitId: string;
  stage: string;
  driveFileId?: string;
  materialId?: string;
  pageNum?: number;
  customTitle?: string;
  customNote?: string;
  verifiedByUser: boolean;
  updatedAt: string;
}

import type {
  LabCourseConfig,
  LabExtendedSpotterPoint,
  LabOfflinePack,
  LabOspeQuestion,
  LabPracticeAttempt,
  LabSlideSpecimen,
  LabVisualSrsState,
} from '../types/labModels';

export interface MoexCatalogRecord {
  /** Deterministic key: `${rocYear}::${sitting}::${subject}` */
  id: string;
  rocYear: number;
  gregorianYear: number;
  sitting: number; // e.g. 1 (第一次), 2 (第二次), 3 (若有)
  examCode: string;
  profession: '醫師(一)';
  subject: '醫學(一)' | '醫學(二)';
  officialSearchUrl: string;
  questionPdfUrl?: string;
  answerPdfUrl?: string;
  correctedAnswerPdfUrl?: string;
  status: 'missing' | 'imported' | 'pending_verification' | 'failed';
  importedQuestionCount: number;
  verifiedQuestionCount: number;
  answerVersion: number;
  lastCheckedAt: string;
  lastError?: string;
}

export interface TutorConversationRecord {
  /** Composite key: `${materialId}::${versionId}::p${pageNum}` */
  threadKey: string;
  materialId: string;
  versionId: string;
  pageNum: number;
  materialTitle: string;
  messages: import('../engines/aiTutorEngine').TutorChatMessage[];
  updatedAt: string;
}

export class MedAtlasDatabase extends Dexie {
  knowledgePoints!: Table<KnowledgePoint, string>;
  materials!: Table<Material, string>;
  materialVersions!: Table<MaterialVersion, string>;
  inkLayers!: Table<InkLayer, string>;
  videoAssets!: Table<VideoAsset, string>;
  videoBookmarks!: Table<VideoBookmark, string>;
  examPapers!: Table<ExamPaper, string>;
  questions!: Table<Question, string>;
  attempts!: Table<AttemptRecord, string>;
  srsStates!: Table<SrsState, string>;
  realExamRecords!: Table<RealExamRecord, string>;
  syncEvents!: Table<SyncEvent, string>;
  syncConflicts!: Table<SyncConflict, string>;
  pendingTutorQuestions!: Table<PendingTutorQuestion, string>;
  localBackups!: Table<LocalBackupRecord, string>;
  ankiCards!: Table<AnkiCardRecord, string>;
  settings!: Table<AppSettings, string>;
  driveInventories!: Table<StoredDriveInventoryRecord, string>;
  materialKnowledgeIndices!: Table<MaterialKnowledgeIndexRecord, string>;
  manualUnitOverrides!: Table<ManualUnitOverrideRecord, string>;
  // Stage 5: Medical Lab Center & Real Slide Gallery / OSPE Tables
  labCourseConfigs!: Table<LabCourseConfig, string>;
  labSpecimens!: Table<LabSlideSpecimen, string>;
  labOspeQuestions!: Table<LabOspeQuestion, string>;
  labPracticeAttempts!: Table<LabPracticeAttempt, string>;
  labVisualSrs!: Table<LabVisualSrsState, string>;
  labOfflinePacks!: Table<LabOfflinePack, string>;
  // Stage 5.1 P0 Fix: Persistent AI Tutor Conversations (per material / version / page + partial stream recovery)
  tutorConversations!: Table<TutorConversationRecord, string>;
  // Stage 6: Extended Spotter Points (同圖換考點) & MOEX ROC 100-Present Catalog
  labExtendedSpotterPoints!: Table<LabExtendedSpotterPoint, string>;
  moexCatalogEntries!: Table<MoexCatalogRecord, string>;
  // Stage 7: Grant's Dissection Videos & Anatomy Structure Cards (offline-safe personal notes & timestamps)
  grantsVideos!: Table<import('../types/anatomyVideoModels').GrantsDissectionVideoRecord, string>;
  anatomyStructures!: Table<import('../types/anatomyVideoModels').AnatomyStructureCard, string>;

  constructor(dbName = 'MedAtlasV2DB') {
    super(dbName);
    this.version(1).stores({
      knowledgePoints: 'id, subject, moexSubject, *courseIds, *blockIds',
      materials: 'id, subject, courseId, sourceType, syncStatus',
      materialVersions: 'versionId, materialId, sha256, versionNum',
      inkLayers: 'id, materialId, versionId, pageNum',
      videoAssets: 'id, subject, captionStatus',
      videoBookmarks: 'id, eventId, videoId, materialId, *knowledgePointIds, createdAt',
      examPapers: 'id, examInstanceId, year, category, holdoutForMock',
      questions: 'id, examPaperId, examInstanceId, subject, sourceCategory, parentQuestionId, *knowledgePointIds, reviewStatus',
      attempts: 'id, &eventId, questionId, deviceId, mockSessionId, createdAt, *knowledgePointIds',
      srsStates: 'knowledgePointId, dueAt',
      realExamRecords: 'id, examDate, subject',
      syncEvents: '&eventId, deviceId, entityType, entityId, createdAt, syncedAt',
      syncConflicts: 'id, entityType, entityId, resolved',
      pendingTutorQuestions: 'id, status, createdAt',
      settings: 'id',
    });
    this.version(2).stores({
      localBackups: 'id, createdAt, reason',
    });
    this.version(3).stores({
      ankiCards: 'id, materialId, versionId, pageNum, createdAt',
    });
    this.version(4).stores({
      driveInventories: 'id, updatedAt',
      materialKnowledgeIndices: 'fileId, materialId, courseBucket, category, indexedAt, status',
      manualUnitOverrides: 'id, unitId, stage, updatedAt',
    });
    this.version(5).stores({
      labCourseConfigs: 'id, updatedAt',
      labSpecimens: 'id, courseId, unitName, examScopeId, sha256, originImageGroupId, multiMagGroupId, driveFileId, verificationStatus, updatedAt',
      labOspeQuestions: 'id, courseId, examScopeId, unitName, specimenId, questionType',
      labPracticeAttempts: 'id, specimenId, originImageGroupId, structureKey, courseId, mode, outcome, createdAt',
      labVisualSrs: 'id, courseId, specimenId, structureKey, dueAt',
      labOfflinePacks: 'id, courseId, status, updatedAt',
    });
    this.version(6).stores({
      tutorConversations: 'threadKey, materialId, versionId, pageNum, [materialId+versionId+pageNum], updatedAt',
    });
    this.version(7).stores({
      labExtendedSpotterPoints: 'id, specimenId, imageVersionHash, courseId, unitName, origin, verificationStatus, updatedAt',
      moexCatalogEntries: 'id, rocYear, sitting, subject, status, lastCheckedAt',
    });
    this.version(8).stores({
      grantsVideos: 'videoId, bodyRegion, accessStatus, contentVerified, isFavorite, needsReview, updatedAt',
      anatomyStructures: 'id, bodyRegion, verifiedByUser, updatedAt',
    });
  }
}

export const db = new MedAtlasDatabase();

export interface FullBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  note: string;
  data: {
    knowledgePoints: KnowledgePoint[];
    materials: Material[];
    materialVersions: Omit<MaterialVersion, 'localBlob'>[];
    inkLayers: InkLayer[];
    videoAssets: VideoAsset[];
    videoBookmarks: VideoBookmark[];
    examPapers: ExamPaper[];
    questions: Question[];
    attempts: AttemptRecord[];
    srsStates: SrsState[];
    realExamRecords: RealExamRecord[];
    syncEvents: SyncEvent[];
    syncConflicts: SyncConflict[];
    pendingTutorQuestions: PendingTutorQuestion[];
    ankiCards?: AnkiCardRecord[];
    labOspeQuestions?: import('../types/labModels').LabOspeQuestion[];
    labPracticeAttempts?: import('../types/labModels').LabPracticeAttempt[];
    labVisualSrs?: import('../types/labModels').LabVisualSrsState[];
    labExtendedSpotterPoints?: import('../types/labModels').LabExtendedSpotterPoint[];
    moexCatalogEntries?: MoexCatalogRecord[];
    grantsVideos?: import('../types/anatomyVideoModels').GrantsDissectionVideoRecord[];
    anatomyStructures?: import('../types/anatomyVideoModels').AnatomyStructureCard[];
    settings: AppSettings[];
  };
}

/**
 * Export complete human-readable JSON backup (excluding raw binary PDF blobs so it remains compact & readable).
 */
export async function exportDatabaseToJson(database: MedAtlasDatabase = db): Promise<FullBackupPayload> {
  const [
    knowledgePoints,
    materials,
    rawVersions,
    inkLayers,
    videoAssets,
    videoBookmarks,
    examPapers,
    questions,
    attempts,
    srsStates,
    realExamRecords,
    syncEvents,
    syncConflicts,
    pendingTutorQuestions,
    ankiCards,
    labOspeQuestions,
    labPracticeAttempts,
    labVisualSrs,
    labExtendedSpotterPoints,
    moexCatalogEntries,
    grantsVideos,
    anatomyStructures,
    settings,
  ] = await Promise.all([
    database.knowledgePoints.toArray(),
    database.materials.toArray(),
    database.materialVersions.toArray(),
    database.inkLayers.toArray(),
    database.videoAssets.toArray(),
    database.videoBookmarks.toArray(),
    database.examPapers.toArray(),
    database.questions.toArray(),
    database.attempts.toArray(),
    database.srsStates.toArray(),
    database.realExamRecords.toArray(),
    database.syncEvents.toArray(),
    database.syncConflicts.toArray(),
    database.pendingTutorQuestions.toArray(),
    database.ankiCards.toArray(),
    database.labOspeQuestions.toArray(),
    database.labPracticeAttempts.toArray(),
    database.labVisualSrs.toArray(),
    database.labExtendedSpotterPoints.toArray(),
    database.moexCatalogEntries.toArray(),
    database.grantsVideos.toArray(),
    database.anatomyStructures.toArray(),
    database.settings.toArray(),
  ]);

  const materialVersions = rawVersions.map(({ localBlob: _omit, ...rest }) => rest);

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    note: 'MedAtlas v2 可讀個人學習備份檔（不含原始教材二進位檔，僅含筆記、筆跡座標、題庫、跑台延伸考點、國考清冊、解剖影片筆記、構造卡與同步紀錄）',
    data: {
      knowledgePoints,
      materials,
      materialVersions,
      inkLayers,
      videoAssets,
      videoBookmarks,
      examPapers,
      questions,
      attempts,
      srsStates,
      realExamRecords,
      syncEvents,
      syncConflicts,
      pendingTutorQuestions,
      ankiCards,
      labOspeQuestions,
      labPracticeAttempts,
      labVisualSrs,
      labExtendedSpotterPoints,
      moexCatalogEntries,
      grantsVideos,
      anatomyStructures,
      settings,
    },
  };
}

/**
 * Restore database from a previously exported JSON backup atomically.
 */
export async function restoreDatabaseFromJson(
  payload: FullBackupPayload,
  database: MedAtlasDatabase = db
): Promise<void> {
  if (payload?.schemaVersion !== 1 || !payload.data) {
    throw new Error('不支援的備份檔案格式或版本。');
  }
  await database.transaction(
    'rw',
    [
      database.knowledgePoints,
      database.materials,
      database.materialVersions,
      database.inkLayers,
      database.videoAssets,
      database.videoBookmarks,
      database.examPapers,
      database.questions,
      database.attempts,
      database.srsStates,
      database.realExamRecords,
      database.syncEvents,
      database.syncConflicts,
      database.pendingTutorQuestions,
      database.ankiCards,
      database.labOspeQuestions,
      database.labPracticeAttempts,
      database.labVisualSrs,
      database.labExtendedSpotterPoints,
      database.moexCatalogEntries,
      database.grantsVideos,
      database.anatomyStructures,
      database.settings,
    ],
    async () => {
      await Promise.all([
        database.knowledgePoints.clear(),
        database.materials.clear(),
        database.materialVersions.clear(),
        database.inkLayers.clear(),
        database.videoAssets.clear(),
        database.videoBookmarks.clear(),
        database.examPapers.clear(),
        database.questions.clear(),
        database.attempts.clear(),
        database.srsStates.clear(),
        database.realExamRecords.clear(),
        database.syncEvents.clear(),
        database.syncConflicts.clear(),
        database.pendingTutorQuestions.clear(),
        database.ankiCards.clear(),
        database.settings.clear(),
      ]);

      await database.knowledgePoints.bulkPut(payload.data.knowledgePoints ?? []);
      await database.materials.bulkPut(payload.data.materials ?? []);
      await database.materialVersions.bulkPut(payload.data.materialVersions ?? []);
      await database.inkLayers.bulkPut(payload.data.inkLayers ?? []);
      await database.videoAssets.bulkPut(payload.data.videoAssets ?? []);
      await database.videoBookmarks.bulkPut(payload.data.videoBookmarks ?? []);
      await database.examPapers.bulkPut(payload.data.examPapers ?? []);
      await database.questions.bulkPut(payload.data.questions ?? []);
      await database.attempts.bulkPut(payload.data.attempts ?? []);
      await database.srsStates.bulkPut(payload.data.srsStates ?? []);
      await database.realExamRecords.bulkPut(payload.data.realExamRecords ?? []);
      await database.syncEvents.bulkPut(payload.data.syncEvents ?? []);
      await database.syncConflicts.bulkPut(payload.data.syncConflicts ?? []);
      await database.pendingTutorQuestions.bulkPut(payload.data.pendingTutorQuestions ?? []);
      await database.ankiCards.bulkPut(payload.data.ankiCards ?? []);
      if (payload.data.labOspeQuestions !== undefined) {
        await database.labOspeQuestions.clear();
        await database.labOspeQuestions.bulkPut(payload.data.labOspeQuestions);
      }
      if (payload.data.labPracticeAttempts !== undefined) {
        await database.labPracticeAttempts.clear();
        await database.labPracticeAttempts.bulkPut(payload.data.labPracticeAttempts);
      }
      if (payload.data.labVisualSrs !== undefined) {
        await database.labVisualSrs.clear();
        await database.labVisualSrs.bulkPut(payload.data.labVisualSrs);
      }
      if (payload.data.labExtendedSpotterPoints !== undefined) {
        await database.labExtendedSpotterPoints.clear();
        await database.labExtendedSpotterPoints.bulkPut(payload.data.labExtendedSpotterPoints);
      }
      if (payload.data.moexCatalogEntries !== undefined) {
        await database.moexCatalogEntries.clear();
        await database.moexCatalogEntries.bulkPut(payload.data.moexCatalogEntries);
      }
      if (payload.data.grantsVideos !== undefined) {
        await database.grantsVideos.clear();
        await database.grantsVideos.bulkPut(payload.data.grantsVideos);
      }
      if (payload.data.anatomyStructures !== undefined) {
        await database.anatomyStructures.clear();
        await database.anatomyStructures.bulkPut(payload.data.anatomyStructures);
      }
      await database.settings.bulkPut(payload.data.settings ?? []);
    }
  );
}
