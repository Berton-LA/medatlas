/**
 * Stage 12 — Safe Per-Region 3D Anatomy Offline Pack Cache & Integrity Engine
 *
 * - Uses a dedicated versioned Cache Storage bucket (`medatlas-anatomy-pack-v1`)
 *   that is strictly preserved across Service Worker shell upgrades.
 * - Verifies SHA-256 integrity for every downloaded GLB before marking a region offline-ready.
 * - Protects cross-region shared GLB files: deleting Region A NEVER deletes a GLB
 *   that is still referenced by another downloaded Region B.
 */

export const ANATOMY_PACK_CACHE_NAME = 'medatlas-anatomy-pack-v1';
export const ANATOMY_OFFLINE_META_KEY = 'medatlas_anatomy_offline_meta_v1';

export interface OfflineRegionFileEntry {
  url: string;
  sha256: string;
  bytes: number;
  structure_id: string;
}

export interface OfflineRegionState {
  regionId: string;
  manifestUrl: string;
  manifestVersion: string;
  files: OfflineRegionFileEntry[];
  downloadedUrls: string[];
  verifiedComplete: boolean;
  totalBytes: number;
  downloadedBytes: number;
  updatedAt: string;
  lastError?: string;
}

export type OfflineMetaStore = Record<string, OfflineRegionState>;

export function loadOfflineMetaStore(): OfflineMetaStore {
  try {
    const raw = localStorage.getItem(ANATOMY_OFFLINE_META_KEY);
    return raw ? (JSON.parse(raw) as OfflineMetaStore) : {};
  } catch {
    return {};
  }
}

export function saveOfflineMetaStore(store: OfflineMetaStore): void {
  try {
    localStorage.setItem(ANATOMY_OFFLINE_META_KEY, JSON.stringify(store));
  } catch {
    // quota exceeded or private browsing — caller surfaces error
  }
}

export async function sha256ArrayBuffer(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Pure helper: computes which URLs are safe to delete when removing `regionIdToDelete`,
 * strictly preserving any shared URL still referenced by another downloaded region.
 */
export function computeSafeUrlsToDelete(
  store: OfflineMetaStore,
  regionIdToDelete: string
): { deleteUrls: string[]; preservedSharedUrls: string[] } {
  const target = store[regionIdToDelete];
  if (!target) return { deleteUrls: [], preservedSharedUrls: [] };

  const usedByOthers = new Set<string>();
  for (const [rid, state] of Object.entries(store)) {
    if (rid === regionIdToDelete) continue;
    if (state.manifestUrl) usedByOthers.add(state.manifestUrl);
    for (const u of state.downloadedUrls) usedByOthers.add(u);
  }

  const candidateUrls = new Set<string>([
    ...(target.manifestUrl ? [target.manifestUrl] : []),
    ...target.downloadedUrls,
  ]);

  const deleteUrls: string[] = [];
  const preservedSharedUrls: string[] = [];
  for (const u of candidateUrls) {
    if (usedByOthers.has(u)) preservedSharedUrls.push(u);
    else deleteUrls.push(u);
  }
  return { deleteUrls, preservedSharedUrls };
}

/**
 * Downloads (or resumes) all GLB files + manifest for a single region into `ANATOMY_PACK_CACHE_NAME`,
 * verifying SHA-256 for each GLB. Supports AbortSignal cancellation.
 */
export async function downloadAnatomyRegionPack(params: {
  regionId: string;
  manifestUrl: string;
  manifestVersion: string;
  files: OfflineRegionFileEntry[];
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, bytesDone: number) => void;
}): Promise<OfflineRegionState> {
  if (typeof caches === 'undefined') {
    throw new Error('此瀏覽器不支援 Cache Storage 離線包。');
  }
  const cache = await caches.open(ANATOMY_PACK_CACHE_NAME);
  const store = loadOfflineMetaStore();
  const prev = store[params.regionId];
  const downloadedSet = new Set<string>(prev?.downloadedUrls ?? []);

  // Cache thin catalog & region manifest first
  for (const metaUrl of ['./anatomy/atlas-catalog.json', params.manifestUrl]) {
    if (params.signal?.aborted) throw new Error('已取消下載');
    const res = await fetch(metaUrl, { signal: params.signal });
    if (!res.ok) throw new Error(`無法下載清單 ${metaUrl} (HTTP ${res.status})`);
    await cache.put(metaUrl, res.clone());
  }

  let done = 0;
  let bytesDone = 0;
  const totalBytes = params.files.reduce((acc, f) => acc + f.bytes, 0);

  for (const f of params.files) {
    if (params.signal?.aborted) {
      const partial: OfflineRegionState = {
        regionId: params.regionId,
        manifestUrl: params.manifestUrl,
        manifestVersion: params.manifestVersion,
        files: params.files,
        downloadedUrls: [...downloadedSet],
        verifiedComplete: false,
        totalBytes,
        downloadedBytes: bytesDone,
        updatedAt: new Date().toISOString(),
        lastError: '使用者已取消下載（可隨時續傳）',
      };
      store[params.regionId] = partial;
      saveOfflineMetaStore(store);
      return partial;
    }

    // Resume check: if already cached and SHA-256 matches, skip network fetch
    const existing = await cache.match(f.url);
    if (existing && existing.ok) {
      const buf = await existing.arrayBuffer();
      const hash = await sha256ArrayBuffer(buf);
      if (hash === f.sha256) {
        downloadedSet.add(f.url);
        done += 1;
        bytesDone += buf.byteLength;
        params.onProgress?.(done, params.files.length, bytesDone);
        continue;
      }
    }

    const res = await fetch(f.url, { signal: params.signal });
    if (!res.ok) throw new Error(`下載失敗 ${f.structure_id} (HTTP ${res.status})`);
    const buf = await res.arrayBuffer();
    const hash = await sha256ArrayBuffer(buf);
    if (f.sha256 && hash !== f.sha256) {
      throw new Error(`檔案完整性校驗失敗：${f.structure_id} SHA-256 不符`);
    }
    await cache.put(
      f.url,
      new Response(buf, {
        status: 200,
        headers: { 'Content-Type': 'model/gltf-binary' },
      })
    );
    downloadedSet.add(f.url);
    done += 1;
    bytesDone += buf.byteLength;
    params.onProgress?.(done, params.files.length, bytesDone);
  }

  const completeState: OfflineRegionState = {
    regionId: params.regionId,
    manifestUrl: params.manifestUrl,
    manifestVersion: params.manifestVersion,
    files: params.files,
    downloadedUrls: [...downloadedSet],
    verifiedComplete: downloadedSet.size === params.files.length,
    totalBytes,
    downloadedBytes: bytesDone,
    updatedAt: new Date().toISOString(),
  };
  store[params.regionId] = completeState;
  saveOfflineMetaStore(store);
  return completeState;
}

/**
 * Verifies every cached file for a region against Cache Storage & SHA-256 (detects Safari eviction!).
 */
export async function verifyAnatomyRegionOfflineIntegrity(
  regionId: string
): Promise<{ complete: boolean; presentCount: number; expectedCount: number; missingUrls: string[] }> {
  const store = loadOfflineMetaStore();
  const state = store[regionId];
  if (!state || typeof caches === 'undefined') {
    return { complete: false, presentCount: 0, expectedCount: state?.files.length ?? 0, missingUrls: [] };
  }
  const cache = await caches.open(ANATOMY_PACK_CACHE_NAME);
  const missingUrls: string[] = [];
  let presentCount = 0;
  for (const f of state.files) {
    const hit = await cache.match(f.url);
    if (!hit || !hit.ok) {
      missingUrls.push(f.url);
      continue;
    }
    const buf = await hit.arrayBuffer();
    if (f.sha256) {
      const hash = await sha256ArrayBuffer(buf);
      if (hash !== f.sha256) {
        missingUrls.push(f.url);
        continue;
      }
    }
    presentCount += 1;
  }
  const complete = missingUrls.length === 0 && presentCount === state.files.length && state.files.length > 0;
  state.verifiedComplete = complete;
  state.downloadedUrls = state.files.filter((f) => !missingUrls.includes(f.url)).map((f) => f.url);
  saveOfflineMetaStore(store);
  return { complete, presentCount, expectedCount: state.files.length, missingUrls };
}

/**
 * Deletes a single region's offline pack while preserving any GLB shared with other downloaded regions.
 */
export async function deleteAnatomyRegionPack(
  regionId: string
): Promise<{ deletedCount: number; preservedSharedCount: number }> {
  const store = loadOfflineMetaStore();
  const { deleteUrls, preservedSharedUrls } = computeSafeUrlsToDelete(store, regionId);
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(ANATOMY_PACK_CACHE_NAME);
    for (const u of deleteUrls) {
      await cache.delete(u);
    }
  }
  delete store[regionId];
  saveOfflineMetaStore(store);
  return { deletedCount: deleteUrls.length, preservedSharedCount: preservedSharedUrls.length };
}
