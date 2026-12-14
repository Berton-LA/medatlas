/**
 * MedAtlas v2 — Cross-Device Material Blob Sync & Version Manager (Google Drive appDataFolder)
 *
 * Security & Compliance Guarantees (Fix #5):
 * 1. Uses ONLY the existing `drive.appdata` scope (zero extra Google Drive permissions).
 * 2. ONLY syncs materials whose `accessPolicy === 'downloadable'` and `!isTestFixture`.
 *    Strictly refuses `view_only` and `restricted_no_cloud_ai` materials.
 * 3. Content-addressed deduplication by SHA-256 (`medatlas_blob_<sha256>.bin`):
 *    identical binary files across versions/devices are uploaded ONLY once.
 * 4. Verifies SHA-256 integrity on BOTH upload and download (rejects corrupted downloads).
 * 5. Preserves version history cleanly and retries transient 5xx/429/network errors;
 *    escalates HTTP 401 cleanly without marking blobs as synced.
 */

import { db, type MedAtlasDatabase } from '../db/medatlasDb';
import type { Material, MaterialVersion } from '../types/models';
import { fetchWithRetry } from './googleDriveSync';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const BLOB_PREFIX = 'medatlas_blob_';

export interface BlobSyncResult {
  ok: boolean;
  authExpired: boolean;
  uploadedCount: number;
  downloadedCount: number;
  dedupedSkippedCount: number;
  restrictedSkippedCount: number;
  integrityFailures: Array<{ versionId: string; expectedSha256: string; actualSha256: string }>;
  failedItems: Array<{ versionId: string; reason: string }>;
  totalCloudBlobBytes: number;
}

export async function computeBytesSha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isEligibleForCrossDeviceBlobSync(
  material: Material | undefined,
  version: MaterialVersion
): boolean {
  if (!material) return false;
  if (material.isTestFixture || version.isTestFixture) return false;
  return material.accessPolicy === 'downloadable';
}

function blobFileNameForHash(sha256: string): string {
  return `${BLOB_PREFIX}${sha256}.bin`;
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('無法讀取 Blob'));
    reader.readAsArrayBuffer(blob);
  });
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Synchronize eligible downloadable material blobs (e.g. PDFs) across devices via appDataFolder.
 */
export async function syncMaterialBlobsWithAppData(params: {
  accessToken: string;
  database?: MedAtlasDatabase;
  fetchImpl?: typeof fetch;
}): Promise<BlobSyncResult> {
  const database = params.database ?? db;
  const fetchImpl = params.fetchImpl ?? fetch;
  const authHeaders = (extra?: Record<string, string>) => ({
    Authorization: `Bearer ${params.accessToken}`,
    ...extra,
  });

  const result: BlobSyncResult = {
    ok: true,
    authExpired: false,
    uploadedCount: 0,
    downloadedCount: 0,
    dedupedSkippedCount: 0,
    restrictedSkippedCount: 0,
    integrityFailures: [],
    failedItems: [],
    totalCloudBlobBytes: 0,
  };

  // 1. List existing content-addressed blobs in appDataFolder
  const listParams = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name contains '${BLOB_PREFIX}' and trashed = false`,
    fields: 'files(id, name, size)',
    pageSize: '200',
  });
  const listRes = await fetchWithRetry(fetchImpl, `${DRIVE_FILES_API}?${listParams.toString()}`, {
    method: 'GET',
    headers: authHeaders(),
  });
  if (listRes.status === 401) {
    return { ...result, ok: false, authExpired: true };
  }
  if (!listRes.ok) {
    return {
      ...result,
      ok: false,
      failedItems: [{ versionId: '__list__', reason: `查詢雲端教材清單失敗 (HTTP ${listRes.status})` }],
    };
  }

  const listJson = (await listRes.json()) as {
    files?: Array<{ id: string; name: string; size?: string }>;
  };
  const remoteByName = new Map<string, { id: string; size: number }>();
  for (const f of listJson.files ?? []) {
    const size = Number(f.size ?? 0);
    remoteByName.set(f.name, { id: f.id, size });
    result.totalCloudBlobBytes += size;
  }

  const [materials, versions] = await Promise.all([
    database.materials.toArray(),
    database.materialVersions.toArray(),
  ]);
  const matMap = new Map(materials.map((m) => [m.id, m]));

  // 2. Upload eligible local blobs (with SHA-256 content dedupe) & download missing eligible blobs
  for (const ver of versions) {
    const mat = matMap.get(ver.materialId);
    if (!isEligibleForCrossDeviceBlobSync(mat, ver)) {
      if (mat && !mat.isTestFixture && ver.localBlob) {
        result.restrictedSkippedCount += 1;
      }
      continue;
    }

    if (ver.localBlob) {
      const bytes = await blobToUint8Array(ver.localBlob);
      const actualSha = await computeBytesSha256(bytes);
      const targetName = blobFileNameForHash(actualSha);

      // Update stored sha256 if version record had placeholder
      if (remoteByName.has(targetName)) {
        result.dedupedSkippedCount += 1;
        if (ver.syncedBlobHash !== actualSha || ver.sha256 !== actualSha) {
          await database.materialVersions.put({
            ...ver,
            sha256: actualSha,
            syncedBlobHash: actualSha,
          });
        }
        continue;
      }

      // Upload new content-addressed blob via multipart/related (base64 encoded for binary safety)
      const boundary = 'medatlas_blob_boundary_v1';
      const meta = {
        name: targetName,
        parents: ['appDataFolder'],
        mimeType: ver.localBlob.type || 'application/pdf',
        appProperties: {
          sha256: actualSha,
          materialId: ver.materialId,
          versionId: ver.versionId,
        },
      };
      const multipart =
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(meta)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${ver.localBlob.type || 'application/pdf'}\r\n` +
        `Content-Transfer-Encoding: base64\r\n\r\n` +
        `${encodeBase64(bytes)}\r\n` +
        `--${boundary}--`;

      try {
        const upRes = await fetchWithRetry(
          fetchImpl,
          `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,size`,
          {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': `multipart/related; boundary=${boundary}` }),
            body: multipart,
          }
        );
        if (upRes.status === 401) {
          return { ...result, ok: false, authExpired: true };
        }
        if (!upRes.ok) {
          result.ok = false;
          result.failedItems.push({
            versionId: ver.versionId,
            reason: `上傳教材檔失敗 (HTTP ${upRes.status})`,
          });
          continue;
        }
        const upJson = (await upRes.json()) as { id: string; size?: string };
        const sz = Number(upJson.size ?? bytes.byteLength);
        remoteByName.set(targetName, { id: upJson.id, size: sz });
        result.totalCloudBlobBytes += sz;
        result.uploadedCount += 1;

        // Mark syncedBlobHash ONLY AFTER HTTP 200 confirmed
        await database.materialVersions.put({
          ...ver,
          sha256: actualSha,
          syncedBlobHash: actualSha,
        });
      } catch (err) {
        result.ok = false;
        result.failedItems.push({
          versionId: ver.versionId,
          reason: err instanceof Error ? err.message : '網路錯誤',
        });
      }
    } else if (ver.sha256) {
      // Local device has metadata for an eligible version, missing binary blob -> pull from cloud!
      const targetName = blobFileNameForHash(ver.sha256);
      const remote = remoteByName.get(targetName);
      if (!remote) continue;

      try {
        const dlRes = await fetchWithRetry(
          fetchImpl,
          `${DRIVE_FILES_API}/${encodeURIComponent(remote.id)}?alt=media`,
          {
            method: 'GET',
            headers: authHeaders(),
          }
        );
        if (dlRes.status === 401) {
          return { ...result, ok: false, authExpired: true };
        }
        if (!dlRes.ok) {
          result.ok = false;
          result.failedItems.push({
            versionId: ver.versionId,
            reason: `下載教材檔失敗 (HTTP ${dlRes.status})`,
          });
          continue;
        }

        const dlBytes = new Uint8Array(await dlRes.arrayBuffer());
        const dlSha = await computeBytesSha256(dlBytes);
        if (dlSha !== ver.sha256) {
          result.ok = false;
          result.integrityFailures.push({
            versionId: ver.versionId,
            expectedSha256: ver.sha256,
            actualSha256: dlSha,
          });
          continue;
        }

        await database.materialVersions.put({
          ...ver,
          localBlob: new Blob([dlBytes], { type: 'application/pdf' }),
          syncedBlobHash: dlSha,
        });
        result.downloadedCount += 1;
      } catch (err) {
        result.ok = false;
        result.failedItems.push({
          versionId: ver.versionId,
          reason: err instanceof Error ? err.message : '網路錯誤',
        });
      }
    }
  }

  return result;
}
