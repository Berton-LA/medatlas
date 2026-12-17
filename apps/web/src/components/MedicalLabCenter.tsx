import {openStudio} from './OcclusionStudio'
import {DeviceLibrary} from './DeviceLibrary'
import type { SessionKey } from '../engines/slidePractice'
import {AtlasDesk,type DeskPage} from './AtlasDesk'
import { LabReview } from './LabReview'
import { importTopicIndex, parseTopicIndex } from '../engines/topicIndex';
import { HISTO_TOPICS } from '../engines/ospeScope';
import React, { useEffect, useMemo, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AlertTriangle,
  CheckCircle2,
  Columns,
  Download,
  ExternalLink,
  FolderSearch,
  HardDrive,
  Microscope,
  Plus,
  RefreshCw,
  ShieldAlert,
  Timer,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  LabCourseConfig,
  LabCourseId,
  LabExtendedSpotterPoint,
  LabOfflinePack,
  LabOspeQuestion,
  LabPracticeAttempt,
  LabSlideSpecimen,
  LabVisualSrsState,
  OspeQuestionType,
} from '../types/labModels';
import type { ExamPaper, Question } from '../types/models';
import {
  OSPE_QUESTION_TYPE_LABELS,
  classifyDriveLabResources,
  computeLabWeaknessAnalytics,
  extractDocxTextAndImages,
  extractPptxSlidesAndImages,
  importRealImageSpecimen,
  loadOrSeedLabCourseConfigs,
  updateLabVisualSrs,
  verifyOfflinePackIntegrity,
  type OfflinePackIntegrityReport,
} from '../engines/labAtlasEngine';
import type { DriveInventoryReport } from '../engines/driveMaterialLibrary';
import {
  loadUnifiedDriveInventory,
  subscribeUnifiedDriveInventory,
} from '../engines/knowledgeIndexEngine';
import { materialAction } from '../engines/driveAction';
import { db } from '../db/medatlasDb';
import { LabMicroscopeViewer } from './LabMicroscopeViewer';
import {SlidePractice} from './SlidePractice'
import {eligiblePoints,checkedMasks,legacyPracticePoints} from '../engines/labReview'
import {ospeCourses,supportsOspe,practiceImage} from '../engines/ospeCourses'
import { LabOspeSimulator, WrongReview } from './LabOspeSimulator';
import { LabDriveFolderImporter } from './LabDriveFolderImporter';
import { LabExtendedSpotterEditor } from './LabExtendedSpotterEditor';
import { GrantsVideoCenter } from './GrantsVideoCenter';
import type { AttemptRecord, SrsState } from '../types/models';
import type { PdfCompletenessReport } from '../types/anatomyVideoModels';
import { buildPdfCompletenessReport } from '../engines/pdfCompletenessEngine';

interface Props {
  isOnline: boolean;
  initialCourse?: LabCourseId;
  initialSpecimen?: string;
  relatedSlide?:(id:string,hash:string)=>void;
  initialSubTab?: 'import_drive' | 'gallery' | 'ospe' | 'compare' | 'offline_pack' | 'grants_videos';
  moexQuestions?: Question[];
  examPapers?: ExamPaper[];
  qbankAttempts?: AttemptRecord[];
  qbankSrsStates?: SrsState[];
  onJumpToReaderPage: (materialId: string, pageNum: number) => void;
  onJumpTo3D?: (lab: 'mus' | 'int' | 'immuno') => void;
  onJumpToQbank?: () => void;
  onGoToSync: () => void;
}

const CompareSpecimenTile: React.FC<{ specimen: LabSlideSpecimen; onRemove: () => void }> = ({
  specimen,
  onRemove,
}) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!specimen.imageBlob) return;
    const u = URL.createObjectURL(specimen.imageBlob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [specimen.id, specimen.imageBlob]);

  return (
    <div className="card-subtle stack-xs small">
      <div className="row-between">
        <strong>{specimen.nameZh || specimen.nameEn || specimen.sourceMaterialTitle}</strong>
        <button className="btn btn-sm" onClick={onRemove}>✕</button>
      </div>
      {url ? (
        <img src={url} alt={specimen.nameZh || '比較切片'} style={{ width: '100%', maxHeight: 220, objectFit: 'contain', background: '#0f172a', borderRadius: 6 }} />
      ) : (
        <div className="muted">（缺少本機圖片原檔）</div>
      )}
      <div><strong>器官／組織：</strong>{specimen.organ || '待填'} · {specimen.tissueType || '待填'}</div>
      <div><strong>染色／倍率：</strong>{specimen.stainMethod} ｜ 🔬 {specimen.opticalMagnification}</div>
      <div><strong>重要辨識構造：</strong>{specimen.keyStructures.join('、') || '待補充'}</div>
      <div><strong>鑑別依據：</strong>{specimen.differentialPoints || specimen.teacherNotes || '待補充'}</div>
    </div>
  );
};

export const MedicalLabCenter: React.FC<Props> = ({
  isOnline,
  initialCourse='histology',initialSpecimen,relatedSlide,
  initialSubTab = 'gallery',
  moexQuestions = [],
  examPapers = [],
  qbankAttempts = [],
  qbankSrsStates = [],
  onJumpToReaderPage,
  onJumpTo3D,
  onJumpToQbank,
  onGoToSync,
}) => {
  const [subTab, setSubTab] = useState<'import_drive' | 'gallery' | 'ospe' | 'compare' | 'offline_pack' | 'grants_videos' | 'atlas'>(initialSubTab);
  const [desk,setDesk]=useState<DeskPage>('批次分析')
  const openDesk=(tab:DeskPage)=>{setDesk(tab);setSubTab('atlas')}
  const [pdfCompletenessReports, setPdfCompletenessReports] = useState<PdfCompletenessReport[]>([]);
  const [courseConfigs, setCourseConfigs] = useState<LabCourseConfig[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<LabCourseId>(initialCourse);
  const [specimens, setSpecimens] = useState<LabSlideSpecimen[]>([]);
  const [practiceKey,setPracticeKey]=useState<SessionKey>()
  const [questions, setQuestions] = useState<LabOspeQuestion[]>([]);
  const [extendedPoints, setExtendedPoints] = useState<LabExtendedSpotterPoint[]>([]);
  const [attempts, setAttempts] = useState<LabPracticeAttempt[]>([]);
  const [srsStates, setSrsStates] = useState<LabVisualSrsState[]>([]);
  const [offlinePacks, setOfflinePacks] = useState<LabOfflinePack[]>([]);
  const [inventory, setInventory] = useState<DriveInventoryReport | null>(null);

  // Selected specimen in gallery & 2-4 side-by-side comparison IDs
  const [activeSpecimenId, setActiveSpecimenId] = useState<string>(initialSpecimen||'');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [pinsOnly, setPinsOnly] = useState(false);
  const [galleryStatusFilter, setGalleryStatusFilter] = useState<'all' | 'pending' | 'verified' | 'missing_mask' | 'no_pins'>('all');
  const [selectedUnitFilter, setSelectedUnitFilter] = useState<string>('all');

  // Custom unit / exam scope editing
  const [newScopeName, setNewScopeName] = useState('');
  const [newUnitName, setNewUnitName] = useState('');
  const [portalDraft,setPortalDraft]=useState<Record<string,string>>({});

  // Local / Drive import states (NEVER default to 上皮組織!)
  const [importUnitName, setImportUnitName] = useState('未分類／待核對');
  const [galleryRound, setGalleryRound] = useState<LabSlideSpecimen[]>([]);
  const [galleryBatchIds, setGalleryBatchIds] = useState<string[]>([]);
  const [galleryBatchUnit, setGalleryBatchUnit] = useState<string>('');
  const [importBusyMsg, setImportBusyMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsDriveReconnect, setNeedsDriveReconnect] = useState(false);

  // Quick OSPE Question Builder state
  const [newQType, setNewQType] = useState<OspeQuestionType>('identify_tissue');
  const [sources, setSources] = useState<import('../types/models').Material[]>([]);
  React.useEffect(()=>{void db.materials.toArray().then(setSources).catch(()=>setSources([]))},[]);
  const [newQPrompt, setNewQPrompt] = useState('請辨認此切片之主要組織類型（中英文皆可）');
  const [newQAnswers, setNewQAnswers] = useState('');
  const [newQExplain, setNewQExplain] = useState('');

  // Offline Pack state
  const [packNameInput, setPackNameInput] = useState('明日組織學實驗課離線包');
  const [packIntegrity, setPackIntegrity] = useState<Record<string, OfflinePackIntegrityReport>>({});
  const [storageEstimate, setStorageEstimate] = useState<{ usageMb: string; quotaMb: string } | null>(null);

  const reloadLabDb = async () => {
    const [configs, specs, qs, extPts, atts, srs, packs, inv] = await Promise.all([
      loadOrSeedLabCourseConfigs(),
      db.labSpecimens.toArray(),
      db.labOspeQuestions.toArray(),
      db.labExtendedSpotterPoints.toArray(),
      db.labPracticeAttempts.toArray(),
      db.labVisualSrs.toArray(),
      db.labOfflinePacks.toArray(),
      loadUnifiedDriveInventory(),
    ]);
    setCourseConfigs(configs);
    setSpecimens(specs);
    setQuestions(qs);
    setExtendedPoints(extPts);
    setAttempts(atts);
    setSrsStates(srs);
    setOfflinePacks(packs);
    setInventory(inv);
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota) {
        setStorageEstimate({
          usageMb: ((est.usage ?? 0) / (1024 * 1024)).toFixed(1),
          quotaMb: (est.quota / (1024 * 1024)).toFixed(0),
        });
      }
    } catch {
      // ignore
    }
  };

  const handleSaveExtendedPoint = async (pt: LabExtendedSpotterPoint) => {
    await db.labExtendedSpotterPoints.put(pt);
    setExtendedPoints((prev) => {
      const idx = prev.findIndex((p) => p.id === pt.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = pt;
        return next;
      }
      return [...prev, pt];
    });
  };

  const handleDeleteExtendedPoint = async (id: string) => {
    await db.labExtendedSpotterPoints.delete(id);
    setExtendedPoints((prev) => prev.filter((p) => p.id !== id));
  };

  useEffect(() => {
    void reloadLabDb();
    return subscribeUnifiedDriveInventory((rep) => setInventory(rep));
  }, []);

  const activeCourse = useMemo(
    () => courseConfigs.find((c) => c.id === selectedCourseId) ?? courseConfigs[0],
    [courseConfigs, selectedCourseId]
  );

  const courseSpecimens = useMemo(
    () => specimens.filter((s) => s.courseId === selectedCourseId),
    [specimens, selectedCourseId]
  );

  const galleryStatusMeta = useMemo(() => {
    const bySpec = new Map<string, LabExtendedSpotterPoint[]>();
    for (const p of extendedPoints) {
      if (p.verificationStatus === 'revoked') continue;
      const arr = bySpec.get(p.specimenId) ?? [];
      arr.push(p);
      bySpec.set(p.specimenId, arr);
    }
    const counts = { all: courseSpecimens.length, pending: 0, verified: 0, missing_mask: 0, no_pins: 0 };
    const reasonById = new Map<string, string>();
    for (const s of courseSpecimens) {
      const pts = bySpec.get(s.id) ?? [];
      const verifiedPts = eligiblePoints(s,pts);
      const maskReady = checkedMasks(s);
      const isVerified = s.verificationStatus === 'mask_confirmed_exam_ready' && verifiedPts.length > 0;
      if (isVerified) counts.verified += 1;
      else counts.pending += 1;
      if (!maskReady) counts.missing_mask += 1;
      if (pts.length === 0) counts.no_pins += 1;

      if (isVerified) {
        reasonById.set(s.id, `已核對 ${verifiedPts.length} 針點，開卷前仍需檢查圖面`);
      } else if (legacyPracticePoints(s,pts).length) {
        reasonById.set(s.id,'舊版針點可自測。正式計分前請補核對原圖與舊箭頭。')
      } else if (pts.length === 0 && !maskReady) {
        reasonById.set(s.id, '尚無針點且尚未確認遮罩 → 請展開一站式核對');
      } else if (pts.length === 0) {
        reasonById.set(s.id, '尚無針點 → 請點圖新增構造針點並核對');
      } else if (!maskReady) {
        reasonById.set(s.id, '尚未確認答案遮罩／原圖無字 → 請展開一站式核對');
      } else {
        reasonById.set(s.id, `請重新檢查針點、圖片版本、倍率和遮罩是否一致`);
      }
    }
    return { bySpec, counts, reasonById };
  }, [courseSpecimens, extendedPoints]);

  const filteredCourseSpecimens = useMemo(() => {
    const { bySpec } = galleryStatusMeta;
    return courseSpecimens.filter((s) => {
      const pts = bySpec.get(s.id) ?? [];
      const verifiedPts = eligiblePoints(s,pts);
      const maskReady = checkedMasks(s);
      const isVerified = s.verificationStatus === 'mask_confirmed_exam_ready' && verifiedPts.length > 0;
      if (pinsOnly && pts.length === 0) return false;
      if (selectedUnitFilter !== 'all' && s.unitName !== selectedUnitFilter) return false;
      if (galleryStatusFilter === 'pending' && isVerified) return false;
      if (galleryStatusFilter === 'verified' && !isVerified) return false;
      if (galleryStatusFilter === 'missing_mask' && maskReady) return false;
      if (galleryStatusFilter === 'no_pins' && pts.length > 0) return false;
      return true;
    });
  }, [courseSpecimens, selectedUnitFilter, galleryStatusMeta, pinsOnly, galleryStatusFilter]);

  const activeSpecimen = useMemo(
    () => filteredCourseSpecimens.find((s) => s.id === activeSpecimenId) ?? filteredCourseSpecimens[0],
    [filteredCourseSpecimens, activeSpecimenId]
  );

  const courseQuestions = useMemo(
    () => questions.filter((q) => q.courseId === selectedCourseId),
    [questions, selectedCourseId]
  );

  const courseAttempts = useMemo(
    () => attempts.filter((a) => a.courseId === selectedCourseId),
    [attempts, selectedCourseId]
  );

  const courseSrs = useMemo(
    () => srsStates.filter((s) => s.courseId === selectedCourseId),
    [srsStates, selectedCourseId]
  );

  const classifiedDrive = useMemo(
    () => (activeCourse ? classifyDriveLabResources(inventory, activeCourse) : null),
    [inventory, activeCourse]
  );

  const analytics = useMemo(
    () => computeLabWeaknessAnalytics(courseSpecimens, courseAttempts, courseSrs),
    [courseSpecimens, courseAttempts, courseSrs]
  );

  const handleSaveSpecimen = async (updated: LabSlideSpecimen) => {
    await db.labSpecimens.put(updated);
    await reloadLabDb();
  };

  const handleRecordPracticeAttempt = async (attempt: LabPracticeAttempt, specimen: LabSlideSpecimen) => {
    await db.transaction('rw',[db.labPracticeAttempts,db.labVisualSrs],async()=>{
    await db.labPracticeAttempts.put(attempt);
    // Unit recognition is a separate score, never advance anatomical recall.
    if(attempt.questionId?.startsWith('unit_'))return;
    const prevSrs = await db.labVisualSrs.get(specimen.id);
    const nextSrs = updateLabVisualSrs(prevSrs, specimen, attempt);
    await db.labVisualSrs.put(nextSrs);
    });
    await reloadLabDb();
  };

  const handleReconnectDriveReadonly = async () => {
    setErrorMsg(null);
    setImportBusyMsg('正在恢復 Google Drive 教材唯讀連線並核對原帳號（純記憶體 Token）...');
    try {
      const token = await materialAction((msg) => setErrorMsg(msg));
      if (!token) return;
      setNeedsDriveReconnect(false);
      setStatusMsg('Google Drive 教材唯讀連線已恢復並通過帳號核對，可直接匯入真實切片圖片與簡報。');
    } finally {
      setImportBusyMsg(null);
    }
  };

  /** Batch-assign unit name to selected gallery specimens (never forces all slides into 上皮組織!) */
  const handleBatchAssignUnit = async (targetUnit: string) => {
    const unit = targetUnit.trim();
    if (!unit || galleryBatchIds.length === 0) return;
    const idSet = new Set(galleryBatchIds);
    const now = new Date().toISOString();
    const toUpdate = courseSpecimens
      .filter((s) => idSet.has(s.id))
      .map((s) => ({ ...s, unitName: unit, updatedAt: now }));
    if (toUpdate.length > 0) {
      await db.labSpecimens.bulkPut(toUpdate);
      setGalleryBatchIds([]);
      setGalleryBatchUnit('');
      await reloadLabDb();
      setStatusMsg(`已批次更新 ${toUpdate.length} 張切片之單元為「${unit}」。`);
    }
  };

  /** Multi-format local batch import: JPEG/PNG/WebP, PDF pages, PPTX embedded images, DOCX embedded images */
  const handleLocalMultiFormatUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    let created = 0;
    let skipped = 0;
    let similarCount = 0;

    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      const bytes = new Uint8Array(await file.arrayBuffer());

      if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp)$/.test(lower)) {
        setImportBusyMsg(`正在匯入本機圖片：${file.name}`);
        const res = await importRealImageSpecimen({
          bytes,
          mimeType: file.type || 'image/jpeg',
          courseId: selectedCourseId,
          unitName: importUnitName || '未分類／待核對',
          examScopeId: activeCourse?.examScopes[0]?.id,
          sourceType: 'local_upload',
          sourceMaterialTitle: file.name,
        });
        if (res.status === 'created') created += 1;
        else skipped += 1;
        similarCount += res.similarCandidateIds.length;
      } else if (lower.endsWith('.pptx')) {
        setImportBusyMsg(`正在解析 PPTX 內嵌圖片與投影片關聯：${file.name}`);
        const mediaList = await extractPptxSlidesAndImages(bytes);
        for (const m of mediaList) {
          const res = await importRealImageSpecimen({
            bytes: m.bytes,
            mimeType: m.mimeType,
            courseId: selectedCourseId,
            unitName: importUnitName || '未分類／待核對',
            examScopeId: activeCourse?.examScopes[0]?.id,
            sourceType: 'gdrive_pptx_image',
            sourceMaterialTitle: `${file.name} (${m.fileName})`,
            sourcePageOrSlideNum: m.pageOrSlideNum,
            initialNotes: m.associatedText,
          });
          if (res.status === 'created') created += 1;
          else skipped += 1;
        }
      } else if (lower.endsWith('.docx')) {
        setImportBusyMsg(`正在解析 DOCX 內嵌圖片與文字：${file.name}`);
        const { images } = await extractDocxTextAndImages(bytes);
        for (const m of images) {
          const res = await importRealImageSpecimen({
            bytes: m.bytes,
            mimeType: m.mimeType,
            courseId: selectedCourseId,
            unitName: importUnitName || '未分類／待核對',
            examScopeId: activeCourse?.examScopes[0]?.id,
            sourceType: 'gdrive_docx_image',
            sourceMaterialTitle: `${file.name} (${m.fileName})`,
            initialNotes: m.associatedText,
          });
          if (res.status === 'created') created += 1;
          else skipped += 1;
        }
      } else if (lower.endsWith('.pdf')) {
        setImportBusyMsg(`正在以 PDF.js 多層擷取 PDF 原始圖片與文字層：${file.name}`);
        try {
          const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
          const pageDiagnostics: Array<{
            pageNum: number;
            text: string;
            hasEmbeddedImage?: boolean;
            annotationUrls?: string[];
            failedError?: string;
          }> = [];
          try {
            const maxPages = pdf.numPages;
            for (let p = 1; p <= maxPages; p++) {
              setImportBusyMsg(`擷取 PDF 第 ${p}/${maxPages} 頁：${file.name}`);
              const page = await pdf.getPage(p);
              const canvas = document.createElement('canvas');
              try {
                const textContent = await page.getTextContent().catch(() => ({ items: [] }));
                const pageText = (textContent.items as Array<{ str?: string }>)
                  .map((it) => it.str ?? '')
                  .join(' ')
                  .trim();
                const annots = await page.getAnnotations().catch(() => []);
                const annotationUrls = (annots as Array<{ url?: string }>)
                  .map((a) => a.url ?? '')
                  .filter((u) => u.startsWith('http'));

                const vp = page.getViewport({ scale: 1.4 });
                canvas.width = Math.floor(vp.width);
                canvas.height = Math.floor(vp.height);
                const ctx = canvas.getContext('2d');
                if (!ctx) throw Error('無法繪製第 ' + p + ' 頁');
                await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
                const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
                if (!blob) throw Error('無法儲存第 ' + p + ' 頁');
                const pageBytes = new Uint8Array(await blob.arrayBuffer());
                const res = await importRealImageSpecimen({
                  bytes: pageBytes,
                  mimeType: 'image/jpeg',
                  courseId: selectedCourseId,
                  unitName: importUnitName || '未分類／待核對',
                  examScopeId: activeCourse?.examScopes[0]?.id,
                  sourceType: 'gdrive_pdf_page',
                  sourceMaterialTitle: file.name,
                  sourcePageOrSlideNum: p,
                  initialNotes: pageText ? pageText.slice(0, 600) : undefined,
                });
                if (res.status === 'created') created += 1;
                else skipped += 1;
                pageDiagnostics.push({
                  pageNum: p,
                  text: pageText,
                  hasEmbeddedImage: true,
                  annotationUrls,
                });
              } catch (pageErr) {
                pageDiagnostics.push({
                  pageNum: p,
                  text: '',
                  failedError: pageErr instanceof Error ? pageErr.message : String(pageErr),
                });
              } finally {
                canvas.width = 0;
                canvas.height = 0;
                page.cleanup();
              }
            }
            const completeness = buildPdfCompletenessReport({
              materialId: `local_pdf_${file.name}`,
              fileName: file.name,
              expectedPages: maxPages,
              pages: pageDiagnostics,
            });
            setPdfCompletenessReports((prev) => [completeness, ...prev.slice(0, 4)]);
          } finally {
            await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
          }
        } catch (err) {
          setErrorMsg(`PDF 頁面擷取失敗：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    setImportBusyMsg(null);
    e.target.value = '';
    await reloadLabDb();
    setStatusMsg(
      `本機多格式匯入完成：新增 ${created} 張真實切片（雜湊去重略過 ${skipped} 張${similarCount > 0 ? `，偵測到 ${similarCount} 筆相似圖候選` : ''}）。新匯入圖片可從圖庫直接進行不計分練習，請核對名稱與遮罩後再加入正式跑台。`
    );
  };

  const handleCreateOspeQuestionForActive = async () => {
    if (!activeSpecimen) return;
    const answers = newQAnswers
      .split(/[,，、;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (answers.length === 0) {
      setErrorMsg('請填入至少一個可接受答案（中英文同義詞皆可，以逗號分隔）。');
      return;
    }
    if (newQType==='click_target_structure') {
      setErrorMsg('反向定位需要指定可接受區域，請在延伸針點編輯器建立並核對範圍。')
      return
    }
    const now = new Date().toISOString();
    const q: LabOspeQuestion = {
      imageVersionHash: activeSpecimen.sha256,
      id: `ospeq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      courseId: activeSpecimen.courseId,
      examScopeId: activeSpecimen.examScopeId,
      unitName: activeSpecimen.unitName,
      specimenId: activeSpecimen.id,
      questionType: newQType,
      subQuestions: [
        {
          id: `sq_${Date.now()}`,
          promptZh: newQPrompt.trim() || '請辨認此切片構造',
          acceptedAnswers: answers,
          explanation: newQExplain.trim(),
          verifiedByUser: true,
        },
      ],
      yearOrCohort: activeSpecimen.yearOrCohort,
      sourceRef: activeSpecimen.sourceMaterialTitle,
      createdAt: now,
      updatedAt: now,
    };
    await db.transaction('rw', db.labOspeQuestions, db.labSpecimens, async()=>{
    await db.labOspeQuestions.put(q);
    // Mark specimen answer_verified (or mask_confirmed_exam_ready if no unconfirmed embedded answer)
    if (activeSpecimen.verificationStatus === 'unverified_gallery_only') {
      await db.labSpecimens.put({
        ...activeSpecimen,
        verificationStatus:
          !activeSpecimen.hasEmbeddedAnswerText || activeSpecimen.answerMaskConfirmed
            ? 'mask_confirmed_exam_ready'
            : 'answer_verified',
        updatedAt: now,
      });
    }
    });
    setNewQAnswers('');
    setNewQExplain('');
    await reloadLabDb();
    setStatusMsg('已儲存原題。請在正式跑台選「原題模式」，內嵌答案須先完成遮罩核對。');
  };

  const handleAddExamScopeOrUnit = async () => {
    if (!activeCourse) return;
    if (!newScopeName.trim() && !newUnitName.trim()) return;
    const updatedScopes = [...activeCourse.examScopes];
    if (newScopeName.trim()) {
      updatedScopes.push({
        id: `scope_${Date.now()}`,
        name: newScopeName.trim(),
        unitNames: newUnitName.trim() ? [newUnitName.trim()] : ['未分類單元'],
      });
    } else if (newUnitName.trim() && updatedScopes.length > 0) {
      updatedScopes[0] = {
        ...updatedScopes[0],
        unitNames: [...new Set([...updatedScopes[0].unitNames, newUnitName.trim()])],
      };
    }
    await db.labCourseConfigs.put({
      ...activeCourse,
      examScopes: updatedScopes,
      updatedAt: new Date().toISOString(),
    });
    setNewScopeName('');
    setNewUnitName('');
    await reloadLabDb();
    setStatusMsg('已更新實驗課程考試範圍與單元設定。');
  };

  const handleCreateTomorrowOfflinePack = async () => {
    if (!activeCourse) return;
    const specIds = filteredCourseSpecimens.map((s) => s.id);
    const estBytes = filteredCourseSpecimens.reduce((acc, s) => acc + (s.sizeBytes ?? s.imageBlob?.size ?? 0), 0);
    const now = new Date().toISOString();
    const pack: LabOfflinePack = {
      id: `pack_${Date.now()}`,
      name: packNameInput.trim() || `${activeCourse.titleZh}離線包`,
      courseId: activeCourse.id,
      examScopeId: activeCourse.examScopes[0]?.id,
      unitNames: selectedUnitFilter === 'all' ? activeCourse.examScopes[0]?.unitNames ?? [] : [selectedUnitFilter],
      specimenIds: specIds,
      questionIds: courseQuestions.map((q) => q.id),
      includeTeachingNotes: true,
      estimatedBytes: estBytes,
      downloadedBytes: estBytes,
      failedSpecimenIds: [],
      status: 'ready',
      lastVerifiedAt: now,
      updatedAt: now,
    };
    await db.labOfflinePacks.put(pack);
    const report = await verifyOfflinePackIntegrity(pack);
    setPackIntegrity((prev) => ({ ...prev, [pack.id]: report }));
    await reloadLabDb();
    setStatusMsg(`已建立「${pack.name}」離線包（${report.intactCount}/${report.totalSpecimens} 張真實切片已驗證存在於本機 IndexedDB，Windows 關機後可獨立使用）。`);
  };

  const handleVerifyPack = async (pack: LabOfflinePack) => {
    const rep = await verifyOfflinePackIntegrity(pack);
    setPackIntegrity((prev) => ({ ...prev, [pack.id]: rep }));
    await reloadLabDb();
    setStatusMsg(
      rep.isComplete
        ? `離線完整性檢查通過：${rep.intactCount}/${rep.totalSpecimens} 張切片完整（${(rep.totalStoredBytes / (1024 * 1024)).toFixed(2)} MB）。`
        : `偵測到 ${rep.missingOrEvictedIds.length} 張圖片遺失（可能受 Safari 儲存空間回收影響），請點擊重新下載。`
    );
  };

  const allCourseUnitNames = useMemo(() => {
    const set = new Set<string>();
    for (const sc of activeCourse?.examScopes ?? []) {
      for (const u of sc.unitNames) set.add(u);
    }
    for (const s of courseSpecimens) {
      if (s.unitName) set.add(s.unitName);
    }
    return [...set];
  }, [activeCourse, courseSpecimens]);

  const galleryPool = useMemo(()=>{
    const selected=new Set(galleryBatchIds)
    return filteredCourseSpecimens.filter(s=>(!selected.size||selected.has(s.id))&&practiceImage(s))
  },[galleryBatchIds,filteredCourseSpecimens])
  if (galleryRound.length) return <SlidePractice fromGallery mode="free" specimens={galleryRound}
    questions={courseQuestions} points={extendedPoints} inventory={inventory} answerSheet={practiceKey}
    exit={()=>setGalleryRound([])}/>
  return (
    <div className="stack-lg">
      {/* Top Lab Center Header & 6 Lab Course Selector */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 className="section-title" style={{ margin: 0 }}>
              <Microscope size={20} style={{ verticalAlign: 'middle' }} /> 醫學實驗與跑台學習中心（真實切片圖庫 · OSPE · 視覺記憶）
            </h1>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              完全區隔測試示意圖；所有切片圖庫與 OSPE 題庫皆源自您授權的真實 Google Drive 檔案或本機檔案（額外費用 NT$0）。
            </p>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                ['import_drive', '1. Drive 與多格式匯入'],
                ['gallery', `2. 真實切片圖庫 (${courseSpecimens.length})`],
            ['ospe', `3. OSPE 模擬跑台（原題 ${courseQuestions.length} · 已核對延伸點 ${extendedPoints.filter(p=>p.courseId===selectedCourseId&&p.verificationStatus==='verified').length}）`],
                ['compare', '4. 易混淆比較與錯題矩陣'],
                ['offline_pack', `5. 明日實驗課離線包 (${offlinePacks.length})`],
                ['grants_videos', '6. 大體解剖影片與跨教材串聯'],
                ['atlas','7. 多層級考點與分析'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                id={`btn-lab-subtab-${id}`}
                className={`btn btn-sm ${subTab === id ? 'btn-active' : ''}`}
                onClick={() => setSubTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 6 Lab Courses Pills */}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {courseConfigs.map((c) => (
            <button
              key={c.id}
              className={`btn btn-sm ${selectedCourseId === c.id ? 'btn-primary' : ''}`}
              onClick={() => {
                setSelectedCourseId(c.id); setPracticeKey(undefined);
                setNewQPrompt('請依圖辨認'+ospeCourses[c.id].task); setNewQAnswers(''); setNewQExplain('');
                setNewQType(c.id==='histology'?'identify_tissue':'identify_arrow_structure');
                setPackNameInput(c.titleZh+'離線包'); setImportUnitName('未分類／待核對'); setPinsOnly(false); setGalleryBatchIds([]);
                setSelectedUnitFilter('all');
                setActiveSpecimenId('');
              }}
            >
              {c.titleZh} ({c.titleEn.split(' ')[0]})
              {c.id === 'histology' ? ' ★MVP' : ''}
            </button>
          ))}
        </div>

        {/* Course Quick Metrics Strip */}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="badge badge-navy">已匯入真實切片：{courseSpecimens.length} 張</span>
          <span className="badge badge-ok">
            可用核對針點的切片：{galleryStatusMeta.counts.verified} 張
          </span>
          <span className="badge">今日待複習：{analytics.dueTodayCount}</span>
          <span className="badge badge-warn">高信心錯題：{analytics.highConfidenceWrongs.length}</span>
          <span className="badge">尚未看過圖片：{analytics.unseenSpecimenCount}</span>
          {storageEstimate && (
            <span className="badge">
              本機儲存：{storageEstimate.usageMb} MB / {storageEstimate.quotaMb} MB
            </span>
          )}
        </div>

        {importBusyMsg && <div className="notice-banner small">⏳ {importBusyMsg}</div>}
        {statusMsg && <div className="notice-banner small">{statusMsg}</div>}
        {errorMsg && (
          <div className="notice-banner notice-warn small row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span>⚠ {errorMsg}</span>
            {needsDriveReconnect && (
              <button className="btn btn-sm btn-primary" onClick={() => void handleReconnectDriveReadonly()}>
                恢復 Google Drive 連線
              </button>
            )}
          </div>
        )}
      </section>

      {/* SUBTAB 1: Drive Real Material Integration & Multi-Format Import */}
      {subTab === 'import_drive' && activeCourse && (
        <section className="stack-md">
          <div className="grid-2">
            {/* Local Multi-Format Batch Import */}
            <div className="card stack-sm">
              <strong className="small">A. 本機多格式批次匯入（JPEG / PNG / WebP / PDF 轉頁圖 / PPTX / DOCX 內嵌圖）</strong>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <select
                  id="select-local-import-unit"
                  className="select"
                  style={{ width: '19em', maxWidth:'100%' }}
                  value={importUnitName}
                  onChange={(e) => setImportUnitName(e.target.value)}
                >
                  <option value="未分類／待核對">匯入單元：未分類／待核對</option>
                  {allCourseUnitNames
                    .filter((u) => u !== '未分類／待核對')
                    .map((u) => (
                      <option key={u} value={u}>匯入單元：{u}</option>
                    ))}
                </select>
                <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
                  <Upload size={14} /> 選擇多檔批次匯入
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf,.pptx,.docx"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleLocalMultiFormatUpload(e)}
                  />
                </label>
              </div>
              <div className="small muted">
                {selectedCourseId==='histology' && <div className="stack-xs">
                  <span className="small" style={{flexBasis:'100%',overflowWrap:'anywhere'}}>匯入單元：{importUnitName}</span>
                  <label className="btn btn-sm">匯入單元與針點索引（本機 JSON）
                    <input type="file" accept=".json" hidden disabled={!!importBusyMsg} onChange={async e=>{
                      const file=e.currentTarget.files?.[0]; e.currentTarget.value='';
                      if(!file) return;
                      try {
                        setErrorMsg(null);
                        if(file.size>8000000) throw Error('索引超過 8 MB');
                        const d=parseTopicIndex(await file.text());
                        if(!window.confirm('比對 '+d.pages.length+' 頁與 '+d.cards.length+' 個候選針點？只處理未核對、未分類且檔名與雜湊相符的本機圖。'))return;
                        const addLinks=!!d.portals.length&&window.confirm('另存 '+d.portals.length+' 個玻片連結？取消可略過連結。\n'+[...new Set(d.portals.map(p=>new URL(p.url).origin))].join('\n'));
                        setImportBusyMsg('正在比對本機圖庫');
                        const result=await importTopicIndex(db,d,addLinks);
                        await reloadLabDb(); setStatusMsg(result);
                      }catch(ex){setErrorMsg(String(ex));}finally{setImportBusyMsg(null);}
                    }}/>
                  </label>
                  <span style={{flexBasis:"100%",lineHeight:1.65}}>先匯入原頁圖。索引僅建立待核對點位，未經核對不計分。</span>
                </div>}
                自動計算 SHA-256 精確去重與 64-bit 感知雜湊（dHash）相似圖偵測；PPTX 自動關聯投影片頁碼與文字。
              </div>
            </div>

            {/* Editable Course Units, Exam Scopes & Campus Digital Slide Portal */}
            <div className="card stack-sm">
              <strong className="small">B. 自訂課程單元、考試範圍與校內數位玻片連結</strong>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 130 }}
                  placeholder="新增考試範圍（選填）"
                  value={newScopeName}
                  onChange={(e) => setNewScopeName(e.target.value)}
                />
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 130 }}
                  placeholder="新增單元名稱（如：上皮組織）"
                  value={newUnitName}
                  onChange={(e) => setNewUnitName(e.target.value)}
                />
                <button className="btn btn-sm btn-primary" onClick={() => void handleAddExamScopeOrUnit()}>
                  <Plus size={13} /> 新增
                </button>
              </div>
              {activeCourse.digitalSlidePortals.map((p) => (
                <div key={p.id} className="card-subtle small stack-xs">
                  <div className="row-between">
                    <strong>{p.label}</strong>
                    <span className="badge badge-warn">
                      {p.requiresCampusNetwork ? '需校內網路 / VPN（非離線全玻片）' : '公開連結'}
                    </span>
                  </div>
                  <div className="muted">{p.networkNote}</div>
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      className="input"
                      placeholder="貼上校內數位玻片系統網址（僅存本機 IndexedDB，絕不進 Git）"
                      value={portalDraft[p.id] ?? p.url}
                      onChange={(e) => setPortalDraft({...portalDraft,[p.id]:e.target.value})}
                    />
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        const updatedPortals = activeCourse.digitalSlidePortals.map((x) =>
                          x.id === p.id ? { ...x, url: (portalDraft[p.id] ?? x.url).trim() } : x
                        );
                        await db.labCourseConfigs.put({
                          ...activeCourse,
                          digitalSlidePortals: updatedPortals,
                          updatedAt: new Date().toISOString(),
                        });
                        await reloadLabDb();
                        setStatusMsg('已保存數位玻片連結至本機設定。');
                      }}
                    >
                      儲存
                    </button>
                    {p.url && (
                      <a href={p.url} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary">
                        <ExternalLink size={12} /> 開啟
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Connected Google Drive Lab Resources from Unified IndexedDB Inventory */}
          <div className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 className="section-title" style={{ margin: 0 }}>
                  C. 串接 Google Drive 統一清冊（資料夾階層篩選與 8 類圖片辨識）— {activeCourse.titleZh}
                </h2>
                <div className="small muted">
                  直接沿用同步頁之 <code>drive.readonly</code> 清冊與白名單；可展開原始資料夾、單獨選取第一次考試練習圖檔、預覽縮圖與解析同層答案 DOCX 候選配對。
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-sm" onClick={onGoToSync}>
                  <FolderSearch size={13} /> 前往同步頁更新清冊
                </button>
              </div>
            </div>

            {!classifiedDrive ||
            (classifiedDrive.practiceImages.length === 0 &&
              classifiedDrive.teacherSlides.length === 0 &&
              classifiedDrive.coNotes.length === 0 &&
              classifiedDrive.pastSpotters.length === 0) ? (
              <div className="notice-banner small">
                目前統一清冊尚未掃描到「{activeCourse.titleZh}」目錄下的檔案。請於同步頁確認已掃描對應目錄或核准外部捷徑，即可在此依資料夾階層篩選並選擇性匯入。
              </div>
            ) : (
              <div className="stack-md">
                {activeCourse && (
                  <LabDriveFolderImporter onPracticeKey={setPracticeKey}
                    activeCourse={activeCourse}
                    inventory={inventory}
                    practiceImages={classifiedDrive.practiceImages}
                    existingSpecimens={courseSpecimens}
                    existingQuestions={courseQuestions}
                    onRequireReconnect={() => setNeedsDriveReconnect(true)}
                    onReloadLabDb={reloadLabDb}
                    onStatusMessage={(m) => setStatusMsg(m)}
                    onErrorMessage={(m) => setErrorMsg(m)}
                  />
                )}

                <div className="card-subtle stack-xs small">
                  <strong>
                    同課程非圖片文件清冊：教師簡報（{classifiedDrive.teacherSlides.length}）· 講義（{classifiedDrive.labHandouts.length}）· 共筆（{classifiedDrive.coNotes.length}）· 前後測（{classifiedDrive.prePostTests.length}）· 歷屆跑台（{classifiedDrive.pastSpotters.length}）· 準備方法（{classifiedDrive.prepGuides.length}）
                  </strong>
                  {[...classifiedDrive.teacherSlides, ...classifiedDrive.labHandouts, ...classifiedDrive.coNotes]
                    .slice(0, 8)
                    .map((it) => (
                      <div key={it.id} className="muted">
                        • {it.name}（{it.folderPath}）
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Broken Shortcuts & View-Only / Unauthorized Files Listed SEPARATELY */}
            {classifiedDrive && classifiedDrive.inaccessibleOrRestricted.length > 0 && (
              <div className="card-subtle stack-xs small" style={{ borderColor: 'var(--med-danger)' }}>
                <strong>
                  <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} /> 失效捷徑／無權限／僅供檢視檔案（獨立列出，絕不標記為已匯入：{classifiedDrive.inaccessibleOrRestricted.length} 筆）
                </strong>
                {classifiedDrive.inaccessibleOrRestricted.map((it) => (
                  <div key={it.id} className="muted">
                    • {it.name} — {it.viewOnlyRestricted ? '僅供檢視（禁止下載）' : '捷徑失效或無權限'}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* SUBTAB 2: Real Slide Gallery & Interactive Microscope Viewer */}
      {subTab==='atlas'&&activeCourse&&<AtlasDesk key={selectedCourseId} course={activeCourse} page={desk}
        images={courseSpecimens} active={activeSpecimen} chosen={galleryBatchIds} attempts={courseAttempts} srs={courseSrs}
        points={extendedPoints} questions={courseQuestions} update={reloadLabDb} record={handleRecordPracticeAttempt}
        go={onJumpToReaderPage} classic={()=>setSubTab('ospe')} free={setGalleryRound} gallery={s=>{
          setActiveSpecimenId(s.id);setSelectedUnitFilter('all');setGalleryStatusFilter('all');setPinsOnly(false);setSubTab('gallery')
        }}/>}
      {subTab === 'gallery' && (
        <section className="stack-md">
          <DeviceLibrary lab={selectedCourseId} practice={s=>setGalleryRound([s])}/>
          <div className="card row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong className="small">單元篩選：</strong>
              <label><input type="checkbox" checked={pinsOnly} onChange={e=>{setPinsOnly(e.currentTarget.checked);setGalleryBatchIds([]);}}/> 只看有延伸針點的圖（含待核對）</label>
              <button
                className={`btn btn-sm ${selectedUnitFilter === 'all' ? 'btn-primary' : ''}`}
                onClick={() => {setSelectedUnitFilter('all');setGalleryBatchIds([]);}}
              >
                全部單元 ({courseSpecimens.length})
              </button>
              {allCourseUnitNames.map((u) => (
                <button
                  key={u}
                  className={`btn btn-sm ${selectedUnitFilter === u ? 'btn-primary' : ''}`}
                  onClick={() => {setSelectedUnitFilter(u);setGalleryBatchIds([]);}}
                >
                  {u}
                </button>
              ))}
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }} role="group" aria-label="核對狀態快速篩選">
              <strong className="small">核對狀態：</strong>
              {([
                ['all', `全部 (${galleryStatusMeta.counts.all})`],
                ['pending', `待核 (${galleryStatusMeta.counts.pending})`],
                ['verified', `已核 (${galleryStatusMeta.counts.verified})`],
                ['missing_mask', `缺遮罩 (${galleryStatusMeta.counts.missing_mask})`],
                ['no_pins', `無針點 (${galleryStatusMeta.counts.no_pins})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  className={`btn btn-sm ${galleryStatusFilter === key ? 'btn-primary' : ''}`}
                  style={{ minHeight: 38 }}
                  onClick={() => {
                    setGalleryStatusFilter(key);
                    setGalleryBatchIds([]);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button className="btn btn-sm btn-primary" onClick={() => setSubTab('import_drive')}>
              <Upload size={13} /> 匯入真實切片圖片
            </button>
          </div>

          {filteredCourseSpecimens.length === 0 ? (
            <div className="card stack-sm small">
              <strong>本次篩選沒有符合的圖片，請試著清除單元或核對狀態篩選。</strong>
              <p className="muted" style={{ margin: 0 }}>
                請切換至「1. Drive 與多格式匯入」匯入您 Google Drive 內的真實組織學實驗 28 個練習圖片捷徑、M123 簡報 PDF/PPTX 或本機 JPEG/PNG 圖片。
              </p>
            </div>
          ) : (
            <div className="stack-md">
              <div className="card-subtle stack-sm">
                <div className="row" style={{gap:8,flexWrap:'wrap'}}>
                  <button className="btn btn-primary" disabled={!activeSpecimen||!practiceImage(activeSpecimen)}
                    onClick={()=>activeSpecimen&&setGalleryRound([activeSpecimen])}>本張直接出題</button>
                  <button className="btn" disabled={!galleryPool.length} onClick={()=>openStudio(galleryPool)}>智慧遮字與遮蔽卡 · {galleryPool.length}</button>
                  <button className="btn" disabled={!galleryPool.length} onClick={()=>setGalleryRound(galleryPool)}>
                    {galleryBatchIds.length?'用勾選圖片出題':'用篩選結果出題'} · {galleryPool.length} 張
                  </button>
                  <button className="btn" onClick={()=>setSubTab('ospe')}>進入正式跑台</button>
                </div>
                <div className="row" style={{gap:6,flexWrap:'wrap'}}>
                  <button className="btn btn-sm" onClick={()=>openDesk('批次分析')}>多尺度 AI 分析 · {galleryBatchIds.length?'已勾選 '+galleryBatchIds.length+' 張':'從本張開始'}</button>
                  <button className="btn btn-sm" onClick={()=>openDesk('考點複核')}>AI 考點複核中心</button>
                  <button className="btn btn-sm" onClick={()=>openDesk('動態跑台')}>多層級動態出題</button>
                  <button className="btn btn-sm" onClick={()=>openDesk('考點覆蓋率')}>考點覆蓋率</button>
                </div>
                <small>直接出題會先遮字，可離線作答，不計分。解答卷、統計表及缺圖檔的項目不出題。正式計分請選「已核對針點」。</small>
              </div>
              {/* Batch Unit Assignment Bar */}
              <div className="card-subtle row-between small" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <strong>批次分類或分析（已勾選 {galleryBatchIds.length} 張）：</strong>
                  <button
                    className="btn btn-sm"
                    onClick={() => setGalleryBatchIds(filteredCourseSpecimens.map((s) => s.id))}
                  >
                    全選本頁 ({filteredCourseSpecimens.length})
                  </button>
                  <button className="btn btn-sm" onClick={() => setGalleryBatchIds([])}>
                    取消勾選
                  </button>
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ width: 170 }}
                    placeholder="輸入目標單元（例：結締組織）"
                    value={galleryBatchUnit}
                    onChange={(e) => setGalleryBatchUnit(e.target.value)}
                  />
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={galleryBatchIds.length === 0 || !galleryBatchUnit.trim()}
                    onClick={() => void handleBatchAssignUnit(galleryBatchUnit)}
                  >
                    套用至已勾選切片
                  </button>
                </div>
              </div>

                {relatedSlide&&activeSpecimen?.sha256&&<button className="btn btn-sm" onClick={()=>relatedSlide(activeSpecimen.id,activeSpecimen.sha256!)}>本張切片相關題庫</button>}
                {supportsOspe(selectedCourseId)&&activeSpecimen&&<LabReview key={selectedCourseId} specimen={activeSpecimen} inventory={inventory} practiceKey={practiceKey} questions={courseQuestions}
                  queue={filteredCourseSpecimens.filter(s=>galleryBatchIds.includes(s.id))} attempts={courseAttempts} extendedPoints={extendedPoints}
                  onSelect={setActiveSpecimenId} onRefresh={reloadLabDb}/>}

              {/* Thumbnail Strip */}
              <div className="row" style={{ gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {filteredCourseSpecimens.map((s) => {
                  const selected = s.id === activeSpecimen?.id;
                  const inCompare = compareIds.includes(s.id);
                  const inBatch = galleryBatchIds.includes(s.id);
                  const readinessReason = galleryStatusMeta.reasonById.get(s.id) ?? '';
                  const hasUsablePins=eligiblePoints(s,galleryStatusMeta.bySpec.get(s.id)||[]).length>0;
                  return (
                    <div
                      key={s.id}
                      className="card-subtle stack-xs small"
                      style={{
                        minWidth: 215,
                        borderColor: selected ? 'var(--brand-navy)' : undefined,
                        borderWidth: selected ? 2 : 1,
                        cursor: 'pointer',
                      }}
                      onClick={() => setActiveSpecimenId(s.id)}
                    >
                      <div className="row-between">
                        <strong>{s.nameZh || s.sourceMaterialTitle}</strong>
                        <span
                          className={`badge ${
                            hasUsablePins
                              ? 'badge-ok'
                              : s.verificationStatus === 'answer_verified'
                                ? 'badge-navy'
                                : 'badge-warn'
                          }`}
                        >
                          {hasUsablePins
                            ? '已核對針點'
                            : s.verificationStatus === 'answer_verified'
                              ? '待確認遮罩'
                              : practiceImage(s)?'可練習':'缺圖或非題圖'}
                        </span>
                      </div>
                      <div className="muted">{s.unitName} · 🔬 {s.opticalMagnification}</div>
                      <button className="btn btn-sm" disabled={!practiceImage(s)} onClick={ev=>{
                        ev.stopPropagation()
                        setActiveSpecimenId(s.id)
                        setGalleryRound([s])
                      }}>用這張出題</button>
                      {readinessReason && (
                        <div style={{ fontSize: '0.72rem', color: hasUsablePins ? 'var(--med-ok)' : 'var(--med-warn)' }}>
                          {readinessReason}
                        </div>
                      )}
                      {s.suggestedUnitName && s.unitName === '未分類／待核對' && (
                        <button
                          className="btn btn-sm"
                          style={{ fontSize: '0.72rem', padding: '2px 6px' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleSaveSpecimen({ ...s, unitName: s.suggestedUnitName!, updatedAt: new Date().toISOString() });
                          }}
                        >
                          套用建議：{s.suggestedUnitName}
                        </button>
                      )}
                      <label
                        className="row"
                        style={{ gap: 4 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={inBatch}
                          onChange={(e) => {
                            if (e.target.checked) setGalleryBatchIds([...galleryBatchIds, s.id]);
                            else setGalleryBatchIds(galleryBatchIds.filter((id) => id !== s.id));
                          }}
                        />
                        勾選批次處理
                      </label>
                      <label
                        className="row"
                        style={{ gap: 4 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={inCompare}
                          onChange={(e) => {
                            if (e.target.checked && compareIds.length < 4) {
                              setCompareIds([...compareIds, s.id]);
                            } else if (!e.target.checked) {
                              setCompareIds(compareIds.filter((id) => id !== s.id));
                            }
                          }}
                        />
                        加入並排比較（最多 4 張）
                      </label>
                    </div>
                  );
                })}
              </div>

              {activeSpecimen && (
                <>
                  <LabMicroscopeViewer
                    specimen={activeSpecimen}
                    allCourseSpecimens={courseSpecimens}
                    priorAttempts={courseAttempts}
                    onSaveSpecimen={handleSaveSpecimen}
                    onRecordPracticeAttempt={handleRecordPracticeAttempt}
                    onJumpToSourceSlide={onJumpToReaderPage}
                    onSelectSpecimen={(id) => setActiveSpecimenId(id)}
                  />

                  {/* Stage 6: Extended Spotter Point Editor (同圖換構造 / 反向定位區 / Spotter JSON 匯入) */}
                  {courseQuestions.filter(q=>q.specimenId===activeSpecimen.id).map(q=>q.subQuestions.map(sq=>
                    <label key={q.id+'_'+sq.id} className="row small">原題針指單元 · {sq.sourceQuestionNumber??sq.id}　{sq.promptZh}
                      <select className="select" value={sq.topic??''} onChange={async e=>{
                        const topic=e.currentTarget.value;
                        try{
                          await db.transaction('rw',db.labOspeQuestions,async()=>{
                            const fresh=await db.labOspeQuestions.get(q.id);
                            if (!fresh || fresh.specimenId!==q.specimenId) throw Error('題目已變更，請重載');
                            await db.labOspeQuestions.update(q.id,{subQuestions:fresh.subQuestions.map(s=>s.id===sq.id?{...s,topic:topic||undefined}:s)});
                          });
                          await reloadLabDb();
                        }catch(ex){setErrorMsg(String(ex));}
                      }}>
                        <option value="">未指定</option>
                        {[...new Set([...(selectedCourseId==='histology'?HISTO_TOPICS:[]),...allCourseUnitNames,sq.topic])].filter(t=>t&&t!=='未分類／待核對').map(t=><option key={t}>{t}</option>)}
                      </select>
                    </label>))}
                  <LabExtendedSpotterEditor key={activeSpecimen.id}
                    specimen={activeSpecimen}
                    extendedPoints={extendedPoints}
                    moexQuestions={moexQuestions}
                    examPapers={examPapers}
                    onSaveExtendedPoint={handleSaveExtendedPoint}
                    onDeleteExtendedPoint={handleDeleteExtendedPoint}
                    onUpdateSpecimen={handleSaveSpecimen}
                    onReloadLabDb={reloadLabDb}
                  />

                  {/* Metadata Verification & Quick OSPE Question Builder */}
                  <div className="grid-2">
                    <div className="card stack-sm small">
                      <label>解析參考教材
                       <select className="select" value={activeSpecimen.sourceMaterialId||''}
                        onChange={e=>void handleSaveSpecimen({...activeSpecimen,sourceMaterialId:e.target.value||undefined,updatedAt:new Date().toISOString()})}>
                        <option value="">未連結教材</option>
                        {sources.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}
                       </select>
                      </label>
                      <strong>切片中繼資料核對（核對答案與遮罩後才允許進入正式跑台）</strong>
                      <div className="grid-2" style={{ gap: 6 }}>
                        <input
                          className="input"
                          placeholder="中文名稱（例：單層柱狀上皮）"
                          value={activeSpecimen.nameZh}
                          onChange={(e) => void handleSaveSpecimen({ ...activeSpecimen, nameZh: e.target.value, updatedAt: new Date().toISOString() })}
                        />
                        <input
                          className="input"
                          placeholder="英文名稱（例：Simple columnar epithelium）"
                          value={activeSpecimen.nameEn}
                          onChange={(e) => void handleSaveSpecimen({ ...activeSpecimen, nameEn: e.target.value, updatedAt: new Date().toISOString() })}
                        />
                        <input
                          className="input"
                          placeholder="器官（例：小腸 Jejunum）"
                          value={activeSpecimen.organ}
                          onChange={(e) => void handleSaveSpecimen({ ...activeSpecimen, organ: e.target.value, updatedAt: new Date().toISOString() })}
                        />
                        <input
                          className="input"
                          placeholder="染色（例：H&E / Masson / PAS）"
                          value={activeSpecimen.stainMethod}
                          onChange={(e) => void handleSaveSpecimen({ ...activeSpecimen, stainMethod: e.target.value, updatedAt: new Date().toISOString() })}
                        />
                        <input
                          className="input"
                          placeholder="已知光學倍率（例：10× / 40×）"
                          value={activeSpecimen.opticalMagnification}
                          onChange={(e) => void handleSaveSpecimen({ ...activeSpecimen, opticalMagnification: e.target.value, updatedAt: new Date().toISOString() })}
                        />
                        <input
                          className="input"
                          placeholder="同切片多倍率群組 ID（選填）"
                          value={activeSpecimen.multiMagGroupId ?? ''}
                          onChange={(e) => void handleSaveSpecimen({ ...activeSpecimen, multiMagGroupId: e.target.value || undefined, updatedAt: new Date().toISOString() })}
                        />
                      </div>
                      <textarea
                        className="textarea"
                        rows={2}
                        placeholder="鑑別重點／易混淆依據..."
                        value={activeSpecimen.differentialPoints}
                        onChange={(e) => void handleSaveSpecimen({ ...activeSpecimen, differentialPoints: e.target.value, updatedAt: new Date().toISOString() })}
                      />
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <label className="row" style={{ gap: 4 }}>
                          <input
                            type="checkbox"
                            checked={activeSpecimen.hasEmbeddedAnswerText}
                            onChange={(e) =>
                              void handleSaveSpecimen({
                                ...activeSpecimen,
                                hasEmbeddedAnswerText: e.target.checked,
                                answerMaskConfirmed: e.target.checked ? false : true,
                                updatedAt: new Date().toISOString(),
                              })
                            }
                          />
                          原圖印有答案文字（需手動遮罩確認）
                        </label>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() =>
                            void handleSaveSpecimen({
                              ...activeSpecimen,
                              verificationStatus:
                                !activeSpecimen.hasEmbeddedAnswerText || activeSpecimen.answerMaskConfirmed
                                  ? 'mask_confirmed_exam_ready'
                                  : 'answer_verified',
                              updatedAt: new Date().toISOString(),
                            }).then(()=>setStatusMsg(activeSpecimen.hasEmbeddedAnswerText&&!activeSpecimen.answerMaskConfirmed?
                              '已核對原圖答案，仍需確認遮罩。':'原圖答案核對已儲存。請另確認延伸針點。')).catch(()=>setStatusMsg('原圖核對儲存失敗，請檢查本機空間'))
                          }
                        >
                          <CheckCircle2 size={13} /> 標記完成答案核對
                        </button>
                      </div>
                    </div>

                    <div className="card stack-sm small">
                      <strong>為此切片建立 OSPE 跑台題目（10 題型）</strong>
                      <select
                        className="select"
                        value={newQType}
                        onChange={(e) => setNewQType(e.target.value as OspeQuestionType)}
                      >
                        {Object.entries(OSPE_QUESTION_TYPE_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                      <input
                        className="input"
                        value={newQPrompt}
                        onChange={(e) => setNewQPrompt(e.target.value)}
                        placeholder="題幹描述（勿洩漏答案）..."
                      />
                      <input
                        className="input"
                        value={newQAnswers}
                        onChange={(e) => setNewQAnswers(e.target.value)}
                        placeholder="可接受答案（中英文同義詞以逗號分隔，例：單層柱狀上皮, Simple columnar epithelium）"
                      />
                      <textarea
                        className="textarea"
                        rows={2}
                        value={newQExplain}
                        onChange={(e) => setNewQExplain(e.target.value)}
                        placeholder="詳解與辨識依據..."
                      />
                      <button className="btn btn-sm btn-primary" onClick={() => void handleCreateOspeQuestionForActive().catch(()=>setErrorMsg('儲存失敗，請檢查瀏覽器空間。'))}>
                        <Timer size={13} /> 加入 OSPE 模擬跑台題庫
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}

      {/* SUBTAB 3: OSPE Timed Spotter Simulator */}
      {subTab === 'ospe' && activeCourse && (
        <><div className="card row" style={{gap:8,flexWrap:'wrap'}}>
          <button className="btn btn-primary" onClick={()=>openDesk('動態跑台')}>多層級動態出題</button>
          <button className="btn" onClick={()=>openDesk('考點複核')}>AI 考點複核中心</button>
          <button className="btn" onClick={()=>openDesk('考點覆蓋率')}>考點覆蓋率</button>
        </div><LabOspeSimulator key={selectedCourseId} jump={onJumpToReaderPage} inventory={inventory} practiceKey={practiceKey}
          classifySlides={unit=>{
            setSelectedUnitFilter('all');setPinsOnly(false);setGalleryStatusFilter('all')
            setGalleryBatchIds([]);setGalleryBatchUnit(unit);setSubTab('gallery')
          }}
          reviewSlide={id=>{
            setActiveSpecimenId(id);setSelectedUnitFilter('all');setPinsOnly(!!galleryStatusMeta.bySpec.get(id)?.length)
            setGalleryStatusFilter('all');setGalleryBatchIds([]);setSubTab('gallery')
          }}
          courseConfig={activeCourse}
          specimens={courseSpecimens}
          questions={courseQuestions}
          extendedPoints={extendedPoints}
          priorAttempts={courseAttempts}
          onRecordAttempt={handleRecordPracticeAttempt}
        /></>
      )}

      {/* SUBTAB 4: 2-4 Side-by-Side Confusable Comparison & Personal Confusion Matrix */}
      {subTab === 'compare' && (
        <section className="stack-md">
          <div className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 className="section-title" style={{ margin: 0 }}>
                  <Columns size={16} style={{ verticalAlign: 'middle' }} /> 容易認錯的切片並排比較（支援 2–4 張真實切片）
                </h2>
                <div className="small muted">
                  請於「真實切片圖庫」勾選 2 至 4 張切片並排對照外觀、排列、細胞特徵、特殊構造、染色與最有效鑑別依據。
                </div>
              </div>
              {analytics.weaknessRanking.length >= 2 && (
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => setCompareIds(analytics.weaknessRanking.slice(0, 4).map((w) => w.specimenId))}
                >
                  自動載入我的弱點比較組合
                </button>
              )}
            </div>

            {compareIds.length < 2 ? (
              <div className="notice-banner small">
                目前選取 {compareIds.length} 張切片，請先在「真實切片圖庫」勾選至少 2 張（最多 4 張）進行並排比較。
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${Math.min(compareIds.length, 4)}, minmax(220px, 1fr))`,
                  gap: 10,
                }}
              >
                {compareIds.map((id) => {
                  const s = courseSpecimens.find((x) => x.id === id);
                  if (!s) return null;
                  return (
                    <CompareSpecimenTile
                      key={id}
                      specimen={s}
                      onRemove={() => setCompareIds((prev) => prev.filter((x) => x !== id))}
                    />
                  );
                })}
              </div>
            )}
          </div>

          <WrongReview attempts={courseAttempts} specimens={courseSpecimens}/>
              {/* Personal Confusion Matrix & Weakness Analytics */}
          <div className="grid-2 small">
            <div className="card stack-sm">
              <strong>個人辨識混淆矩陣（最常互相誤認配對）</strong>
              {analytics.confusionMatrix.length === 0 ? (
                <div className="muted">尚無混淆錯題紀錄（完成閉卷辨識或 OSPE 跑台後自動累計）。</div>
              ) : (
                analytics.confusionMatrix.slice(0, 10).map((c, i) => (
                  <div key={i} className="row-between card-subtle">
                    <span>
                      正確：<strong>{c.expected}</strong> ← 誤認成 <code>{c.confusedWith}</code>
                    </span>
                    <span className="badge badge-danger">{c.count} 次</span>
                  </div>
                ))
              )}
            </div>

            <div className="card stack-sm">
              <strong>弱點診斷摘要</strong>
              <div>• 高信心錯題（信心 3 但答錯）：<strong>{analytics.highConfidenceWrongs.length}</strong> 題</div>
              <div>• 辨識速度過慢（&ge;15 秒）：<strong>{analytics.slowSpecimens.length}</strong> 個構造</div>
              <div>• 熟悉圖會但陌生圖不會：<strong>{analytics.familiarGoodUnseenWeak.length}</strong> 個構造</div>
              <div>• 當天會但隔天忘記：<strong>{analytics.forgotNextDay.length}</strong> 個構造</div>
              {analytics.weaknessRanking.length > 0 && (
                <div className="stack-xs" style={{ marginTop: 6 }}>
                  <strong>考前弱點排行：</strong>
                  {analytics.weaknessRanking.slice(0, 5).map((w, idx) => (
                    <div key={w.specimenId} className="muted">
                      {idx + 1}. {w.label}（{w.reason}）
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* SUBTAB 5: Tomorrow's Lab Offline Pack & Safari Eviction Integrity Check */}
      {subTab === 'offline_pack' && activeCourse && (
        <section className="card stack-md">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 className="section-title" style={{ margin: 0 }}>
                <HardDrive size={16} style={{ verticalAlign: 'middle' }} /> 明日實驗課離線包（iPad Safari 防回收完整性驗證）
              </h2>
              <div className="small muted">
                將本課程／單元已匯入的真實切片、標註、遮罩與 OSPE 跑台題打包驗證於本機 IndexedDB；Windows 關機後 iPad 可完全獨立使用。
              </div>
            </div>
            {storageEstimate && (
              <span className="badge badge-navy">
                可用空間：{storageEstimate.usageMb} MB 已用 / {storageEstimate.quotaMb} MB 配額
              </span>
            )}
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 220 }}
              value={packNameInput}
              onChange={(e) => setPackNameInput(e.target.value)}
              placeholder="輸入離線包名稱（例：明日組織學第一次考試離線包）"
            />
            <button
              id="btn-create-offline-pack"
              className="btn btn-sm btn-primary"
              disabled={filteredCourseSpecimens.length === 0}
              onClick={() => void handleCreateTomorrowOfflinePack()}
            >
              <Download size={14} /> 建立並驗證離線包（{filteredCourseSpecimens.length} 張切片）
            </button>
          </div>

          {offlinePacks.length === 0 ? (
            <div className="small muted">尚未建立離線包（先匯入真實切片後即可一鍵打包）。</div>
          ) : (
            <div className="stack-xs">
              {offlinePacks.map((pk) => {
                const rep = packIntegrity[pk.id];
                return (
                  <div key={pk.id} className="card-subtle stack-xs small">
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <div>
                        <strong>{pk.name}</strong>{' '}
                        <span className={`badge ${pk.status === 'ready' ? 'badge-ok' : 'badge-warn'}`}>
                          {pk.status === 'ready' ? '離線可用' : '偵測缺檔（請重新下載）'}
                        </span>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        <button className="btn btn-sm" onClick={() => void handleVerifyPack(pk)}>
                          <RefreshCw size={12} /> Safari 完整性檢查
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            await db.labOfflinePacks.delete(pk.id);
                            await reloadLabDb();
                          }}
                        >
                          <Trash2 size={12} /> 刪除離線包
                        </button>
                      </div>
                    </div>
                    <div className="muted">
                      包含 {pk.specimenIds.length} 張切片 · {pk.questionIds.length} 題跑台 · 預估容量 {(pk.estimatedBytes / (1024 * 1024)).toFixed(2)} MB · 最後檢查：{pk.lastVerifiedAt?.slice(0, 16) ?? '尚未檢查'}
                    </div>
                    {rep && !rep.isComplete && (
                      <div style={{ color: 'var(--med-warn)' }}>
                        <AlertTriangle size={12} style={{ verticalAlign: 'middle' }} /> 缺少 {rep.missingOrEvictedIds.length} 張切片原檔（可能遭 Safari 空間回收），請回「1. Drive 與多格式匯入」重新下載。
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* PDF Multi-Layer Completeness Reports (Task 7) */}
      {subTab === 'import_drive' && pdfCompletenessReports.length > 0 && (
        <section className="card stack-sm small">
          <strong>PDF 多層讀取完整度報告（保留原始逐頁圖片 + 文字層 + 網址偵測）</strong>
          {pdfCompletenessReports.map((rep) => (
            <div key={`${rep.materialId}_${rep.checkedAt}`} className="card-subtle stack-xs">
              <div className="row-between">
                <strong>{rep.fileName}</strong>
                <span className={`badge ${rep.isTruncatedOrCorrupt ? 'badge-danger' : 'badge-ok'}`}>
                  已處理 {rep.processedPages} / {rep.expectedPages} 頁
                </span>
              </div>
              <div>
                空白文字／掃描頁：{rep.blankTextPages.length} 頁 ｜ 偵測超連結：{rep.detectedUrls.length} 個 ｜ 失敗頁：{rep.failedPages.length} 頁
              </div>
              {rep.warnings.length > 0 && <div className="muted">提醒：{rep.warnings.join(' ')}</div>}
            </div>
          ))}
        </section>
      )}

      {/* SUBTAB 6: Grant's Dissection Videos & Unified A-J Cross-Material Hub */}
      {subTab === 'grants_videos' && (
        <GrantsVideoCenter
          isOnline={isOnline}
          specimens={specimens}
          courseConfigs={courseConfigs}
          questions={moexQuestions}
          examPapers={examPapers}
          attempts={qbankAttempts}
          labAttempts={attempts}
          srsStates={qbankSrsStates}
          onJumpToReaderPage={onJumpToReaderPage}
          onJumpToSlide={(specId) => {
            const target = specimens.find((s) => s.id === specId);
            if (target) {
              setSelectedCourseId(target.courseId);
              setActiveSpecimenId(target.id);
              setSubTab('gallery');
            }
          }}
          onJumpTo3D={onJumpTo3D}
          onJumpToQbank={onJumpToQbank}
        />
      )}
    </div>
  );
};
