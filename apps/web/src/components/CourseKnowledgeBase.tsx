import { materialAction } from '../engines/driveAction';
import {usable} from '../engines/unitEvidence'
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  ExternalLink,
  FileSearch,
  FolderSearch,
  GitBranch,
  Layers,
  Link2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
} from 'lucide-react';
import type {
  AnkiCardRecord,
  AttemptRecord,
  KnowledgePoint,
  Material,
  MaterialVersion,
  ExamPaper,
  Question,
  SrsState,
  SubjectCode,
} from '../types/models';
import {
  CORE_THREE_UNIT_GRAPHS,
  COURSE_HOMEPAGE_PROFILES, courseView,
  CREDIBILITY_TIER_META,
  MATERIAL_CATEGORY_LABELS,
  fetchAuthorizedDriveMaterialContent,
  type DriveCourseBucket,
  type DriveInventoryItem,
  type DriveInventoryReport,
} from '../engines/driveMaterialLibrary';
import {
  AUTH_STATE_LABELS,
  googleAuthManager,
  type AuthChannelSnapshot,
} from '../engines/googleAuthManager';
import {
  MATERIAL_LINK_STATUS_META,
  createBatchIndexingController,
  indexPdfBytesToKnowledgeStore,
  isKnowledgeIndexUpToDate,
  loadUnifiedDriveInventory,
  resolveDynamicUnitGraph,
  runBatchKnowledgeIndexing,
  searchMaterialKnowledgeIndices,
  subscribeUnifiedDriveInventory,
  type BatchIndexingController,
  type BatchIndexingProgress,
  type ResolvedDynamicUnitNode,
} from '../engines/knowledgeIndexEngine';
import {
  db,
  type ManualUnitOverrideRecord,
  type MaterialKnowledgeIndexRecord,
} from '../db/medatlasDb';

import {PageEvidence} from './PageEvidence'
interface Props {
  initialSearch?:string;
  isOnline: boolean;
  materials: Material[];
  versions: MaterialVersion[];
  knowledgePoints: KnowledgePoint[];
  questions: Question[];
  examPapers: ExamPaper[];
  attempts: AttemptRecord[];
  srsStates: SrsState[];
  ankiCards: AnkiCardRecord[];
  onOpenMaterial: (materialId: string, pageNum: number) => void;
  onOpenFetchedMaterial: (
    material: Material,
    version: MaterialVersion,
    openInReader: boolean,
    targetPageNum?: number
  ) => Promise<void>;
  onOpenQbank: (mode: 'study' | 'mock_exam' | 'wrong_review' | 'analytics') => void;
  onOpen3dLab: (subject: 'mus' | 'int' | 'immuno') => void;
  onGoToSync: () => void;
}

export const CourseKnowledgeBase: React.FC<Props> = ({
  initialSearch,
  isOnline,
  materials,
  versions,
  knowledgePoints,
  examPapers,
  questions,
  attempts,
  srsStates,
  ankiCards,
  onOpenMaterial,
  onOpenFetchedMaterial,
  onOpenQbank,
  onOpen3dLab,
  onGoToSync,
}) => {
  const [selectedCourse, setSelectedCourse] = useState<DriveCourseBucket>('IMMUNO_MICRO');
  const [activeSubView, setActiveSubView] = useState<'unit_graph' | 'course_home' | 'fulltext_search'>(initialSearch?'fulltext_search':'unit_graph');

  // Shared live Google Drive readonly OAuth snapshot (from global GoogleAuthManager)
  const [authSnap, setAuthSnap] = useState<AuthChannelSnapshot>(
    () => googleAuthManager.getSnapshot().materials_readonly
  );
  useEffect(() => {
    googleAuthManager.setOnlineStatus(isOnline);
    return googleAuthManager.subscribe((snap) => setAuthSnap(snap.materials_readonly));
  }, [isOnline]);

  // Unified IndexedDB Drive Inventory + Per-Page Knowledge Indices + Manual Overrides
  const [inventoryReport, setInventoryReport] = useState<DriveInventoryReport | null>(null);
  const [knowledgeIndices, setKnowledgeIndices] = useState<MaterialKnowledgeIndexRecord[]>([]);
  const [manualOverrides, setManualOverrides] = useState<ManualUnitOverrideRecord[]>([]);

  const reloadKnowledgeDb = async () => {
    const [inv, idxs, ovs] = await Promise.all([
      loadUnifiedDriveInventory(),
      db.materialKnowledgeIndices.toArray(),
      db.manualUnitOverrides.toArray(),
    ]);
    setInventoryReport(inv);
    setKnowledgeIndices(idxs);
    setManualOverrides(ovs);
  };

  useEffect(() => {
    void reloadKnowledgeDb();
    const unsub = subscribeUnifiedDriveInventory((rep) => {
      setInventoryReport(rep);
    });
    return unsub;
  }, []);

  // Active Recall state inside units
  const [recallAnswers, setRecallAnswers] = useState<Record<string, string>>({});
  const [recallRevealed, setRecallRevealed] = useState<Record<string, boolean>>({});

  // Full-text bilingual + medical synonym search across ALL indexed real materials
  const [searchQuery, setSearchQuery] = useState(initialSearch||'TAP1/2 Ii CD74 CLIP HLA-DM');
  const [searchAllCourses, setSearchAllCourses] = useState(!!initialSearch);

  // Manual override modal state (`${unitId}::${stage}`)
  const [editingTarget, setEditingTarget] = useState<{ unitId: string; node: ResolvedDynamicUnitNode } | null>(null);
  const [overrideSearch, setOverrideSearch] = useState('');
  const [overrideFileId, setOverrideFileId] = useState('');
  const [overridePageNum, setOverridePageNum] = useState('1');
  const [overrideNote, setOverrideNote] = useState('');

  // Per-card inline operation feedback & Token-expired inline "Reconnect & Retry"
  type NodeOpStage = 'downloading' | 'parsing' | 'indexing' | 'done' | 'auth_expired' | 'error';
  interface NodeOpFeedback {
    stage: NodeOpStage;
    message: string;
    retryAction?: () => Promise<void>;
  }
  const [nodeOpStates, setNodeOpStates] = useState<Record<string, NodeOpFeedback>>({});
  const singleOpCancelledRef = useRef<Record<string, boolean>>({});

  const setCardOp = (cardKey: string, fb: NodeOpFeedback | null) => {
    setNodeOpStates((prev) => {
      if (!fb) {
        const copy = { ...prev };
        delete copy[cardKey];
        return copy;
      }
      return { ...prev, [cardKey]: fb };
    });
  };

  /** In-place reconnect for drive.readonly (in-memory token ONLY, never localStorage/IndexedDB) and retry single file op! */
  const handleReconnectAndRetry = async (cardKey: string, retryAction?: () => Promise<void>) => {
    setCardOp(cardKey, { stage: 'downloading', message: '正在恢復 Google Drive 教材庫連線（不重掃整個教材庫）...' });
    try {
      const session = await materialAction(message => { throw Error(message); });
      if (!session) return;
      if (retryAction) {
        await retryAction();
      } else {
        setCardOp(cardKey, { stage: 'done', message: '連線已恢復，可繼續操作。' });
      }
    } catch (err) {
      setCardOp(cardKey, {
        stage: 'auth_expired',
        message: `恢復連線未完成：${err instanceof Error ? err.message : String(err)}`,
        retryAction,
      });
    }
  };

  // Background batch knowledge indexing controls
  const batchControllerRef = useRef<BatchIndexingController | null>(null);
  const [indexingBusy, setIndexingBusy] = useState(false);
  const [indexingPaused, setIndexingPaused] = useState(false);
  const [indexingProgress, setIndexingProgress] = useState<BatchIndexingProgress | null>(null);
  const [enableOcrDuringBatch, setEnableOcrDuringBatch] = useState(false);
  const [failedIndexItems, setFailedIndexItems] = useState<DriveInventoryItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const profile =
    COURSE_HOMEPAGE_PROFILES.find((p) => p.courseCode === selectedCourse) ?? COURSE_HOMEPAGE_PROFILES[0];

  const courseUnits = useMemo(
    () => CORE_THREE_UNIT_GRAPHS.filter((u) => u.course === selectedCourse),
    [selectedCourse]
  );

  // Dynamically resolve ALL unit nodes strictly from live OAuth + IndexedDB inventory + real PDF text indices
  const approvedQuestions = useMemo(() => {
    const papers = new Map(examPapers.map(p => [p.id,p]))
    return questions.filter(q => usable(q,papers.get(q.examPaperId)))
  },[questions,examPapers])
  const resolvedUnitGraphs = useMemo(() => {
    const targetUnits = courseUnits.length > 0 ? courseUnits : CORE_THREE_UNIT_GRAPHS;
    return targetUnits.map((unit) =>
      resolveDynamicUnitGraph({
        unit,
        authSnapshot: authSnap,
        inventory: inventoryReport,
        materials,
        versions,
        knowledgeIndices,
        manualOverrides,
        questions: approvedQuestions,
        attempts,
        srsStates,
        ankiCards,
      })
    );
  }, [
    courseUnits,
    authSnap,
    inventoryReport,
    materials,
    versions,
    knowledgeIndices,
    manualOverrides,
    approvedQuestions,
    attempts,
    srsStates,
    ankiCards,
  ]);

  // Real-only personal learning progress (consistent across unit header & top summary bar)
  const courseProgress = useMemo(() => {
    const isSubj = selectedCourse === 'INT' || selectedCourse === 'MUS' || selectedCourse === 'IMMUNO_MICRO';
    const driveItemsForCourse = (inventoryReport?.items ?? []).filter((i) => courseView(i) === selectedCourse);
    const indexedForCourse = knowledgeIndices.filter(
      (k) => k.courseBucket === selectedCourse && k.status === 'indexed'
    );
    if (!isSubj) {
      return {
        realMaterialCount: driveItemsForCourse.length,
        indexedCount: indexedForCourse.length,
        kpCount: 0,
        dueSrs: 0,
        attemptCount: 0,
        accuracyPct: null as number | null,
        ankiCount: 0,
      };
    }
    const subj = selectedCourse as SubjectCode;
    const realLocalMats = materials.filter((m) => !m.isTestFixture && m.subject === subj && m.sourceType !== 'gdrive');
    const subjKps = knowledgePoints.filter((k) => k.subject === subj);
    const kpIdSet = new Set(subjKps.map((k) => k.id));
    const realMatIdSet = new Set(materials.filter((m) => !m.isTestFixture && m.subject === subj).map((m) => m.id));
    const nowIso = new Date().toISOString();
    const dueSrs = srsStates.filter((s) => kpIdSet.has(s.knowledgePointId) && s.dueAt <= nowIso && s.reps > 0).length;
    const subjAttempts = attempts.filter((a) => a.knowledgePointIds.some((id) => kpIdSet.has(id)));
    const correctCount = subjAttempts.filter((a) => a.isCorrect).length;
    const ankiCount = ankiCards.filter((c) => c.materialId && realMatIdSet.has(c.materialId)).length;
    return {
      realMaterialCount: driveItemsForCourse.length + realLocalMats.length,
      indexedCount: indexedForCourse.length,
      kpCount: subjKps.length,
      dueSrs,
      attemptCount: subjAttempts.length,
      accuracyPct: subjAttempts.length > 0 ? Math.round((correctCount / subjAttempts.length) * 100) : null,
      ankiCount,
    };
  }, [selectedCourse, inventoryReport, knowledgeIndices, materials, knowledgePoints, srsStates, attempts, ankiCards]);

  const inventoryItemsForCourse = useMemo(
    () => (inventoryReport?.items ?? []).filter((item) => courseView(item) === selectedCourse),
    [inventoryReport, selectedCourse]
  );

  // Full-text bilingual & medical synonym search results
  const fulltextHits = useMemo(() => {
    if (!searchQuery.trim()) return [];
    return searchMaterialKnowledgeIndices({
      indices: knowledgeIndices,
      query: searchQuery,
      courseBucket: searchAllCourses ? undefined : selectedCourse,
      maxHits: 40,
    });
  }, [knowledgeIndices, searchQuery, searchAllCourses, selectedCourse]);

  // Open a real Drive item (or already-cached same-version material) directly at a verified page number
  const handleOpenDriveItemAtPage = async (item: DriveInventoryItem, pageNum = 1, cardKey = `file_${item.id}`) => {
    setErrorMsg(null);
    singleOpCancelledRef.current[cardKey] = false;
    const matId = `mat_gdrive_${item.id}`;
    const existingMat = materials.find((m) => m.id === matId && !m.isTestFixture);
    const existingVer = versions.find(
      (v) =>
        v.materialId === matId &&
        Boolean(v.localBlob) &&
        (!item.modifiedTime || !v.discoveredAt || v.discoveredAt >= item.modifiedTime)
    );
    // Dedupe: reuse cached same-version PDF without re-downloading!
    if (existingMat && existingVer) {
      setCardOp(cardKey, { stage: 'done', message: `使用本機同版本快取直接開啟 p.${pageNum}` });
      onOpenMaterial(matId, pageNum);
      return;
    }

    if (item.viewOnlyRestricted || !item.canDownload) {
      if (item.webViewLink) window.open(item.webViewLink, '_blank', 'noopener,noreferrer');
      setCardOp(cardKey, { stage: 'done', message: '此檔案為僅供檢視（canDownload=false），已開啟官方原頁。' });
      return;
    }

    const token = await materialAction(message => setCardOp(cardKey, {
      stage: 'auth_expired', message, retryAction: () => handleOpenDriveItemAtPage(item, pageNum, cardKey),
    }));
    if (!token) return;

    setCardOp(cardKey, { stage: 'downloading', message: `下載中：「${item.name}」...` });
    try {
      const fetched = await fetchAuthorizedDriveMaterialContent({ accessToken: token, item });
      if (singleOpCancelledRef.current[cardKey]) {
        setCardOp(cardKey, null);
        return;
      }
      if (fetched.mode === 'view_only_external_link' || fetched.mode === 'external_link') {
        setCardOp(cardKey, { stage: 'done', message: fetched.notice });
        if (fetched.webViewLink) window.open(fetched.webViewLink, '_blank', 'noopener,noreferrer');
        return;
      }
      if (!fetched.bytes) {
        setCardOp(cardKey, {
          stage: 'error',
          message: '未取得可顯示的 PDF 內容。',
          retryAction: () => handleOpenDriveItemAtPage(item, pageNum, cardKey),
        });
        return;
      }

      const now = new Date().toISOString();
      const subj: SubjectCode =
        item.courseBucket === 'INT' || item.courseBucket === 'MUS' || item.courseBucket === 'IMMUNO_MICRO'
          ? item.courseBucket
          : 'INT';

      let pageTextIndex: Record<number, import('../types/models').PageTextEntry> | undefined = fetched.extractedText
        ? {
            1: {
              pageNum: 1,
              text: fetched.extractedText,
              source: 'pdfjs_text' as const,
              charCount: fetched.extractedText.length,
              extractedAt: now,
            },
          }
        : undefined;
      let pageCount = 1;

      if (fetched.mimeType === 'application/pdf') {
        const existingIdx = await db.materialKnowledgeIndices.get(item.id);
        if (isKnowledgeIndexUpToDate(existingIdx, item)) {
          pageTextIndex = existingIdx!.pageTextIndex;
          pageCount = existingIdx!.pageCount;
        } else {
          setCardOp(cardKey, { stage: 'parsing', message: `PDF.js 解析與建立逐頁索引中：「${item.name}」...` });
          try {
            const idxRec = await indexPdfBytesToKnowledgeStore({
              fileId: item.id,
              materialId: matId,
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
              onPageProgress: (done, total) => {
                if (!singleOpCancelledRef.current[cardKey]) {
                  setCardOp(cardKey, { stage: 'indexing', message: `建立索引中（${done}/${total} 頁）...` });
                }
              },
            });
            pageTextIndex = idxRec.pageTextIndex;
            pageCount = idxRec.pageCount;
            await reloadKnowledgeDb();
          } catch {
            // Reader still opens PDF even if eager indexing had partial issues
          }
        }
      }

      if (singleOpCancelledRef.current[cardKey]) {
        setCardOp(cardKey, null);
        return;
      }

      const prevVersions = versions.filter((v) => v.materialId === matId);
      const sameHashVer = prevVersions.find((v) => v.sha256 === fetched.contentSha256);
      const verNum = sameHashVer ? sameHashVer.versionNum : prevVersions.length + 1;
      const verId = sameHashVer ? sameHashVer.versionId : `ver_${matId}_v${verNum}`;

      const mat: Material = {
        id: matId,
        title: `[${item.cohortYear ?? item.courseBucket}] ${item.name.replace(/\.pdf$/i, '')}`,
        subject: subj,
        courseId: `course_${item.courseBucket.toLowerCase()}`,
        sourceType: 'gdrive',
        externalItemId: item.id,
        originalUrl: fetched.webViewLink,
        syncStatus: 'downloaded',
        accessPolicy: 'restricted_no_cloud_ai',
        classification: item.classification,
        cloudEgressConfirmedByUser: false,
        currentVersionId: verId,
        isTestFixture: false,
        updatedAt: fetched.modifiedTime ?? now,
      };

      const ver: MaterialVersion = {
        versionId: verId,
        materialId: matId,
        versionNum: verNum,
        sha256: fetched.contentSha256 ?? `drive_${item.id}`,
        fileName: fetched.fileName,
        pageCount,
        pageFingerprints: [],
        pageTextIndex,
        discoveredAt: fetched.modifiedTime ?? now,
        downloadedAt: now,
        parsedAt: pageTextIndex ? now : undefined,
        localBlob: new Blob([new Uint8Array(fetched.bytes)], { type: fetched.mimeType }),
        isTestFixture: false,
      };

      setCardOp(cardKey, { stage: 'done', message: `已完成，正在跳轉第 ${pageNum} 頁...` });
      await onOpenFetchedMaterial(mat, ver, true, pageNum);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
        setCardOp(cardKey, {
          stage: 'auth_expired',
          message: 'Google Drive Token 已過期（HTTP 401），請點擊「恢復連線並重試」直接接續開啟此檔。',
          retryAction: () => handleOpenDriveItemAtPage(item, pageNum, cardKey),
        });
      } else {
        setCardOp(cardKey, {
          stage: 'error',
          message: msg,
          retryAction: () => handleOpenDriveItemAtPage(item, pageNum, cardKey),
        });
      }
    }
  };

  /** Single-file index with inline progress, dedupe skip, cancel, and in-place reconnect+retry */
  const handleIndexSingleDriveItem = async (item: DriveInventoryItem, cardKey: string) => {
    singleOpCancelledRef.current[cardKey] = false;
    const existingIdx = await db.materialKnowledgeIndices.get(item.id);
    if (isKnowledgeIndexUpToDate(existingIdx, item)) {
      setCardOp(cardKey, { stage: 'done', message: `此版本已完成索引（共 ${existingIdx!.pageCount} 頁），已自動略過不重複建立。` });
      return;
    }
    const token = await materialAction(message => setCardOp(cardKey, {
      stage: 'auth_expired', message, retryAction: () => handleIndexSingleDriveItem(item, cardKey),
    }));
    if (!token) return;
    setCardOp(cardKey, { stage: 'downloading', message: `下載中：「${item.name}」...` });
    try {
      const ctrl = createBatchIndexingController();
      const res = await runBatchKnowledgeIndexing({
        accessToken: token,
        items: [item],
        enableOcrForScannedPages: enableOcrDuringBatch,
        controller: ctrl,
        onProgress: (p) => {
          if (singleOpCancelledRef.current[cardKey]) {
            ctrl.cancel();
            return;
          }
          setCardOp(cardKey, {
            stage: p.totalPages > 0 ? 'indexing' : 'parsing',
            message: p.totalPages > 0 ? `建立索引中（${p.currentPage}/${p.totalPages} 頁）...` : p.message,
          });
        },
      });
      await reloadKnowledgeDb();
      if (singleOpCancelledRef.current[cardKey]) {
        setCardOp(cardKey, null);
        return;
      }
      if (res.failedItems.length > 0) {
        setCardOp(cardKey, {
          stage: 'error',
          message: '此檔索引建立失敗，請重試。',
          retryAction: () => handleIndexSingleDriveItem(item, cardKey),
        });
      } else {
        setCardOp(cardKey, {
          stage: 'done',
          message: res.skippedUnchanged > 0 ? '同版本已索引，無需重複建立。' : '已完成逐頁文字索引並更新原文證據。',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
        setCardOp(cardKey, {
          stage: 'auth_expired',
          message: 'Google Drive Token 已失效（HTTP 401），請點擊「恢復連線並重試」直接接續索引本檔。',
          retryAction: () => handleIndexSingleDriveItem(item, cardKey),
        });
      } else {
        setCardOp(cardKey, {
          stage: 'error',
          message: msg,
          retryAction: () => handleIndexSingleDriveItem(item, cardKey),
        });
      }
    }
  };

  // Run background batch indexing on selected items (e.g., unit candidates or current course PDFs)
  const handleRunBatchIndexing = async (targetItems: DriveInventoryItem[]) => {
    setErrorMsg(null);
    const indexable = targetItems.filter(
      (i) => i.formatKind === 'pdf' || i.formatKind === 'google_doc' || i.formatKind === 'google_slides'
    );
    if (indexable.length === 0) {
      setErrorMsg('目前沒有可建立文字索引的 PDF／Google Docs／Slides 教材。');
      return;
    }
    const token = await materialAction(setErrorMsg);
    if (!token) return;

    const ctrl = createBatchIndexingController();
    batchControllerRef.current = ctrl;
    setIndexingBusy(true);
    setIndexingPaused(false);
    setIndexingProgress(null);

    try {
      const res = await runBatchKnowledgeIndexing({
        accessToken: token,
        items: indexable,
        enableOcrForScannedPages: enableOcrDuringBatch,
        controller: ctrl,
        onProgress: (p) => setIndexingProgress(p),
      });
      setFailedIndexItems(res.failedItems);
      await reloadKnowledgeDb();
      setStatusMsg(
        res.cancelled
          ? `已取消批次索引（已成功保存 ${res.indexedCount} 份、略過未變更 ${res.skippedUnchanged} 份，可隨時續建）。`
          : `真實教材逐頁索引完成：新建 ${res.indexedCount} 份、略過未變更 ${res.skippedUnchanged} 份、失敗 ${res.failedItems.length} 份。`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
      }
      setErrorMsg(msg);
    } finally {
      batchControllerRef.current = null;
      setIndexingBusy(false);
      setIndexingPaused(false);
    }
  };

  const handleSaveManualOverride = async (unitId: string, node: ResolvedDynamicUnitNode) => {
    const key = `${unitId}::${node.stage}`;
    const chosenDrive = inventoryReport?.items.find((i) => i.id === overrideFileId);
    const parsedPage = Math.max(1, Number(overridePageNum) || 1);
    const rec: ManualUnitOverrideRecord = {
      id: key,
      unitId,
      stage: node.stage,
      driveFileId: chosenDrive?.id || undefined,
      materialId: chosenDrive ? `mat_gdrive_${chosenDrive.id}` : node.selectedMaterialId,
      pageNum: parsedPage,
      customTitle: chosenDrive?.name,
      customNote: overrideNote.trim() || undefined,
      verifiedByUser: Boolean(chosenDrive),
      updatedAt: new Date().toISOString(),
    };
    await db.manualUnitOverrides.put(rec);
    await reloadKnowledgeDb();
    setEditingTarget(null);
    setStatusMsg(`已保存手動配對修正（${node.stageLabel} → ${chosenDrive?.name ?? '自訂'} p.${parsedPage}）。`);
  };

  const handleClearManualOverride = async (unitId: string, stage: string) => {
    await db.manualUnitOverrides.delete(`${unitId}::${stage}`);
    await reloadKnowledgeDb();
    setEditingTarget(null);
    setStatusMsg('已還原為系統自動動態匹配。');
  };

  return (
    <div className="stack-lg">
      <PageEvidence jump={onOpenMaterial} initial={initialSearch}/>
      {/* Top Banner: Live Unified Status + Navigation */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 className="section-title" style={{ margin: 0 }}>
              課程知識庫與真實 Google Drive 教材動態串聯
            </h1>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              與「同步與獨立啟用」共用單一 IndexedDB 教材清冊；所有驗證狀態、頁碼與原文證據皆由真實授權、Drive 清冊與 PDF.js／OCR 逐頁索引即時運算（絕不使用測試資料冒充）。
            </p>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              className={`btn btn-sm ${activeSubView === 'unit_graph' ? 'btn-active' : ''}`}
              onClick={() => setActiveSubView('unit_graph')}
            >
              <GitBranch size={15} /> 單元跨教材動態串聯
            </button>
            <button
              className={`btn btn-sm ${activeSubView === 'fulltext_search' ? 'btn-active' : ''}`}
              onClick={() => setActiveSubView('fulltext_search')}
            >
              <FileSearch size={15} /> 中英文醫學同義詞全文檢索 ({knowledgeIndices.filter((k) => k.status === 'indexed').length})
            </button>
            <button
              className={`btn btn-sm ${activeSubView === 'course_home' ? 'btn-active' : ''}`}
              onClick={() => setActiveSubView('course_home')}
            >
              <BookOpen size={15} /> 課程首頁與清冊 ({inventoryItemsForCourse.length})
            </button>
            <button className="btn" onClick={()=>window.dispatchEvent(new CustomEvent('ma-studio',{detail:[]}))}>教材轉遮蔽卡</button>
          </div>
        </div>

        {/* Unified Auth & Inventory Status Bar (ZERO duplicate auth required!) */}
        <div className="card-subtle row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className={`badge ${authSnap.hasValidToken ? 'badge-ok' : authSnap.everAuthorized ? 'badge-warn' : ''}`}>
              {authSnap.hasValidToken ? <ShieldCheck size={12} /> : <ShieldAlert size={12} />}
              Drive 教材授權：{AUTH_STATE_LABELS[authSnap.state]}
            </span>
            <span
              className={`badge ${
                !inventoryReport || inventoryReport.totalItems === 0
                  ? 'badge-warn'
                  : inventoryReport.isPartial || inventoryReport.isTruncatedByLimit
                    ? 'badge-warn'
                    : 'badge-ok'
              }`}
            >
              統一清冊：
              {inventoryReport
                ? `${inventoryReport.totalItems} 份（${inventoryReport.rootFolderLabel}）${
                    inventoryReport.isTruncatedByLimit
                      ? ' · ⚠ 達掃描上限未完整'
                      : inventoryReport.isPartial
                        ? ' · ⚠ 掃描未完成'
                        : ''
                  }`
                : '尚未掃描'}
            </span>
            <span className="badge badge-navy">
              已完成逐頁文字索引：{knowledgeIndices.filter((k) => k.status === 'indexed').length} 份
            </span>
            <span className="badge">
              本課程教材：{courseProgress.realMaterialCount} 份（已索引 {courseProgress.indexedCount} 份）
            </span>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={onGoToSync}>
              <FolderSearch size={13} /> 前往同步頁管理授權／掃描
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={indexingBusy || inventoryItemsForCourse.length === 0}
              onClick={() => handleRunBatchIndexing(inventoryItemsForCourse)}
              title="背景逐頁建立本課程 PDF.js／OCR 文字索引，已索引且未變更之教材會自動略過"
            >
              <RefreshCw size={13} /> 建立本課程逐頁索引 ({inventoryItemsForCourse.filter((i) => i.formatKind === 'pdf' || i.formatKind === 'google_doc').length})
            </button>
            <label className="small row" style={{ gap: 4 }}>
              <input
                type="checkbox"
                checked={enableOcrDuringBatch}
                onChange={(e) => setEnableOcrDuringBatch(e.target.checked)}
              />
              掃描版自動啟用本機 OCR
            </label>
          </div>
        </div>

        {/* Batch Indexing Live Progress + Pause / Cancel / Retry */}
        {indexingBusy && (
          <div className="card-subtle stack-xs" style={{ borderColor: 'var(--brand-navy)' }}>
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong className="small">
                {indexingPaused ? '⏸ 批次文字索引已暫停' : '⏳ 背景建立真實教材逐頁文字索引中...'}
              </strong>
              <div className="row" style={{ gap: 6 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    const c = batchControllerRef.current;
                    if (!c) return;
                    if (c.isPaused()) {
                      c.resume();
                      setIndexingPaused(false);
                    } else {
                      c.pause();
                      setIndexingPaused(true);
                    }
                  }}
                >
                  {indexingPaused ? <><Play size={13} /> 繼續</> : <><Pause size={13} /> 暫停</>}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    batchControllerRef.current?.cancel();
                    setIndexingPaused(false);
                  }}
                >
                  <Square size={13} /> 取消
                </button>
              </div>
            </div>
            {indexingProgress && (
              <div className="small muted">
                {indexingProgress.message}
                {indexingProgress.totalPages > 0 ? `（頁碼 ${indexingProgress.currentPage}/${indexingProgress.totalPages}）` : ''}
                ｜ 進度 {indexingProgress.processedFiles}/{indexingProgress.totalFiles}（略過未變更 {indexingProgress.skippedUnchanged}、失敗 {indexingProgress.failedCount}）
              </div>
            )}
          </div>
        )}

        {!indexingBusy && failedIndexItems.length > 0 && (
          <div className="notice-banner notice-warn small row-between">
            <span>⚠ 有 {failedIndexItems.length} 份教材文字索引失敗，可單獨重試。</span>
            <button className="btn btn-sm btn-primary" onClick={() => handleRunBatchIndexing(failedIndexItems)}>
              <RotateCcw size={13} /> 重試失敗教材
            </button>
          </div>
        )}

        {statusMsg && <div className="notice-banner small">{statusMsg}</div>}
        {errorMsg && <div className="notice-banner notice-warn small">⚠ {errorMsg}</div>}

        {/* Course Selector Pills */}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {COURSE_HOMEPAGE_PROFILES.map((c) => (
            <button
              key={c.courseCode}
              className={`btn btn-sm ${selectedCourse === c.courseCode ? 'btn-primary' : ''}`}
              onClick={() => setSelectedCourse(c.courseCode)}
            >
              {c.courseCode==='YEAR3'?'舊 ID 待分類':c.introduction.split(' · ')[0]} · {c.titleZh.split('（')[0]}
              {c.isStage1Priority ? ' ★' : ''}
            </button>
          ))}
        </div>

        {/* A-F Credibility Legend */}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {(['A', 'B', 'C', 'D', 'E', 'F'] as const).map((tier) => (
            <span key={tier} className={`badge ${CREDIBILITY_TIER_META[tier].badgeClass}`} title={CREDIBILITY_TIER_META[tier].description}>
              {CREDIBILITY_TIER_META[tier].label}
            </span>
          ))}
        </div>
      </section>

      {/* VIEW 1: Dynamic Cross-Material Knowledge Point Graphs */}
      {activeSubView === 'unit_graph' && (
        <section className="stack-md">
          {resolvedUnitGraphs.map(({ unit, nodes, realMaterialCount, indexedMaterialCount, verifiedNodeCount }) => {
            const unitDriveCandidates = [
              ...new Map(
                nodes.flatMap((n) => n.matchedDriveCandidates).map((item) => [item.id, item])
              ).values(),
            ];
            return (
              <div key={unit.unitId} className="card stack-md" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h2 className="section-title" style={{ margin: 0 }}>
                      {unit.unitTitleZh}
                    </h2>
                    <div className="small muted">{unit.unitTitleEn}</div>
                    <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                      <span className="badge">該科真實教材：{realMaterialCount} 份</span>
                      <span className="badge badge-navy">已完成文字索引：{indexedMaterialCount} 份</span>
                      <span className={`badge ${verifiedNodeCount > 0 ? 'badge-ok' : 'badge-warn'}`}>
                        已核對／命中節點：{verifiedNodeCount} / {nodes.length}
                      </span>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {unitDriveCandidates.length > 0 && (
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={indexingBusy}
                        onClick={() => handleRunBatchIndexing(unitDriveCandidates)}
                      >
                        <RefreshCw size={14} /> 索引本單元候選教材 ({unitDriveCandidates.length})
                      </button>
                    )}
                    <button className="btn btn-sm" onClick={() => onOpenQbank('study')}>
                      <ClipboardCheck size={14} /> 刷單元考古
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        onOpen3dLab(unit.course === 'MUS' ? 'mus' : unit.course === 'INT' ? 'int' : 'immuno')
                      }
                    >
                      <Layers size={14} /> 開啟互動機轉／3D
                    </button>
                  </div>
                </div>

                <div className="notice-banner small">
                  <strong>核心貫穿問題：</strong>
                  {unit.coreQuestion}
                </div>

                {/* 7-Stage Dynamic Nodes with 11-State Verification Badges */}
                <div className="grid-2">
                  {nodes.map((node, idx) => {
                    const meta = MATERIAL_LINK_STATUS_META[node.status];
                    const exam = node.stage==='moex_exam'||node.stage==='school_past_exam'
                    const stMeta = exam && !node.targetQuestionId && !node.evidenceHits.length ? {...meta,label:'缺已核原題',description:'尚無已核對試題。',badgeClass:'badge-warn'} :
                      exam && node.targetQuestionId ? {...meta,label:'有已核對原題',description:'已核題庫中有同知識點的原題。教材段落須另行核對。'} :
                      exam && node.evidenceHits.length ? {...meta,label:'參考段落 · 缺已核原題',description:'教材或題解僅供對照，不能當作原題。',badgeClass:'badge-warn'} :
                      !node.verifiedByManualOverride && node.evidenceHits.length ? {...meta,label:'段落命中 · 待核對',description:'僅依關鍵字比對原頁，尚無人工確認。',badgeClass:'badge-warn'} : meta;
                    const nodeKey = `${unit.unitId}::${node.stage}`;
                    const cardOp = nodeOpStates[nodeKey];
                    const cardBusy =
                      cardOp?.stage === 'downloading' ||
                      cardOp?.stage === 'parsing' ||
                      cardOp?.stage === 'indexing';
                    const canManualMap =
                      node.stage !== 'ai_variant' && node.stage !== 'active_recall_srs';

                    return (
                      <div key={node.stage} className="card-subtle stack-sm">
                        <div className="row-between" style={{ gap: 6 }}>
                          <span className="small">
                            <strong>
                              {idx + 1}. {node.stageLabel}
                            </strong>
                          </span>
                          <div className="row" style={{ gap: 4 }}>
                            <span className={`badge ${CREDIBILITY_TIER_META[node.credibilityTier].badgeClass}`}>
                              {node.stageLabel.includes('類型待核')?'來源待核':'可信度 '+node.credibilityTier}
                            </span>
                            <span className={`badge ${stMeta.badgeClass}`} title={stMeta.description}>
                              {(exam ? !!node.targetQuestionId : node.status === 'verified_evidence' && (!node.evidenceHits.length || node.verifiedByManualOverride)) ? (
                                <CheckCircle2 size={12} />
                              ) : (
                                <AlertTriangle size={12} />
                              )}{' '}
                              {stMeta.label}
                            </span>
                          </div>
                        </div>

                        <div className="small">
                          <strong>{node.title}</strong>
                          {node.selectedVersionLabel && (
                            <span className="muted"> · {node.selectedVersionLabel}</span>
                          )}
                          {node.verifiedByManualOverride && (
                            <span className="badge badge-navy" style={{ marginLeft: 6 }}>本人手動指定</span>
                          )}
                        </div>

                        <div className="small muted">{node.cohortOrYear}</div>
                        <p className="small" style={{ margin: 0 }}>{node.summary}</p>

                        {/* Real Verbatim Page Evidence Hits (Click to Jump Directly to PDF Page!) */}
                        {node.evidenceHits.length > 0 && (
                          <div className="stack-xs" style={{ paddingTop: 4 }}>
                            <div className="small"><strong>真實原文段落與頁碼證據：</strong></div>
                            {node.evidenceHits.slice(0, 4).map((hit, hIdx) => (
                              <div
                                key={`${hit.fileId}_${hit.pageNum}_${hIdx}`}
                                className="card"
                                style={{ padding: '6px 8px', fontSize: 12 }}
                              >
                                <div className="row-between" style={{ gap: 6 }}>
                                  <span>
                                    <strong>p.{hit.pageNum}</strong> · 命中詞：<code>{hit.matchedTerms.slice(0, 4).join(', ')}</code>
                                  </span>
                                  <button
                                    className="btn btn-sm btn-primary"
                                    disabled={cardBusy}
                                    onClick={() => {
                                      if (node.selectedDriveItem) {
                                        void handleOpenDriveItemAtPage(node.selectedDriveItem, hit.pageNum, nodeKey);
                                      } else if (node.selectedMaterialId) {
                                        onOpenMaterial(node.selectedMaterialId, hit.pageNum);
                                      }
                                    }}
                                  >
                                    <Link2 size={12} /> 跳至 p.{hit.pageNum}
                                  </button>
                                </div>
                                <div className="muted" style={{ marginTop: 2 }}>{hit.excerpt}</div>
                              </div>
                            ))}
                          </div>
                        )}

                        {node.notice && node.evidenceHits.length === 0 && (
                          <div className="small" style={{ color: 'var(--med-warn)' }}>
                            ℹ {node.notice}
                          </div>
                        )}

                        {/* Node Action Buttons */}
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {node.selectedDriveItem && node.status === 'view_only' && node.selectedDriveItem.webViewLink && (
                            <a
                              href={node.selectedDriveItem.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="btn btn-sm"
                            >
                              <ExternalLink size={13} /> 官方原頁檢視
                            </a>
                          )}
                          {node.selectedDriveItem && node.status !== 'view_only' && (
                            <>
                              <button
                                className="btn btn-sm btn-primary"
                                disabled={indexingBusy || cardBusy}
                                onClick={() =>
                                  void handleOpenDriveItemAtPage(node.selectedDriveItem!, node.bestPageNum ?? 1, nodeKey)
                                }
                              >
                                <BookOpen size={13} /> 開啟閱讀{node.bestPageNum ? ` (p.${node.bestPageNum})` : ''}
                              </button>
                              <button
                                className="btn btn-sm"
                                disabled={indexingBusy || cardBusy}
                                onClick={() => void handleIndexSingleDriveItem(node.selectedDriveItem!, nodeKey)}
                              >
                                <RefreshCw size={12} /> 索引本檔核對頁碼
                              </button>
                            </>
                          )}
                          {!node.selectedDriveItem && node.selectedMaterialId && (
                            <button
                              className="btn btn-sm btn-primary"
                              onClick={() => onOpenMaterial(node.selectedMaterialId!, node.bestPageNum ?? 1)}
                            >
                              <Link2 size={13} /> 開啟教材 (p.{node.bestPageNum ?? 1})
                            </button>
                          )}
                          {canManualMap && (inventoryReport?.items.length ?? 0) > 0 && (
                            <button
                              className="btn btn-sm"
                              onClick={() => {
                                setEditingTarget({ unitId: unit.unitId, node });
                                setOverrideSearch('');
                                setOverrideFileId(node.selectedDriveItem?.id ?? '');
                                setOverridePageNum(String(node.bestPageNum ?? 1));
                                setOverrideNote('');
                              }}
                            >
                              <Edit3 size={12} /> 手動修改配對
                            </button>
                          )}
                        </div>

                        {/* Inline Per-Card Visual Progress / Auth-Expired Reconnect & Retry / Error */}
                        {cardOp && (
                          <div
                            className={`notice-banner small stack-xs ${
                              cardOp.stage === 'auth_expired' || cardOp.stage === 'error' ? 'notice-warn' : ''
                            }`}
                            style={{ marginTop: 4 }}
                          >
                            <div className="row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
                              <span>
                                {cardOp.stage === 'downloading' && '⬇️ '}
                                {cardOp.stage === 'parsing' && '📄 '}
                                {cardOp.stage === 'indexing' && '🔎 '}
                                {cardOp.stage === 'done' && '✅ '}
                                {(cardOp.stage === 'auth_expired' || cardOp.stage === 'error') && '⚠️ '}
                                {cardOp.message}
                              </span>
                              <div className="row" style={{ gap: 4 }}>
                                {cardBusy && (
                                  <button
                                    className="btn btn-sm"
                                    onClick={() => {
                                      singleOpCancelledRef.current[nodeKey] = true;
                                      setCardOp(nodeKey, null);
                                    }}
                                  >
                                    取消
                                  </button>
                                )}
                                {cardOp.stage === 'auth_expired' && (
                                  <button
                                    className="btn btn-sm btn-primary"
                                    onClick={() => void handleReconnectAndRetry(nodeKey, cardOp.retryAction)}
                                  >
                                    恢復連線並重試
                                  </button>
                                )}
                                {cardOp.stage === 'error' && cardOp.retryAction && (
                                  <button
                                    className="btn btn-sm btn-primary"
                                    onClick={() => void cardOp.retryAction!()}
                                  >
                                    重試
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Side-by-Side Source Conflict Comparison */}
                {unit.conflicts.map((conf) => (
                  <div key={conf.id} className="card-subtle stack-sm" style={{ borderColor: 'var(--med-warn)' }}>
                    <div className="row-between">
                      <strong className="small">
                        <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} /> 來源差異並列對照：{conf.topic}
                      </strong>
                      <span className="badge badge-warn">待確認事項</span>
                    </div>
                    <div className="grid-2">
                      <div className="card stack-sm">
                        <span className={`badge ${CREDIBILITY_TIER_META[conf.leftSource.tier].badgeClass}`}>
                          可信度 {conf.leftSource.tier} · {conf.leftSource.year} · {conf.leftSource.version}
                        </span>
                        <strong className="small">{conf.leftSource.label}</strong>
                        <p className="small" style={{ margin: 0 }}>{conf.leftSource.claim}</p>
                      </div>
                      <div className="card stack-sm">
                        <span className={`badge ${CREDIBILITY_TIER_META[conf.rightSource.tier].badgeClass}`}>
                          可信度 {conf.rightSource.tier} · {conf.rightSource.year} · {conf.rightSource.version}
                        </span>
                        <strong className="small">{conf.rightSource.label}</strong>
                        <p className="small" style={{ margin: 0 }}>{conf.rightSource.claim}</p>
                      </div>
                    </div>
                    <div className="small" style={{ color: 'var(--med-warn)' }}>
                      <strong>待確認：</strong>
                      {conf.pendingVerificationNote}
                    </div>
                  </div>
                ))}

                {/* Built-in Unit Active Recall Check */}
                <div className="card-subtle stack-sm" style={{ borderLeft: '3px solid var(--med-ok)' }}>
                  <strong className="small">
                    <Sparkles size={14} style={{ verticalAlign: 'middle' }} /> 單元閉卷主動回憶（Active Recall 自測）
                  </strong>
                  <p className="small" style={{ margin: 0 }}>{unit.activeRecallPrompt}</p>
                  <textarea
                    className="textarea"
                    rows={2}
                    placeholder="先不看答案，輸入您的推理思路..."
                    value={recallAnswers[unit.unitId] ?? ''}
                    onChange={(e) =>
                      setRecallAnswers((prev) => ({ ...prev, [unit.unitId]: e.target.value }))
                    }
                  />
                  <div className="row" style={{ gap: 8 }}>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        setRecallRevealed((prev) => ({ ...prev, [unit.unitId]: !prev[unit.unitId] }))
                      }
                    >
                      {recallRevealed[unit.unitId] ? '隱藏參考評分要點' : '核對參考評分要點'}
                    </button>
                  </div>
                  {recallRevealed[unit.unitId] && (
                    <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                      {unit.activeRecallKeyPoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* VIEW 2: Bilingual + Medical Synonym Full-Text Search Across Indexed Real PDFs */}
      {activeSubView === 'fulltext_search' && (
        <section className="card stack-md">
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              真實教材中英文與醫學同義詞全文檢索
            </h2>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              支援跨簡報、共筆、筆記與考古搜尋同一知識點（自動展開同義詞如 TAP1/2、Ii/CD74/Invariant chain、CLIP、HLA-DM、膠原蛋白/Collagen、骨間肌/Interossei），點擊直接跳轉相符 PDF 頁碼。
            </p>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 260 }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="輸入中英文關鍵字（如 TAP1/2、Ii CD74 CLIP、HLA-DM、結締組織、骨間肌）..."
            />
            <label className="small row" style={{ gap: 4 }}>
              <input
                type="checkbox"
                checked={searchAllCourses}
                onChange={(e) => setSearchAllCourses(e.target.checked)}
              />
              跨全部課程搜尋
            </label>
          </div>

          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {['TAP1/2', 'Ii CD74 CLIP', 'HLA-DM', 'BCR TCR 抗原呈現', 'Type IV Collagen', 'Dorsal interossei Froment'].map(
              (preset) => (
                <button key={preset} className="btn btn-sm" onClick={() => setSearchQuery(preset)}>
                  <Search size={12} /> {preset}
                </button>
              )
            )}
          </div>

          {knowledgeIndices.filter((k) => k.status === 'indexed').length === 0 ? (
            <div className="notice-banner notice-warn small">
              尚未對任何真實 PDF 建立逐頁文字索引。請先點擊上方「建立本課程逐頁索引」或在閱讀器開啟任一份真實 PDF，系統就會自動寫入逐頁文字索引。
            </div>
          ) : fulltextHits.length === 0 ? (
            <div className="small muted">目前關鍵字在已建立索引的真實教材中尚無命中段落。</div>
          ) : (
            <div className="stack-xs">
              <div className="small"><strong>共命中 {fulltextHits.length} 處真實原文段落：</strong></div>
              {fulltextHits.map((hit, i) => {
                const driveItem = inventoryReport?.items.find((it) => it.id === hit.fileId);
                return (
                  <div key={`${hit.fileId}_${hit.pageNum}_${i}`} className="card-subtle stack-xs">
                    <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <div className="small">
                        <strong>{hit.fileName}</strong>{' '}
                        <span className="badge badge-navy">p.{hit.pageNum}</span>{' '}
                        <span className="badge">{hit.versionLabel}</span>{' '}
                        {hit.cohortYear && <span className="badge">{hit.cohortYear}</span>}{' '}
                        {hit.sourceType === 'local_ocr' && <span className="badge badge-warn">本機 OCR</span>}
                      </div>
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          if (driveItem) {
                            void handleOpenDriveItemAtPage(driveItem, hit.pageNum);
                          } else {
                            onOpenMaterial(hit.materialId, hit.pageNum);
                          }
                        }}
                      >
                        <Link2 size={13} /> 跳至第 {hit.pageNum} 頁
                      </button>
                    </div>
                    <div className="small muted">
                      路徑：{hit.folderPath} ｜ 命中詞：<code>{hit.matchedTerms.join(', ')}</code>
                    </div>
                    <div className="small">{hit.excerpt}</div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* VIEW 3: 12-Section Course Homepage + Shared Unified Drive Inventory */}
      {activeSubView === 'course_home' && (
        <section className="stack-md">
          <div className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 className="section-title" style={{ margin: 0 }}>
                  {profile.titleZh}（{profile.titleEn}）
                </h2>
                <span className="badge badge-navy">{profile.semesterTag}</span>
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="badge">真實教材：{courseProgress.realMaterialCount}</span>
                <span className="badge badge-navy">已建立文字索引：{courseProgress.indexedCount}</span>
                <span className="badge">知識點：{courseProgress.kpCount}</span>
                <span className="badge">到期複習：{courseProgress.dueSrs}</span>
                <span className="badge">Anki 卡：{courseProgress.ankiCount}</span>
                <span className="badge">
                  真實作答正確率：{courseProgress.accuracyPct !== null ? `${courseProgress.accuracyPct}%` : '尚無真實作答'}
                </span>
              </div>
            </div>

            <div className="grid-2">
              <div className="card-subtle stack-sm">
                <strong className="small">1. 課程介紹</strong>
                <p className="small" style={{ margin: 0 }}>{profile.introduction}</p>
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">2. 本學期教師與課表（可信度 A）</strong>
                <div className="badge badge-warn">課表可於首頁載入 · 任課資料待核</div>
                <p className="small" style={{ margin: 0 }}>{profile.currentTermInstructorAndSchedule.notice}</p>
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">3. 考試範圍（嚴格區分本學期 A vs 歷屆 C）</strong>
                <p className="small" style={{ margin: 0 }}>{profile.examScope.notice}</p>
              </div>
              <div className="card-subtle stack-sm">
                <strong className="small">4. 成績計算方式（官方規則 B）</strong>
                <p className="small" style={{ margin: 0 }}>{profile.gradingPolicy.notice}</p>
              </div>
              <div className="card-subtle stack-sm"><strong>5. 參考書目與實驗講義</strong><p>待補 · 請依本學期課綱及下方已連結的實驗教材核對。</p></div>
              <div className="card-subtle stack-sm"><strong>6. PBL 教案與評量方式</strong><p>待補 · 以教學單位發布的教案與評量表為準。</p></div>
            </div>

            {/* Unified Course Material Inventory Table */}
            <div className="card-subtle stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <strong className="small">
                  7. 本課程真實 Google Drive 清冊（共 {inventoryItemsForCourse.length} 份，與同步頁完全同步）
                </strong>
                <button className="btn btn-sm" onClick={onGoToSync}>
                  前往同步頁更新清冊
                </button>
              </div>
              {inventoryItemsForCourse.length === 0 ? (
                <div className="small muted">
                  {authSnap.hasValidToken || authSnap.everAuthorized
                    ? '已完成授權，但目前清冊中尚未包含此課程的教材（請至同步頁確認是否已勾選此科目或核准對應外部捷徑）。'
                    : '尚未授權並掃描 Google Drive 教材庫。請點右側前往同步頁完成一次授權與掃描，課程知識庫將立即自動同步。'}
                </div>
              ) : (
                <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>分類／可信度</th>
                        <th>檔名與路徑</th>
                        <th>文字索引狀態</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventoryItemsForCourse.slice(0, 100).map((it) => {
                        const idxRec = knowledgeIndices.find((k) => k.fileId === it.id);
                        return (
                          <tr key={`${it.id}_${it.folderPath}`}>
                            <td className="small">
                              {MATERIAL_CATEGORY_LABELS[it.category]}
                              <div>
                                <span className={`badge ${CREDIBILITY_TIER_META[it.credibilityTier].badgeClass}`}>
                                  {it.credibilityTier}
                                </span>
                                {it.cohortYear ? ` · ${it.cohortYear}` : ''}
                              </div>
                            </td>
                            <td className="small">
                              <strong>{it.name}</strong>
                              <div className="muted">{it.folderPath}</div>
                            </td>
                            <td className="small">
                              {idxRec?.status === 'indexed' ? (
                                <span className="badge badge-ok">已索引 ({idxRec.pageCount} 頁)</span>
                              ) : it.viewOnlyRestricted ? (
                                <span className="badge badge-warn">僅供檢視</span>
                              ) : idxRec?.status === 'failed' ? (
                                <span className="badge badge-danger">索引失敗</span>
                              ) : (
                                <span className="badge">已找到教材（待索引）</span>
                              )}
                            </td>
                            <td>
                              <div className="row" style={{ gap: 4 }}>
                                <button
                                  className="btn btn-sm btn-primary"
                                  disabled={indexingBusy}
                                  onClick={() => void handleOpenDriveItemAtPage(it, 1)}
                                >
                                  閱讀
                                </button>
                                {!it.viewOnlyRestricted && (
                                  <button
                                    className="btn btn-sm"
                                    disabled={indexingBusy}
                                    onClick={() => void handleRunBatchIndexing([it])}
                                  >
                                    索引
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Visible Modal Dialog for Manual Pairing Override */}
      {editingTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="手動修改教材配對"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div className="card stack-md" style={{ width: '100%', maxWidth: 640, maxHeight: '85vh', overflowY: 'auto' }}>
            <div className="row-between">
              <strong style={{ fontSize: 16 }}>
                手動修改教材配對 — {editingTarget.node.stageLabel}
              </strong>
              <button className="btn btn-sm" onClick={() => setEditingTarget(null)}>
                ✕ 關閉
              </button>
            </div>
            <div className="small muted">
              搜尋並指定 Google Drive 統一清冊中實際對應的檔案與頁碼，系統將永久保存此配對且不影響其他單元。
            </div>
            <input
              className="input"
              placeholder="搜尋檔名、屆別（如 M123、M120）、路徑或關鍵字..."
              value={overrideSearch}
              onChange={(e) => setOverrideSearch(e.target.value)}
            />
            <select
              className="input"
              size={8}
              style={{ height: 210 }}
              value={overrideFileId}
              onChange={(e) => setOverrideFileId(e.target.value)}
            >
              {(inventoryReport?.items ?? [])
                .filter((it) => {
                  const q = overrideSearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${it.name} ${it.folderPath} ${it.cohortYear ?? ''} ${it.courseBucket}`
                    .toLowerCase()
                    .includes(q);
                })
                .slice(0, 200)
                .map((it) => (
                  <option key={it.id} value={it.id}>
                    [{it.courseBucket} · {MATERIAL_CATEGORY_LABELS[it.category]}] {it.name} — {it.folderPath}
                  </option>
                ))}
            </select>
            <div className="row" style={{ gap: 8 }}>
              <label className="small">
                核對頁碼：
                <input
                  className="input"
                  type="number"
                  min={1}
                  style={{ width: 90, marginLeft: 6 }}
                  value={overridePageNum}
                  onChange={(e) => setOverridePageNum(e.target.value)}
                />
              </label>
              <input
                className="input"
                style={{ flex: 1 }}
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
                placeholder="選填：核對備註（例：TAP1/2 p.28、Ii/CD74/CLIP p.36）"
              />
            </div>
            <div className="row-between" style={{ gap: 8 }}>
              <button
                className="btn btn-sm"
                onClick={() => void handleClearManualOverride(editingTarget.unitId, editingTarget.node.stage)}
              >
                還原自動配對
              </button>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-sm" onClick={() => setEditingTarget(null)}>
                  取消
                </button>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={!overrideFileId}
                  onClick={() => void handleSaveManualOverride(editingTarget.unitId, editingTarget.node)}
                >
                  儲存手動配對
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
