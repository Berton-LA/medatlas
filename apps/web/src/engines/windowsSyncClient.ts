/**
 * Stage 12.5 — MedAtlas Web <-> Windows Sync Helper Loopback Client (127.0.0.1:11436)
 *
 * - Uses WebCrypto ECDSA P-256 non-extractable device keypair stored in IndexedDB.
 * - Never writes Google tokens or Windows pairing secrets to localStorage.
 * - Gracefully degrades when on iPad, offline, or when Local Network Access is denied.
 */

export const WINDOWS_SYNC_BASE_URL = 'http://127.0.0.1:11436';
const KEY_DB_NAME = 'MedAtlasWindowsPairingKeysV1';
const KEY_STORE = 'keys';
const DEVICE_ID_KEY = 'medatlas_win_device_id_v1';

export interface WindowsHelperHealth {
  ok: boolean;
  helperVersion: string;
  port: number;
  isPaused: boolean;
  isSyncing: boolean;
}

export interface WindowsDeltaEvent {
  schemaVersion: number;
  scope: string;
  generation: number;
  batchId: string;
  sequence: number;
  cursor: string;
  op: 'upsert' | 'disable' | 'revoke_scope';
  materialId: string;
  targetDriveId: string;
  version: string;
  sha256: string;
  sourcePath: string;
  fileName: string;
  mimeType: string;
  primaryCourseId: string;
  courseIds: string[];
  courseLabel: string;
  isLab: boolean;
  canDownload: boolean;
  sizeBytes: number;
  createdAt: string;
}

export interface WindowsDeltaPage {
  schemaVersion: number;
  scope: string;
  generation: number;
  cursor: string;
  nextCursor: string;
  hasMore: boolean;
  events: WindowsDeltaEvent[];
}

export function getOrCreateLocalDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = `web_${crypto.randomUUID()}`;
    localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return `web_${Date.now()}`;
  }
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(KEY_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(KEY_STORE)) {
        req.result.createObjectStore(KEY_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateDeviceKeyPair(): Promise<CryptoKeyPair> {
  const idb = await openKeyDb();
  const existing = await new Promise<CryptoKeyPair | undefined>((resolve) => {
    const tx = idb.transaction(KEY_STORE, 'readonly');
    const req = tx.objectStore(KEY_STORE).get('device_ecdsa');
    req.onsuccess = () => resolve(req.result as CryptoKeyPair | undefined);
    req.onerror = () => resolve(undefined);
  });
  if (existing?.privateKey && existing?.publicKey) {
    idb.close();
    return existing;
  }

  // Non-extractable private key!
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  await new Promise<void>((resolve) => {
    const tx = idb.transaction(KEY_STORE, 'readwrite');
    tx.objectStore(KEY_STORE).put(kp, 'device_ecdsa');
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  idb.close();
  return kp;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export async function probeWindowsSyncHelper(
  baseUrl: string = WINDOWS_SYNC_BASE_URL,
  timeoutMs = 1500
): Promise<{ reachable: boolean; health?: WindowsHelperHealth; reason?: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return { reachable: false, reason: `HTTP ${res.status}` };
    const health = (await res.json()) as WindowsHelperHealth;
    return { reachable: Boolean(health.ok), health };
  } catch {
    return { reachable: false, reason: '本裝置無法查詢助手（可能未安裝、未啟動或位於不同裝置）' };
  } finally {
    clearTimeout(t);
  }
}

export async function pairWithWindowsHelper(
  pairingCode: string,
  baseUrl: string = WINDOWS_SYNC_BASE_URL
): Promise<{ paired: boolean; deviceId?: string; fingerprint?: string; error?: string }> {
  try {
    const kp = await getOrCreateDeviceKeyPair();
    const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
    const deviceId = getOrCreateLocalDeviceId();
    const res = await fetch(`${baseUrl}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        pairingCode: pairingCode.trim(),
        deviceId,
        publicKeySpkiBase64: toBase64(spki),
      }),
    });
    const data = (await res.json()) as { paired?: boolean; fingerprint?: string; error?: string };
    if (!res.ok || !data.paired) {
      return { paired: false, error: data.error || `配對失敗 (HTTP ${res.status})` };
    }
    return { paired: true, deviceId, fingerprint: data.fingerprint };
  } catch (err) {
    return { paired: false, error: err instanceof Error ? err.message : '配對連線失敗' };
  }
}

async function signedFetch(
  method: 'GET' | 'POST',
  pathAndQuery: string,
  body?: unknown,
  baseUrl: string = WINDOWS_SYNC_BASE_URL
): Promise<Response> {
  const kp = await getOrCreateDeviceKeyPair();
  const deviceId = getOrCreateLocalDeviceId();
  const ts = Date.now().toString();
  const nonce = crypto.randomUUID();
  const pathOnly = pathAndQuery.split('?')[0];
  const payload = new TextEncoder().encode(`${method}\n${pathOnly}\n${ts}\n${nonce}`);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, payload);

  return fetch(`${baseUrl}${pathAndQuery}`, {
    method,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-MedAtlas-Device-Id': deviceId,
      'X-MedAtlas-Timestamp': ts,
      'X-MedAtlas-Nonce': nonce,
      'X-MedAtlas-Signature': toBase64(sig),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export async function pullAndAckWindowsDeltas(params: {
  scopeKey: string;
  generation: number;
  afterSeq: number;
  onApplyBatch: (events: WindowsDeltaEvent[]) => Promise<void>;
  baseUrl?: string;
}): Promise<{ appliedCount: number; nextSeq: number }> {
  let cursor = params.afterSeq;
  let totalApplied = 0;

  while (true) {
    const q = `/delta?scope=${encodeURIComponent(params.scopeKey)}&generation=${params.generation}&after=${cursor}`;
    const res = await signedFetch('GET', q, undefined, params.baseUrl);
    if (!res.ok) break;
    const page = (await res.json()) as WindowsDeltaPage;
    if (page.events.length === 0) break;

    await params.onApplyBatch(page.events);
    const maxSeq = page.events[page.events.length - 1].sequence;
    await signedFetch('POST', '/ack', { scope: params.scopeKey, ackedSeq: maxSeq }, params.baseUrl);
    cursor = maxSeq;
    totalApplied += page.events.length;
    if (!page.hasMore) break;
  }

  return { appliedCount: totalApplied, nextSeq: cursor };
}
