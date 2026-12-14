import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  FolderSearch,
  HardDrive,
  Link2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { Material, MaterialVersion, SubjectCode } from '../types/models';
import {
  CREDIBILITY_TIER_META,
  MATERIAL_CATEGORY_LABELS,
  fetchAuthorizedDriveMaterialContent,
  parseGoogleDriveFolderRef,
  scanDriveFolderRecursive,
  scanLocalFolderFileList,
  verifyDriveFolderAccess,
  type DriveCourseBucket,
  type DriveFolderVerifyResult,
  type DriveInventoryItem,
  type DriveInventoryReport,
} from '../engines/driveMaterialLibrary';
import { ensureGisLoaded, getConfiguredGoogleClientId } from '../engines/googleDriveSync';
import {
  AUTH_STATE_LABELS,
  googleAuthManager,
  type AuthChannelSnapshot,
} from '../engines/googleAuthManager';
import { db } from '../db/medatlasDb';

interface Props {
  isOnline: boolean;
  materials: Material[];
  versions: MaterialVersion[];
  onOpenFetchedMaterial: (material: Material, version: MaterialVersion, openInReader: boolean) => Promise<void>;
  onRefreshFromDb: () => Promise<void>;
}

// Private local-only browser keys (NEVER exported to Git, NEVER stores OAuth access tokens!)
const PRIVATE_FOLDER_REF_KEY = 'medatlas_private_drive_folder_ref_local_only';
const INVENTORY_INDEX_KEY = 'medatlas_drive_material_inventory_v2';
const WHITELIST_EXT_FOLDERS_KEY = 'medatlas_drive_ext_folder_whitelist_v1';
const SELECTED_COURSES_KEY = 'medatlas_drive_selected_courses_v1';

const SELECTABLE_COURSES: Array<{ id: DriveCourseBucket; label: string }> = [
  { id: 'IMMUNO_MICRO', label: '大二下｜微免（免疫／微生物）' },
  { id: 'INT', label: '大二下｜INT／人導（組織／胚胎）' },
  { id: 'MUS', label: '大二下｜MUS／肌骨（解剖）' },
  { id: 'SCHEDULE_INFO', label: '二下課表／課程說明／學習指引' },
  { id: 'MOEX_GENERAL', label: '醫師一階國考相關' },
  { id: 'INF', label: '後續｜INF 感染' },
  { id: 'PUL', label: '後續｜PUL 呼吸' },
  { id: 'YEAR3', label: '後續｜大三課程' },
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

  const [selectedCourses, setSelectedCourses] = useState<DriveCourseBucket[]>(() => {
    try {
      const raw = window.localStorage.getItem(SELECTED_COURSES_KEY);
      if (raw) return JSON.parse(raw) as DriveCourseBucket[];
    } catch {
      // ignore
    }
    return ['IMMUNO_MICRO', 'INT', 'MUS', 'SCHEDULE_INFO'];
  });

  const [whitelistedExtFolders, setWhitelistedExtFolders] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(WHITELIST_EXT_FOLDERS_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [inventory, setInventory] = useState<DriveInventoryReport | null>(() => {
    try {
      const raw = window.localStorage.getItem(INVENTORY_INDEX_KEY);
      return raw ? (JSON.parse(raw) as DriveInventoryReport) : null;
    } catch {
      return null;
    }
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [cacheOfflineOnOpen, setCacheOfflineOnOpen] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
    try {
      window.localStorage.setItem(INVENTORY_INDEX_KEY, JSON.stringify(rep));
    } catch {
      // ignore quota
    }
  };

  const toggleCourse = (id: DriveCourseBucket) => {
    setSelectedCourses((prev) => {
      const next = prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id];
      try {
        window.localStorage.setItem(SELECTED_COURSES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleAuthorizeReadonly = async (forceConsent = false) => {
    setErrorMsg(null);
    const promptMode = googleAuthManager.resolvePromptMode('materials_readonly', forceConsent);
    setBusyMsg(
      `正在取得獨立 Google Drive 唯讀教材存取權杖（prompt: '${promptMode}'，include_granted_scopes: false）...`
    );
    try {
      await ensureGisLoaded();
      await googleAuthManager.acquireAccessToken({
        channel: 'materials_readonly',
        clientId,
        forceConsent,
        forceRefresh: true,
      });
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
    googleAuthManager.signOutLocalSession('materials_readonly');
    setStatusNote('已登出教材工作階段（保留 Google 授權，下次點擊恢復連線免重複同意）。');
  };

  const handleDisconnectAuth = async () => {
    await googleAuthManager.revokeGoogleGrant('materials_readonly');
    setVerifiedFolder(null);
    setStatusNote('已正式撤銷 Google Drive 教材唯讀授權（已快取之本機離線索引與筆記仍保留）。');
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

    const token = googleAuthManager.getValidToken('materials_readonly');
    if (!token) {
      setErrorMsg('尚未取得有效存取權杖，請先點擊「連結／恢復 Google Drive 教材庫」。');
      return;
    }

    setBusyMsg('正在驗證教材根資料夾存取權限...');
    try {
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

  const handleScanFolder = async (overrideWhitelist?: string[]) => {
    setErrorMsg(null);
    const ref = parseGoogleDriveFolderRef(folderInput);
    if (!ref) {
      setErrorMsg('請先貼上私人教材根資料夾網址（僅保存於您的本機設定，絕不寫入公開 GitHub）。');
      return;
    }
    const token = googleAuthManager.getValidToken('materials_readonly');
    if (!token) {
      setErrorMsg('Google Drive 教材授權尚未連結或已過期，請先點「連結／恢復教材庫授權」。');
      return;
    }

    setBusyMsg('正在以 Google Drive API v3 遞迴盤點教材清冊（僅取中繼資料與解析捷徑，零批次下載）...');
    try {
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

      const report = await scanDriveFolderRecursive({
        accessToken: token,
        rootFolderId: rootCheck.folderId,
        rootResourceKey: rootCheck.resourceKey,
        rootFolderLabel: rootCheck.name ?? '考古共筆彙整',
        authMode: 'drive_readonly',
        whitelistedExternalFolderIds: overrideWhitelist ?? whitelistedExtFolders,
        selectedCourseFilter: selectedCourses.length > 0 ? selectedCourses : undefined,
        previousInventory: inventory,
        onProgress: (m) => setBusyMsg(m),
      });
      saveInventory(report);
      setStatusNote(
        `索引完成（零批次下載）：共 ${report.totalItems} 份教材（更新 ${report.updatedCount ?? 0} 份、解析捷徑 ${report.resolvedShortcutCount}/${report.shortcutCount}、重複合併 ${report.duplicateShortcutCount}、僅供檢視 ${report.viewOnlyCount}）。`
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

  // Auto-check selected courses for updates when coming back online while an in-memory token is still active
  useEffect(() => {
    if (isOnline && googleAuthManager.getValidToken('materials_readonly') && inventory?.rootFolderId) {
      handleScanFolder();
    }
  }, [isOnline]);

  const handleOpenDriveItemInReader = async (item: DriveInventoryItem) => {
    setErrorMsg(null);
    const token = googleAuthManager.getValidToken('materials_readonly');

    // Check if we already have an offline cached copy in IndexedDB (works even when Windows is off / offline!)
    const existingMatId = `mat_gdrive_${item.id}`;
    const existingVer = versions.find(
      (v) => v.materialId === existingMatId && v.localBlob && (!item.modifiedTime || v.discoveredAt >= item.modifiedTime)
    );
    if (existingVer && (!token || !isOnline)) {
      const existingMat = materials.find((m) => m.id === existingMatId);
      if (existingMat) {
        await onOpenFetchedMaterial(existingMat, existingVer, true);
        return;
      }
    }

    if (!token) {
      setErrorMsg('開啟遠端 Google Drive 檔案前需先完成「連結／恢復 Google Drive 教材庫」（或開啟已離線快取的教材）。');
      return;
    }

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

  const handleApproveExternalFolder = async (targetFolderId: string) => {
    const next = [...new Set([...whitelistedExtFolders, targetFolderId])];
    setWhitelistedExtFolders(next);
    try {
      window.localStorage.setItem(WHITELIST_EXT_FOLDERS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    await handleScanFolder(next);
  };

  const filteredItems = useMemo(() => {
    const list = inventory?.items ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((it) =>
      [it.name, it.folderPath, it.courseBucket, it.discipline ?? '', it.cohortYear ?? '', MATERIAL_CATEGORY_LABELS[it.category]]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [inventory, searchQuery]);

  return (
    <section className="card stack-md" style={{ borderLeft: '4px solid var(--brand-navy)' }}>
      <div className="row-between">
        <div>
          <h2 className="section-title" style={{ margin: 0 }}>
            B. Google Drive 教材庫唯讀存取（考古共筆彙整 · 獨立 <code>drive.readonly</code>）
          </h2>
          <span className="small muted">
            與 A 區私人同步（<code>drive.appdata</code>）完全分離：全域 Auth Manager 隔離通道（<code>include_granted_scopes: false</code>），access token 僅存記憶體且換頁不遺失，正常重取採 <code>prompt: &apos;&apos;</code>。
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
              ? '恢復教材庫連線（免重覆同意）'
              : '連結 Google Drive 教材庫（唯讀）'}
          </button>
        ) : (
          <>
            <button
              className="btn btn-sm"
              disabled={Boolean(busyMsg) || !isOnline}
              onClick={() => handleAuthorizeReadonly(false)}
            >
              <RefreshCw size={14} /> 更新 Token（免重同意）
            </button>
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
            disabled={Boolean(busyMsg)}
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
          <strong className="small">選取要建立索引的年級與科目：</strong>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {SELECTABLE_COURSES.map((c) => (
              <label key={c.id} className="small row" style={{ gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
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
            disabled={Boolean(busyMsg)}
            onClick={() => handleScanFolder()}
          >
            <FolderSearch size={14} /> {inventory ? '更新教材索引（比對改版）' : '掃描教材清冊（零批次下載）'}
          </button>
          <label className="small row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={cacheOfflineOnOpen}
              onChange={(e) => setCacheOfflineOnOpen(e.target.checked)}
            />
            開啟 PDF／Google Docs 時同步加入本機離線快取（供 Windows 關機後 iPad 離線閱讀）
          </label>
        </div>
        <div className="small muted">
          更新策略：網站啟動、恢復網路連線或點擊「更新教材索引」時檢查已選取課程是否有新教材（註：iPad 關閉 Safari／PWA 後系統不會在背景持續掃描）。
        </div>
      </div>

      {busyMsg && <div className="notice-banner small">⏳ {busyMsg}</div>}
      {statusNote && <div className="notice-banner small">{statusNote}</div>}
      {errorMsg && <div className="notice-banner notice-warn small">⚠ {errorMsg}</div>}

      {/* External Folder Shortcut Whitelist Confirmation */}
      {inventory && inventory.pendingExternalFolderShortcuts.length > 0 && (
        <div className="card-subtle stack-sm" style={{ borderColor: 'var(--med-warn)' }}>
          <strong className="small">
            ⚠ 發現 {inventory.pendingExternalFolderShortcuts.length} 個跨出根目錄之「資料夾型外部捷徑」（需本人確認白名單才展開）：
          </strong>
          {inventory.pendingExternalFolderShortcuts.map((ext) => (
            <div key={ext.shortcutId} className="row-between small">
              <span>
                {ext.folderPath}/{ext.shortcutName} → 目標 ID: <code>{ext.targetFolderId.slice(0, 12)}…</code>
              </span>
              <button
                className="btn btn-sm btn-primary"
                disabled={Boolean(busyMsg)}
                onClick={() => handleApproveExternalFolder(ext.targetFolderId)}
              >
                確認來源並加入白名單重掃
              </button>
            </div>
          ))}
        </div>
      )}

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
              <span className="badge badge-ok">已索引：{inventory.totalItems} 份</span>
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
                {filteredItems.slice(0, 100).map((it) => (
                  <tr key={`${it.id}_${it.folderPath}`}>
                    <td className="small">
                      <strong>{it.courseBucket}</strong>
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
                          disabled={Boolean(busyMsg)}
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
