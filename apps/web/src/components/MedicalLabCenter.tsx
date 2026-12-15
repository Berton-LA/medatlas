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
  LabOfflinePack,
  LabOspeQuestion,
  LabPracticeAttempt,
  LabSlideSpecimen,
  LabVisualSrsState,
  OspeQuestionType,
} from '../types/labModels';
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
import {
  fetchAuthorizedDriveMaterialContent,
  type DriveInventoryItem,
  type DriveInventoryReport,
} from '../engines/driveMaterialLibrary';
import {
  loadUnifiedDriveInventory,
  subscribeUnifiedDriveInventory,
} from '../engines/knowledgeIndexEngine';
import { googleAuthManager } from '../engines/googleAuthManager';
import { ensureGisLoaded, getConfiguredGoogleClientId } from '../engines/googleDriveSync';
import { db } from '../db/medatlasDb';
import { LabMicroscopeViewer } from './LabMicroscopeViewer';
import { LabOspeSimulator } from './LabOspeSimulator';

interface Props {
  isOnline: boolean;
  initialSubTab?: 'import_drive' | 'gallery' | 'ospe' | 'compare' | 'offline_pack';
  onJumpToReaderPage: (materialId: string, pageNum: number) => void;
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
  isOnline: _isOnline,
  initialSubTab = 'gallery',
  onJumpToReaderPage,
  onGoToSync,
}) => {
  const [subTab, setSubTab] = useState<'import_drive' | 'gallery' | 'ospe' | 'compare' | 'offline_pack'>(initialSubTab);
  const [courseConfigs, setCourseConfigs] = useState<LabCourseConfig[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<LabCourseId>('histology');
  const [specimens, setSpecimens] = useState<LabSlideSpecimen[]>([]);
  const [questions, setQuestions] = useState<LabOspeQuestion[]>([]);
  const [attempts, setAttempts] = useState<LabPracticeAttempt[]>([]);
  const [srsStates, setSrsStates] = useState<LabVisualSrsState[]>([]);
  const [offlinePacks, setOfflinePacks] = useState<LabOfflinePack[]>([]);
  const [inventory, setInventory] = useState<DriveInventoryReport | null>(null);

  // Selected specimen in gallery & 2-4 side-by-side comparison IDs
  const [activeSpecimenId, setActiveSpecimenId] = useState<string>('');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [selectedUnitFilter, setSelectedUnitFilter] = useState<string>('all');

  // Custom unit / exam scope editing
  const [newScopeName, setNewScopeName] = useState('');
  const [newUnitName, setNewUnitName] = useState('');
  const [portalUrlInput, setPortalUrlInput] = useState('');

  // Local / Drive import states
  const [importUnitName, setImportUnitName] = useState('上皮組織');
  const [importBusyMsg, setImportBusyMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsDriveReconnect, setNeedsDriveReconnect] = useState(false);

  // Quick OSPE Question Builder state
  const [newQType, setNewQType] = useState<OspeQuestionType>('identify_tissue');
  const [newQPrompt, setNewQPrompt] = useState('請辨認此切片之主要組織類型（中英文皆可）');
  const [newQAnswers, setNewQAnswers] = useState('');
  const [newQExplain, setNewQExplain] = useState('');

  // Offline Pack state
  const [packNameInput, setPackNameInput] = useState('明日組織學實驗課離線包');
  const [packIntegrity, setPackIntegrity] = useState<Record<string, OfflinePackIntegrityReport>>({});
  const [storageEstimate, setStorageEstimate] = useState<{ usageMb: string; quotaMb: string } | null>(null);

  const clientId = getConfiguredGoogleClientId();

  const reloadLabDb = async () => {
    const [configs, specs, qs, atts, srs, packs, inv] = await Promise.all([
      loadOrSeedLabCourseConfigs(),
      db.labSpecimens.toArray(),
      db.labOspeQuestions.toArray(),
      db.labPracticeAttempts.toArray(),
      db.labVisualSrs.toArray(),
      db.labOfflinePacks.toArray(),
      loadUnifiedDriveInventory(),
    ]);
    setCourseConfigs(configs);
    setSpecimens(specs);
    setQuestions(qs);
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

  const filteredCourseSpecimens = useMemo(() => {
    if (selectedUnitFilter === 'all') return courseSpecimens;
    return courseSpecimens.filter((s) => s.unitName === selectedUnitFilter);
  }, [courseSpecimens, selectedUnitFilter]);

  const activeSpecimen = useMemo(
    () => courseSpecimens.find((s) => s.id === activeSpecimenId) ?? courseSpecimens[0],
    [courseSpecimens, activeSpecimenId]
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
    await db.labPracticeAttempts.put(attempt);
    const prevSrs = await db.labVisualSrs.get(specimen.id);
    const nextSrs = updateLabVisualSrs(prevSrs, specimen, attempt);
    await db.labVisualSrs.put(nextSrs);
    await reloadLabDb();
  };

  const handleReconnectDriveReadonly = async () => {
    setErrorMsg(null);
    setImportBusyMsg('正在恢復 Google Drive 教材唯讀連線（純記憶體 Token）...');
    try {
      await ensureGisLoaded();
      await googleAuthManager.acquireAccessToken({
        channel: 'materials_readonly',
        clientId,
        forceConsent: false,
        forceRefresh: true,
      });
      setNeedsDriveReconnect(false);
      setStatusMsg('Google Drive 教材唯讀連線已恢復，可直接匯入真實切片圖片與簡報。');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setImportBusyMsg(null);
    }
  };

  /** Import selected Drive image items (including resolved 28 JPEG practice image shortcuts!) */
  const handleImportDriveImages = async (items: DriveInventoryItem[]) => {
    setErrorMsg(null);
    const token = googleAuthManager.getValidToken('materials_readonly');
    if (!token) {
      setNeedsDriveReconnect(true);
      setErrorMsg('Google Drive Token 尚未連線或已過期，請點擊「恢復連線」後再匯入真實圖片（不需重掃教材庫）。');
      return;
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const similarNotes: string[] = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      setImportBusyMsg(`正在從 Google Drive 匯入真實圖片 (${i + 1}/${items.length})：${it.name}`);
      try {
        const fetched = await fetchAuthorizedDriveMaterialContent({ accessToken: token, item: it });
        if (!fetched.bytes) {
          failed += 1;
          continue;
        }
        const out = await importRealImageSpecimen({
          bytes: fetched.bytes,
          mimeType: fetched.mimeType,
          courseId: selectedCourseId,
          unitName: importUnitName || '第一次考試',
          examScopeId: activeCourse?.examScopes[0]?.id,
          yearOrCohort: it.cohortYear ?? 'Drive 實檔',
          sourceType: 'gdrive_image',
          sourceMaterialTitle: it.name,
          sourceFolderPath: it.folderPath,
          driveFileId: it.id,
          driveShortcutId: it.shortcutId,
          driveResourceKey: it.resourceKey,
          driveVersion: fetched.version ?? it.version,
          driveModifiedTime: fetched.modifiedTime ?? it.modifiedTime,
          driveWebViewLink: fetched.webViewLink ?? it.webViewLink,
        });
        if (out.status === 'created') created += 1;
        else if (out.status === 'updated_version') updated += 1;
        else skipped += 1;
        if (out.similarCandidateIds.length > 0) {
          similarNotes.push(`「${it.name}」與既有 ${out.similarCandidateIds.length} 張圖片相似`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('AUTH_EXPIRED_401')) {
          googleAuthManager.markTokenExpired('materials_readonly', msg);
          setNeedsDriveReconnect(true);
          setErrorMsg('匯入過程中 Google Drive Token 過期（HTTP 401），已保留已匯入項目，請恢復連線後繼續。');
          break;
        }
        failed += 1;
      }
    }

    setImportBusyMsg(null);
    await reloadLabDb();
    setStatusMsg(
      `Drive 圖片匯入完成：新增 ${created} 張、更新版本 ${updated} 張、雜湊去重略過 ${skipped} 張、無法讀取 ${failed} 張。${
        similarNotes.length > 0 ? ` 相似圖候選：${similarNotes.slice(0, 3).join('；')}` : ''
      }`
    );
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
          unitName: importUnitName || '上皮組織',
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
            unitName: importUnitName || '上皮組織',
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
            unitName: importUnitName || '上皮組織',
            examScopeId: activeCourse?.examScopes[0]?.id,
            sourceType: 'gdrive_docx_image',
            sourceMaterialTitle: `${file.name} (${m.fileName})`,
            initialNotes: m.associatedText,
          });
          if (res.status === 'created') created += 1;
          else skipped += 1;
        }
      } else if (lower.endsWith('.pdf')) {
        setImportBusyMsg(`正在以 PDF.js 渲染擷取 PDF 真實頁面圖片：${file.name}`);
        try {
          const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
          const maxPages = Math.min(pdf.numPages, 20);
          for (let p = 1; p <= maxPages; p++) {
            setImportBusyMsg(`擷取 PDF 第 ${p}/${maxPages} 頁：${file.name}`);
            const page = await pdf.getPage(p);
            const vp = page.getViewport({ scale: 1.4 });
            const canvas = document.createElement('canvas');
            canvas.width = Math.floor(vp.width);
            canvas.height = Math.floor(vp.height);
            const ctx = canvas.getContext('2d');
            if (!ctx) continue;
            await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
            const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
            if (!blob) continue;
            const pageBytes = new Uint8Array(await blob.arrayBuffer());
            const res = await importRealImageSpecimen({
              bytes: pageBytes,
              mimeType: 'image/jpeg',
              courseId: selectedCourseId,
              unitName: importUnitName || '上皮組織',
              examScopeId: activeCourse?.examScopes[0]?.id,
              sourceType: 'gdrive_pdf_page',
              sourceMaterialTitle: file.name,
              sourcePageOrSlideNum: p,
            });
            if (res.status === 'created') created += 1;
            else skipped += 1;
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
      `本機多格式匯入完成：新增 ${created} 張真實切片（雜湊去重略過 ${skipped} 張${similarCount > 0 ? `，偵測到 ${similarCount} 筆相似圖候選` : ''}）。新匯入圖片預設為「僅供圖庫瀏覽」，請核對名稱與遮罩後再加入正式跑台。`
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
    const now = new Date().toISOString();
    const q: LabOspeQuestion = {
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
    setNewQAnswers('');
    setNewQExplain('');
    await reloadLabDb();
    setStatusMsg('已為此真實切片建立 OSPE 跑台題目！');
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
                ['ospe', `3. OSPE 模擬跑台 (${courseQuestions.length})`],
                ['compare', '4. 易混淆比較與錯題矩陣'],
                ['offline_pack', `5. 明日實驗課離線包 (${offlinePacks.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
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
                setSelectedCourseId(c.id);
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
            已核對可考切片：{courseSpecimens.filter((s) => s.verificationStatus === 'mask_confirmed_exam_ready').length} 張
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
                  className="select"
                  style={{ width: 180 }}
                  value={importUnitName}
                  onChange={(e) => setImportUnitName(e.target.value)}
                >
                  {allCourseUnitNames.map((u) => (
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
                      value={portalUrlInput || p.url}
                      onChange={(e) => setPortalUrlInput(e.target.value)}
                    />
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        const updatedPortals = activeCourse.digitalSlidePortals.map((x) =>
                          x.id === p.id ? { ...x, url: portalUrlInput.trim() } : x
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
                  C. 串接 Google Drive 統一清冊 — {activeCourse.titleZh}
                </h2>
                <div className="small muted">
                  直接沿用同步頁之 <code>drive.readonly</code> 清冊與白名單，不重掃整個雲端硬碟；受限或失效檔案獨立列出且絕不偽裝成功匯入。
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-sm" onClick={onGoToSync}>
                  <FolderSearch size={13} /> 前往同步頁更新清冊
                </button>
                {classifiedDrive && classifiedDrive.practiceImages.length > 0 && (
                  <button
                    id="btn-import-drive-lab-images"
                    className="btn btn-sm btn-primary"
                    disabled={Boolean(importBusyMsg)}
                    onClick={() => void handleImportDriveImages(classifiedDrive.practiceImages)}
                  >
                    <Download size={13} /> 批次匯入練習圖片 ({classifiedDrive.practiceImages.length} 張含捷徑)
                  </button>
                )}
              </div>
            </div>

            {!classifiedDrive ||
            (classifiedDrive.practiceImages.length === 0 &&
              classifiedDrive.teacherSlides.length === 0 &&
              classifiedDrive.coNotes.length === 0 &&
              classifiedDrive.pastSpotters.length === 0) ? (
              <div className="notice-banner small">
                目前統一清冊尚未掃描到「{activeCourse.titleZh}」目錄下的檔案。請於同步頁確認已掃描「大二下 → {activeCourse.titleZh}」或核准對應外部捷徑，即可在此一鍵匯入（例如組織學第一次考試 28 個練習圖片捷徑）。
              </div>
            ) : (
              <div className="grid-2 small">
                <div className="card-subtle stack-xs">
                  <strong>練習圖片與捷徑原檔（{classifiedDrive.practiceImages.length}）</strong>
                  {classifiedDrive.practiceImages.slice(0, 12).map((it) => (
                    <div key={it.id} className="row-between" style={{ gap: 6 }}>
                      <span>
                        {it.isShortcut ? '🔗 ' : '🖼️ '}{it.name}
                      </span>
                      <button
                        className="btn btn-sm"
                        disabled={Boolean(importBusyMsg)}
                        onClick={() => void handleImportDriveImages([it])}
                      >
                        匯入
                      </button>
                    </div>
                  ))}
                  {classifiedDrive.practiceImages.length > 12 && (
                    <div className="muted">…尚有 {classifiedDrive.practiceImages.length - 12} 張，可點右上「批次匯入」一次匯入</div>
                  )}
                </div>

                <div className="card-subtle stack-xs">
                  <strong>教師簡報（{classifiedDrive.teacherSlides.length}）· 講義（{classifiedDrive.labHandouts.length}）· 共筆（{classifiedDrive.coNotes.length}）</strong>
                  {[...classifiedDrive.teacherSlides, ...classifiedDrive.labHandouts, ...classifiedDrive.coNotes]
                    .slice(0, 10)
                    .map((it) => (
                      <div key={it.id} className="muted">
                        • {it.name}（{it.folderPath}）
                      </div>
                    ))}
                  <strong>前後測（{classifiedDrive.prePostTests.length}）· 歷屆跑台（{classifiedDrive.pastSpotters.length}）· 準備方法（{classifiedDrive.prepGuides.length}）</strong>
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
      {subTab === 'gallery' && (
        <section className="stack-md">
          <div className="card row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong className="small">單元篩選：</strong>
              <button
                className={`btn btn-sm ${selectedUnitFilter === 'all' ? 'btn-primary' : ''}`}
                onClick={() => setSelectedUnitFilter('all')}
              >
                全部 ({courseSpecimens.length})
              </button>
              {allCourseUnitNames.map((u) => (
                <button
                  key={u}
                  className={`btn btn-sm ${selectedUnitFilter === u ? 'btn-primary' : ''}`}
                  onClick={() => setSelectedUnitFilter(u)}
                >
                  {u}
                </button>
              ))}
            </div>
            <button className="btn btn-sm btn-primary" onClick={() => setSubTab('import_drive')}>
              <Upload size={13} /> 匯入真實切片圖片
            </button>
          </div>

          {filteredCourseSpecimens.length === 0 ? (
            <div className="card stack-sm small">
              <strong>目前「{activeCourse?.titleZh}」真實切片圖庫尚無圖片（絕不以示意圖或測試假圖充數）</strong>
              <p className="muted" style={{ margin: 0 }}>
                請切換至「1. Drive 與多格式匯入」匯入您 Google Drive 內的真實組織學實驗 28 個練習圖片捷徑、M123 簡報 PDF/PPTX 或本機 JPEG/PNG 圖片。
              </p>
            </div>
          ) : (
            <div className="stack-md">
              {/* Thumbnail Strip */}
              <div className="row" style={{ gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {filteredCourseSpecimens.map((s) => {
                  const selected = s.id === activeSpecimen?.id;
                  const inCompare = compareIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      className="card-subtle stack-xs small"
                      style={{
                        minWidth: 190,
                        borderColor: selected ? 'var(--brand-navy)' : undefined,
                        borderWidth: selected ? 2 : 1,
                        cursor: 'pointer',
                      }}
                      onClick={() => setActiveSpecimenId(s.id)}
                    >
                      <div className="row-between">
                        <strong>{s.nameZh || s.sourceMaterialTitle.slice(0, 16)}</strong>
                        <span
                          className={`badge ${
                            s.verificationStatus === 'mask_confirmed_exam_ready'
                              ? 'badge-ok'
                              : s.verificationStatus === 'answer_verified'
                                ? 'badge-navy'
                                : 'badge-warn'
                          }`}
                        >
                          {s.verificationStatus === 'mask_confirmed_exam_ready'
                            ? '可考'
                            : s.verificationStatus === 'answer_verified'
                              ? '待確認遮罩'
                              : '僅圖庫'}
                        </span>
                      </div>
                      <div className="muted">{s.unitName} · 🔬 {s.opticalMagnification}</div>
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

                  {/* Metadata Verification & Quick OSPE Question Builder */}
                  <div className="grid-2">
                    <div className="card stack-sm small">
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
                            })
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
                      <button className="btn btn-sm btn-primary" onClick={() => void handleCreateOspeQuestionForActive()}>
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
        <LabOspeSimulator
          courseConfig={activeCourse}
          specimens={courseSpecimens}
          questions={courseQuestions}
          priorAttempts={courseAttempts}
          onRecordAttempt={handleRecordPracticeAttempt}
        />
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
    </div>
  );
};
