import { googleAuthManager as auth } from './googleAuthManager';
import { ensureGisLoaded, getConfiguredGoogleClientId } from './googleDriveSync';
import { fetchDriveAccountIdentity } from './driveMaterialLibrary';

const channel = 'materials_readonly';
const key = 'medatlas_drive_account_key_local_v1';
let pending: Promise<string> | undefined;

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
  await ensureGisLoaded();
  const token = await auth.acquireAccessToken({ channel, clientId, forceConsent: false });
  try {
    const {accountKey} = await fetchDriveAccountIdentity({accessToken:token});
    if (auth.getValidToken(channel) !== token) throw Error('工作階段已變更，請重試');
    if (!accountKey || accountKey === 'default_account') throw Error('無法核對 Drive 帳號，請稍後重試');
    if (localStorage.getItem(key) !== expected ||
        (expected && expected !== 'default_account' && expected !== accountKey)) {
      throw Error('帳號和原教材庫不符，已停止。請改選原帳號或到同步頁明確切換。');
    }
    localStorage.setItem(key, accountKey);
    return token;
  } catch (err) {
    if (auth.getValidToken(channel) === token) auth.markTokenExpired(channel, '教材帳號核對未完成');
    throw err;
  }
}

export async function materialAction(report: (message: string) => void) {
  try {
    if (navigator.onLine === false || !auth.getSnapshot().isOnline) throw Error('離線中，已下載教材仍可使用');
    if (!pending) {
      const active = auth.getValidToken(channel);
      if (active) return active;
      pending = openSession().finally(() => { pending = undefined; });
    }
    return await pending;
  } catch (err) {
    report(err instanceof Error ? err.message : 'Google 連線未完成，請重試原操作');
    return null;
  }
}
