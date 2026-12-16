/**
 * Stage 12.5 — MedAtlas Web <-> Windows Sync Helper Loopback Client (127.0.0.1:11436)
 *
 * - Uses WebCrypto ECDSA P-256 non-extractable device keypair stored in IndexedDB.
 * - Never writes Google tokens or Windows pairing secrets to localStorage.
 * - Gracefully degrades when on iPad, offline, or when Local Network Access is denied.
 */

import {onPhone,remoteOnly} from './platform'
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
  requiresLocalConfirmation?: boolean;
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
    throw new Error('無法保留裝置識別碼，請確認瀏覽器允許網站儲存。');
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
  try {
    // Create a candidate outside the transaction. Read and conditionally insert in one
    // read/write transaction so concurrent tabs select the same persisted key.
    const candidate = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' },
      false, ['sign', 'verify']);
    return await new Promise<CryptoKeyPair>((resolve, reject) => {
      const tx = idb.transaction(KEY_STORE, 'readwrite');
      const store = tx.objectStore(KEY_STORE);
      const req = store.get('device_ecdsa');
      let selected: CryptoKeyPair;
      req.onsuccess = () => {
        if (req.result === undefined) {
          selected = candidate;
          store.add(selected, 'device_ecdsa');
        } else if (req.result?.privateKey && req.result?.publicKey && !req.result.privateKey.extractable) {
          selected = req.result;
        } else {
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(selected);
      tx.onabort = () => reject(new Error('瀏覽器無法保存配對金鑰，已停止配對。'));
    });
  } finally {
    idb.close();
  }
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
  if(onPhone())return {reachable:false,reason:remoteOnly}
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
  baseUrl: string = WINDOWS_SYNC_BASE_URL,
  onFingerprint?: (value: string) => void
): Promise<{ paired: boolean; deviceId?: string; fingerprint?: string; error?: string }> {
  try {
    if(onPhone())return {paired:false,error:remoteOnly}
    if (baseUrl !== WINDOWS_SYNC_BASE_URL || !/^\d{6}$/.test(pairingCode.trim())) {
      return { paired: false, error: '請輸入此電腦助手顯示的六位數配對碼。' };
    }
    const kp = await getOrCreateDeviceKeyPair();
    const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
    const deviceId = getOrCreateLocalDeviceId();
    const fp = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', spki)).slice(0, 8))
      .map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    onFingerprint?.(fp);
    const res = await fetch(`${baseUrl}/pair`, {
      redirect: 'error', signal: AbortSignal.timeout(75000),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        pairingCode: pairingCode.trim(),
        deviceId,
        publicKeySpkiBase64: toBase64(spki),
      }),
    });
    const data = (await res.json()) as { paired?: boolean; deviceId?: string; fingerprint?: string; error?: string };
    if (!res.ok || !data.paired || data.deviceId !== deviceId || data.fingerprint !== fp) {
      return { paired: false, error: data.error || `配對失敗 (HTTP ${res.status})` };
    }
    return { paired: true, deviceId, fingerprint: data.fingerprint };
  } catch (err) {
    return { paired: false, error: err instanceof Error ? err.message : '配對連線失敗' };
  }
}

export async function signedFetch(
  method: 'GET' | 'POST',
  pathAndQuery: string,
  body?: unknown,
  baseUrl: string = WINDOWS_SYNC_BASE_URL
): Promise<Response> {
  if(onPhone())throw Error(remoteOnly)
  const kp = await getOrCreateDeviceKeyPair();
  const deviceId = getOrCreateLocalDeviceId();
  const ts = Date.now().toString();
  const nonce = crypto.randomUUID();
  if (baseUrl !== WINDOWS_SYNC_BASE_URL) throw new Error('僅允許這台電腦的同步助手。');
  const bodyText = body === undefined ? '' : JSON.stringify(body);
  const payload = new TextEncoder().encode(`${method}\n${pathAndQuery}\n${bodyText}\n${ts}\n${nonce}`);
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
    body: bodyText || undefined, redirect: 'error', signal: AbortSignal.timeout(pathAndQuery === '/configure' ? 120000 : 15000),
  });
}

export async function pullAndAckWindowsDeltas(params: {
  scopeKey: string;
  generation: number;
  afterSeq: number;
  onApplyBatch: (events: WindowsDeltaEvent[]) => Promise<void>;
  baseUrl?: string;
}, request: typeof signedFetch = signedFetch): Promise<{ appliedCount: number; nextSeq: number }> {
  if (!params.scopeKey.trim() || !Number.isSafeInteger(params.generation) || params.generation < 1 ||
      !Number.isSafeInteger(params.afterSeq) || params.afterSeq < 0) throw new Error('同步範圍或游標無效');
  let cursor = params.afterSeq;
  let totalApplied = 0;

  while (true) {
    const q = `/delta?scope=${encodeURIComponent(params.scopeKey)}&generation=${params.generation}&after=${cursor}`;
    const res = await request('GET', q, undefined, params.baseUrl);
    if (!res.ok) throw new Error(`取得教材變更失敗 (HTTP ${res.status})`);
    const page = (await res.json()) as WindowsDeltaPage;
    if (page?.schemaVersion !== 1 || page.scope !== params.scopeKey || page.generation !== params.generation ||
        page.cursor !== String(cursor) || typeof page.hasMore !== 'boolean' ||
        !Array.isArray(page.events) || page.events.length > 100 || (!page.events.length && page.hasMore))
      throw new Error('助手回傳的格式、範圍或版本不符');
    let maxSeq = cursor;
    for (const ev of page.events) {
      if (ev?.schemaVersion !== 1 || ev.scope !== page.scope || ev.generation !== page.generation ||
          !Number.isSafeInteger(ev.sequence) || ev.sequence <= maxSeq || ev.cursor !== String(ev.sequence) ||
          typeof ev.batchId !== 'string' || !ev.batchId.trim() ||
          !['upsert', 'disable', 'revoke_scope'].includes(ev.op) ||
          (ev.op !== 'revoke_scope' && (typeof ev.materialId !== 'string' || !ev.materialId.trim())))
        throw new Error('教材事件不符，已停止套用');
      maxSeq = ev.sequence;
    }
    if (page.nextCursor !== String(maxSeq)) throw new Error('教材游標不符');
    if (page.events.length === 0) break;

    // The receiver must persist each batch idempotently before resolving.
    const count = page.events.length;
    await params.onApplyBatch(page.events);
    const ack = await request('POST', '/ack', {
      scope: params.scopeKey, generation: params.generation, ackedSeq: maxSeq,
    }, params.baseUrl);
    if (!ack.ok) throw new Error(`助手未確認收件 (HTTP ${ack.status})`);
    const receipt = await ack.json();
    if (receipt?.acked !== true || receipt.ackedSeq !== maxSeq ||
        receipt.scope !== params.scopeKey || receipt.generation !== params.generation)
      throw new Error('助手收件回條不符');
    cursor = maxSeq;
    totalApplied += count;
    if (!page.hasMore) break;
  }

  return { appliedCount: totalApplied, nextSeq: cursor };
}

export async function verifyWindowsPairing(): Promise<boolean> {
  const response = await signedFetch('GET', '/status');
  if (response.status === 401) return false;
  if (!response.ok) throw new Error('助手暫時無法核對配對狀態。');
  const status = await response.json();
  return status?.bindAddress === '127.0.0.1' && status.port === 11436 && typeof status.helperVersion === 'string';
}
