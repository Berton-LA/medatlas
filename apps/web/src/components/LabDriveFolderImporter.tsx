import { materialAction } from '../engines/driveAction';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Search,
  Square,
  Undo2,
} from 'lucide-react';
import type {
  LabCourseConfig,
  LabExamNumberTag,
  LabImageAssetRole,
  LabOspeQuestion,
  LabSlideSpecimen,
} from '../types/labModels';
import {
  IMAGE_ASSET_ROLE_META,
  LAB_EXAM_NUMBER_LABELS,
  buildDriveFolderTree,
  classifyLabImageAsset,
  findSiblingAnswerDocs,
  importRealImageSpecimen,
  parseAnswerDocxCandidates,
  proposeImageAnswerPairings,
  rollbackImportBatch,
  type ClassifiedLabImageCandidate,
  type DriveFolderTreeNode,
  type ImageAnswerPairingCandidate,
  type ParsedDocxAnswerCandidate,
} from '../engines/labAtlasEngine';
import {
  fetchAuthorizedDriveMaterialContent,
  type DriveInventoryItem,
  type DriveInventoryReport,
} from '../engines/driveMaterialLibrary';
import { googleAuthManager } from '../engines/googleAuthManager';
import { db } from '../db/medatlasDb';
import { OspeMultiQuestionPreviewPanel } from './OspeMultiQuestionPreviewPanel';

import {bindDriveKey,saveKey} from '../engines/practiceAnswers'
import {answerKey,type SessionKey} from '../engines/slidePractice'
interface Props {
  onPracticeKey?:(key?:SessionKey)=>void;
  activeCourse: LabCourseConfig;
  inventory: DriveInventoryReport | null;
  practiceImages: DriveInventoryItem[];
  existingSpecimens: LabSlideSpecimen[];
  existingQuestions: LabOspeQuestion[];
  onRequireReconnect: () => void;
  onReloadLabDb: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onErrorMessage: (msg: string) => void;
}

const ALL_ROLES: LabImageAssetRole[] = [
  'real_slide',
  'spotter_question',
  'teacher_annotated',
  'unclassified_image',
  'answer_sheet',
  'past_exam_screenshot',
  'frequency_table',
  'handout_figure',
];

export const LabDriveFolderImporter: React.FC<Props> = ({
  activeCourse,
  onPracticeKey,
  inventory,
  practiceImages,
  existingSpecimens,
  existingQuestions,
  onRequireReconnect,
  onReloadLabDb,
  onStatusMessage,
  onErrorMessage,
}) => {
  // Multi-faceted filters (ZERO hardcoded counts!)
  const [examFilter, setExamFilter] = useState<'all' | LabExamNumberTag>('all');
  const [cohortFilter, setCohortFilter] = useState<string>('all');
  const [sourceKindFilter, setSourceKindFilter] = useState<'all' | 'shortcut' | 'direct'>('all');
  const [roleFilter, setRoleFilter] = useState<'eligible_only' | 'all' | LabImageAssetRole>('eligible_only');
  const [statusFilter, setStatusFilter] = useState<'all' | 'not_imported' | 'imported' | 'likely_answer'>('all');
  const [selectedFolderPath, setSelectedFolderPath] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});

  // Multi-select checked Drive fileIds (NEVER pre-selects answer_sheet / frequency_table / non-slides!)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Import target unit (STRICTLY defaults to 未分類／待核對 — NEVER hardcoded 上皮組織!)
  const [importUnitOverride, setImportUnitOverride] = useState<string>('未分類／待核對');

  // On-demand thumbnail preview URLs (fetched with in-memory Drive token)
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [thumbLoading, setThumbLoading] = useState<Record<string, boolean>>({});

  // Batch import execution state (Progress / Pause / Cancel / Retry Failed)
  const [importing, setImporting] = useState(false);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);
  const [progressText, setProgressText] = useState<string>('');
  const [progressRatio, setProgressRatio] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [failedItems, setFailedItems] = useState<Array<{ item: DriveInventoryItem; reason: string }>>([]);

  // Sibling Answer DOCX parsing & UNVERIFIED candidate pairing state
  const [docxBusy, setDocxBusy] = useState(false);
  const [docxNote, setDocxNote] = useState('');
  const docxRequest = useRef(0);
  const [parsedDocxName, setParsedDocxName] = useState<string>('');
  const [parsedDocxId, setParsedDocxId] = useState<string>('');
  const [parsedDocxVersion, setParsedDocxVersion] = useState<string>('');
  const [parsedAnswers, setParsedAnswers] = useState<ParsedDocxAnswerCandidate[]>([]);
  const [pairings, setPairings] = useState<ImageAnswerPairingCandidate[]>([]);
  useEffect(() => {
    docxRequest.current++;
    setDocxBusy(false);
    setDocxNote('');
    setParsedDocxName('');
    setParsedDocxId('');
    setParsedDocxVersion('');
    setParsedAnswers([]);
    setPairings([]);
  }, [selectedFolderPath]);

  useEffect(() => {
    return () => {
      Object.values(thumbUrls).forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Classify ALL candidate images dynamically
  const classifiedAll = useMemo<ClassifiedLabImageCandidate[]>(
    () => practiceImages.map((it) => classifyLabImageAsset(it)),
    [practiceImages]
  );

  // Build dynamic expandable Drive folder tree
  const folderTree = useMemo(() => buildDriveFolderTree(classifiedAll), [classifiedAll]);

  // Auto-expand top 2 levels of folder tree on load
  useEffect(() => {
    if (folderTree.length === 0) return;
    setExpandedFolders((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const init: Record<string, boolean> = {};
      const walk = (nodes: DriveFolderTreeNode[], depth: number) => {
        for (const n of nodes) {
          if (depth < 3) init[n.fullPath] = true;
          walk(n.children, depth + 1);
        }
      };
      walk(folderTree, 0);
      return init;
    });
  }, [folderTree]);

  const existingDriveIds = useMemo(
    () => new Set(existingSpecimens.map((s) => s.driveFileId).filter(Boolean) as string[]),
    [existingSpecimens]
  );

  const availableCohorts = useMemo(() => {
    const s = new Set<string>();
    classifiedAll.forEach((c) => s.add(c.cohortYear));
    return [...s].sort();
  }, [classifiedAll]);

  // Role breakdown counts for honest transparency
  const roleCounts = useMemo(() => {
    const counts: Record<LabImageAssetRole, number> = {
      real_slide: 0,
      spotter_question: 0,
      answer_sheet: 0,
      teacher_annotated: 0,
      past_exam_screenshot: 0,
      frequency_table: 0,
      handout_figure: 0,
      unclassified_image: 0,
    };
    for (const c of classifiedAll) counts[c.role] += 1;
    return counts;
  }, [classifiedAll]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classifiedAll.filter((c) => {
      if (examFilter !== 'all' && c.examNumberTag !== examFilter) return false;
      if (cohortFilter !== 'all' && c.cohortYear !== cohortFilter) return false;
      if (sourceKindFilter === 'shortcut' && !c.item.isShortcut) return false;
      if (sourceKindFilter === 'direct' && c.item.isShortcut) return false;
      if (roleFilter === 'eligible_only' && !c.defaultEligibleForSlideBank) return false;
      if (roleFilter !== 'eligible_only' && roleFilter !== 'all' && c.role !== roleFilter) return false;

      const isImported = existingDriveIds.has(c.item.id);
      if (statusFilter === 'not_imported' && isImported) return false;
      if (statusFilter === 'imported' && !isImported) return false;
      if (statusFilter === 'likely_answer' && !c.likelyContainsAnswer) return false;

      if (selectedFolderPath) {
        const normItemPath = (c.item.folderPath || '')
          .split(/\s*\/\s*/)
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' / ');
        if (normItemPath !== selectedFolderPath && !normItemPath.startsWith(`${selectedFolderPath} / `)) {
          return false;
        }
      }

      if (q) {
        const hay = `${c.item.name} ${c.item.folderPath} ${c.cohortYear}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    classifiedAll,
    examFilter,
    cohortFilter,
    sourceKindFilter,
    roleFilter,
    statusFilter,
    selectedFolderPath,
    searchQuery,
    existingDriveIds,
  ]);

  // Sibling answer DOCX / PDF files for the currently selected folder
  const siblingAnswerDocs = useMemo(
    () => (selectedFolderPath ? findSiblingAnswerDocs(inventory, selectedFolderPath) : []),
    [inventory, selectedFolderPath]
  );

  // Recent import batches for safe rollback
  const recentBatches = useMemo(() => {
    const map = new Map<string, { batchId: string; count: number; latestAt: string }>();
    for (const s of existingSpecimens) {
      if (!s.importBatchId) continue;
      const cur = map.get(s.importBatchId) ?? { batchId: s.importBatchId, count: 0, latestAt: s.createdAt };
      cur.count += 1;
      if (s.createdAt > cur.latestAt) cur.latestAt = s.createdAt;
      map.set(s.importBatchId, cur);
    }
    return [...map.values()].sort((a, b) => b.latestAt.localeCompare(a.latestAt)).slice(0, 6);
  }, [existingSpecimens]);

  const selectedCandidates = useMemo(() => {
    const idSet = new Set(selectedIds);
    return classifiedAll.filter((c) => idSet.has(c.item.id));
  }, [classifiedAll, selectedIds]);

  const estimatedSelectedMb = useMemo(() => {
    const totalBytes = selectedCandidates.reduce((acc, c) => acc + (c.item.sizeBytes ?? 350_000), 0);
    return (totalBytes / (1024 * 1024)).toFixed(2);
  }, [selectedCandidates]);

  const selectedAnswerWarningCount = useMemo(
    () => selectedCandidates.filter((c) => c.likelyContainsAnswer || !c.defaultEligibleForSlideBank).length,
    [selectedCandidates]
  );

  const selectedDuplicateCount = useMemo(
    () => selectedCandidates.filter((c) => existingDriveIds.has(c.item.id)).length,
    [selectedCandidates, existingDriveIds]
  );

  const toggleId = (fileId: string) => {
    setSelectedIds((prev) => (prev.includes(fileId) ? prev.filter((x) => x !== fileId) : [...prev, fileId]));
  };

  const handleLoadThumb = async (item: DriveInventoryItem) => {
    if (thumbUrls[item.id] || thumbLoading[item.id]) return;
    const token = await materialAction(onErrorMessage);
    if (!token) return;
    setThumbLoading((prev) => ({ ...prev, [item.id]: true }));
    try {
      const fetched = await fetchAuthorizedDriveMaterialContent({
        accessToken: token,
        item,
      });
      if (fetched.bytes) {
        const blob = new Blob([new Uint8Array(fetched.bytes)], { type: item.mimeType || 'image/jpeg' });
        const url = URL.createObjectURL(blob);
        setThumbUrls((prev) => ({ ...prev, [item.id]: url }));
      }
    } catch {
      // ignore preview error
    } finally {
      setThumbLoading((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const runBatchImport = async (targets: ClassifiedLabImageCandidate[]) => {
    if (targets.length === 0) return;
    const token = await materialAction(onErrorMessage);
    if (!token) return;

    setImporting(true);
    setPaused(false);
    pausedRef.current = false;
    cancelledRef.current = false;
    setFailedItems([]);
    setProgressRatio({ done: 0, total: targets.length });

    const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const failed: Array<{ item: DriveInventoryItem; reason: string }> = [];

    for (let i = 0; i < targets.length; i++) {
      while (pausedRef.current && !cancelledRef.current) {
        await new Promise((r) => setTimeout(r, 200));
      }
      if (cancelledRef.current) break;

      const cand = targets[i];
      const it = cand.item;
      setProgressText(`(${i + 1}/${targets.length}) 正在匯入：${it.name}`);
      setProgressRatio({ done: i, total: targets.length });

      try {
        const fetched = await fetchAuthorizedDriveMaterialContent({
          accessToken: token,
          item: it,
        });
        if (!fetched.bytes) {
          failed.push({ item: it, reason: '檔案內容為空或無法下載' });
          continue;
        }

        const out = await importRealImageSpecimen({
          bytes: fetched.bytes,
          mimeType: fetched.mimeType || it.mimeType || 'image/jpeg',
          courseId: activeCourse.id,
          unitName: importUnitOverride.trim() || '未分類／待核對',
          examNumberTag: cand.examNumberTag,
          imageAssetRole: cand.role,
          importBatchId: batchId,
          yearOrCohort: cand.cohortYear,
          sourceType: 'gdrive_image',
          sourceMaterialTitle: it.name,
          sourceFolderPath: it.folderPath,
          driveFileId: it.id,
          driveShortcutId: it.shortcutId,
          driveResourceKey: it.resourceKey,
          driveVersion: fetched.version ?? it.version,
          driveModifiedTime: fetched.modifiedTime ?? it.modifiedTime,
          driveWebViewLink: fetched.webViewLink ?? it.webViewLink,
          hasEmbeddedAnswerText: cand.likelyContainsAnswer,
        });

        if (out.status === 'created') created += 1;
        else if (out.status === 'updated_version') updated += 1;
        else skipped += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('AUTH_EXPIRED_401')) {
          googleAuthManager.markTokenExpired('materials_readonly', msg);
          onRequireReconnect();
          failed.push({ item: it, reason: 'OAuth Token 過期 (401)' });
          break;
        }
        failed.push({ item: it, reason: msg });
      }
    }

    setProgressRatio({ done: targets.length, total: targets.length });
    setFailedItems(failed);
    setImporting(false);
    setPaused(false);
    setProgressText('');
    await onReloadLabDb();

    onStatusMessage(
      `${cancelledRef.current ? '已取消剩餘匯入；' : ''}批次匯入完成（批次 ${batchId.slice(-6)}）：新增 ${created} 張、更新 ${updated} 張、雜湊去重略過 ${skipped} 張${failed.length > 0 ? `、失敗 ${failed.length} 張（可一鍵重試）` : ''}。所有新匯入圖片皆為「未分類／待核對」與「僅供圖庫瀏覽」，核對後才會進入正式跑台。`
    );
  };

  const handleParseSiblingAnswerDocx = async (docItem: DriveInventoryItem) => {
    const request = ++docxRequest.current;
    if(activeCourse.id==='histology')onPracticeKey?.(undefined);
    const alertHere = (msg: string) => { setDocxNote(msg); onErrorMessage(msg); };
    setPairings([]);
    setParsedAnswers([]);
    setParsedDocxName('');
    const token = await materialAction(msg => { if (request === docxRequest.current) alertHere(msg); });
    if (!token || request !== docxRequest.current) return;
    setDocxBusy(true);
    onErrorMessage('');
    setDocxNote('讀取中…');
    try {
      const fetched = await fetchAuthorizedDriveMaterialContent({
        accessToken: token,
        item: docItem,
        answerDocxOnly: true,
      });
      if (request !== docxRequest.current) return;
      if (!fetched.canDownload) return alertHere(fetched.notice);
      if (fetched.mode !== 'docx_bytes' || !fetched.bytes) return alertHere('未取得 DOCX 原檔。');
      if (!fetched.bytes.byteLength) return alertHere('Drive 回傳的檔案大小為 0。');
      const parsed = await parseAnswerDocxCandidates(fetched.bytes);
      if (request !== docxRequest.current) return;
      const n = parsed.candidates.length;
      if (!n) return alertHere('已讀取原檔，但未辨識到題號，請核對編號格式。');
      setParsedDocxName(docItem.name);
      setParsedDocxId(fetched.fileId || docItem.resolvedTargetId || docItem.id);
      setParsedDocxVersion(fetched.version || docItem.version || fetched.modifiedTime || 'v1');
      setParsedAnswers(parsed.candidates);
      if(activeCourse.id==='histology'&&selectedFolderPath){
        const sheet=bindDriveKey(answerKey(selectedFolderPath,docItem.name,fetched.version||docItem.version||fetched.modifiedTime||'v1',parsed.candidates,parsed.rawLines),docItem,inventory,fetched.version,fetched.modifiedTime)
        onPracticeKey?.(sheet)
        try{await saveKey(sheet)}catch{onErrorMessage('本機解答儲存失敗，仍可在本次使用。')}
        if(request!==docxRequest.current)return
      }
      const imgs = filteredCandidates.filter(c => c.defaultEligibleForSlideBank && !c.likelyContainsAnswer);
      const note = `已讀取 ${n} 筆答案、${imgs.length} 張候選圖。` +
        (activeCourse.id==='histology'&&selectedFolderPath?'可至圖庫或自由練習按原圖題號試配，解答僅存本機。':
         n === imgs.length ? '請逐張核對。' : '數量不符，已暫停配對。請先核對圖上題號，勿依順序推定。');
      if (activeCourse.id!=='histology'&&n === imgs.length) setPairings(proposeImageAnswerPairings(imgs, parsed.candidates));
      setDocxNote(note);
      onStatusMessage(note);
    } catch (err) {
      if (request !== docxRequest.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
        onRequireReconnect();
      }
      alertHere(msg);
    } finally {
      if (request === docxRequest.current) setDocxBusy(false);
    }
  };

  const handleConfirmPairingToSpecimen = async (pair: ImageAnswerPairingCandidate) => {
    const existing = existingSpecimens.find((s) => s.driveFileId === pair.imageItem.id);
    if (!existing) {
      onErrorMessage(`請先將「${pair.imageItem.name}」匯入切片圖庫後，再核對寫入正式答案。`);
      return;
    }
    const answerText = pair.proposedAnswerText.trim();
    if (!answerText) {
      onErrorMessage('請先選擇題號或輸入正確答案文字再確認。');
      return;
    }
    const synonyms = answerText
      .split(/[,，、;；/|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const updated: LabSlideSpecimen = {
      ...existing,
      nameZh: synonyms[0] || answerText,
      nameEn: synonyms.find((s) => /[A-Za-z]/.test(s)) || existing.nameEn,
      acceptedSynonyms: [...new Set([...existing.acceptedSynonyms, ...synonyms])],
      keyStructures: [...new Set([...existing.keyStructures, ...synonyms])],
      unitName:
        existing.unitName === '未分類／待核對' && pair.suggestedUnit
          ? pair.suggestedUnit
          : existing.unitName,
      teacherNotes: `${existing.teacherNotes ? `${existing.teacherNotes}\n` : ''}[已人工核對｜${parsedDocxName} #${pair.proposedQuestionNumber ?? '?'}] ${answerText}`,
      verificationStatus:
        !existing.hasEmbeddedAnswerText || existing.answerMaskConfirmed
          ? 'mask_confirmed_exam_ready'
          : 'answer_verified',
      updatedAt: new Date().toISOString(),
    };
    await db.labSpecimens.put(updated);
    setPairings((prev) =>
      prev.map((p) => (p.id === pair.id ? { ...p, verifiedByUser: true } : p))
    );
    await onReloadLabDb();
    onStatusMessage(`已完成人工核對並寫入「${existing.sourceMaterialTitle}」的正式答案！`);
  };

  const handleRollbackBatch = async (batchId: string) => {
    const res = await rollbackImportBatch(batchId);
    await onReloadLabDb();
    onStatusMessage(
      `批次回復完成（${batchId.slice(-6)}）：已移除 ${res.deletedCount} 張未編輯圖片${res.preservedCount > 0 ? `；安全保留 ${res.preservedCount} 張已有筆記／標註／作答紀錄的切片` : ''}。`
    );
  };

  const renderFolderNode = (node: DriveFolderTreeNode): React.ReactNode => {
    const isExpanded = Boolean(expandedFolders[node.fullPath]);
    const isSelected = selectedFolderPath === node.fullPath;
    const hasChildren = node.children.length > 0;

    return (
      <div key={node.fullPath} style={{ marginLeft: node.depth > 0 ? 14 : 0 }}>
        <div
          className="row-between small"
          style={{
            padding: '4px 6px',
            borderRadius: 4,
            cursor: 'pointer',
            background: isSelected ? 'var(--brand-navy)' : 'transparent',
            color: isSelected ? '#fff' : 'inherit',
          }}
        >
          <div
            className="row"
            style={{ gap: 4, flex: 1, minWidth: 0 }}
            onClick={() => setSelectedFolderPath(isSelected ? '' : node.fullPath)}
          >
            {hasChildren ? (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedFolders((prev) => ({ ...prev, [node.fullPath]: !prev[node.fullPath] }));
                }}
              >
                {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
            ) : (
              <span style={{ width: 13 }} />
            )}
            {isExpanded ? <FolderOpen size={13} /> : <Folder size={13} />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {node.name}
            </span>
          </div>
          <div className="row" style={{ gap: 4, flexShrink: 0 }}>
            <span className="badge" style={isSelected ? { background: 'rgba(255,255,255,0.2)', color: '#fff' } : undefined}>
              共 {node.totalImageCount}
            </span>
            {node.eligibleSlideOrQuestionCount > 0 && (
              <span className="badge badge-ok">切片/題圖 {node.eligibleSlideOrQuestionCount}</span>
            )}
            {node.nonSlideExcludedCount > 0 && (
              <span className="badge badge-warn">非切片 {node.nonSlideExcludedCount}</span>
            )}
          </div>
        </div>
        {hasChildren && isExpanded && node.children.map((ch) => renderFolderNode(ch))}
      </div>
    );
  };

  if (classifiedAll.length === 0) {
    return (
      <div className="card-subtle small muted">
        目前「{activeCourse.titleZh}」在統一 Drive 清冊中尚未偵測到圖片檔案。
      </div>
    );
  }

  return (
    <div id="lab-drive-folder-importer" className="stack-md">
      {/* 1. 8-Category Breakdown Transparency Strip */}
      <div className="card-subtle stack-xs">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
          <strong className="small">
            圖片資產 8 類自動辨識總覽（共 {classifiedAll.length} 張候選；答案／統計表／插圖預設排除於切片題庫）
          </strong>
          {selectedFolderPath && (
            <button className="btn btn-sm" onClick={() => setSelectedFolderPath('')}>
              ✕ 清除資料夾篩選
            </button>
          )}
        </div>
        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
          {ALL_ROLES.map((role) => (
            <button
              key={role}
              className={`badge ${roleFilter === role ? 'badge-navy' : IMAGE_ASSET_ROLE_META[role].badgeClass}`}
              style={{ cursor: 'pointer', border: '1px solid var(--border-subtle)' }}
              onClick={() => setRoleFilter((prev) => (prev === role ? 'eligible_only' : role))}
            >
              {IMAGE_ASSET_ROLE_META[role].labelZh}：{roleCounts[role]}
            </button>
          ))}
        </div>
      </div>

      {/* 2. Multi-Faceted Filter Bar */}
      <div className="card-subtle stack-sm">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label className="small row" style={{ gap: 4 }}>
            考試次別：
            <select
              id="filter-lab-exam-number"
              className="select"
              style={{ width: 135 }}
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value as 'all' | LabExamNumberTag)}
            >
              <option value="all">全部考次</option>
              <option value="exam_1">第一次考試</option>
              <option value="exam_2">第二次考試</option>
              <option value="exam_3">第三次考試</option>
              <option value="exam_4">第四次考試</option>
              <option value="other">未分考次／其他</option>
            </select>
          </label>

          <label className="small row" style={{ gap: 4 }}>
            屆別／年份：
            <select
              id="filter-lab-cohort"
              className="select"
              style={{ width: 115 }}
              value={cohortFilter}
              onChange={(e) => setCohortFilter(e.target.value)}
            >
              <option value="all">全部屆別</option>
              {availableCohorts.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>

          <label className="small row" style={{ gap: 4 }}>
            圖片類型：
            <select
              id="filter-lab-image-role"
              className="select"
              style={{ width: 190 }}
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)}
            >
              <option value="eligible_only">僅看可入題庫（排除答案／統計表）</option>
              <option value="all">顯示全部 8 類圖片</option>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>{IMAGE_ASSET_ROLE_META[r].labelZh}</option>
              ))}
            </select>
          </label>

          <label className="small row" style={{ gap: 4 }}>
            來源：
            <select
              className="select"
              style={{ width: 115 }}
              value={sourceKindFilter}
              onChange={(e) => setSourceKindFilter(e.target.value as typeof sourceKindFilter)}
            >
              <option value="all">全部來源</option>
              <option value="shortcut">僅 Drive 捷徑</option>
              <option value="direct">僅原始檔案</option>
            </select>
          </label>

          <label className="small row" style={{ gap: 4 }}>
            狀態：
            <select
              className="select"
              style={{ width: 120 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            >
              <option value="all">全部狀態</option>
              <option value="not_imported">尚未匯入</option>
              <option value="imported">已匯入圖庫</option>
              <option value="likely_answer">疑似含答案</option>
            </select>
          </label>

          <div className="row" style={{ gap: 4, flex: 1, minWidth: 180 }}>
            <Search size={14} />
            <input
              id="input-lab-image-search"
              className="input"
              placeholder="搜尋檔名或資料夾關鍵字（例：品寬、第一次考試）..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* 3. Expandable Drive Folder Hierarchy + Filtered Multi-Select List */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) 1fr', gap: 12 }}>
        {/* Left: Expandable Google Drive Folder Tree */}
        <div
          id="lab-drive-folder-tree"
          className="card-subtle stack-xs"
          style={{ maxHeight: 460, overflowY: 'auto' }}
        >
          <strong className="small">📁 Google Drive 原始資料夾階層（點選單一資料夾獨立匯入）</strong>
          <button
            className={`btn btn-sm ${selectedFolderPath === '' ? 'btn-primary' : ''}`}
            style={{ justifyContent: 'space-between' }}
            onClick={() => setSelectedFolderPath('')}
          >
            <span>全部資料夾</span>
            <span>{classifiedAll.length}</span>
          </button>
          {folderTree.map((node) => renderFolderNode(node))}
        </div>

        {/* Right: Multi-Select Image Candidate List (NO 12-item truncation!) */}
        <div className="card-subtle stack-sm">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <strong className="small">
              目前篩選結果：{filteredCandidates.length} 張
              {selectedFolderPath ? `（資料夾：${selectedFolderPath.split(' / ').slice(-1)[0]}）` : ''}
            </strong>
            <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
              <button
                id="btn-select-safe-filtered"
                className="btn btn-sm btn-primary"
                onClick={() =>
                  setSelectedIds(
                    filteredCandidates
                      .filter((c) => c.defaultEligibleForSlideBank && !c.likelyContainsAnswer)
                      .map((c) => c.item.id)
                  )
                }
              >
                僅勾選安全切片／題目圖 ({filteredCandidates.filter((c) => c.defaultEligibleForSlideBank && !c.likelyContainsAnswer).length})
              </button>
              <button
                className="btn btn-sm"
                onClick={() => setSelectedIds(filteredCandidates.map((c) => c.item.id))}
              >
                全選目前篩選 ({filteredCandidates.length})
              </button>
              <button className="btn btn-sm" onClick={() => setSelectedIds([])}>
                取消全選
              </button>
            </div>
          </div>

          <div style={{ maxHeight: 370, overflowY: 'auto' }} className="stack-xs">
            {filteredCandidates.length === 0 ? (
              <div className="small muted" style={{ padding: 12 }}>
                目前篩選條件下無符合圖片（可放寬考次、類型或資料夾條件）。
              </div>
            ) : (
              filteredCandidates.map((c) => {
                const checked = selectedIds.includes(c.item.id);
                const isDup = existingDriveIds.has(c.item.id);
                const meta = IMAGE_ASSET_ROLE_META[c.role];
                const thumbUrl = thumbUrls[c.item.id];

                return (
                  <div
                    key={c.item.id}
                    className="row-between small"
                    style={{
                      gap: 8,
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: `1px solid ${checked ? 'var(--brand-navy)' : 'var(--border-subtle)'}`,
                      background: checked ? 'var(--bg-elevated)' : 'transparent',
                    }}
                  >
                    <label className="row" style={{ gap: 8, flex: 1, minWidth: 0, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(c.item.id)}
                      />
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={c.item.name}
                          style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 4, flexShrink: 0 }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ width: 48, height: 48, padding: 2, fontSize: '0.68rem', flexShrink: 0 }}
                          onClick={(e) => {
                            e.preventDefault();
                            void handleLoadThumb(c.item);
                          }}
                          title="載入真實縮圖預覽"
                        >
                          {thumbLoading[c.item.id] ? '載入…' : '預覽圖'}
                        </button>
                      )}
                      <div className="stack-xs" style={{ minWidth: 0, flex: 1 }}>
                        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                          <strong style={{ wordBreak: 'break-all' }}>{c.item.name}</strong>
                          <span className={`badge ${meta.badgeClass}`}>{meta.labelZh}</span>
                          <span className="badge">{LAB_EXAM_NUMBER_LABELS[c.examNumberTag]}</span>
                          {c.cohortYear !== '未標註屆別' && <span className="badge">{c.cohortYear}</span>}
                          {c.item.isShortcut && <span className="badge">捷徑</span>}
                          {c.likelyContainsAnswer && (
                            <span className="badge badge-danger">⚠ 可能含答案</span>
                          )}
                          {isDup && <span className="badge badge-ok">♻ 已在圖庫中</span>}
                        </div>
                        <div className="muted" style={{ fontSize: '0.75rem', wordBreak: 'break-all' }}>
                          {c.item.folderPath} · {c.reason}
                        </div>
                      </div>
                    </label>
                    {c.item.webViewLink && (
                      <a
                        href={c.item.webViewLink}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-sm"
                        title="在 Google Drive 開啟原圖"
                      >
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 4. Pre-Import Preview & Batch Execution Controls (Pause / Cancel / Retry / Rollback) */}
      <div id="lab-pre-import-preview" className="card-subtle stack-sm" style={{ borderColor: 'var(--brand-navy)' }}>
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong className="small">
            匯入前預覽：已勾選 {selectedCandidates.length} 張（預估容量約 {estimatedSelectedMb} MB）
          </strong>
          <label className="small row" style={{ gap: 6 }}>
            初始單元標籤（預設未分類，不強制標為上皮組織）：
            <input
              id="input-import-unit-default"
              className="input"
              style={{ width: 170 }}
              value={importUnitOverride}
              onChange={(e) => setImportUnitOverride(e.target.value)}
            />
          </label>
        </div>

        {selectedAnswerWarningCount > 0 && (
          <div className="notice-banner notice-warn small">
            <AlertTriangle size={13} style={{ verticalAlign: 'middle' }} /> 您勾選的項目中包含{' '}
            <strong>{selectedAnswerWarningCount}</strong> 張「答案圖片／統計表／疑似含答案」影像；匯入後系統將強制鎖定為「僅供圖庫瀏覽」且禁止進入正式跑台，直到人工遮罩確認。
          </div>
        )}
        {selectedDuplicateCount > 0 && (
          <div className="small muted">
            ♻ 其中 {selectedDuplicateCount} 張已在切片圖庫中，匯入時會自動透過 SHA-256 去重或僅更新 Drive 新版本（完整保留既有標註與筆記）。
          </div>
        )}

        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            id="btn-import-checked-drive-images"
            className="btn btn-sm btn-primary"
            disabled={importing || selectedCandidates.length === 0}
            onClick={() => void runBatchImport(selectedCandidates)}
          >
            僅匯入已勾選的 {selectedCandidates.length} 張圖片
          </button>

          {importing && (
            <>
              <button
                className="btn btn-sm"
                onClick={() => {
                  const next = !paused;
                  setPaused(next);
                  pausedRef.current = next;
                }}
              >
                {paused ? <><Play size={13} /> 繼續匯入</> : <><Pause size={13} /> 暫停</>}
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  cancelledRef.current = true;
                  pausedRef.current = false;
                  setPaused(false);
                }}
              >
                <Square size={13} /> 取消剩餘
              </button>
            </>
          )}

          {!importing && failedItems.length > 0 && (
            <button
              className="btn btn-sm btn-primary"
              onClick={() =>
                void runBatchImport(failedItems.map((f) => classifyLabImageAsset(f.item)))
              }
            >
              <RotateCcw size={13} /> 重試失敗項目 ({failedItems.length})
            </button>
          )}
        </div>

        {importing && (
          <div className="small">
            ⏳ {progressText}（{progressRatio.done}/{progressRatio.total}）
          </div>
        )}

        {/* Batch Rollback History */}
        {recentBatches.length > 0 && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', paddingTop: 4, borderTop: '1px dashed var(--border-subtle)' }}>
            <span className="small muted">按批次安全回復（保留已有筆記／標註／作答切片）：</span>
            {recentBatches.map((b) => (
              <button
                key={b.batchId}
                className="btn btn-sm"
                disabled={importing}
                onClick={() => void handleRollbackBatch(b.batchId)}
                title={`回復批次 ${b.batchId}（共 ${b.count} 張）`}
              >
                <Undo2 size={12} /> 回復批次 {b.batchId.slice(-6)} ({b.count} 張)
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 5. Sibling Answer DOCX Detection & Unverified Candidate Pairing Review */}
      {selectedFolderPath && siblingAnswerDocs.length > 0 && (
        <div id="lab-sibling-answer-pairing" className="card-subtle stack-sm" style={{ borderColor: 'var(--med-ok)' }}>
          <strong className="small">
            <FileText size={14} style={{ verticalAlign: 'middle' }} /> 偵測到同層／上層答案文件（可解析為「待人工核對」之題號配對候選）：
          </strong>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {siblingAnswerDocs.map((doc) => (
              <button
                key={doc.id}
                className="btn btn-sm btn-primary"
                disabled={docxBusy || !/\.docx$/i.test(doc.name)}
                onClick={() => void handleParseSiblingAnswerDocx(doc)}
              >
                {!/\.docx$/i.test(doc.name) ? `${doc.name}（僅支援 DOCX）` : docxBusy ? '解析中...' : `解析「${doc.name}」並產生候選配對`}
              </button>
            ))}
          </div>
          <div className="small muted">
            ⚠ 誠實原則：系統絕不假設圖片檔名或排序即為正式題號；所有配對皆為候選，必須由您逐張目視確認後才成為正式答案。
          </div>

          <div role="status" aria-live="polite">{docxNote}</div>
          {parsedAnswers.length > 0 && (
            <>
              <details>
                <summary>查看原檔題號與答案（待核對 · 共 {parsedAnswers.length} 筆）</summary>
                {parsedAnswers.map(a => <p key={a.questionNumber}>{a.questionNumber}. {a.rawAnswerText}</p>)}
              </details>
              <OspeMultiQuestionPreviewPanel
                scopedSpecimens={(() => {
                  const candidateIds = new Set(filteredCandidates.map((c) => c.item.id));
                  const norm = (p: string) =>
                    p
                      .split(/\s*\/\s*/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .join(' / ');
                  const targetPath = norm(selectedFolderPath);
                  return existingSpecimens.filter((s) => {
                    if (s.driveFileId && candidateIds.has(s.driveFileId)) return true;
                    if (targetPath && s.sourceFolderPath) {
                      const sp = norm(s.sourceFolderPath);
                      return sp === targetPath || sp.startsWith(`${targetPath} / `);
                    }
                    return false;
                  });
                })()}
                docxAnswers={parsedAnswers}
                answerDocId={parsedDocxId || 'docx_local'}
                answerDocVersion={parsedDocxVersion || 'v1'}
                answerDocName={parsedDocxName || '答案檔'}
                existingQuestions={existingQuestions}
                onReloadLabDb={onReloadLabDb}
                onStatusMessage={onStatusMessage}
                onErrorMessage={onErrorMessage}
              />
            </>
          )}
          {pairings.length > 0 && (
            <div className="stack-xs" style={{ maxHeight: 320, overflowY: 'auto' }}>
              {pairings.map((pair) => (
                <div
                  key={pair.id}
                  className="row-between small"
                  style={{
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 4,
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="stack-xs" style={{ flex: 1, minWidth: 0 }}>
                    <strong>{pair.imageItem.name}</strong>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <select
                        className="select"
                        style={{ width: 110 }}
                        value={pair.proposedQuestionNumber ?? ''}
                        onChange={(e) => {
                          const qNum = Number(e.target.value);
                          const ans = parsedAnswers.find((a) => a.questionNumber === qNum);
                          setPairings((prev) =>
                            prev.map((p) =>
                              p.id === pair.id
                                ? {
                                    ...p,
                                    proposedQuestionNumber: qNum || undefined,
                                    proposedAnswerText: ans?.rawAnswerText ?? p.proposedAnswerText,
                                    suggestedUnit: ans?.suggestedUnit,
                                    verifiedByUser: false,
                                  }
                                : p
                            )
                          );
                        }}
                      >
                        <option value="">選擇題號…</option>
                        {parsedAnswers.map((a) => (
                          <option key={a.questionNumber} value={a.questionNumber}>
                            第 {a.questionNumber} 題
                          </option>
                        ))}
                      </select>
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 160 }}
                        value={pair.proposedAnswerText}
                        onChange={(e) =>
                          setPairings((prev) =>
                            prev.map((p) =>
                              p.id === pair.id
                                ? { ...p, proposedAnswerText: e.target.value, verifiedByUser: false }
                                : p
                            )
                          )
                        }
                        placeholder="候選答案（可手動修正）"
                      />
                      {pair.suggestedUnit && (
                        <span className="badge">建議單元：{pair.suggestedUnit}</span>
                      )}
                    </div>
                  </div>
                  <button
                    className={`btn btn-sm ${pair.verifiedByUser ? '' : 'btn-primary'}`}
                    onClick={() => void handleConfirmPairingToSpecimen(pair)}
                  >
                    <CheckCircle2 size={12} /> {pair.verifiedByUser ? '已核對' : '確認為正式答案'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
