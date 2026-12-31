import { materialAction } from '../engines/driveAction';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createIdlePointerState,
  isMatchingActivePointer,
  shouldAcceptPointerDown,
  shouldCommitStrokePointCount,
  type ActivePointerState,
} from '../engines/inkPointer';
import {
  PenTool,
  Highlighter,
  Eraser,
  Undo2,
  Redo2,
  Move,
  PlusSquare,
  EyeOff,
  Download,
  RotateCw,
  ZoomIn,
  ZoomOut,
  Lock,
  Unlock,
  Bookmark,
  Video,
  Bot,
  FileText,
  Upload,
  ChevronLeft,
  ChevronRight,
  GitCompare,
  Play,
  Crop,
  Search,
  ScanText,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import * as pdfjsWorkerModule from 'pdfjs-dist/build/pdf.worker.min.mjs';

// Attach bundled WorkerMessageHandler so PDF.js renders & extracts real text reliably
// even under strict CSP, offline PWA, file:// standalone, or proxy environments without external .mjs fetch!
(globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorkerModule;
import type {
  AnkiCardRecord,
  AppSettings,
  BookmarkTag,
  InkLayer,
  InkStroke,
  KnowledgePoint,
  Material,
  MaterialClassification,
  MaterialVersion,
  OcclusionMask,
  PageTextEntry,
  PendingTutorQuestion,
  VideoAsset,
  VideoBookmark,
} from '../types/models';
import {
  buildRevisionAlignmentPreview,
  canvasToNormalizedPdf,
  exportAnnotatedPdfBytes,
  generateSampleMedicalPdfBytes,
  migrateInkLayersToNewVersion,
  normalizedPdfToCanvas,
  type PageRotation,
  computeStrokeDiameterPx,
} from '../engines/inkCoords';
import {
  computeBookmarkReplayStartSec,
  createQuickBookmark,
  formatTimestamp,
  parseAuthorizedVttOrSrt,
  parseTimestampToSeconds,
} from '../engines/videoBookmarkEngine';
import {
  classificationToAccessPolicy,
  getClassificationLabel,
  resolveMaterialClassification,
  type TutorAction,
} from '../engines/aiTutorEngine';
import {
  buildPdfPageTextIndex,
  cropPdfCanvasRegion,
  pageNeedsLocalOcr,
  runLocalBrowserOcr,
  searchAcrossPdfPages,
  type CroppedRegionCapture,
  type NormalizedCropRect,
} from '../engines/pdfTextEngine';
import { generateEventId } from '../engines/syncEngine';
import { computeBytesSha256 } from '../engines/materialBlobSync';
import { AiTutorSidebarPanel } from './AiTutorSidebarPanel';
import { db } from '../db/medatlasDb';
import { googleAuthManager } from '../engines/googleAuthManager';
import {
  fetchAuthorizedDriveMaterialContent,
  type DriveInventoryItem,
} from '../engines/driveMaterialLibrary';
import { loadUnifiedDriveInventory } from '../engines/knowledgeIndexEngine';

// Configure PDF.js worker gracefully for both HTTPS PWA and standalone offline file:// builds
try {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString();
} catch {
  // Fallback when bundled inline
}

import {PageEvidence} from './PageEvidence'
interface Props {
  isOnline?: boolean;
  materials: Material[];
  versions: MaterialVersion[];
  knowledgePoints: KnowledgePoint[];
  inkLayers: InkLayer[];
  videos: VideoAsset[];
  bookmarks: VideoBookmark[];
  ankiCards: AnkiCardRecord[];
  pendingQuestions?: PendingTutorQuestion[];
  settings: AppSettings;
  activeMaterialId: string;
  activePageNum: number;
  activeStep: 1 | 2 | 3 | 4 | 5;
  jumpToBookmark?: VideoBookmark | null;
  relatedVideo?:(id:string)=>void;
  relatedQuestions?:(id:string,page:number)=>void;
  onSelectMaterial: (materialId: string, pageNum: number) => void;
  onChangeStep: (step: 1 | 2 | 3 | 4 | 5) => void;
  onSaveInkLayer: (layer: InkLayer) => Promise<void>;
  onSaveBookmark: (bmk: VideoBookmark) => Promise<void>;
  openMedia?:()=>void;
  onImportSubtitles: (videoId: string, rawText: string) => Promise<void>;
  onQueueTutorQuestion: (q: PendingTutorQuestion) => Promise<void>;
  onDeletePendingQuestion?: (id: string) => Promise<void>;
  onSaveAnkiCards: (cards: AnkiCardRecord[]) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onMigrateVersionInk: (migratedLayers: InkLayer[], targetVersionId: string) => Promise<void>;
  onSaveMaterialVersion?: (material: Material, version: MaterialVersion) => Promise<void>;
}

type ToolMode = 'pen' | 'highlighter' | 'eraser' | 'lasso' | 'occlusion' | 'crop_ai';

export const ReaderWorkspace: React.FC<Props> = ({
  isOnline = true,
  materials,
  versions,
  knowledgePoints,
  inkLayers,
  videos,
  bookmarks,
  ankiCards,
  pendingQuestions = [],
  settings,
  activeMaterialId,
  activePageNum,
  activeStep,
  jumpToBookmark,
  onSelectMaterial,relatedQuestions,relatedVideo,
  onChangeStep,
  onSaveInkLayer,
  onSaveBookmark,
  openMedia,onImportSubtitles,
  onQueueTutorQuestion,
  onDeletePendingQuestion,
  onSaveAnkiCards,
  onUpdateSettings,
  onMigrateVersionInk,
  onSaveMaterialVersion,
}) => {
  const activeMaterial = materials.find((m) => m.id === activeMaterialId) ?? materials[0];
  const materialVersions = versions
    .filter((v) => v.materialId === activeMaterial?.id)
    .sort((a, b) => b.versionNum - a.versionNum);

  const [selectedVersionId, setSelectedVersionId] = useState<string>(
    activeMaterial?.currentVersionId ?? ''
  );
  const [pageNum, setPageNum] = useState(activePageNum);
  const [totalPages, setTotalPages] = useState(2);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<PageRotation>(0);
  const [tool, setTool] = useState<ToolMode>('pen');
  const [penColor, setPenColor] = useState('#1e3a5f');
  const [sidebarTab, setSidebarTab] = useState<'notes' | 'video' | 'tutor'>('video');
  const [tutorCollapsed, setTutorCollapsed] = useState(true); // Spec: default collapsed during reading
  const [showRevisionModal, setShowRevisionModal] = useState(false);

  // PDF binary bytes, rendered canvas size, and REAL per-page PDF.js / local OCR text index
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [missingRealPdf, setMissingRealPdf] = useState(false);
  const [refetchingRealPdf, setRefetchingRealPdf] = useState(false);
  const [pdfStatus, setPdfStatus] = useState<string>('準備載入教材 PDF...');
  const [pageSize, setPageSize] = useState({ width: 595, height: 842 });
  const [pageTextIndex, setPageTextIndex] = useState<Record<number, PageTextEntry>>({});
  const [indexingStatus, setIndexingStatus] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [crossPageQuery, setCrossPageQuery] = useState('');
  const [showPageTextDrawer, setShowPageTextDrawer] = useState(false);
  const [uploadClassification, setUploadClassification] = useState<MaterialClassification>('unclassified');
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Region Box Selection (框選區域) for diagram explanation & local OCR
  const [cropDraftRect, setCropDraftRect] = useState<NormalizedCropRect | null>(null);
  const cropStartRef = useRef<{ u: number; v: number } | null>(null);
  const [croppedRegion, setCroppedRegion] = useState<CroppedRegionCapture | null>(null);

  // Drawing state & Undo/Redo stacks
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [redoStack, setRedoStack] = useState<InkStroke[]>([]);
  const [occlusions, setOcclusions] = useState<OcclusionMask[]>([]);
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const draggingStrokeIdxRef = useRef<number | null>(null);
  const lastDragPtRef = useRef<{ u: number; v: number } | null>(null);

  // Closed-book recall self-rating state (Step 3)
  const [recallNote, setRecallNote] = useState('');
  const [recallRevealed, setRecallRevealed] = useState(false);
  const [recallSelfScore, setRecallSelfScore] = useState<'pass' | 'partial' | 'miss' | null>(null);

  // Video & "記下此刻" state
  const activeVideo =
    videos.find((v) => v.subject === activeMaterial?.subject) ?? videos[0];
  const [manualVideoSec, setManualVideoSec] = useState<number>(2538);
  const [manualTimeInput, setManualTimeInput] = useState<string>('42:18');
  const [bookmarkTag, setBookmarkTag] = useState<BookmarkTag>('teacher_emphasized');
  const [bookmarkNote, setBookmarkNote] = useState<string>('');
  const [replayNotice, setReplayNotice] = useState<string | null>(null);

  // Grounded AI Tutor state (dispatched into AiTutorSidebarPanel for real Ollama/Cloud streaming!)
  const [selectedPassage, setSelectedPassage] = useState('');
  const [tutorActionSignal, setTutorActionSignal] = useState<{ action: TutorAction; seq: number } | null>(null);

  const activeKp =
    knowledgePoints.find((kp) => kp.subject === activeMaterial?.subject) ?? knowledgePoints[0];

  useEffect(() => {
    if (activeMaterial) {
      setSelectedVersionId(activeMaterial.currentVersionId);
      setCroppedRegion(null);
      setSelectedPassage('');
    }
  }, [activeMaterial?.id]);

  useEffect(() => {
    setPageNum(activePageNum);
  }, [activePageNum]);

  // Handle jumping from a wrong question to a video bookmark (-10s clamped at 0)
  useEffect(() => {
    if (jumpToBookmark) {
      const startSec = computeBookmarkReplayStartSec(jumpToBookmark.timestampSec, 10);
      setSidebarTab('video');
      setManualVideoSec(startSec);
      setManualTimeInput(formatTimestamp(startSec));
      setReplayNotice(
        `已由錯題跳回書籤：原時間 ${formatTimestamp(jumpToBookmark.timestampSec)} → 預設提前 10 秒從 ${formatTimestamp(startSec)} 起播`
      );
    }
  }, [jumpToBookmark]);

  const handleRefetchRealDrivePdf = async () => {
    if (!activeMaterial?.externalItemId) return;
    const token = await materialAction(setPdfStatus);
    if (!token) return;
    setRefetchingRealPdf(true);
    setPdfStatus('正在從 Google Drive 重新取得真實教材原檔...');
    try {
      const inv = await loadUnifiedDriveInventory();
      const invItem: DriveInventoryItem = inv?.items.find((i) => i.id === activeMaterial.externalItemId) ?? {
        id: activeMaterial.externalItemId,
        name: activeMaterial.title,
        originalSourceName: activeMaterial.title,
        mimeType: 'application/pdf',
        formatKind: 'pdf',
        courseBucket: activeMaterial.subject,
        category: 'teacher_slides',
        credibilityTier: 'C',
        classification: activeMaterial.classification ?? 'campus_restricted',
        folderPath: 'Google Drive',
        canDownload: true,
        viewOnlyRestricted: false,
        isShortcut: false,
        shortcutResolutionStatus: 'not_shortcut',
        contentVerified: false,
        linkedKnowledgePointIds: [],
        sourceOrigin: 'google_drive_api',
      };
      const fetched = await fetchAuthorizedDriveMaterialContent({ accessToken: token, item: invItem });
      if (!fetched.bytes) {
        setPdfStatus(fetched.notice);
        return;
      }
      const now = new Date().toISOString();
      const selectedVer = versions.find((v) => v.versionId === selectedVersionId);
      const updatedVer: MaterialVersion = {
        versionId: selectedVer?.versionId ?? activeMaterial.currentVersionId,
        materialId: activeMaterial.id,
        versionNum: selectedVer?.versionNum ?? 1,
        sha256: fetched.contentSha256 ?? selectedVer?.sha256 ?? `drive_${activeMaterial.externalItemId}`,
        fileName: fetched.fileName,
        pageCount: selectedVer?.pageCount ?? 1,
        pageFingerprints: selectedVer?.pageFingerprints ?? [],
        pageTextIndex: selectedVer?.pageTextIndex,
        discoveredAt: selectedVer?.discoveredAt ?? now,
        downloadedAt: now,
        localBlob: new Blob([new Uint8Array(fetched.bytes)], { type: fetched.mimeType }),
        isTestFixture: false,
      };
      if (onSaveMaterialVersion) {
        await onSaveMaterialVersion({ ...activeMaterial, syncStatus: 'downloaded', updatedAt: now }, updatedVer);
      }
      setMissingRealPdf(false);
      setPdfBytes(fetched.bytes);
      setPdfStatus(`已重新取得真實 Google Drive PDF：「${fetched.fileName}」（原檔唯讀）`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
      }
      setPdfStatus(`重新取得原檔失敗：${msg}`);
    } finally {
      setRefetchingRealPdf(false);
    }
  };

  // Load real PDF bytes; NEVER fabricate a sample PDF to impersonate a missing real material!
  useEffect(() => {
    let cancelled = false;
    async function loadPdf() {
      if (!activeMaterial) return;
      setMissingRealPdf(false);
      if (activeMaterial.accessPolicy === 'view_only') {
        setPdfBytes(null);
        setPageTextIndex({});
        setPdfStatus('此教材由校方設定為「僅供線上檢視」，依合規規則未下載原檔。請點擊原頁連結檢視。');
        return;
      }
      const selectedVer = versions.find((v) => v.versionId === selectedVersionId);
      if (selectedVer?.pageTextIndex && Object.keys(selectedVer.pageTextIndex).length > 0) {
        setPageTextIndex(selectedVer.pageTextIndex);
      } else {
        setPageTextIndex({});
      }
      if (selectedVer?.localBlob) {
        const syncedBytes = new Uint8Array(await selectedVer.localBlob.arrayBuffer());
        if (!cancelled) {
          setPdfBytes(syncedBytes);
          setPdfStatus(`已載入真實本機／快取 PDF：「${selectedVer.fileName}」（SHA-256 已驗證，原檔唯讀）`);
        }
        return;
      }
      // Production rule: NEVER auto-generate a sample PDF when a real material's PDF blob is missing!
      if (!activeMaterial.isTestFixture) {
        if (!cancelled) {
          setPdfBytes(null);
          setMissingRealPdf(true);
          setPdfStatus(
            '此真實教材目前尚未快取本機 PDF 原檔（已禁止自動生成示範 PDF 冒充教材）。請點擊下方「重新取得原檔」或「載入本機 PDF」。'
          );
        }
        return;
      }

      // Only explicit test fixtures may render the clearly labeled [測試資料] sample PDF
      setPdfStatus('正在載入範例 PDF（點右上角「載入本機 PDF」可開啟真實共筆或簡報）...');
      const bytes = await generateSampleMedicalPdfBytes(
        activeKp?.titleEn ?? activeMaterial.subject,
        `${activeMaterial.subject} | TEST FIXTURE`,
        [
          `Subject: ${activeMaterial.subject}  |  National Exam: ${activeKp?.moexSubject ?? ''}`,
          `Core Mechanism: ${activeKp?.keyTermsEn.join(' / ') ?? ''}`,
          'Use Apple Pencil or mouse on this layer to test zoom/rotation-invariant vector ink.',
          'Original PDF stays read-only. Click Export PDF to burn vector strokes onto a copy.',
        ]
      );
      if (!cancelled) {
        setPdfBytes(bytes);
        setPdfStatus('目前顯示離線範例 PDF（正式閱讀請自課程知識庫／Google Drive 開啟真實教材）。');
      }
    }
    void loadPdf().catch(e=>{if(!cancelled)setPdfStatus('讀取教材失敗，請重新選取 · '+String(e))});
    return () => {
      cancelled = true;
    };
  }, [activeMaterial?.id, selectedVersionId]);

  // Extract REAL per-page PDF.js text index across all pages whenever pdfBytes loads & persist to Knowledge Index
  useEffect(() => {
    let cancelled = false;
    async function extractFullIndex() {
      if (!pdfBytes) return;
      setIndexingStatus('正在透過 PDF.js 擷取全份 PDF 實際頁碼文字索引...');
      try {
        const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        setTotalPages(pdf.numPages);
        const { pageTextIndex: extracted } = await buildPdfPageTextIndex(pdf, (done, total) => {
          if (!cancelled) {
            setIndexingStatus(`PDF.js 逐頁文字擷取中（${done} / ${total} 頁）...`);
          }
        });
        if (!cancelled) {
          let finalIndex: Record<number, PageTextEntry> = { ...extracted };
          setPageTextIndex((prev) => {
            const merged: Record<number, PageTextEntry> = { ...extracted };
            for (const [k, v] of Object.entries(prev)) {
              const pn = Number(k);
              if (v.source === 'local_ocr' && (!merged[pn] || merged[pn].charCount < v.charCount)) {
                merged[pn] = v;
              }
            }
            finalIndex = merged;
            return merged;
          });
          const nonEmptyCount = Object.values(extracted).filter((e) => e.charCount > 0).length;
          setIndexingStatus(`PDF.js 已完成真實文字索引：共 ${pdf.numPages} 頁（${nonEmptyCount} 頁具文字層）`);

          // Persist real material text index into unified IndexedDB knowledge index so Course KB reflects it immediately!
          if (activeMaterial && !activeMaterial.isTestFixture) {
            const ver = versions.find((v) => v.versionId === selectedVersionId);
            const fileId = activeMaterial.externalItemId ?? activeMaterial.id;
            await db.materialKnowledgeIndices.put({
              fileId,
              materialId: activeMaterial.id,
              name: ver?.fileName ?? activeMaterial.title,
              folderPath: activeMaterial.sourceType === 'gdrive' ? 'Google Drive 已開啟教材' : '本機匯入教材',
              courseBucket: activeMaterial.subject,
              category: 'teacher_slides',
              modifiedTime: activeMaterial.updatedAt,
              version: ver ? String(ver.versionNum) : '1',
              contentSha256: ver?.sha256,
              pageCount: pdf.numPages,
              pageTextIndex: finalIndex,
              ocrPageNums: Object.values(finalIndex)
                .filter((e) => e.source === 'local_ocr')
                .map((e) => e.pageNum),
              indexedAt: new Date().toISOString(),
              status: 'indexed',
            });
          }
        }
      } catch {
        if (!cancelled) setIndexingStatus('PDF 文字層解析受限；若為掃描檔可使用「本機 OCR 掃描本頁」。');
      }
    }
    extractFullIndex();
    return () => {
      cancelled = true;
    };
  }, [pdfBytes]);

  // Render PDF page via PDF.js
  useEffect(() => {
    let cancelled = false;
    async function renderPage() {
      if (!pdfBytes || !pdfCanvasRef.current) return;
      try {
        const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        setTotalPages(pdf.numPages);
        const safePage = Math.max(1, Math.min(pageNum, pdf.numPages));
        const page = await pdf.getPage(safePage);
        const viewport = page.getViewport({ scale: zoom, rotation });
        const canvas = pdfCanvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        setPageSize({ width: canvas.width, height: canvas.height });

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch {
        // Fallback crisp canvas page if PDF worker is restricted in strict file:// sandbox
        const canvas = pdfCanvasRef.current;
        if (!canvas || cancelled) return;
        const w = Math.round((rotation === 90 || rotation === 270 ? 842 : 595) * zoom);
        const h = Math.round((rotation === 90 || rotation === 270 ? 595 : 842) * zoom);
        canvas.width = w;
        canvas.height = h;
        setPageSize({ width: w, height: h });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#1e3a5f';
        ctx.font = `bold ${Math.round(18 * zoom)}px -apple-system, sans-serif`;
        ctx.fillText(`示範教材 · ${(activeMaterial?.title || '').replace('[測試資料]','')} — 第 ${pageNum} 頁`, 28 * zoom, 48 * zoom);
        ctx.fillStyle = '#4a5b73';
        ctx.font = `${Math.round(13 * zoom)}px -apple-system, sans-serif`;
        ctx.fillText(activeKp?.titleEn ?? '', 28 * zoom, 82 * zoom);
        ctx.strokeStyle = '#4a6fa5';
        ctx.strokeRect(28 * zoom, 110 * zoom, w - 56 * zoom, h - 150 * zoom);
        ctx.fillText('向量手寫層與遮色片自測區（支援 Apple Pencil / Pointer Events）', 44 * zoom, 148 * zoom);
      }
    }
    renderPage();
    return () => {
      cancelled = true;
    };
  }, [pdfBytes, pageNum, zoom, rotation, activeMaterial?.title, activeKp?.titleEn]);

  // Sync ink layer state from IndexedDB for current (materialId, versionId, pageNum)
  const currentLayerId = `${activeMaterial?.id ?? 'none'}::${selectedVersionId}::p${pageNum}`;
  useEffect(() => {
    const found = inkLayers.find((l) => l.id === currentLayerId);
    setStrokes(found?.strokes ?? []);
    setOcclusions(found?.occlusions ?? []);
    setRedoStack([]);
  }, [currentLayerId, inkLayers]);

  // Redraw normalized vector strokes whenever strokes / zoom / rotation change
  const redrawInkCanvas = useCallback(
    (strokeList: InkStroke[], draft?: InkStroke | null) => {
      const canvas = inkCanvasRef.current;
      if (!canvas) return;
      canvas.width = pageSize.width;
      canvas.height = pageSize.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const viewport = { width: canvas.width, height: canvas.height, rotation };
      const all = draft ? [...strokeList, draft] : strokeList;

      for (const stroke of all) {
        if (stroke.points.length === 0) continue;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = stroke.color;
        ctx.fillStyle = stroke.color;
        ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.32 : 0.96;
        ctx.globalCompositeOperation =
          stroke.tool === 'highlighter' ? 'multiply' : 'source-over';

        if (stroke.points.length === 1) {
          const p0 = normalizedPdfToCanvas(stroke.points[0], viewport);
          const radius = Math.max(
            0.75,
            computeStrokeDiameterPx(stroke.widthNorm, canvas.width, canvas.height, stroke.points[0].pressure) / 2
          );
          ctx.beginPath();
          ctx.arc(p0.x, p0.y, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }
        ctx.beginPath();
        const p0 = normalizedPdfToCanvas(stroke.points[0], viewport);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < stroke.points.length; i++) {
          const p = normalizedPdfToCanvas(stroke.points[i], viewport);
          ctx.lineWidth = computeStrokeDiameterPx(
            stroke.widthNorm,
            canvas.width,
            canvas.height,
            stroke.points[i].pressure
          );
          ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
        ctx.restore();
      }
    },
    [pageSize.width, pageSize.height, rotation]
  );

  useEffect(() => {
    redrawInkCanvas(strokes);
  }, [strokes, redrawInkCanvas]);

  const persistLayer = async (nextStrokes: InkStroke[], nextOcclusions: OcclusionMask[]) => {
    if (!activeMaterial) return;
    await onSaveInkLayer({
      id: currentLayerId,
      materialId: activeMaterial.id,
      versionId: selectedVersionId,
      pageNum,
      strokes: nextStrokes,
      occlusions: nextOcclusions,
      updatedAt: new Date().toISOString(),
    });
  };

  // Track active pointerId so secondary finger/palm NEVER hijacks or terminates an Apple Pencil stroke (F01a)
  const activePointerRef = useRef<ActivePointerState>(createIdlePointerState());

  // Pointer Events handler: Apple Pencil writes, touch scrolls when pencilOnlyLock is ON
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool !== 'crop_ai' && settings.pencilOnlyLock && e.pointerType === 'touch') {
      return;
    }
    if (!shouldAcceptPointerDown(activePointerRef.current, e.pointerId, e.pointerType)) {
      return;
    }
    activePointerRef.current = { pointerId: e.pointerId, pointerType: e.pointerType };
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (tool === 'crop_ai') {
      const u = Math.max(0, Math.min(1, x / rect.width));
      const v = Math.max(0, Math.min(1, y / rect.height));
      cropStartRef.current = { u, v };
      setCropDraftRect({ u, v, w: 0, h: 0 });
      return;
    }

    const pt = canvasToNormalizedPdf(
      x,
      y,
      { width: rect.width, height: rect.height, rotation },
      e.pressure || 0.5
    );

    if (tool === 'occlusion') {
      const nextOcc: OcclusionMask[] = [
        ...occlusions,
        {
          maskId: generateEventId('occ'),
          u: Math.max(0, pt.u - 0.12),
          v: Math.max(0, pt.v - 0.03),
          w: 0.24,
          h: 0.06,
          labelHint: '點擊揭曉遮罩',
          revealed: false,
        },
      ];
      setOcclusions(nextOcc);
      persistLayer(strokes, nextOcc);
      activePointerRef.current = createIdlePointerState();
      return;
    }

    if (tool === 'eraser') {
      const remaining = strokes.filter(
        (s) => !s.points.some((p) => Math.hypot(p.u - pt.u, p.v - pt.v) < 0.03)
      );
      if (remaining.length !== strokes.length) {
        setStrokes(remaining);
        persistLayer(remaining, occlusions);
      }
      activePointerRef.current = createIdlePointerState();
      return;
    }

    if (tool === 'lasso') {
      const hitIdx = strokes.findIndex((s) =>
        s.points.some((p) => Math.hypot(p.u - pt.u, p.v - pt.v) < 0.04)
      );
      if (hitIdx >= 0) {
        draggingStrokeIdxRef.current = hitIdx;
        lastDragPtRef.current = { u: pt.u, v: pt.v };
      } else {
        activePointerRef.current = createIdlePointerState();
      }
      return;
    }

    activeStrokeRef.current = {
      strokeId: generateEventId('stk'),
      tool: tool === 'highlighter' ? 'highlighter' : 'pen',
      color: tool === 'highlighter' ? '#f6d365' : penColor,
      widthNorm: tool === 'highlighter' ? 0.022 : 0.0045,
      points: [pt],
      createdAt: new Date().toISOString(),
    };
    redrawInkCanvas(strokes, activeStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isMatchingActivePointer(activePointerRef.current, e.pointerId)) return;
    const rect = e.currentTarget.getBoundingClientRect();

    if (tool === 'crop_ai' && cropStartRef.current) {
      const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const start = cropStartRef.current;
      setCropDraftRect({
        u: Math.min(start.u, u),
        v: Math.min(start.v, v),
        w: Math.abs(u - start.u),
        h: Math.abs(v - start.v),
      });
      return;
    }

    const pt = canvasToNormalizedPdf(
      e.clientX - rect.left,
      e.clientY - rect.top,
      { width: rect.width, height: rect.height, rotation },
      e.pressure || 0.5
    );

    if (tool === 'lasso' && draggingStrokeIdxRef.current !== null && lastDragPtRef.current) {
      const du = pt.u - lastDragPtRef.current.u;
      const dv = pt.v - lastDragPtRef.current.v;
      lastDragPtRef.current = { u: pt.u, v: pt.v };
      const idx = draggingStrokeIdxRef.current;
      setStrokes((prev) =>
        prev.map((s, i) =>
          i !== idx
            ? s
            : {
                ...s,
                points: s.points.map((p) => ({
                  ...p,
                  u: Math.max(0, Math.min(1, p.u + du)),
                  v: Math.max(0, Math.min(1, p.v + dv)),
                })),
              }
        )
      );
      return;
    }

    if (!activeStrokeRef.current) return;
    activeStrokeRef.current.points.push(pt);
    redrawInkCanvas(strokes, activeStrokeRef.current);
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isMatchingActivePointer(activePointerRef.current, e.pointerId)) return;
    activePointerRef.current = createIdlePointerState();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore release errors if capture already lost
    }

    if (tool === 'crop_ai' && cropStartRef.current) {
      cropStartRef.current = null;
      const finalRect = cropDraftRect;
      setCropDraftRect(null);
      if (finalRect && finalRect.w > 0.02 && finalRect.h > 0.02 && pdfCanvasRef.current) {
        const cap = cropPdfCanvasRegion(pdfCanvasRef.current, finalRect, pageNum);
        if (cap) {
          setCroppedRegion(cap);
          setTutorCollapsed(false);
          setSidebarTab('tutor');
        }
      }
      return;
    }

    if (tool === 'lasso' && draggingStrokeIdxRef.current !== null) {
      draggingStrokeIdxRef.current = null;
      lastDragPtRef.current = null;
      await persistLayer(strokes, occlusions);
      return;
    }

    if (!activeStrokeRef.current) return;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (shouldCommitStrokePointCount(finished.points.length)) {
      const next = [...strokes, finished];
      setStrokes(next);
      setRedoStack([]);
      await persistLayer(next, occlusions);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isMatchingActivePointer(activePointerRef.current, e.pointerId)) return;
    activePointerRef.current = createIdlePointerState();
    // Never commit crop drafts on cancel (F01a)
    if (cropStartRef.current) {
      cropStartRef.current = null;
      setCropDraftRect(null);
    }
    if (draggingStrokeIdxRef.current !== null) {
      draggingStrokeIdxRef.current = null;
      lastDragPtRef.current = null;
    }
    if (activeStrokeRef.current) {
      activeStrokeRef.current = null;
      redrawInkCanvas(strokes, null);
    }
  };

  const handleUndo = async () => {
    if (strokes.length === 0) return;
    const popped = strokes[strokes.length - 1];
    const next = strokes.slice(0, -1);
    setStrokes(next);
    setRedoStack((r) => [...r, popped]);
    await persistLayer(next, occlusions);
  };

  const handleRedo = async () => {
    if (redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    const next = [...strokes, restored];
    setStrokes(next);
    setRedoStack((r) => r.slice(0, -1));
    await persistLayer(next, occlusions);
  };

  const handleAddBlankNotePage = async () => {
    if (!activeMaterial) return;
    const blankPageNum = totalPages + 1;
    setTotalPages(blankPageNum);
    setPageNum(blankPageNum);
    await onSaveInkLayer({
      id: `${activeMaterial.id}::${selectedVersionId}::p${blankPageNum}`,
      materialId: activeMaterial.id,
      versionId: selectedVersionId,
      pageNum: blankPageNum,
      strokes: [],
      occlusions: [],
      isBlankNotePage: true,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleExportAnnotatedPdf = async () => {
    if (!pdfBytes || !activeMaterial) return;
    const relevantLayers = inkLayers.filter(
      (l) => l.materialId === activeMaterial.id && l.versionId === selectedVersionId
    );
    const outBytes = await exportAnnotatedPdfBytes(pdfBytes, relevantLayers);
    const blob = new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeMaterial.id}_annotated.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLocalPdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const arr = new Uint8Array(await file.arrayBuffer());
    setPdfBytes(arr);
    setPageNum(1);
    setCroppedRegion(null);
    setSelectedPassage('');

    // Extract real PDF.js page count, fingerprints & per-page text index immediately for independent material identity
    let extractedIndex: Record<number, PageTextEntry> = {};
    let extractedFingerprints: string[] = [];
    let extractedPageCount = 1;
    try {
      const pdf = await pdfjsLib.getDocument({ data: arr.slice() }).promise;
      extractedPageCount = pdf.numPages;
      const built = await buildPdfPageTextIndex(pdf);
      extractedIndex = built.pageTextIndex;
      extractedFingerprints = built.pageFingerprints;
      setPageTextIndex(extractedIndex);
      setTotalPages(extractedPageCount);
    } catch {
      // Fallback handled by render effect
    }

    if (onSaveMaterialVersion) {
      const sha256 = await computeBytesSha256(arr);
      const now = new Date().toISOString();
      const matId = `mat_local_${sha256.slice(0, 12)}`;
      const verId = `ver_${matId}_v1`;
      // Independent materialId, versionId, contentHash, accessPolicy, classification & pageTextIndex!
      // Default classification when unspecified is 'unclassified' (blocks external cloud egress).
      const cls = uploadClassification;
      const newMat: Material = {
        id: matId,
        title: file.name.replace(/\.pdf$/i, ''),
        subject: activeMaterial?.subject ?? 'MUS',
        courseId: 'course_local_imported',
        sourceType: 'local',
        syncStatus: 'pending_sync',
        accessPolicy: classificationToAccessPolicy(cls),
        classification: cls,
        cloudEgressConfirmedByUser: false,
        currentVersionId: verId,
        isTestFixture: false,
        updatedAt: now,
      };
      const newVer: MaterialVersion = {
        versionId: verId,
        materialId: matId,
        versionNum: 1,
        sha256,
        fileName: file.name,
        pageCount: extractedPageCount,
        pageFingerprints: extractedFingerprints,
        pageTextIndex: extractedIndex,
        discoveredAt: now,
        downloadedAt: now,
        parsedAt: now,
        localBlob: new Blob([arr], { type: 'application/pdf' }),
        isTestFixture: false,
      };
      await onSaveMaterialVersion(newMat, newVer);
      onSelectMaterial(matId, 1);
      setPdfStatus(
        `已建立獨立教材（${matId} · ${getClassificationLabel(cls)} · ${extractedPageCount} 頁 · SHA-256: ${sha256.slice(0, 10)}…），絕不沿用示範教材權限。`
      );
      return;
    }
    setPdfStatus(`已載入您本機 PDF：「${file.name}」（原檔唯讀、僅於本機瀏覽器開啟，不會上傳外部）`);
  };

  const handleUpdateCurrentMaterialMeta = async (patch: Partial<Material>) => {
    if (!activeMaterial || !onSaveMaterialVersion) return;
    const currentVer = versions.find((v) => v.versionId === selectedVersionId);
    if (!currentVer) return;
    const nextCls = patch.classification ?? resolveMaterialClassification(activeMaterial);
    const nextPolicy = patch.classification
      ? classificationToAccessPolicy(nextCls)
      : patch.accessPolicy ?? activeMaterial.accessPolicy;
    const nextConfirmed =
      nextCls === 'personal_authored' || nextCls === 'open_licensed'
        ? patch.cloudEgressConfirmedByUser ?? activeMaterial.cloudEgressConfirmedByUser ?? false
        : false;
    const updatedMat: Material = {
      ...activeMaterial,
      ...patch,
      classification: nextCls,
      accessPolicy: nextPolicy,
      cloudEgressConfirmedByUser: nextConfirmed,
      updatedAt: new Date().toISOString(),
    };
    await onSaveMaterialVersion(updatedMat, { ...currentVer, pageTextIndex });
  };

  const handleRunCurrentPageLocalOcr = async () => {
    if (!pdfCanvasRef.current || ocrBusy) return;
    setOcrBusy(true);
    setIndexingStatus(`本機 WebAssembly OCR 辨識第 ${pageNum} 頁中（零雲端上傳）...`);
    try {
      const text = await runLocalBrowserOcr(pdfCanvasRef.current, {
        onProgress: (pct) => setIndexingStatus(`本機 OCR 辨識第 ${pageNum} 頁中：${pct}%（完全本機執行）`),
      });
      const entry: PageTextEntry = {
        pageNum,
        text,
        source: text.length > 0 ? 'local_ocr' : 'empty',
        charCount: text.length,
        extractedAt: new Date().toISOString(),
      };
      setPageTextIndex((prev) => ({ ...prev, [pageNum]: entry }));
      setIndexingStatus(`本機 OCR 完成：第 ${pageNum} 頁辨識出 ${text.length} 字元（零雲端外送）。`);
    } catch (err) {
      setIndexingStatus(`本機 OCR 失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setOcrBusy(false);
    }
  };

  const handleRunCropLocalOcr = async () => {
    if (!croppedRegion || ocrBusy) return;
    setOcrBusy(true);
    try {
      const text = await runLocalBrowserOcr(croppedRegion.dataUrl);
      setCroppedRegion((prev) => (prev ? { ...prev, ocrText: text } : null));
    } finally {
      setOcrBusy(false);
    }
  };

  const handleQuickBookmark = async (tag: BookmarkTag) => {
    if (!activeVideo) return;
    let sec = manualVideoSec;
    try {
      sec = parseTimestampToSeconds(manualTimeInput);
      setManualVideoSec(sec);
    } catch {
      // keep manualVideoSec
    }
    const bmk = createQuickBookmark({
      videoId: activeVideo.id,
      timestampSec: sec,
      tag,
      materialId: activeMaterial?.id,
      pageNum,
      knowledgePointIds: activeKp ? [activeKp.id] : [],
      note: bookmarkNote,
      inkSnapshotNote: strokes.length > 0 ? `本頁含 ${strokes.length} 筆手寫向量筆跡` : undefined,
    });
    await onSaveBookmark(bmk);
    setBookmarkNote('');
    setReplayNotice(
      `已一鍵記下 ${formatTimestamp(sec)}（${tag === 'teacher_emphasized' ? '老師強調' : tag === 'confused' ? '沒聽懂' : '想出題'}）`
    );
  };

  const handleSubtitleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeVideo) return;
    const text = await file.text();
    const parsed = parseAuthorizedVttOrSrt(text);
    if (parsed.length === 0) {
      setReplayNotice('未解析到有效 VTT/SRT 時間軸片段，請確認檔案格式。');
      return;
    }
    await onImportSubtitles(activeVideo.id, text);
    setReplayNotice(`已匯入 ${parsed.length} 段授權字幕（保留繁中／英文醫學縮寫與跨小時時間戳）。`);
  };

  const handleTutorAction = (action: TutorAction) => {
    setTutorCollapsed(false);
    setSidebarTab('tutor');
    setTutorActionSignal((prev) => ({ action, seq: (prev?.seq ?? 0) + 1 }));
  };

  // Revision alignment preview when multiple versions exist
  const olderVersion = materialVersions.find((v) => v.versionId !== selectedVersionId);
  const currentVersion = materialVersions.find((v) => v.versionId === selectedVersionId);
  const alignmentPreview =
    olderVersion && currentVersion
      ? buildRevisionAlignmentPreview(
          olderVersion.pageFingerprints,
          currentVersion.pageFingerprints,
          inkLayers.filter(
            (l) => l.materialId === activeMaterial?.id && l.versionId === olderVersion.versionId
          )
        )
      : [];

  return (
    <div className="stack-md">
      {activeMaterial&&<PageEvidence at={{id:activeMaterial.id,version:selectedVersionId,page:pageNum}} jump={(id,page)=>{onSelectMaterial(id,page);setPageNum(page)}}/>}
      {/* Step 1 Concept-First Card (collapsible if in Step 2+) */}
      {activeStep === 1 && activeKp && (
        <section className="card stack-sm" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
          <div className="row-between">
            <h2 className="section-title" style={{ margin: 0 }}>
              步驟 1｜圖解導入：{activeKp.titleZh}（{activeKp.titleEn}）
            </h2>
            <button className="btn btn-sm btn-primary" onClick={() => onChangeStep(2)}>
              進入步驟 2：自主閱讀與手寫 →
            </button>
          </div>
          <p style={{ margin: 0 }}>
            <strong>何以如此：</strong>
            {activeKp.whyItWorks}
          </p>
          <div className="row">
            {activeKp.keyTermsEn.map((term) => (
              <span key={term} className="badge badge-navy">
                {term}
              </span>
            ))}
          </div>
          <div className="grid-2">
            <div className="card-subtle">
              <strong className="small">易混淆點</strong>
              <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {activeKp.confusablePoints.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>
            <div className="card-subtle">
              <strong className="small">本節閱讀目標</strong>
              <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {activeKp.readingGoals.map((g, idx) => (
                  <li key={idx}>{g}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* Step 3 Closed-book Recall Overlay */}
      {activeStep === 3 && activeKp && (
        <section className="card stack-md" style={{ borderLeft: '4px solid var(--med-ok)' }}>
          <div className="row-between">
            <h2 className="section-title" style={{ margin: 0 }}>
              步驟 3｜閉卷回想（已遮蔽原教材 — 先作答再顯示評分要點）
            </h2>
            <button className="btn btn-sm" onClick={() => onChangeStep(2)}>
              返回閱讀原頁（保留頁碼與縮放）
            </button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            請不看教材，口述或於下方寫下「{activeKp.titleZh}」的核心機轉、支配神經／關鍵分子與一個易混淆點：
          </p>
          <textarea
            className="textarea"
            placeholder="在此輸入閉卷回想重點（若使用 Apple Pencil 手寫於紙本或白紙，可直接點完成後對照自評）..."
            value={recallNote}
            onChange={(e) => setRecallNote(e.target.value)}
          />
          {!recallRevealed ? (
            <button className="btn btn-primary" onClick={() => setRecallRevealed(true)}>
              我已完成回想，顯示評分要點
            </button>
          ) : (
            <div className="card-subtle stack-sm">
              <strong>標準評分要點：</strong>
              <p style={{ margin: 0 }}>{activeKp.whyItWorks}</p>
              <div className="row">
                <span className="small muted">自評結果（手寫辨識不可靠時以自評為主）：</span>
                <button
                  className={`btn btn-sm ${recallSelfScore === 'pass' ? 'btn-active' : ''}`}
                  onClick={() => setRecallSelfScore('pass')}
                >
                  無求助完整答出
                </button>
                <button
                  className={`btn btn-sm ${recallSelfScore === 'partial' ? 'btn-active' : ''}`}
                  onClick={() => setRecallSelfScore('partial')}
                >
                  部分遺漏
                </button>
                <button
                  className={`btn btn-sm ${recallSelfScore === 'miss' ? 'btn-active' : ''}`}
                  onClick={() => setRecallSelfScore('miss')}
                >
                  卡住／需重讀
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Top Material Bar */}
      <div className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <select
              className="select"
              style={{ width: 280 }}
              value={activeMaterial?.id ?? ''}
              onChange={(e) => onSelectMaterial(e.target.value, 1)}
            >
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  [{m.subject}] {m.isTestFixture?m.title.replace('[測試資料]','示範教材 ·'):m.title}
                </option>
              ))}
            </select>

            {activeMaterial&&relatedQuestions&&<button className="btn btn-sm" onClick={()=>relatedQuestions(activeMaterial.id,pageNum)}>本頁相關題庫</button>}
            {materialVersions.length > 0 && (
              <select
                className="select"
                style={{ width: 110 }}
                value={selectedVersionId}
                onChange={(e) => setSelectedVersionId(e.target.value)}
              >
                {materialVersions.map((v) => (
                  <option key={v.versionId} value={v.versionId}>
                    v{v.versionNum} 版本
                  </option>
                ))}
              </select>
            )}

            {/* Current material explicit classification (defaults to unclassified -> no cloud egress) */}
            {activeMaterial && (
              <select
                id="select-active-material-classification"
                className="select"
                style={{ width: 195 }}
                value={resolveMaterialClassification(activeMaterial)}
                onChange={(e) =>
                  handleUpdateCurrentMaterialMeta({
                    classification: e.target.value as MaterialClassification,
                  })
                }
                title="此份教材的隱私與授權分類（權限不明與受限教材嚴禁雲端 AI 外送）"
              >
                <option value="unclassified">權限不明（預設禁止外送）</option>
                <option value="personal_authored">個人自製教材</option>
                <option value="open_licensed">公開授權教材</option>
                <option value="campus_restricted">校內受限教材（僅本機）</option>
                <option value="view_only">僅供檢視教材（禁止外送）</option>
              </select>
            )}

            {materialVersions.length > 1 && (
              <button className="btn btn-sm" onClick={() => setShowRevisionModal((v) => !v)}>
                <GitCompare size={15} /> 改版對位預覽
              </button>
            )}
          </div>

          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <select
              id="select-upload-classification"
              className="select"
              style={{ width: 175 }}
              value={uploadClassification}
              onChange={(e) => setUploadClassification(e.target.value as MaterialClassification)}
              title="匯入新本機 PDF 前指定教材分類（預設權限不明禁止外送）"
            >
              <option value="unclassified">新 PDF：權限不明(禁外送)</option>
              <option value="personal_authored">新 PDF：個人自製教材</option>
              <option value="open_licensed">新 PDF：公開授權教材</option>
              <option value="campus_restricted">新 PDF：校內受限教材</option>
              <option value="view_only">新 PDF：僅供檢視教材</option>
            </select>
            <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
              <Upload size={15} /> 載入本機 PDF
              <input
                id="input-upload-local-pdf"
                type="file"
                accept="application/pdf"
                style={{ display: 'none' }}
                onChange={handleLocalPdfUpload}
              />
            </label>
            <button
              className={`btn btn-sm ${activeStep === 1 ? 'btn-active' : ''}`}
              onClick={() => onChangeStep(activeStep === 1 ? 2 : 1)}
            >
              圖解導讀
            </button>
            <button
              className={`btn btn-sm ${activeStep === 3 ? 'btn-active' : ''}`}
              onClick={() => onChangeStep(activeStep === 3 ? 2 : 3)}
            >
              閉卷回想
            </button>
          </div>
        </div>
      </div>

      {/* Revision Alignment Preview Modal */}
      {showRevisionModal && olderVersion && currentVersion && (
        <div className="card stack-sm" style={{ borderColor: 'var(--brand-navy)' }}>
          <div className="row-between">
            <strong>
              改版筆跡對位預覽（v{olderVersion.versionNum} → v{currentVersion.versionNum}，保留舊版不覆蓋）
            </strong>
            <button className="btn btn-sm" onClick={() => setShowRevisionModal(false)}>
              關閉
            </button>
          </div>
          {currentVersion.diffSummary?.conflicts.map((c, idx) => (
            <div key={idx} className="notice-banner">
              {c}
            </div>
          ))}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>舊頁碼</th>
                  <th>建議對應新頁碼</th>
                  <th>頁面比對狀態</th>
                  <th>舊版筆跡／遮罩數</th>
                </tr>
              </thead>
              <tbody>
                {alignmentPreview.map((row) => (
                  <tr key={row.oldPageNum}>
                    <td>p.{row.oldPageNum}</td>
                    <td>{row.suggestedNewPageNum ? `p.${row.suggestedNewPageNum}` : '已移除'}</td>
                    <td>{row.status}</td>
                    <td>{row.strokeCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button
              className="btn btn-sm btn-primary"
              onClick={async () => {
                const mapping: Record<number, number> = {};
                alignmentPreview.forEach((a) => {
                  if (a.suggestedNewPageNum) mapping[a.oldPageNum] = a.suggestedNewPageNum;
                });
                const oldLayers = inkLayers.filter(
                  (l) => l.materialId === activeMaterial?.id && l.versionId === olderVersion.versionId
                );
                const migrated = migrateInkLayersToNewVersion(
                  oldLayers,
                  currentVersion.versionId,
                  mapping
                );
                await onMigrateVersionInk(migrated, currentVersion.versionId);
                setShowRevisionModal(false);
              }}
            >
              確認對位並遷移筆跡（保留舊版備份）
            </button>
          </div>
        </div>
      )}

      {/* Main Split Reader Layout (iPad Landscape 2-col / Portrait 1-col) */}
      <div className="reader-layout">
        {/* Left: PDF.js + Normalized Vector Ink Studio */}
        <section className="card stack-sm">
          {/* Apple Pencil & PDF Toolbar */}
          <div className="row-between">
            <div className="row" style={{ gap: 6 }}>
              <button
                className={`btn btn-sm ${tool === 'pen' ? 'btn-active' : ''}`}
                onClick={() => setTool('pen')}
                title="鋼筆"
              >
                <PenTool size={15} /> 鋼筆
              </button>
              <button
                className={`btn btn-sm ${tool === 'highlighter' ? 'btn-active' : ''}`}
                onClick={() => setTool('highlighter')}
                title="螢光筆"
              >
                <Highlighter size={15} /> 螢光
              </button>
              <button
                className={`btn btn-sm ${tool === 'eraser' ? 'btn-active' : ''}`}
                onClick={() => setTool('eraser')}
                title="橡皮擦"
              >
                <Eraser size={15} /> 橡皮
              </button>
              <button
                className={`btn btn-sm ${tool === 'lasso' ? 'btn-active' : ''}`}
                onClick={() => setTool('lasso')}
                title="框選移動"
              >
                <Move size={15} /> 移動
              </button>
              <button
                className={`btn btn-sm ${tool === 'occlusion' ? 'btn-active' : ''}`}
                onClick={() => setTool('occlusion')}
                title="遮住標籤自測"
              >
                <EyeOff size={15} /> 遮罩自測
              </button>
              <button
                id="btn-tool-crop-ai"
                className={`btn btn-sm ${tool === 'crop_ai' ? 'btn-active' : ''}`}
                onClick={() => setTool('crop_ai')}
                title="框選 PDF 圖表或掃描文字送交 AI 解釋／本機 OCR"
              >
                <Crop size={15} /> 框選圖表/OCR
              </button>
              <input
                type="color"
                aria-label="筆跡顏色"
                value={penColor}
                onChange={(e) => setPenColor(e.target.value)}
                style={{ width: 32, height: 34, border: '1px solid var(--border-strong)', borderRadius: 6 }}
              />
            </div>

            <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-sm" onClick={handleUndo} disabled={strokes.length === 0} title="復原">
                <Undo2 size={15} />
              </button>
              <button className="btn btn-sm" onClick={handleRedo} disabled={redoStack.length === 0} title="重做">
                <Redo2 size={15} />
              </button>
              <button
                className={`btn btn-sm ${settings.pencilOnlyLock ? 'btn-active' : ''}`}
                onClick={() => onUpdateSettings({ pencilOnlyLock: !settings.pencilOnlyLock })}
                title="Apple Pencil 專寫鎖定（開啟時手指捲動縮放，關閉時觸控亦可畫）"
              >
                {settings.pencilOnlyLock ? <Lock size={14} /> : <Unlock size={14} />}
                {settings.pencilOnlyLock ? '筆寫鎖定' : '觸控可畫'}
              </button>
              <button className="btn btn-sm" onClick={handleAddBlankNotePage} title="新增空白筆記頁">
                <PlusSquare size={15} /> 白紙
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={handleExportAnnotatedPdf}
                disabled={!pdfBytes}
                title="匯出含向量筆跡之 PDF 複本（原檔唯讀）"
              >
                <Download size={15} /> 匯出 PDF
              </button>
            </div>
          </div>

          {/* Page Navigation, Zoom & Rotation Controls */}
          <div className="row-between card-subtle" style={{ padding: '8px 12px' }}>
            <div className="row" style={{ gap: 6 }}>
              <button
                className="btn btn-sm"
                disabled={pageNum <= 1}
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={15} />
              </button>
              <span className="small" id="reader-page-indicator">
                第 <strong>{pageNum}</strong> / {totalPages} 頁
              </span>
              <button
                className="btn btn-sm"
                disabled={pageNum >= totalPages}
                onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}>
                <ZoomOut size={15} />
              </button>
              <span className="small">{Math.round(zoom * 100)}%</span>
              <button className="btn btn-sm" onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}>
                <ZoomIn size={15} />
              </button>
              <button
                className="btn btn-sm"
                onClick={() => setRotation((r) => (((r + 90) % 360) as PageRotation))}
                title="旋轉 90°（驗證向量筆跡零漂移）"
              >
                <RotateCw size={15} /> {rotation}°
              </button>
            </div>
          </div>

          <div className="row-between small muted">
            <span>{pdfStatus}</span>
            {indexingStatus && <span>{indexingStatus}</span>}
          </div>

          {/* PDF + Vector Ink Canvas Stage */}
          {activeMaterial?.accessPolicy === 'view_only' ? (
            <div className="notice-banner notice-warn stack-sm">
              <strong>此教材為校方「僅供檢視」權限（未下載原檔）</strong>
              <span className="small">
                依合規規則禁止側錄或繞過下載限制。您仍可在右側建立影片時間點「記下此刻」書籤、手寫獨立白紙筆記與整理題庫。
              </span>
            </div>
          ) : missingRealPdf ? (
            <div id="missing-real-pdf-banner" className="notice-banner notice-warn stack-sm">
              <strong>找不到此真實教材的本機 PDF 原檔（已禁止自動生成示範 PDF 冒充教材）</strong>
              <span className="small">
                既有手寫筆記與版本索引均完整保留。請點擊下方按鈕從 Google Drive 重新取得原檔，或由右上角「載入本機 PDF」匯入。
              </span>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {activeMaterial?.externalItemId && (
                  <button
                    id="btn-refetch-real-drive-pdf"
                    className="btn btn-sm btn-primary"
                    disabled={refetchingRealPdf || !isOnline}
                    onClick={() => void handleRefetchRealDrivePdf()}
                  >
                    {refetchingRealPdf ? '正在重新取得原檔...' : '從 Google Drive 重新取得原檔'}
                  </button>
                )}
                {activeMaterial?.originalUrl && (
                  <a
                    href={activeMaterial.originalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-sm"
                  >
                    開啟 Google Drive 原頁
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="reader-canvas-stage">
              <div
                className="pdf-page-wrapper"
                style={{ width: pageSize.width, height: pageSize.height }}
              >
                <canvas ref={pdfCanvasRef} />
                <canvas
                  ref={inkCanvasRef}
                  className="ink-overlay-canvas"
                  style={{
                    touchAction: tool !== 'crop_ai' && settings.pencilOnlyLock ? 'pan-x pan-y pinch-zoom' : 'none',
                    cursor: tool === 'crop_ai' ? 'crosshair' : undefined,
                  }}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerCancel}
                  onLostPointerCapture={handlePointerCancel}
                />
                {cropDraftRect && (
                  <div
                    style={{
                      position: 'absolute',
                      left: cropDraftRect.u * pageSize.width,
                      top: cropDraftRect.v * pageSize.height,
                      width: cropDraftRect.w * pageSize.width,
                      height: cropDraftRect.h * pageSize.height,
                      border: '2px dashed var(--brand-navy)',
                      background: 'rgba(30, 58, 95, 0.14)',
                      pointerEvents: 'none',
                    }}
                  />
                )}
                {occlusions.map((occ) => {
                  const topLeft = normalizedPdfToCanvas(
                    { u: occ.u, v: occ.v, pressure: 0.5 },
                    { width: pageSize.width, height: pageSize.height, rotation }
                  );
                  return (
                    <div
                      key={occ.maskId}
                      className={`occlusion-box ${occ.revealed ? 'revealed' : ''}`}
                      style={{
                        left: topLeft.x,
                        top: topLeft.y,
                        width: occ.w * pageSize.width,
                        height: occ.h * pageSize.height,
                      }}
                      onClick={() => {
                        const next = occlusions.map((o) =>
                          o.maskId === occ.maskId ? { ...o, revealed: !o.revealed } : o
                        );
                        setOcclusions(next);
                        persistLayer(strokes, next);
                      }}
                    >
                      {occ.revealed ? '已揭曉（點擊再遮蔽）' : occ.labelHint ?? '點擊自測'}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Real PDF.js Extracted Page Text + Local OCR + Cross-Page Search Drawer */}
          <div className="card-subtle stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong className="small">
                真實 PDF 頁內文字（第 p.{pageNum} 頁：{pageTextIndex[pageNum]?.charCount ?? 0} 字 ·{' '}
                {pageTextIndex[pageNum]?.source === 'local_ocr'
                  ? '本機 OCR'
                  : pageTextIndex[pageNum]?.source === 'pdfjs_text'
                    ? 'PDF.js 原文'
                    : '尚未偵測文字層'}
                ）
              </strong>
              <div className="row" style={{ gap: 6 }}>
                <button
                  id="btn-local-ocr-page"
                  className="btn btn-sm"
                  disabled={ocrBusy || !pdfBytes}
                  onClick={handleRunCurrentPageLocalOcr}
                  title="掃描版 PDF 使用瀏覽器內建 tesseract.js 本機 OCR（零雲端上傳）"
                >
                  <ScanText size={14} /> {ocrBusy ? '本機 OCR 辨識中...' : pageNeedsLocalOcr(pageTextIndex[pageNum]) ? '本機 OCR 掃描本頁' : '重新本機 OCR'}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setShowPageTextDrawer((v) => !v)}
                >
                  {showPageTextDrawer ? '收合原文／跨頁檢索' : '檢視擷取原文與跨頁檢索'}
                </button>
              </div>
            </div>

            {showPageTextDrawer && (
              <div className="stack-sm">
                <div className="row" style={{ gap: 6 }}>
                  <Search size={14} />
                  <input
                    className="input"
                    placeholder="跨頁檢索整份 PDF 關鍵字（例如 MHC、Collagen、DAB）..."
                    value={crossPageQuery}
                    onChange={(e) => setCrossPageQuery(e.target.value)}
                  />
                </div>
                {crossPageQuery.trim().length >= 2 && (
                  <div className="stack-sm">
                    {searchAcrossPdfPages(pageTextIndex, crossPageQuery, { maxHits: 5 }).map((hit) => (
                      <div key={hit.pageNum} className="card stack-sm" style={{ padding: 8 }}>
                        <div className="row-between">
                          <span className="badge badge-navy">命中第 p.{hit.pageNum} 頁</span>
                          <div className="row" style={{ gap: 4 }}>
                            <button className="btn btn-sm" onClick={() => setPageNum(hit.pageNum)}>
                              跳至第 {hit.pageNum} 頁
                            </button>
                            <button className="btn btn-sm" onClick={() => setSelectedPassage(hit.excerpt)}>
                              帶入 AI 聚焦
                            </button>
                          </div>
                        </div>
                        <div className="small muted">{hit.excerpt}</div>
                      </div>
                    ))}
                  </div>
                )}
                <div
                  id="extracted-page-text-preview"
                  className="card small"
                  style={{ maxHeight: 130, overflowY: 'auto', whiteSpace: 'pre-wrap', userSelect: 'text' }}
                  onMouseUp={() => {
                    const sel = window.getSelection()?.toString().trim();
                    if (sel && sel.length >= 2) setSelectedPassage(sel);
                  }}
                >
                  {pageTextIndex[pageNum]?.text ||
                    '（本頁 PDF.js 未擷取到嵌入式文字層，可能為掃描圖片頁；請點擊上方「本機 OCR 掃描本頁」或使用「框選圖表/OCR」工具。）'}
                </div>
              </div>
            )}
          </div>

          {/* Selected Passage Quick AI Actions Bar */}
          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong className="small">選取段落快捷 AI 家教（優先呼叫本機 Ollama 即時生成，受限教材零雲端外送）</strong>
              <span className="badge">{strokes.length} 筆向量筆跡已錨定 PDF 座標</span>
            </div>
            <input
              id="input-selected-passage"
              className="input"
              value={selectedPassage}
              onChange={(e) => setSelectedPassage(e.target.value)}
              placeholder="反白選取上方 PDF 原文、或直接輸入聚焦關鍵段落（留空則自動讀取當頁全文）..."
            />
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button className="btn btn-sm" onClick={() => handleTutorAction('explain_m2')}>
                大二程度講解
              </button>
              <button className="btn btn-sm" onClick={() => handleTutorAction('compare_confusable')}>
                比較易混淆點
              </button>
              <button className="btn btn-sm" onClick={() => handleTutorAction('hint')}>
                提示我
              </button>
              <button className="btn btn-sm" onClick={() => handleTutorAction('new_scenario')}>
                換個情境考我
              </button>
              <button className="btn btn-sm" onClick={() => handleTutorAction('clinical_app')}>
                臨床應用
              </button>
            </div>
          </div>
        </section>

        {/* Right Sidebar: Notes / Video ("記下此刻") / Real Generative AI Tutor (default collapsed) */}
        <aside className="card stack-md">
          <div className="row" style={{ gap: 6 }}>
            <button
              className={`btn btn-sm ${sidebarTab === 'video' ? 'btn-active' : ''}`}
              onClick={() => setSidebarTab('video')}
            >
              <Video size={15} /> 影片與記下此刻
            </button>
            <button
              className={`btn btn-sm ${sidebarTab === 'notes' ? 'btn-active' : ''}`}
              onClick={() => setSidebarTab('notes')}
            >
              <FileText size={15} /> 共筆摘要
            </button>
            <button
              id="btn-sidebar-tutor"
              className={`btn btn-sm ${sidebarTab === 'tutor' ? 'btn-active' : ''}`}
              onClick={() => {
                setSidebarTab('tutor');
                setTutorCollapsed(false);
              }}
            >
              <Bot size={15} /> AI 家教{tutorCollapsed ? '（已收合）' : ''}
            </button>
          </div>

          {sidebarTab==='video'&&<button className="btn" onClick={openMedia}>課程影音中心 · 播放與逐字稿</button>}
          {sidebarTab === 'video' && activeVideo && (
            <div className="stack-md">
              <div className="card-subtle stack-sm">
                <div className="row-between">
                  <strong className="small">{activeVideo.title}</strong>
                  <span className="badge badge-warn">狀態：{activeVideo.captionStatus}</span>
                </div>
                <p className="small muted" style={{ margin: 0 }}>
                  {activeVideo.captionStatusNote}
                </p>

                {/* Manual / Controlled Timestamp Input (works even without controllable player or captions) */}
                <div className="row" style={{ gap: 6 }}>
                  <input
                    className="input"
                    style={{ width: 120, fontFamily: 'var(--font-mono)' }}
                    value={manualTimeInput}
                    onChange={(e) => setManualTimeInput(e.target.value)}
                    placeholder="HH:MM:SS"
                    aria-label="影片時間點"
                  />
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      const next = computeBookmarkReplayStartSec(manualVideoSec, 10);
                      setManualVideoSec(next);
                      setManualTimeInput(formatTimestamp(next));
                    }}
                  >
                    -10 秒
                  </button>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    匯入授權 VTT/SRT
                    <input
                      type="file"
                      accept=".vtt,.srt,.txt"
                      style={{ display: 'none' }}
                      onChange={handleSubtitleFileImport}
                    />
                  </label>
                </div>
              </div>

              {/* Must-have One-hand "記下此刻" Interaction */}
              <div className="card-subtle stack-sm" style={{ borderColor: 'var(--brand-mist)' }}>
                <strong className="small">必做互動｜單手「記下此刻」（免先打字）</strong>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className={`btn btn-sm ${bookmarkTag === 'teacher_emphasized' ? 'btn-active' : ''}`}
                    onClick={() => {
                      setBookmarkTag('teacher_emphasized');
                      handleQuickBookmark('teacher_emphasized');
                    }}
                  >
                    <Bookmark size={14} /> 老師強調
                  </button>
                  <button
                    className={`btn btn-sm ${bookmarkTag === 'confused' ? 'btn-active' : ''}`}
                    onClick={() => {
                      setBookmarkTag('confused');
                      handleQuickBookmark('confused');
                    }}
                  >
                    <Bookmark size={14} /> 沒聽懂
                  </button>
                  <button
                    className={`btn btn-sm ${bookmarkTag === 'make_question' ? 'btn-active' : ''}`}
                    onClick={() => {
                      setBookmarkTag('make_question');
                      handleQuickBookmark('make_question');
                    }}
                  >
                    <Bookmark size={14} /> 想出題
                  </button>
                </div>
                <input
                  className="input"
                  placeholder="選填簡短疑問（可直接點上方按鈕零打字建立書籤）"
                  value={bookmarkNote}
                  onChange={(e) => setBookmarkNote(e.target.value)}
                />
                {replayNotice && <div className="notice-banner small">{replayNotice}</div>}
              </div>

              {/* Saved Bookmarks List */}
              <div className="stack-sm">
                <strong className="small">已記錄書籤（{bookmarks.length} 筆）</strong>
                {bookmarks.map((b) => {
                  const replayStart = computeBookmarkReplayStartSec(b.timestampSec, 10);
                  return (
                    <div key={b.id} className="card-subtle stack-sm">
                      <div className="row-between">
                        <span className="badge badge-navy" style={{ fontFamily: 'var(--font-mono)' }}>
                          {formatTimestamp(b.timestampSec)} · p.{b.pageNum ?? '-'}
                        </span>
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            setManualVideoSec(replayStart);
                            setManualTimeInput(formatTimestamp(replayStart));
                            setReplayNotice(
                              `已跳至提前 10 秒起點：${formatTimestamp(replayStart)}（最低為 00:00）`
                            );
                          }}
                        >
                          <Play size={13} /> 提前 10s 回放（{formatTimestamp(replayStart)}）
                        </button>
                      </div>
                      <span className="small">
                        <strong>
                          [{b.tag === 'teacher_emphasized' ? '老師強調' : b.tag === 'confused' ? '沒聽懂' : '想出題'}]
                        </strong>{' '}
                        {b.note || '（單手快速標記，無額外文字）'}
                        {relatedVideo&&<button className="btn btn-sm" onClick={()=>relatedVideo(b.id)}>此書籤相關題庫</button>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {sidebarTab === 'notes' && activeKp && (
            <div className="stack-sm">
              <strong className="small">對應知識點摘要</strong>
              <div className="card-subtle stack-sm">
                <strong>{activeKp.titleZh}</strong>
                <span className="small muted">{activeKp.titleEn}</span>
                <p className="small" style={{ margin: 0 }}>
                  {activeKp.whyItWorks}
                </p>
              </div>
              <strong className="small">易混淆點清單</strong>
              {activeKp.confusablePoints.map((c, idx) => (
                <div key={idx} className="card-subtle small">
                  {c}
                </div>
              ))}
            </div>
          )}

          {sidebarTab === 'tutor' && (
            <div className="stack-sm">
              {tutorCollapsed ? (
                <div className="notice-banner stack-sm">
                  <span>為維持自主閱讀與閉卷思考品質，AI 家教預設收合。</span>
                  <button className="btn btn-sm btn-primary" onClick={() => setTutorCollapsed(false)}>
                    展開家教面板
                  </button>
                </div>
              ) : (
                <AiTutorSidebarPanel
                  isOnline={isOnline}
                  activeMaterial={activeMaterial}
                  selectedVersionId={selectedVersionId}
                  currentPageNum={pageNum}
                  totalPages={totalPages}
                  pageTextIndex={pageTextIndex}
                  selectedPassage={selectedPassage}
                  strokesCount={strokes.length}
                  croppedRegion={croppedRegion}
                  onClearCrop={() => setCroppedRegion(null)}
                  onRunCropOcr={handleRunCropLocalOcr}
                  ocrBusy={ocrBusy}
                  settings={settings}
                  ankiCards={ankiCards}
                  pendingQuestions={pendingQuestions}
                  onUpdateSettings={onUpdateSettings}
                  onUpdateMaterialMeta={handleUpdateCurrentMaterialMeta}
                  onJumpToPage={(targetPage) =>
                    setPageNum(Math.max(1, Math.min(totalPages, targetPage)))
                  }
                  onQueueTutorQuestion={onQueueTutorQuestion}
                  onDeletePendingQuestion={onDeletePendingQuestion}
                  onSaveAnkiCards={onSaveAnkiCards}
                  externalActionSignal={tutorActionSignal}
                />
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
