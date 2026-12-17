import { googleAuthManager as auth } from './googleAuthManager';
import { ensureGisLoaded, getConfiguredGoogleClientId } from './googleDriveSync';
import { fetchDriveAccountIdentity } from './driveMaterialLibrary';

const channel = 'materials_readonly';
const key = 'medatlas_drive_account_key_local_v1';
let pending: Promise<string> | undefined;
let checked: { fingerprint: string; account: string } | undefined;

async function fingerprintOf(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes)).join('.');
}

export function invalidateMaterialSessionCache() {
  checked = undefined;
}

export function getExpectedMaterialAccountKey(): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function isMaterialAccountStillMatching(accountAtStart: string | null): boolean {
  if (!accountAtStart || accountAtStart === 'default_account') return true;
  const current = getExpectedMaterialAccountKey();
  return current === accountAtStart;
}

// Call only from an explicit remote action, after checking the local cache.
// Coalesce the identity check too, so another button cannot use an unchecked account.
async function openSession() {
  const clientId = getConfiguredGoogleClientId().trim();
  if (!clientId) throw Error('請先在同步頁設定 Google Client ID');
  const snap = auth.getSnapshot();
  if (!snap.isOnline || navigator.onLine === false) throw Error('離線中，已下載教材仍可使用');
  if (!snap[channel].everAuthorized || snap[channel].state === 'revoked_by_user') {
    throw Error('請先在同步頁連結唯讀教材庫。已下載的教材仍可使用。');
  }
  const expected = localStorage.getItem(key);
  let token = auth.getValidToken(channel);
  if (!token) {
    checked = undefined;
    await ensureGisLoaded();
    token = await auth.acquireAccessToken({ channel, clientId, forceConsent: false });
  }
  try {
    const fingerprint = await fingerprintOf(token);
    if (auth.getValidToken(channel) !== token) throw Error('工作階段已變更，請重試');
    if (localStorage.getItem(key) !== expected) throw Error('教材帳號已變更，請核對後重試');
    if (checked?.fingerprint === fingerprint) {
      if (checked.account !== expected) throw Error('教材帳號已變更，已停止使用先前的連線');
      return token;
    }
    const {accountKey} = await fetchDriveAccountIdentity({accessToken:token});
    if (auth.getValidToken(channel) !== token) throw Error('工作階段已變更，請重試');
    if (!accountKey || accountKey === 'default_account') throw Error('無法核對 Drive 帳號，請稍後重試');
    if (localStorage.getItem(key) !== expected ||
        (expected && expected !== 'default_account' && expected !== accountKey)) {
      throw Error('帳號和原教材庫不符，已停止。請改選原帳號或到同步頁明確切換。');
    }
    localStorage.setItem(key, accountKey);
    checked = { fingerprint, account: accountKey };
    return token;
  } catch (err) {
    checked = undefined;
    if (auth.getValidToken(channel) === token) auth.markTokenExpired(channel, '教材帳號核對未完成');
    throw err;
  }
}

export async function materialAction(report: (message: string) => void) {
  try {
    if (navigator.onLine === false || !auth.getSnapshot().isOnline) throw Error('離線中，已下載教材仍可使用');
    if (!pending) {
      pending = openSession().finally(() => { pending = undefined; });
    }
    return await pending;
  } catch (err) {
    report(err instanceof Error ? err.message : 'Google 連線未完成，請重試原操作');
    return null;
  }
}

// Only bind a previously unconfigured device after verified appData identity and chapter integrity.
export function bindFirstBookAccount(account:string,expected:string|null){
  if(!/^acct_[a-zA-Z0-9_-]+$/.test(account)||(expected!==null&&expected!=='default_account')||localStorage.getItem(key)!==expected)throw Error('請核對新裝置的教材帳號')
  localStorage.setItem(key,account)
}
