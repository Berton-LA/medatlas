import { classifyMaterialCourse125 } from '../engines/courseRegistry125';
import {
  getExpectedMaterialAccountKey,
  invalidateMaterialSessionCache,
  isMaterialAccountStillMatching,
  materialAction,
} from '../engines/driveAction';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderSearch,
  HardDrive,
  Link2,
  LogOut,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  DriveExternalWhitelistEntry,
  Material,
  MaterialVersion,
  SubjectCode,
  SyncEvent,
} from '../types/models';
import {
  CREDIBILITY_TIER_META,
  MATERIAL_CATEGORY_LABELS,
  buildWhitelistScopeKey,
  createDriveScanController,
  fetchAuthorizedDriveMaterialContent,
  fetchDriveAccountIdentity,
  getActiveWhitelistedFolderIds,
  incrementalScanApprovedShortcuts,
  loadScopedWhitelistStore,
  mergeScopedWhitelistStores,
  migrateLegacyWhitelistIfNeeded,
  parseGoogleDriveFolderRef,
  previewDriveFolderChildren,
  saveScopedWhitelistStore,
  scanDriveFolderRecursive,
  scanLocalFolderFileList,
  verifyDriveFolderAccess,
  type DriveCourseBucket,
  type DriveFolderPreviewResult,
  type DriveFolderVerifyResult,
  type DriveInventoryItem,
  type DriveInventoryReport,
  type DriveScanController,
  type DriveScanProgress,
  type PendingExternalFolderShortcut,
  type ScopedWhitelistStore,
} from '../engines/driveMaterialLibrary';
import { ensureGisLoaded, getConfiguredGoogleClientId } from '../engines/googleDriveSync';
import {
  AUTH_STATE_LABELS,
  googleAuthManager,
  type AuthChannelSnapshot,
} from '../engines/googleAuthManager';
import { db } from '../db/medatlasDb';
import {
  loadUnifiedDriveInventory,
  saveUnifiedDriveInventory,
  subscribeUnifiedDriveInventory,
} from '../engines/knowledgeIndexEngine';

interface Props {
  isOnline: boolean;
  materials: Material[];
  versions: MaterialVersion[];
  onOpenFetchedMaterial: (material: Material, version: MaterialVersion, openInReader: boolean) => Promise<void>;
  onRefreshFromDb: () => Promise<void>;
}

// Private local-only browser keys (NEVER exported to Git, NEVER stores OAuth access tokens!)
const PRIVATE_FOLDER_REF_KEY = 'medatlas_private_drive_folder_ref_local_only';
const SELECTED_COURSES_KEY = 'medatlas_drive_selected_courses_v1';
const ACCOUNT_KEY_CACHE = 'medatlas_drive_account_key_local_v1';

const SELECTABLE_COURSES: Array<{ id: DriveCourseBucket; label: string }> = [
  { id: 'IMMUNO_MICRO', label: '大二下｜微免（免疫／微生物）' },
  { id: 'INT', label: '大二下｜INT／人導（組織／胚胎）' },
  { id: 'MUS', label: '大二下｜MUS／肌骨（解剖）' },
  { id: 'SCHEDULE_INFO', label: '二下課表／課程說明／學習指引' },
  { id: 'MOEX_GENERAL', label: '醫師一階國考相關' },
  { id: 'INF', label: 'BINF｜INF 感染' },
  { id: 'PUL', label: 'BPUL｜PUL 呼吸' },
  { id: 'YEAR3', label: 'YEAR3｜舊資料待分類' },
  {id:'BCAR',label:'BCAR 心臟血管'}, {id:'BGAS',label:'BGAS 腸胃'},
  {id:'BNEU',label:'BNEU 神經'}, {id:'BNEP',label:'BNEP 腎臟和泌尿'},
  {id:'BREP',label:'BREP 生殖'}, {id:'BEND',label:'BEND 內分泌與新陳代謝'},
  {id:'ANAT_LAB',label:'ANAT_LAB 解剖學實驗'},
];

export const DriveMaterialSourcePanel: React.FC<Props> = ({
  isOnline,
  materials,
  versions,
  onOpenFetchedMaterial,
  onRefreshFromDb,
}) => {
  const clientId = getConfiguredGoogleClientId();

  // Global in-memory auth channel ONLY (survives tab switches; NEVER persisted to localStorage/IndexedDB)
  const [authSnap, setAuthSnap] = useState<AuthChannelSnapshot>(
    () => googleAuthManager.getSnapshot().materials_readonly
  );

  useEffect(() => {
    googleAuthManager.setOnlineStatus(isOnline);
    return googleAuthManager.subscribe((snap) => setAuthSnap(snap.materials_readonly));
  }, [isOnline]);

  // Private folder URL/ID kept in local browser storage only (never in Git)
  const [folderInput, setFolderInput] = useState<string>(() => {
    try {
      return window.localStorage.getItem(PRIVATE_FOLDER_REF_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [verifiedFolder, setVerifiedFolder] = useState<DriveFolderVerifyResult | null>(null);

  const [accountKey, setAccountKey] = useState<string>(() => {
    try {
      return window.localStorage.getItem(ACCOUNT_KEY_CACHE) ?? 'default_account';
    } catch {
      return 'default_account';
    }
  });
  const [accountLabel, setAccountLabel] = useState<string | null>(null);

  const [selectedCourses, setSelectedCourses] = useState<DriveCourseBucket[]>(() => {
    try {
      const raw = window.localStorage.getItem(SELECTED_COURSES_KEY);
      if (raw) return JSON.parse(raw) as DriveCourseBucket[];
    } catch {
      // ignore
    }
    return ['IMMUNO_MICRO', 'INT', 'MUS', 'SCHEDULE_INFO'];
  });

  const [inventory, setInventory] = useState<DriveInventoryReport | null>(null);

  useEffect(() => {
    let active = true;
    loadUnifiedDriveInventory().then((rep) => {
      if (active && rep) setInventory(rep);
    });
    const unsub = subscribeUnifiedDriveInventory((rep) => {
      if (active) setInventory(rep);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Scoped persistent whitelist store (`accountKey::rootFolderId` -> `targetFolderId` -> entry)
  const [whitelistStore, setWhitelistStore] = useState<ScopedWhitelistStore>(() => loadScopedWhitelistStore());
  const [syncWhitelistToAppData, setSyncWhitelistToAppData] = useState<boolean>(false);

  // Batch selection for pending external folder shortcuts (ALWAYS defaults to EMPTY — never pre-approves!)
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([]);
  const [expandedPreviews, setExpandedPreviews] = useState<Record<string, DriveFolderPreviewResult | 'loading'>>({});
  const [showWhitelistManager, setShowWhitelistManager] = useState(false);

  // Scan progress & pause/cancel controller
  const scanControllerRef = useRef<DriveScanController | null>(null);
  const [scanProgress, setScanProgress] = useState<DriveScanProgress | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [cacheOfflineOnOpen, setCacheOfflineOnOpen] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeRootFolderId = useMemo(() => {
    return (
      verifiedFolder?.folderId ??
      inventory?.rootFolderId ??
      parseGoogleDriveFolderRef(folderInput)?.folderId ??
      ''
    );
  }, [verifiedFolder, inventory, folderInput]);

  const currentScopeKey = useMemo(() => {
    return activeRootFolderId ? buildWhitelistScopeKey(accountKey, activeRootFolderId) : '';
  }, [accountKey, activeRootFolderId]);

  // Migrate legacy v1 whitelist & merge opt-in appDataFolder synced whitelists from IndexedDB settings
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const settings = await db.settings.get('singleton');
      if (cancelled) return;
      if (settings) {
        setSyncWhitelistToAppData(Boolean(settings.syncExternalWhitelistToAppData));
      }
      setWhitelistStore((prev) => {
        let next = currentScopeKey ? migrateLegacyWhitelistIfNeeded(currentScopeKey, prev) : prev;
        if (settings?.driveExternalFolderWhitelists) {
          next = mergeScopedWhitelistStores(next, settings.driveExternalFolderWhitelists);
          saveScopedWhitelistStore(next);
        }
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [currentScopeKey]);

  // Keep selectedPendingIds strictly in sync with current pendingExternalFolderShortcuts (never auto-select)
  useEffect(() => {
    const validIds = new Set((inventory?.pendingExternalFolderShortcuts ?? []).map((p) => p.targetFolderId));
    setSelectedPendingIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [inventory?.pendingExternalFolderShortcuts]);

  const currentScopeWhitelistEntries = useMemo<DriveExternalWhitelistEntry[]>(() => {
    if (!currentScopeKey) return [];
    return Object.values(whitelistStore[currentScopeKey] ?? {}).filter((e) => !e.revoked);
  }, [whitelistStore, currentScopeKey]);

  const activeWhitelistedIds = useMemo<string[]>(() => {
    if (!currentScopeKey) return [];
    return getActiveWhitelistedFolderIds(whitelistStore, currentScopeKey);
  }, [whitelistStore, currentScopeKey]);

  const persistWhitelistUpdates = async (
    scopeKey: string,
    updatedEntries: DriveExternalWhitelistEntry[],
    syncConsentOverride?: boolean
  ): Promise<ScopedWhitelistStore> => {
    const nextStore: ScopedWhitelistStore = { ...whitelistStore };
    const bucket = { ...(nextStore[scopeKey] ?? {}) };
    for (const entry of updatedEntries) {
      bucket[entry.targetFolderId] = entry;
    }
    nextStore[scopeKey] = bucket;
    setWhitelistStore(nextStore);
    saveScopedWhitelistStore(nextStore);

    const shouldSync = syncConsentOverride ?? syncWhitelistToAppData;
    if (shouldSync) {
      const settings = await db.settings.get('singleton');
      if (settings) {
        const mergedSettingsMap = mergeScopedWhitelistStores(
          settings.driveExternalFolderWhitelists ?? {},
          nextStore
        );
        await db.settings.put({
          ...settings,
          syncExternalWhitelistToAppData: true,
          driveExternalFolderWhitelists: mergedSettingsMap,
        });
        const now = new Date().toISOString();
        const events: SyncEvent[] = updatedEntries.map((entry) => ({
          eventId: `ev_wl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          deviceId: settings.deviceId,
          entityType: 'drive_whitelist',
          entityId: `${scopeKey}::${entry.targetFolderId}`,
          op: entry.revoked ? 'delete' : 'upsert',
          payload: { scopeKey, entry },
          createdAt: now,
        }));
        if (events.length > 0) {
          await db.syncEvents.bulkPut(events);
        }
      }
    }
    return nextStore;
  };

  const handleToggleWhitelistAppDataSync = async (checked: boolean) => {
    setSyncWhitelistToAppData(checked);
    const settings = await db.settings.get('singleton');
    if (!settings) return;
    if (checked) {
      const merged = mergeScopedWhitelistStores(settings.driveExternalFolderWhitelists ?? {}, whitelistStore);
      await db.settings.put({
        ...settings,
        syncExternalWhitelistToAppData: true,
        driveExternalFolderWhitelists: merged,
      });
      setWhitelistStore(merged);
      saveScopedWhitelistStore(merged);
      if (currentScopeKey && currentScopeWhitelistEntries.length > 0) {
        const now = new Date().toISOString();
        const events: SyncEvent[] = currentScopeWhitelistEntries.map((entry) => ({
          eventId: `ev_wl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          deviceId: settings.deviceId,
          entityType: 'drive_whitelist',
          entityId: `${currentScopeKey}::${entry.targetFolderId}`,
          op: 'upsert',
          payload: { scopeKey: currentScopeKey, entry },
          createdAt: now,
        }));
        await db.syncEvents.bulkPut(events);
      }
      setStatusNote('已啟用白名單私人 appDataFolder 跨裝置同步（下次同步後，iPad 與 Windows 免重複確認）。');
    } else {
      await db.settings.put({
        ...settings,
        syncExternalWhitelistToAppData: false,
      });
      setStatusNote('已關閉白名單雲端同步（本機白名單仍完整保留）。');
    }
  };

  // Offline cached Drive PDFs inside IndexedDB
  const cachedDriveVersions = useMemo(() => {
    const driveMatIds = new Set(materials.filter((m) => m.sourceType === 'gdrive').map((m) => m.id));
    return versions.filter((v) => driveMatIds.has(v.materialId) && Boolean(v.localBlob));
  }, [materials, versions]);

  const totalCachedMb = useMemo(() => {
    const bytes = cachedDriveVersions.reduce((acc, v) => acc + (v.localBlob?.size ?? 0), 0);
    return (bytes / (1024 * 1024)).toFixed(2);
  }, [cachedDriveVersions]);

  const saveInventory = (rep: DriveInventoryReport) => {
    setInventory(rep);
    void saveUnifiedDriveInventory(rep);
  };

  const selectCourses = (next: DriveCourseBucket[]) => {
    setSelectedCourses(next);
    try {
      window.localStorage.setItem(SELECTED_COURSES_KEY, JSON.stringify(next));
    } catch {
      setStatusNote('此瀏覽器暫時無法記住科目設定，本次選擇仍有效。');
    }
  };

  const toggleCourse = (id: DriveCourseBucket) => {
    selectCourses(selectedCourses.includes(id) ? selectedCourses.filter(c => c !== id) : [...selectedCourses, id]);
  };

  const refreshAccountIdentity = async (
    token: string,
    options?: { allowSwitch?: boolean }
  ): Promise<string> => {
    const expected = getExpectedMaterialAccountKey();
    const ident = await fetchDriveAccountIdentity({ accessToken: token });
    if (!ident.accountKey || ident.accountKey === 'default_account') {
      throw new Error('無法核對 Drive 帳號身分，已保留既有設定，請稍後重試。');
    }
    if (
      !options?.allowSwitch &&
      expected &&
      expected !== 'default_account' &&
      expected !== ident.accountKey
    ) {
      invalidateMaterialSessionCache();
      if (googleAuthManager.getValidToken('materials_readonly') === token) {
        googleAuthManager.markTokenExpired('materials_readonly', '帳號與原教材庫不符');
      }
      throw new Error('偵測到不同 Google 帳號（或另一分頁已切換帳號），已停止覆寫原教材庫設定。若要切換請點「重新授權／切換帳號」。');
    }
    if(expected!==ident.accountKey)setInventory(null)
    setAccountKey(ident.accountKey);
    if (ident.displayName) setAccountLabel(ident.displayName);
    try {
      window.localStorage.setItem(ACCOUNT_KEY_CACHE, ident.accountKey);
    } catch {
      // ignore
    }
    return ident.accountKey;
  };

  const handleAuthorizeReadonly = async (forceConsent = false) => {
    setErrorMsg(null);
    if (forceConsent) {
      invalidateMaterialSessionCache();
    }
    const promptMode = googleAuthManager.resolvePromptMode('materials_readonly', forceConsent);
    setBusyMsg(
      `正在取得獨立 Google Drive 唯讀教材存取權杖（prompt: '${promptMode}'，include_granted_scopes: false）...`
    );
    try {
      await ensureGisLoaded();
      const token = await googleAuthManager.acquireAccessToken({
        channel: 'materials_readonly',
        clientId,
        forceConsent,
        forceRefresh: true,
      });
      await refreshAccountIdentity(token, { allowSwitch: forceConsent });
      setStatusNote(
        `已取得教材唯讀 Access Token（存於全域記憶體，換頁不遺失，與 drive.appdata 私人同步完全分離）。`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSignOutLocal = () => {
    invalidateMaterialSessionCache();
    googleAuthManager.signOutLocalSession('materials_readonly');
    setStatusNote('已登出教材工作階段（保留 Google 授權、本機索引與白名單，下次使用雲端功能時再連線）。');
  };

  const handleDisconnectAuth = async () => {
    invalidateMaterialSessionCache();
    await googleAuthManager.revokeGoogleGrant('materials_readonly');
    setVerifiedFolder(null);
    setStatusNote('已正式撤銷 Google Drive 教材唯讀授權（已快取之本機離線索引、白名單與筆記仍保留）。');
  };

  const handleVerifyFolder = async () => {
    setErrorMsg(null);
    const ref = parseGoogleDriveFolderRef(folderInput);
    if (!ref) {
      setErrorMsg('請貼上有效的 Google Drive 資料夾網址（例如 https://drive.google.com/drive/folders/...）或 Folder ID。');
      return;
    }
    try {
      window.localStorage.setItem(PRIVATE_FOLDER_REF_KEY, folderInput.trim());
    } catch {
      // ignore
    }

    const token = await materialAction(setErrorMsg);
    if (!token) return;

    setBusyMsg('正在驗證教材根資料夾存取權限...');
    try {
      await refreshAccountIdentity(token);
      const res = await verifyDriveFolderAccess({
        accessToken: token,
        folderId: ref.folderId,
        resourceKey: ref.resourceKey,
      });
      setVerifiedFolder(res);
      if (res.authExpired) {
        googleAuthManager.markTokenExpired('materials_readonly', res.error);
        setErrorMsg(res.error ?? '授權已過期');
      } else if (!res.accessible) {
        setErrorMsg(res.error ?? '無法存取該資料夾');
      } else {
        setStatusNote(`資料夾權限驗證成功：「${res.name}」（僅限掃描此根目錄，絕不掃描整個私人 Drive）。`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleScanFolder = async () => {
    setErrorMsg(null);
    const ref = parseGoogleDriveFolderRef(folderInput);
    if (!ref) {
      setErrorMsg('請先貼上私人教材根資料夾網址（僅保存於您的本機設定，絕不寫入公開 GitHub）。');
      return;
    }
    const token = await materialAction(setErrorMsg);
    if (!token) return;

    const controller = createDriveScanController();
    scanControllerRef.current = controller;
    setIsScanning(true);
    setIsPaused(false);
    setScanProgress(null);
    setBusyMsg('正在以 Google Drive API v3 有限並行掃描教材清冊（零批次下載）...');

    try {
      const resolvedAccountKey = await refreshAccountIdentity(token);
      const rootCheck = await verifyDriveFolderAccess({
        accessToken: token,
        folderId: ref.folderId,
        resourceKey: ref.resourceKey,
      });
      setVerifiedFolder(rootCheck);
      if (rootCheck.authExpired) {
        googleAuthManager.markTokenExpired('materials_readonly', rootCheck.error);
        setErrorMsg(rootCheck.error ?? '授權過期');
        return;
      }
      if (!rootCheck.accessible) {
        setErrorMsg(rootCheck.error ?? '無法讀取根資料夾');
        return;
      }

      const scopeKey = buildWhitelistScopeKey(resolvedAccountKey, rootCheck.folderId);
      const migratedStore = migrateLegacyWhitelistIfNeeded(scopeKey, whitelistStore);
      if (migratedStore !== whitelistStore) setWhitelistStore(migratedStore);
      const approvedIds = getActiveWhitelistedFolderIds(migratedStore, scopeKey);

      const report = await scanDriveFolderRecursive({
        accessToken: token,
        rootFolderId: rootCheck.folderId,
        rootResourceKey: rootCheck.resourceKey,
        rootFolderLabel: rootCheck.name ?? '考古共筆彙整',
        authMode: 'drive_readonly',
        whitelistedExternalFolderIds: approvedIds,
        // Course selection is a display preference. New subjects belong in the inventory too.
        previousInventory: resolvedAccountKey===accountKey ? inventory : null,
        concurrency: 3,
        controller,
        onProgress: (m) => setBusyMsg(m),
        onProgressDetail: (p) => setScanProgress(p),
      });
      if (!isMaterialAccountStillMatching(resolvedAccountKey)) {
        invalidateMaterialSessionCache();
        setErrorMsg('掃描期間另一分頁已切換 Google 帳號，已停止將舊帳號結果回寫至本機教材清冊。');
        return;
      }
      saveInventory(report);
      setStatusNote(
        report.isPartial
          ? `掃描已暫停／取消並保存中斷點：目前已索引 ${report.totalItems} 份教材，剩餘 ${report.resumeQueue?.length ?? 0} 個資料夾可隨時續掃。`
          : `索引完成（零批次下載）：共 ${report.totalItems} 份教材（更新 ${report.updatedCount ?? 0} 份、待確認外部捷徑 ${report.pendingExternalFolderShortcuts.length} 個、失敗資料夾 ${report.failedFolders?.length ?? 0} 個）。`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
      }
      setErrorMsg(msg);
    } finally {
      scanControllerRef.current = null;
      setIsScanning(false);
      setIsPaused(false);
      setBusyMsg(null);
    }
  };

  /**
   * Batch approve selected external folder shortcuts & run INCREMENTAL scan ONLY on those target folders!
   * Never re-scans unrelated root directories; preserves all existing indexed materials.
   */
  const handleBatchApproveAndIncrementalScan = async () => {
    setErrorMsg(null);
    if (!inventory) return;
    if (selectedPendingIds.length === 0) {
      setErrorMsg('請先勾選至少一個要核准的外部資料夾捷徑。');
      return;
    }
    const token = await materialAction(setErrorMsg);
    if (!token) return;

    const selectedSet = new Set(selectedPendingIds);
    const chosenShortcuts = inventory.pendingExternalFolderShortcuts.filter((p) =>
      selectedSet.has(p.targetFolderId)
    );
    if (chosenShortcuts.length === 0) return;

    const controller = createDriveScanController();
    scanControllerRef.current = controller;
    setIsScanning(true);
    setIsPaused(false);
    setScanProgress(null);
    setBusyMsg(`正在保存 ${chosenShortcuts.length} 個白名單並僅增量掃描新增核准的目標資料夾...`);

    try {
      const resolvedAccountKey = accountKey === 'default_account' ? await refreshAccountIdentity(token) : accountKey;
      const scopeKey = buildWhitelistScopeKey(resolvedAccountKey, inventory.rootFolderId ?? activeRootFolderId);
      const now = new Date().toISOString();
      const newEntries: DriveExternalWhitelistEntry[] = chosenShortcuts.map((sc) => ({
        targetFolderId: sc.targetFolderId,
        targetFolderName: sc.targetFolderName,
        targetResourceKey: sc.targetResourceKey,
        targetWebViewLink: sc.targetWebViewLink,
        shortcutId: sc.shortcutId,
        shortcutName: sc.shortcutName,
        sourcePath: `${sc.folderPath}/${sc.shortcutName}`,
        courseBucket: sc.courseBucket,
        approvedAt: now,
        updatedAt: now,
        revoked: false,
      }));
      const updatedStore = await persistWhitelistUpdates(scopeKey, newEntries);
      const allApprovedIds = getActiveWhitelistedFolderIds(updatedStore, scopeKey);

      const mergedReport = await incrementalScanApprovedShortcuts({
        accessToken: token,
        previousInventory: inventory,
        approvedShortcuts: chosenShortcuts,
        allWhitelistedExternalFolderIds: allApprovedIds,
        concurrency: 3,
        controller,
        onProgress: (m) => setBusyMsg(m),
        onProgressDetail: (p) => setScanProgress(p),
      });
      if (!isMaterialAccountStillMatching(resolvedAccountKey)) {
        invalidateMaterialSessionCache();
        setErrorMsg('增量掃描期間另一分頁已切換 Google 帳號，已停止回寫舊帳號清冊。');
        return;
      }
      saveInventory(mergedReport);
      setSelectedPendingIds([]);
      setStatusNote(
        `增量掃描完成（未重掃無關目錄）：已核准 ${chosenShortcuts.length} 個目標資料夾，總索引累計 ${mergedReport.totalItems} 份教材（剩餘待確認 ${mergedReport.pendingExternalFolderShortcuts.length} 個）。`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
      }
      setErrorMsg(msg);
    } finally {
      scanControllerRef.current = null;
      setIsScanning(false);
      setIsPaused(false);
      setBusyMsg(null);
    }
  };

  /** Resume an interrupted/cancelled scan from saved `resumeQueue` without losing indexed items */
  const handleResumeInterruptedScan = async () => {
    setErrorMsg(null);
    if (!inventory || !inventory.resumeQueue || inventory.resumeQueue.length === 0) return;
    const token = await materialAction(setErrorMsg);
    if (!token) return;
    const accountAtStart = getExpectedMaterialAccountKey();
    const controller = createDriveScanController();
    scanControllerRef.current = controller;
    setIsScanning(true);
    setIsPaused(false);
    setBusyMsg(`正在從中斷點續掃剩餘 ${inventory.resumeQueue.length} 個資料夾...`);
    try {
      const report = await scanDriveFolderRecursive({
        accessToken: token,
        rootFolderId: inventory.rootFolderId ?? activeRootFolderId,
        rootFolderLabel: inventory.rootFolderLabel,
        authMode: inventory.authMode === 'local_folder_scan' ? 'drive_readonly' : inventory.authMode,
        whitelistedExternalFolderIds: activeWhitelistedIds,
        previousInventory: inventory,
        seedQueue: inventory.resumeQueue,
        mergeWithPreviousInventory: true,
        concurrency: 3,
        controller,
        onProgress: (m) => setBusyMsg(m),
        onProgressDetail: (p) => setScanProgress(p),
      });
      if (!isMaterialAccountStillMatching(accountAtStart)) {
        invalidateMaterialSessionCache();
        setErrorMsg('續掃期間另一分頁已切換 Google 帳號，已停止回寫舊帳號清冊。');
        return;
      }
      saveInventory(report);
      setStatusNote(
        report.isPartial
          ? `續掃已暫停／中斷：累計 ${report.totalItems} 份教材，尚餘 ${report.resumeQueue?.length ?? 0} 個資料夾。`
          : `中斷續掃完成：累計 ${report.totalItems} 份教材。`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
      }
      setErrorMsg(msg);
    } finally {
      scanControllerRef.current = null;
      setIsScanning(false);
      setIsPaused(false);
      setBusyMsg(null);
    }
  };

  /** Retry ONLY failed folders from previous scan */
  const handleRetryFailedFolders = async () => {
    setErrorMsg(null);
    if (!inventory || !inventory.failedFolders || inventory.failedFolders.length === 0) return;
    const token = await materialAction(setErrorMsg);
    if (!token) return;
    const controller = createDriveScanController();
    scanControllerRef.current = controller;
    setIsScanning(true);
    setIsPaused(false);
    setBusyMsg(`正在僅重試 ${inventory.failedFolders.length} 個失敗資料夾...`);
    try {
      const report = await scanDriveFolderRecursive({
        accessToken: token,
        rootFolderId: inventory.rootFolderId ?? activeRootFolderId,
        rootFolderLabel: inventory.rootFolderLabel,
        authMode: inventory.authMode === 'local_folder_scan' ? 'drive_readonly' : inventory.authMode,
        whitelistedExternalFolderIds: activeWhitelistedIds,
        previousInventory: inventory,
        seedQueue: inventory.failedFolders.map((f) => ({
          folderId: f.folderId,
          pathLabel: f.pathLabel,
          depth: f.depth,
          resourceKey: f.resourceKey,
        })),
        mergeWithPreviousInventory: true,
        concurrency: 2,
        controller,
        onProgress: (m) => setBusyMsg(m),
        onProgressDetail: (p) => setScanProgress(p),
      });
      saveInventory(report);
      setStatusNote(
        `失敗資料夾重試完成：剩餘失敗 ${report.failedFolders?.length ?? 0} 個，目前共索引 ${report.totalItems} 份教材。`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
      }
      setErrorMsg(msg);
    } finally {
      scanControllerRef.current = null;
      setIsScanning(false);
      setIsPaused(false);
      setBusyMsg(null);
    }
  };

  const handleTogglePreviewTargetFolder = async (ext: PendingExternalFolderShortcut) => {
    const existing = expandedPreviews[ext.targetFolderId];
    if (existing) {
      setExpandedPreviews((prev) => {
        const copy = { ...prev };
        delete copy[ext.targetFolderId];
        return copy;
      });
      return;
    }
    const token = await materialAction(setErrorMsg);
    if (!token) return;
    setExpandedPreviews((prev) => ({ ...prev, [ext.targetFolderId]: 'loading' }));
    const res = await previewDriveFolderChildren({
      accessToken: token,
      folderId: ext.targetFolderId,
      resourceKey: ext.targetResourceKey,
    });
    if (res.authExpired) {
      googleAuthManager.markTokenExpired('materials_readonly', res.error);
    }
    setExpandedPreviews((prev) => ({ ...prev, [ext.targetFolderId]: res }));
  };

  const handleRevokeWhitelistEntry = async (entry: DriveExternalWhitelistEntry) => {
    if (!currentScopeKey) return;
    await persistWhitelistUpdates(currentScopeKey, [
      { ...entry, revoked: true, updatedAt: new Date().toISOString() },
    ]);
    setStatusNote(`已撤銷白名單「${entry.targetFolderName}」（既有本機教材索引與手寫筆記仍完整保留）。`);
  };

  const handleRevokeAllCurrentScopeWhitelist = async () => {
    if (!currentScopeKey || currentScopeWhitelistEntries.length === 0) return;
    const now = new Date().toISOString();
    await persistWhitelistUpdates(
      currentScopeKey,
      currentScopeWhitelistEntries.map((e) => ({ ...e, revoked: true, updatedAt: now }))
    );
    setStatusNote('已撤銷目前根目錄的所有外部資料夾白名單（下次完整掃描將重新詢問確認）。');
  };

  // Batch selection helpers for pending external folder shortcuts
  const pendingShortcuts = inventory?.pendingExternalFolderShortcuts ?? [];
  const pendingCourseGroups = useMemo(() => {
    const counts = new Map<DriveCourseBucket, number>();
    for (const p of pendingShortcuts) {
      counts.set(p.courseBucket, (counts.get(p.courseBucket) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [pendingShortcuts]);

  const pendingSourceGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of pendingShortcuts) {
      counts.set(p.sourceFolderGroup, (counts.get(p.sourceFolderGroup) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [pendingShortcuts]);

  const toggleSelectPendingId = (targetId: string) => {
    setSelectedPendingIds((prev) =>
      prev.includes(targetId) ? prev.filter((id) => id !== targetId) : [...prev, targetId]
    );
  };

  const selectAllPending = () => {
    setSelectedPendingIds(pendingShortcuts.map((p) => p.targetFolderId));
  };

  const clearAllPendingSelection = () => {
    setSelectedPendingIds([]);
  };

  const selectPendingByCourse = (course: DriveCourseBucket) => {
    const ids = pendingShortcuts.filter((p) => p.courseBucket === course).map((p) => p.targetFolderId);
    setSelectedPendingIds((prev) => [...new Set([...prev, ...ids])]);
  };

  const selectPendingBySourceFolder = (sourceGroup: string) => {
    const ids = pendingShortcuts.filter((p) => p.sourceFolderGroup === sourceGroup).map((p) => p.targetFolderId);
    setSelectedPendingIds((prev) => [...new Set([...prev, ...ids])]);
  };

  const handleOpenDriveItemInReader = async (item: DriveInventoryItem) => {
    setErrorMsg(null);


    // Check if we already have an offline cached copy in IndexedDB (works even when Windows is off / offline!)
    const existingMatId = `mat_gdrive_${item.id}`;
    const existingVer = versions.find(
      (v) => v.materialId === existingMatId && v.localBlob && (!item.modifiedTime || v.discoveredAt >= item.modifiedTime)
    );
    if (existingVer) {
      const existingMat = materials.find((m) => m.id === existingMatId);
      if (existingMat) {
        await onOpenFetchedMaterial(existingMat, existingVer, true);
        return;
      }
    }

    const token = await materialAction(setErrorMsg);
    if (!token) return;

    setBusyMsg(`正在驗證權限並按需讀取「${item.name}」...`);
    try {
      const fetched = await fetchAuthorizedDriveMaterialContent({
        accessToken: token,
        item,
      });

      if (fetched.mode === 'view_only_external_link' || fetched.mode === 'external_link') {
        setStatusNote(fetched.notice);
        if (fetched.webViewLink) {
          window.open(fetched.webViewLink, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      if (!fetched.bytes) {
        setErrorMsg('未取得可顯示的 PDF 內容。');
        return;
      }

      const now = new Date().toISOString();
      const subj: SubjectCode =
        item.courseBucket === 'INT' || item.courseBucket === 'MUS' || item.courseBucket === 'IMMUNO_MICRO'
          ? item.courseBucket
          : 'INT';

      const prevVersions = versions.filter((v) => v.materialId === existingMatId);
      const sameHashVer = prevVersions.find((v) => v.sha256 === fetched.contentSha256);
      const verNum = sameHashVer ? sameHashVer.versionNum : prevVersions.length + 1;
      const verId = sameHashVer ? sameHashVer.versionId : `ver_${existingMatId}_v${verNum}`;

      const mat: Material = {
        id: existingMatId,
        title: `[${item.cohortYear ?? item.courseBucket}] ${item.name.replace(/\.pdf$/i, '')}`,
        subject: subj,
        courseId: `course_${item.courseBucket.toLowerCase()}`,
        sourceType: 'gdrive',
        externalItemId: item.id,
        originalUrl: fetched.webViewLink,
        syncStatus: cacheOfflineOnOpen ? 'downloaded' : 'discovered',
        accessPolicy: 'restricted_no_cloud_ai', // Drive read auth != External cloud AI auth!
        classification: item.classification,
        cloudEgressConfirmedByUser: false, // Strictly blocks accidental cloud AI upload
        currentVersionId: verId,
        isTestFixture: false,
        updatedAt: fetched.modifiedTime ?? now,
      };

      const ver: MaterialVersion = {
        versionId: verId,
        materialId: existingMatId,
        versionNum: verNum,
        sha256: fetched.contentSha256 ?? `drive_${item.id}`,
        fileName: fetched.fileName,
        pageCount: 1,
        pageFingerprints: [],
        pageTextIndex: fetched.extractedText
          ? {
              1: {
                pageNum: 1,
                text: fetched.extractedText,
                source: 'pdfjs_text',
                charCount: fetched.extractedText.length,
                extractedAt: now,
              },
            }
          : undefined,
        discoveredAt: fetched.modifiedTime ?? now,
        downloadedAt: cacheOfflineOnOpen ? now : undefined,
        localBlob: cacheOfflineOnOpen ? new Blob([new Uint8Array(fetched.bytes)], { type: fetched.mimeType }) : undefined,
        isTestFixture: false,
      };

      await onOpenFetchedMaterial(mat, ver, true);
      setStatusNote(
        `${fetched.notice}（已預設標記為「校內受限／不自動送第三方雲端 AI」，不覆蓋任何舊版本與既有手寫筆記。）`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('AUTH_EXPIRED_401')) {
        googleAuthManager.markTokenExpired('materials_readonly', msg);
      }
      setErrorMsg(msg);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleClearSingleCache = async (ver: MaterialVersion) => {
    await db.materialVersions.put({ ...ver, localBlob: undefined });
    await onRefreshFromDb();
    setStatusNote(`已清除「${ver.fileName}」的離線 PDF 快取（手寫筆記與版本索引皆完整保留）。`);
  };

  const handleClearAllDriveCache = async () => {
    for (const ver of cachedDriveVersions) {
      await db.materialVersions.put({ ...ver, localBlob: undefined });
    }
    await onRefreshFromDb();
    setStatusNote('已清空所有 Google Drive 教材離線快取（個人手寫筆記與作答紀錄完全保留）。');
  };

  const [catalogLimit, setCatalogLimit] = useState(100);
  useEffect(() => { setCatalogLimit(100); }, [inventory, searchQuery]);
  const classified = useMemo(() => (inventory?.items ?? []).map(item => ({
    ...item,
    suggested: classifyMaterialCourse125({
      folderPath: item.folderPath, fileName: item.name, userRules: [],
    }),
  })), [inventory]);
  const filteredItems = useMemo(() => {
    const list = classified;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((it) =>
      [it.name, it.folderPath, it.courseBucket, it.suggested.courseLabel, ...it.suggested.courseIds, it.discipline ?? '', it.cohortYear ?? '', MATERIAL_CATEGORY_LABELS[it.category]]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [classified, searchQuery]);

  return (
    <section className="card stack-md" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
      <div className="row-between">
        <div>
          <h2 className="section-title" style={{ margin: 0 }}>
            B. Google Drive 教材庫唯讀存取（考古共筆彙整 · 獨立 <code>drive.readonly</code>）
          </h2>
          <span className="small muted">
            與 A 區私人同步（<code>drive.appdata</code>）完全分離：全域 Auth Manager 隔離通道（<code>include_granted_scopes: false</code>），支援有限並行掃描、批次白名單確認與增量續掃。
          </span>
        </div>
        <span
          className={`badge ${
            authSnap.state === 'token_valid'
              ? 'badge-ok'
              : authSnap.state === 'needs_token_refresh' || authSnap.state === 'network_offline'
                ? 'badge-warn'
                : authSnap.state === 'revoked_by_user' || authSnap.state === 'insufficient_scope'
                  ? 'badge-danger'
                  : ''
          }`}
        >
          {authSnap.state === 'token_valid' ? (
            <>
              <ShieldCheck size={13} /> {AUTH_STATE_LABELS[authSnap.state]}
              {accountLabel ? `（${accountLabel}）` : ''}
            </>
          ) : authSnap.state === 'needs_token_refresh' || authSnap.state === 'revoked_by_user' ? (
            <>
              <ShieldAlert size={13} /> {AUTH_STATE_LABELS[authSnap.state]}
            </>
          ) : (
            AUTH_STATE_LABELS[authSnap.state]
          )}
        </span>
      </div>

      {/* OAuth Buttons */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {!authSnap.hasValidToken ? (
          <button
            id="btn-connect-drive-materials"
            className="btn btn-sm btn-primary"
            disabled={!clientId || Boolean(busyMsg) || !isOnline}
            onClick={() => handleAuthorizeReadonly(false)}
          >
            <Link2 size={14} />{' '}
            {authSnap.everAuthorized && authSnap.state !== 'revoked_by_user'
              ? '手動連線（選用，亦可直接操作教材）'
              : '連結 Google Drive 教材庫（唯讀）'}
          </button>
        ) : (
          <>
            <span className="small">教材庫已連線，可直接更新索引或開啟教材。</span>
            <button
              className="btn btn-sm"
              disabled={Boolean(busyMsg)}
              onClick={handleSignOutLocal}
              title="僅登出本裝置記憶體 Token，不撤銷 Google 授權"
            >
              <LogOut size={14} /> 一般登出
            </button>
          </>
        )}
        <button
          className="btn btn-sm"
          disabled={!clientId || Boolean(busyMsg) || !isOnline}
          onClick={() => handleAuthorizeReadonly(true)}
          title="僅於需要重新確認授權畫面時點擊"
        >
          重新同意權限
        </button>
        {(authSnap.hasValidToken || authSnap.everAuthorized) && (
          <button
            id="btn-disconnect-drive-materials"
            className="btn btn-sm"
            disabled={Boolean(busyMsg)}
            onClick={handleDisconnectAuth}
            title="正式向 Google 撤銷 drive.readonly 教材讀取授權"
          >
            <ShieldAlert size={14} /> 撤銷教材授權
          </button>
        )}
        <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
          <FolderSearch size={14} /> 本機同步資料夾離線掃描（免 OAuth）
          <input
            type="file"
            multiple
            {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            style={{ display: 'none' }}
            onChange={(e) => {
              const files = e.target.files;
              if (!files || files.length === 0) return;
              const rep = scanLocalFolderFileList(
                Array.from(files).map((f) => ({
                  name: f.name,
                  webkitRelativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
                  size: f.size,
                  type: f.type,
                  lastModified: f.lastModified,
                }))
              );
              saveInventory(rep);
              setStatusNote(`本機資料夾清冊建立完成：共 ${rep.totalItems} 筆教材。`);
            }}
          />
        </label>
        {authSnap.grantedScope && (
          <span className="small muted">已驗證授權範圍：<code>{authSnap.grantedScope}</code></span>
        )}
      </div>

      {/* Private Root Folder URL Input & Verify */}
      <div className="card-subtle stack-sm">
        <label className="small">
          <strong>教材根資料夾網址（僅保存於本機私人設定，嚴禁寫入公開 GitHub）：</strong>
        </label>
        <div className="row" style={{ gap: 6 }}>
          <input
            id="input-drive-root-folder-url"
            className="input"
            placeholder="貼上您的「考古共筆彙整」資料夾連結 https://drive.google.com/drive/folders/..."
            value={folderInput}
            onChange={(e) => setFolderInput(e.target.value)}
          />
          <button
            id="btn-verify-drive-folder"
            className="btn btn-sm"
            disabled={Boolean(busyMsg) || isScanning}
            onClick={handleVerifyFolder}
          >
            驗證資料夾存取權限
          </button>
        </div>
        {verifiedFolder?.accessible && (
          <div className="small" style={{ color: 'var(--med-ok)' }}>
            <CheckCircle2 size={13} style={{ verticalAlign: 'middle' }} /> 已確認根目錄：「{verifiedFolder.name}」（僅掃描此目錄及其核准子項，禁止掃描整個私人 Drive）
          </div>
        )}

        {/* Grade & Course Selector */}
        <div className="stack-sm" style={{ marginTop: 4 }}>
          <strong className="small">教材清冊範圍</strong>
          <div>
            <button type="button" className="btn btn-sm" disabled={isScanning || selectedCourses.length === 0}
              onClick={() => selectCourses([])}>全部課程（含新課程）</button>
            <span role="status" className="small">
              {selectedCourses.length === 0 ? ' 已選全部課程，勾選下方科目可縮小範圍。' : ' 只列出已勾選科目。'}
              按下掃描或更新後生效。僅限授權根目錄與核准捷徑，原檔按需下載。
            </span>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {SELECTABLE_COURSES.map((c) => (
              <label key={c.id} className="small row" style={{ gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  disabled={isScanning}
                  checked={selectedCourses.includes(c.id)}
                  onChange={() => toggleCourse(c.id)}
                />
                {c.label}
              </label>
            ))}
          </div>
        </div>

        <div className="row" style={{ gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
          <button
            id="btn-scan-drive-materials"
            className="btn btn-sm btn-primary"
            disabled={isScanning || Boolean(busyMsg)}
            onClick={handleScanFolder}
          >
            <FolderSearch size={14} /> {inventory ? '更新教材索引（比對改版）' : '掃描教材清冊（零批次下載）'}
          </button>
          {!isScanning && inventory?.resumeQueue && inventory.resumeQueue.length > 0 && (
            <button
              id="btn-resume-drive-scan"
              className="btn btn-sm btn-primary"
              onClick={handleResumeInterruptedScan}
            >
              <Play size={14} /> 繼續中斷的掃描（剩餘 {inventory.resumeQueue.length} 資料夾）
            </button>
          )}
          {!isScanning && inventory?.failedFolders && inventory.failedFolders.length > 0 && (
            <button
              id="btn-retry-failed-folders"
              className="btn btn-sm"
              onClick={handleRetryFailedFolders}
            >
              <RotateCcw size={14} /> 僅重試失敗資料夾 ({inventory.failedFolders.length})
            </button>
          )}
          <label className="small row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={cacheOfflineOnOpen}
              onChange={(e) => setCacheOfflineOnOpen(e.target.checked)}
            />
            開啟 PDF／Google Docs 時同步加入本機離線快取（供 Windows 關機後 iPad 離線閱讀）
          </label>
        </div>
      </div>

      {/* Live Scan Progress + Pause / Cancel Controls */}
      {isScanning && (
        <div className="card-subtle stack-sm" style={{ borderColor: 'var(--brand-navy)' }}>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong className="small">
              {isPaused ? '⏸ 掃描已暫停' : '⏳ 正在有限並行掃描 Google Drive 教材'}
            </strong>
            <div className="row" style={{ gap: 6 }}>
              <button
                id="btn-pause-resume-scan"
                className="btn btn-sm"
                onClick={() => {
                  const ctrl = scanControllerRef.current;
                  if (!ctrl) return;
                  if (ctrl.isPaused()) {
                    ctrl.resume();
                    setIsPaused(false);
                  } else {
                    ctrl.pause();
                    setIsPaused(true);
                  }
                }}
              >
                {isPaused ? <><Play size={13} /> 繼續掃描</> : <><Pause size={13} /> 暫停</>}
              </button>
              <button
                id="btn-cancel-scan"
                className="btn btn-sm"
                onClick={() => {
                  scanControllerRef.current?.cancel();
                  setIsPaused(false);
                }}
              >
                <Square size={13} /> 取消並保留進度
              </button>
            </div>
          </div>
          {scanProgress && (
            <div className="small stack-xs">
              <div>目前路徑：<code>{scanProgress.currentPath}</code></div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-navy">已處理資料夾：{scanProgress.processedFolders}</span>
                <span className="badge">剩餘佇列：{scanProgress.remainingFolders}</span>
                <span className="badge badge-ok">已索引教材：{scanProgress.indexedItems}</span>
                {scanProgress.failedFolderCount > 0 && (
                  <span className="badge badge-danger">失敗資料夾：{scanProgress.failedFolderCount}</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {!isScanning && busyMsg && <div className="notice-banner small">⏳ {busyMsg}</div>}
      {statusNote && <div className="notice-banner small">{statusNote}</div>}
      {errorMsg && <div className="notice-banner notice-warn small">⚠ {errorMsg}</div>}
      {!isScanning && (inventory?.isTruncatedByLimit || inventory?.isPartial) && (
        <div
          id="drive-inventory-truncated-banner"
          className="notice-banner notice-warn small"
        >
          ⚠ <strong>目前為部分清冊（尚未完整掃描完畢）</strong>：
          {inventory.truncatedWarning ||
            `已索引 ${inventory.totalItems} 筆教材，仍有 ${inventory.resumeQueue?.length ?? 0} 個資料夾待續掃。系統不會將此清冊標示為完整教材庫，請點擊「繼續中斷的掃描」補齊。`}
        </div>
      )}

      {/* Failed Folders List with Retry */}
      {!isScanning && inventory?.failedFolders && inventory.failedFolders.length > 0 && (
        <div className="card-subtle stack-sm" style={{ borderColor: 'var(--med-danger)' }}>
          <div className="row-between">
            <strong className="small">
              ⚠ 有 {inventory.failedFolders.length} 個資料夾掃描失敗（可單獨重試，不重掃已完成目錄）：
            </strong>
            <button className="btn btn-sm btn-primary" onClick={handleRetryFailedFolders}>
              <RotateCcw size={13} /> 重試全部失敗資料夾
            </button>
          </div>
          <div style={{ maxHeight: 140, overflowY: 'auto' }} className="stack-xs">
            {inventory.failedFolders.map((ff) => (
              <div key={ff.folderId} className="small muted">
                • <code>{ff.pathLabel}</code> — {ff.reason}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Batch External Folder Shortcut Whitelist Confirmation (NEVER pre-approves!) */}
      {inventory && pendingShortcuts.length > 0 && (
        <div id="batch-external-shortcut-panel" className="card-subtle stack-sm" style={{ borderColor: 'var(--med-warn)' }}>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong className="small">
                ⚠ 發現 {pendingShortcuts.length} 個外部／無法確認歸屬之「資料夾型捷徑」（已依目標 ID 去重，預設不核准）：
              </strong>
              <div className="small muted">
                請勾選確認信任的目標資料夾後，按下「確認並增量掃描」——系統僅掃描新增核准的目標，絕不重掃整個根目錄！
              </div>
            </div>
            <button
              id="btn-batch-approve-incremental-scan"
              className="btn btn-sm btn-primary"
              disabled={isScanning || Boolean(busyMsg) || selectedPendingIds.length === 0}
              onClick={handleBatchApproveAndIncrementalScan}
            >
              確認並增量掃描已選取項目 ({selectedPendingIds.length})
            </button>
          </div>

          {/* Batch Selection Toolbar */}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button id="btn-select-all-ext" className="btn btn-sm" onClick={selectAllPending}>
              全選 ({pendingShortcuts.length})
            </button>
            <button id="btn-deselect-all-ext" className="btn btn-sm" onClick={clearAllPendingSelection}>
              取消全選
            </button>
            {pendingCourseGroups.length > 0 && (
              <select
                aria-label="依科目全選外部捷徑"
                className="input"
                style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                value=""
                onChange={(e) => {
                  if (e.target.value) selectPendingByCourse(e.target.value as DriveCourseBucket);
                }}
              >
                <option value="">依科目全選…</option>
                {pendingCourseGroups.map(([course, count]) => (
                  <option key={course} value={course}>
                    + 全選 {course}（{count} 個）
                  </option>
                ))}
              </select>
            )}
            {pendingSourceGroups.length > 0 && (
              <select
                aria-label="依來源資料夾全選外部捷徑"
                className="input"
                style={{ width: 'auto', padding: '4px 8px', fontSize: 12, maxWidth: 280 }}
                value=""
                onChange={(e) => {
                  if (e.target.value) selectPendingBySourceFolder(e.target.value);
                }}
              >
                <option value="">依來源資料夾全選…</option>
                {pendingSourceGroups.map(([srcGroup, count]) => (
                  <option key={srcGroup} value={srcGroup}>
                    + {srcGroup}（{count} 個）
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Shortcut Rows with Checkboxes & Expandable Real Target Preview */}
          <div className="stack-xs" style={{ maxHeight: 340, overflowY: 'auto' }}>
            {pendingShortcuts.map((ext) => {
              const checked = selectedPendingIds.includes(ext.targetFolderId);
              const previewState = expandedPreviews[ext.targetFolderId];
              const refCount = ext.duplicateSourcePaths?.length ?? 1;
              return (
                <div
                  key={ext.targetFolderId}
                  className="card-subtle stack-xs"
                  style={{
                    padding: '8px 10px',
                    background: checked ? 'rgba(15, 76, 129, 0.06)' : undefined,
                  }}
                >
                  <div className="row-between" style={{ gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <label className="row small" style={{ gap: 8, cursor: 'pointer', alignItems: 'flex-start', flex: 1 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelectPendingId(ext.targetFolderId)}
                        style={{ marginTop: 3 }}
                      />
                      <div>
                        <div>
                          <strong>目標資料夾：{ext.targetFolderName}</strong>{' '}
                          <span className="badge">{ext.courseBucket}</span>{' '}
                          {refCount > 1 && <span className="badge badge-navy">{refCount} 處捷徑指向此目標</span>}{' '}
                          {ext.targetChangedFromPrevious && (
                            <span className="badge badge-danger">⚠ 捷徑目標已變更，請重審</span>
                          )}{' '}
                          {ext.membershipStatus === 'unknown' && (
                            <span className="badge badge-warn">父層權限受限・無法自動確認歸屬</span>
                          )}
                        </div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          來源路徑：{ext.folderPath}/{ext.shortcutName} ｜ 目標 ID：<code>{ext.targetFolderId}</code>
                        </div>
                        {ext.duplicateSourcePaths && ext.duplicateSourcePaths.length > 1 && (
                          <div className="muted" style={{ fontSize: 11 }}>
                            所有來源路徑：{ext.duplicateSourcePaths.join(' ； ')}
                          </div>
                        )}
                      </div>
                    </label>
                    <div className="row" style={{ gap: 6 }}>
                      <button
                        className="btn btn-sm"
                        onClick={() => handleTogglePreviewTargetFolder(ext)}
                      >
                        {previewState ? <ChevronDown size={13} /> : <ChevronRight size={13} />} 展開查看目標
                      </button>
                      <a
                        href={ext.targetWebViewLink}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-sm"
                      >
                        <ExternalLink size={13} /> Drive 原頁
                      </a>
                    </div>
                  </div>

                  {/* Expanded Preview of Target Folder Contents */}
                  {previewState && (
                    <div className="small" style={{ paddingLeft: 24, paddingTop: 4 }}>
                      {previewState === 'loading' ? (
                        <span className="muted">正在載入目標資料夾內容預覽（前 25 筆，零下載）...</span>
                      ) : previewState.error ? (
                        <span style={{ color: 'var(--med-danger)' }}>⚠ {previewState.error}</span>
                      ) : previewState.items.length === 0 ? (
                        <span className="muted">（此目標資料夾目前為空）</span>
                      ) : (
                        <div className="stack-xs">
                          <div className="muted">
                            目標資料夾即時預覽（顯示 {previewState.items.length} 筆{previewState.hasMore ? '，尚有更多項目' : ''}）：
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {previewState.items.map((child) => (
                              <span key={child.id} className="badge">
                                {child.isFolder ? '📁' : child.isShortcut ? '🔗' : '📄'} {child.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Permanent Scoped Whitelist Manager & Optional appDataFolder Sync */}
      <div className="card-subtle stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
          <strong className="small">
            <ShieldCheck size={14} style={{ verticalAlign: 'middle' }} /> 永久外部資料夾白名單（依目前 Google 帳號與根目錄隔離：已核准 {currentScopeWhitelistEntries.length} 個）
          </strong>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm"
              onClick={() => setShowWhitelistManager((v) => !v)}
            >
              {showWhitelistManager ? '收合白名單管理' : '管理／撤銷白名單'}
            </button>
            {currentScopeWhitelistEntries.length > 0 && (
              <button className="btn btn-sm" onClick={handleRevokeAllCurrentScopeWhitelist}>
                <Trash2 size={13} /> 撤銷全部白名單
              </button>
            )}
          </div>
        </div>
        <label className="small row" style={{ gap: 6, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={syncWhitelistToAppData}
            onChange={(e) => handleToggleWhitelistAppDataSync(e.target.checked)}
          />
          同意透過私人 Google Drive <code>appDataFolder</code> 跨裝置同步已核准的白名單（讓 iPad 與 Windows 免重複確認）
        </label>
        {showWhitelistManager && (
          currentScopeWhitelistEntries.length === 0 ? (
            <div className="small muted">目前帳號與根目錄尚未核准任何外部資料夾白名單。</div>
          ) : (
            <div className="stack-xs" style={{ maxHeight: 200, overflowY: 'auto' }}>
              {currentScopeWhitelistEntries.map((entry) => (
                <div key={entry.targetFolderId} className="row-between small" style={{ gap: 8 }}>
                  <div>
                    <strong>{entry.targetFolderName}</strong>{' '}
                    <span className="badge">{entry.courseBucket}</span>
                    <div className="muted" style={{ fontSize: 11 }}>
                      來源：{entry.sourcePath} ｜ 目標 ID：<code>{entry.targetFolderId}</code>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {entry.targetWebViewLink && (
                      <a href={entry.targetWebViewLink} target="_blank" rel="noreferrer" className="btn btn-sm">
                        <ExternalLink size={12} /> 開啟
                      </a>
                    )}
                    <button className="btn btn-sm" onClick={() => handleRevokeWhitelistEntry(entry)}>
                      撤銷
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {/* Offline Cache Manager */}
      <div className="card-subtle stack-sm">
        <div className="row-between">
          <strong className="small">
            <HardDrive size={14} style={{ verticalAlign: 'middle' }} /> 離線快取管理（已快取 {cachedDriveVersions.length} 份 Drive 教材 · 共 {totalCachedMb} MB）
          </strong>
          {cachedDriveVersions.length > 0 && (
            <button className="btn btn-sm" onClick={handleClearAllDriveCache}>
              <Trash2 size={13} /> 清空全部教材快取
            </button>
          )}
        </div>
        {cachedDriveVersions.length === 0 ? (
          <div className="small muted">尚未離線快取任何 Google Drive 教材（點擊下方清單中任一教材開啟即可按需快取）。</div>
        ) : (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {cachedDriveVersions.map((ver) => (
              <span key={ver.versionId} className="badge" style={{ gap: 6 }}>
                {ver.fileName} ({((ver.localBlob?.size ?? 0) / 1024).toFixed(0)} KB)
                <button
                  style={{ border: 0, background: 'transparent', cursor: 'pointer', padding: 0 }}
                  onClick={() => handleClearSingleCache(ver)}
                  title="移除此份快取（保留手寫筆記）"
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Indexed Material Catalog Table */}
      {inventory && (
        <div className="stack-sm">
          <div className="row-between">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="badge badge-ok">清冊登錄：{inventory.totalItems} 份</span>
              <span className="badge badge-navy">批次下載：{inventory.downloadedCount}</span>
              <span className="badge">捷徑解析：{inventory.resolvedShortcutCount}/{inventory.shortcutCount}</span>
              <span className="badge">微免：{inventory.byCourse.IMMUNO_MICRO}</span>
              <span className="badge">INT/人導：{inventory.byCourse.INT}</span>
              <span className="badge">MUS/肌骨：{inventory.byCourse.MUS}</span>
              <span className="badge">課表/須知：{inventory.byCourse.SCHEDULE_INFO}</span>
            </div>
            <input
              className="input"
              style={{ width: 220 }}
              placeholder="搜尋檔名、屆別(M120/M123)、科目..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="row">
            <span className="small">顯示 {Math.min(catalogLimit, filteredItems.length)} / {filteredItems.length} 筆</span>
            {catalogLimit < filteredItems.length && (
              <button type="button" className="btn btn-sm" onClick={() => setCatalogLimit(n => n + 100)}>
                再顯示 100 筆
              </button>
            )}
          </div>
          <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>科目／屆別</th>
                  <th>教材類型／可信度</th>
                  <th>檔名與原始路徑</th>
                  <th>捷徑／權限</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.slice(0, catalogLimit).map((it) => (
                  <tr key={`${it.id}_${it.folderPath}`}>
                    <td className="small">
                      <strong>{it.courseBucket}</strong>
                      {!it.suggested.isUnclassified && it.suggested.primaryCourseId !== it.courseBucket && (
                        <div className="muted">建議分類（待核對） {it.suggested.courseLabel}</div>
                      )}
                      {it.gradeTerm ? ` · ${it.gradeTerm}` : ''}
                      {it.cohortYear ? ` · ${it.cohortYear}` : ''}
                      {it.discipline ? <div className="muted">{it.discipline}</div> : null}
                    </td>
                    <td className="small">
                      {MATERIAL_CATEGORY_LABELS[it.category]}
                      <div>
                        <span className={`badge ${CREDIBILITY_TIER_META[it.credibilityTier].badgeClass}`}>
                          可信度 {it.credibilityTier}
                        </span>
                      </div>
                    </td>
                    <td className="small">
                      <strong>{it.name}</strong>
                      <div className="muted">{it.folderPath}</div>
                      {it.duplicatePaths && it.duplicatePaths.length > 1 && (
                        <div className="muted">重複捷徑合併：{it.duplicatePaths.length} 處路徑</div>
                      )}
                    </td>
                    <td className="small">
                      {it.isShortcut ? `捷徑(${it.shortcutResolutionStatus})` : it.formatKind.toUpperCase()}
                      <div className="muted">
                        {it.viewOnlyRestricted ? '🔒 僅供檢視(禁止下載)' : '可唯讀開啟'}
                      </div>
                    </td>
                    <td>
                      {it.viewOnlyRestricted && it.webViewLink ? (
                        <a
                          href={it.webViewLink}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                        >
                          <ExternalLink size={13} /> 官方原頁
                        </a>
                      ) : (
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={Boolean(busyMsg) || isScanning}
                          onClick={() => handleOpenDriveItemInReader(it)}
                        >
                          <FileText size={13} /> 閱讀
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
