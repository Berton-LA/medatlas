/**
 * MedAtlas Unified Global Google Auth Manager
 *
 * Lives OUTSIDE React component lifecycles so switching tabs (Home / Courses / Reader / 3D Labs / Sync)
 * NEVER discards a valid in-memory Access Token!
 *
 * Strict Security & Separation Invariants:
 * 1. Two completely isolated OAuth Token Clients (`include_granted_scopes: false`):
 *    - 'appdata'            -> https://www.googleapis.com/auth/drive.appdata (Private Study Sync)
 *    - 'materials_readonly' -> https://www.googleapis.com/auth/drive.readonly (Read-Only Material Library)
 * 2. Access Tokens live IN MEMORY ONLY — NEVER written to localStorage, IndexedDB, logs, GitHub, or bundles.
 * 3. NO Client Secret and NO Refresh Token stored in frontend!
 * 4. Smart prompt strategy:
 *    - Normal token refresh for a previously authorized channel uses `prompt: ''` (no forced repeat consent!).
 *    - Uses `prompt: 'consent'` ONLY on first-time auth, explicit user consent reset, scope upgrade, or
 *      when silent `prompt: ''` reports consent_required / revoked.
 * 5. Normal Sign-Out clears ONLY local in-memory token without revoking Google's grant;
 *    Explicit "撤銷授權" calls `google.accounts.oauth2.revoke()` and transitions to 'revoked_by_user'.
 */

import {
  ALLOWED_DRIVE_SCOPE,
  validateGrantedOAuthScope,
} from './googleDriveSync';
import {
  DRIVE_MATERIAL_SCOPE_READONLY,
  validateMaterialReadGrantedScope,
} from './driveMaterialLibrary';

export type GoogleAuthChannel = 'appdata' | 'materials_readonly';

export type GoogleAuthLifecycleState =
  | 'not_authorized'       // 尚未授權
  | 'token_valid'          // 已取得有效 Access Token
  | 'needs_token_refresh'  // 曾經授權但需要重新取得 Token（例如過期、重整頁面、401）
  | 'revoked_by_user'      // 使用者撤銷授權
  | 'insufficient_scope'   // 權限不足
  | 'network_offline';     // 網路離線

export const AUTH_STATE_LABELS: Record<GoogleAuthLifecycleState, string> = {
  not_authorized: '尚未授權',
  token_valid: '已取得有效 Access Token',
  needs_token_refresh: '本機可用，點選雲端功能時再連線',
  revoked_by_user: '使用者已撤銷授權',
  insufficient_scope: '授權權限不足',
  network_offline: '網路離線',
};

export interface AuthChannelSnapshot {
  channel: GoogleAuthChannel;
  requiredScope: string;
  state: GoogleAuthLifecycleState;
  hasValidToken: boolean;
  everAuthorized: boolean;
  expiresAtMs: number | null;
  grantedScope: string;
  lastPromptUsed: '' | 'consent' | null;
  lastError: string | null;
  inFlight: boolean;
}

export interface GoogleAuthManagerSnapshot {
  isOnline: boolean;
  appdata: AuthChannelSnapshot;
  materials_readonly: AuthChannelSnapshot;
}

interface InternalChannelRecord {
  requiredScope: string;
  accessToken: string | null;
  expiresAtMs: number | null;
  grantedScope: string;
  everAuthorized: boolean;
  revoked: boolean;
  insufficientScope: boolean;
  lastPromptUsed: '' | 'consent' | null;
  lastError: string | null;
  lastAttemptAtMs: number;
  pendingPromise: Promise<string> | null;
}

// Non-secret UI state flag ONLY (NEVER stores access tokens or refresh tokens!)
const EVER_AUTH_FLAG_PREFIX = 'medatlas_oauth_ever_authorized_flag_';
const TOKEN_EXPIRY_SAFETY_MARGIN_MS = 60_000; // Refresh 60s before expiry
const MIN_RETRY_COOLDOWN_MS = 1200; // Prevent popup storm / infinite loops

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GisOAuth2Namespace {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    include_granted_scopes?: boolean;
    callback: (resp: GisTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => {
    requestAccessToken: (overrideConfig?: { prompt?: '' | 'consent' | 'select_account' }) => void;
  };
  revoke?: (token: string, done?: () => void) => void;
}

export type GisProviderGetter = () => GisOAuth2Namespace | null;

function defaultGisGetter(): GisOAuth2Namespace | null {
  if (typeof window === 'undefined') return null;
  const g = (window as unknown as { google?: { accounts?: { oauth2?: GisOAuth2Namespace } } }).google;
  return g?.accounts?.oauth2 ?? null;
}

function readEverAuthorizedFlag(channel: GoogleAuthChannel): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${EVER_AUTH_FLAG_PREFIX}${channel}`) === '1';
  } catch {
    return false;
  }
}

function writeEverAuthorizedFlag(channel: GoogleAuthChannel, value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) {
      window.localStorage.setItem(`${EVER_AUTH_FLAG_PREFIX}${channel}`, '1');
    } else {
      window.localStorage.removeItem(`${EVER_AUTH_FLAG_PREFIX}${channel}`);
    }
  } catch {
    // ignore storage limits
  }
}

export class GoogleAuthManager {
  private channels: Record<GoogleAuthChannel, InternalChannelRecord>;
  private listeners = new Set<(snap: GoogleAuthManagerSnapshot) => void>();
  private isOnline: boolean;
  private getGis: GisProviderGetter;
  private nowFn: () => number;

  constructor(options?: { gisGetter?: GisProviderGetter; nowFn?: () => number; initialOnline?: boolean }) {
    this.getGis = options?.gisGetter ?? defaultGisGetter;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.isOnline =
      options?.initialOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);

    this.channels = {
      appdata: this.createInitialRecord(ALLOWED_DRIVE_SCOPE, readEverAuthorizedFlag('appdata')),
      materials_readonly: this.createInitialRecord(
        DRIVE_MATERIAL_SCOPE_READONLY,
        readEverAuthorizedFlag('materials_readonly')
      ),
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.setOnlineStatus(true));
      window.addEventListener('offline', () => this.setOnlineStatus(false));
    }
  }

  private createInitialRecord(requiredScope: string, everAuthorized: boolean): InternalChannelRecord {
    return {
      requiredScope,
      accessToken: null,
      expiresAtMs: null,
      grantedScope: '',
      everAuthorized,
      revoked: false,
      insufficientScope: false,
      lastPromptUsed: null,
      lastError: null,
      lastAttemptAtMs: 0,
      pendingPromise: null,
    };
  }

  public subscribe(listener: (snap: GoogleAuthManagerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const l of this.listeners) l(snap);
  }

  public setOnlineStatus(online: boolean): void {
    if (this.isOnline === online) return;
    this.isOnline = online;
    this.emit();
  }

  private isRecordTokenValid(rec: InternalChannelRecord): boolean {
    if (!rec.accessToken || !rec.expiresAtMs) return false;
    return this.nowFn() < rec.expiresAtMs - TOKEN_EXPIRY_SAFETY_MARGIN_MS;
  }

  private computeChannelState(rec: InternalChannelRecord): GoogleAuthLifecycleState {
    if (!this.isOnline) return 'network_offline';
    if (rec.revoked) return 'revoked_by_user';
    if (rec.insufficientScope) return 'insufficient_scope';
    if (this.isRecordTokenValid(rec)) return 'token_valid';
    if (rec.everAuthorized) return 'needs_token_refresh';
    return 'not_authorized';
  }

  private toChannelSnapshot(channel: GoogleAuthChannel): AuthChannelSnapshot {
    const rec = this.channels[channel];
    const valid = this.isRecordTokenValid(rec);
    return {
      channel,
      requiredScope: rec.requiredScope,
      state: this.computeChannelState(rec),
      hasValidToken: valid,
      everAuthorized: rec.everAuthorized,
      expiresAtMs: valid ? rec.expiresAtMs : null,
      grantedScope: rec.grantedScope,
      lastPromptUsed: rec.lastPromptUsed,
      lastError: rec.lastError,
      inFlight: Boolean(rec.pendingPromise),
    };
  }

  public getSnapshot(): GoogleAuthManagerSnapshot {
    return {
      isOnline: this.isOnline,
      appdata: this.toChannelSnapshot('appdata'),
      materials_readonly: this.toChannelSnapshot('materials_readonly'),
    };
  }

  /**
   * Returns current valid in-memory Access Token or null if expired/missing.
   * Automatically clears expired tokens so stale credentials are never reused.
   */
  public getValidToken(channel: GoogleAuthChannel): string | null {
    const rec = this.channels[channel];
    if (this.isRecordTokenValid(rec)) {
      return rec.accessToken;
    }
    if (rec.accessToken) {
      rec.accessToken = null;
      rec.expiresAtMs = null;
      this.emit();
    }
    return null;
  }

  /**
   * Called on HTTP 401: clears expired in-memory token, preserves all local unsynced data,
   * and transitions cleanly to 'needs_token_refresh' (NEVER reports success).
   */
  public markTokenExpired(channel: GoogleAuthChannel, reason?: string): void {
    const rec = this.channels[channel];
    rec.accessToken = null;
    rec.expiresAtMs = null;
    rec.lastError = reason ?? 'Access Token 已過期（HTTP 401），已保留所有本機未同步資料，請重新取得權杖。';
    this.emit();
  }

  /**
   * Determine optimal GIS prompt:
   * - Use `prompt: ''` for returning authorized users (avoids repeated consent screen!)
   * - Use `prompt: 'consent'` ONLY on first-time auth, revoked state, insufficient scope, or explicit forceConsent
   */
  public resolvePromptMode(channel: GoogleAuthChannel, forceConsent = false): '' | 'consent' {
    const rec = this.channels[channel];
    if (forceConsent || !rec.everAuthorized || rec.revoked || rec.insufficientScope) {
      return 'consent';
    }
    return '';
  }

  /**
   * Acquire or reuse a valid in-memory Access Token for the specified isolated channel.
   * Deduplicates concurrent requests and enforces anti-popup-storm cooldown.
   */
  public async acquireAccessToken(params: {
    channel: GoogleAuthChannel;
    clientId: string;
    forceConsent?: boolean;
    forceRefresh?: boolean;
  }): Promise<string> {
    const { channel, clientId, forceConsent = false, forceRefresh = false } = params;
    const rec = this.channels[channel];

    if (!this.isOnline) {
      rec.lastError = '目前處於離線狀態，無法連線 Google 驗證。';
      this.emit();
      throw new Error(rec.lastError);
    }

    if (!forceConsent && !forceRefresh) {
      const existing = this.getValidToken(channel);
      if (existing) return existing;
    }

    if (rec.pendingPromise) {
      return rec.pendingPromise;
    }

    const now = this.nowFn();
    if (now - rec.lastAttemptAtMs < MIN_RETRY_COOLDOWN_MS && rec.lastError) {
      throw new Error('請稍候 1 秒後再重試授權，以避免反覆彈出視窗。');
    }
    rec.lastAttemptAtMs = now;

    if (!clientId.trim()) {
      rec.lastError = '尚未設定 VITE_GOOGLE_CLIENT_ID。';
      this.emit();
      throw new Error(rec.lastError);
    }

    const gis = this.getGis();
    if (!gis) {
      rec.lastError = 'Google Identity Services 尚未載入（請確認網路連線後重試）。';
      this.emit();
      throw new Error(rec.lastError);
    }

    const promptMode = this.resolvePromptMode(channel, forceConsent);
    rec.lastPromptUsed = promptMode;
    rec.lastError = null;

    const promise = new Promise<string>((resolve, reject) => {
      try {
        const tokenClient = gis.initTokenClient({
          client_id: clientId.trim(),
          scope: rec.requiredScope,
          include_granted_scopes: false, // STRICTLY isolates drive.appdata and drive.readonly!
          callback: (resp) => {
            if (resp.error || !resp.access_token) {
              const errCode = resp.error ?? 'unknown_error';
              if (errCode === 'access_denied' || errCode === 'consent_required') {
                if (rec.everAuthorized && promptMode === '') {
                  rec.revoked = errCode === 'access_denied';
                  rec.lastError =
                    errCode === 'access_denied'
                      ? 'Google 授權可能已被撤銷，請點擊「重新同意權限」再次授權。'
                      : 'Google 要求重新確認同意畫面，請點擊「重新同意權限」。';
                } else {
                  rec.lastError = `授權未完成（${errCode}）。`;
                }
              } else {
                rec.lastError = `取得 Access Token 失敗（${errCode}）${resp.error_description ? `：${resp.error_description}` : ''}`;
              }
              this.emit();
              reject(new Error(rec.lastError));
              return;
            }

            // Strictly validate ACTUAL returned scope per channel!
            const scopeValid =
              channel === 'appdata'
                ? validateGrantedOAuthScope(resp.scope)
                : validateMaterialReadGrantedScope(resp.scope, rec.requiredScope);

            if (!scopeValid.valid) {
              rec.accessToken = null;
              rec.expiresAtMs = null;
              rec.insufficientScope = true;
              rec.lastError = scopeValid.reason ?? 'Google 回傳權限範圍不符安全規定。';
              gis.revoke?.(resp.access_token);
              this.emit();
              reject(new Error(rec.lastError));
              return;
            }

            const expiresSec = typeof resp.expires_in === 'number' && resp.expires_in > 0 ? resp.expires_in : 3500;
            rec.accessToken = resp.access_token;
            rec.expiresAtMs = this.nowFn() + expiresSec * 1000;
            rec.grantedScope = scopeValid.grantedScopes.join(' ');
            rec.everAuthorized = true;
            rec.revoked = false;
            rec.insufficientScope = false;
            rec.lastError = null;
            writeEverAuthorizedFlag(channel, true);
            this.emit();
            resolve(resp.access_token);
          },
          error_callback: (err) => {
            const msg =
              err.type === 'popup_closed'
                ? '您已關閉 Google 授權視窗（未影響本機資料）。'
                : err.type === 'popup_failed_to_open'
                  ? '瀏覽器阻擋了彈出視窗，請允許本網站開啟彈出視窗後重試。'
                  : `Google 授權視窗錯誤：${err.message ?? err.type ?? 'unknown'}`;
            rec.lastError = msg;
            this.emit();
            reject(new Error(msg));
          },
        });

        tokenClient.requestAccessToken({ prompt: promptMode });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        rec.lastError = msg;
        this.emit();
        reject(new Error(msg));
      }
    }).finally(() => {
      rec.pendingPromise = null;
      this.emit();
    });

    rec.pendingPromise = promise;
    this.emit();
    return promise;
  }

  /**
   * Normal Sign-Out: clears ONLY the local in-memory Access Token for this channel.
   * Does NOT revoke the user's Google grant, so next sign-in uses `prompt: ''` smoothly!
   */
  public signOutLocalSession(channel: GoogleAuthChannel): void {
    const rec = this.channels[channel];
    rec.accessToken = null;
    rec.expiresAtMs = null;
    rec.lastError = null;
    this.emit();
  }

  /**
   * Explicit Revoke Grant ("撤銷授權"): revokes the Google OAuth token via GIS revoke()
   * and clears the everAuthorized flag so future sign-in explicitly requests fresh consent.
   */
  public async revokeGoogleGrant(channel: GoogleAuthChannel): Promise<void> {
    if(channel==='materials_readonly' && typeof window!=='undefined'){
      try{
        localStorage.removeItem('medatlas_drive_account_key_local_v1')
        localStorage.removeItem('medatlas_windows_catalog_optin_v2')
        localStorage.removeItem('ma.prepare.direct')
        window.dispatchEvent(new Event('ma-shelf'))
      }catch{/* in-memory revocation still proceeds */}
    }
    const rec = this.channels[channel];
    const tokenToRevoke = rec.accessToken;
    rec.accessToken = null;
    rec.expiresAtMs = null;
    rec.grantedScope = '';
    rec.everAuthorized = false;
    rec.revoked = true;
    rec.insufficientScope = false;
    rec.lastError = null;
    writeEverAuthorizedFlag(channel, false);

    const gis = this.getGis();
    if (tokenToRevoke && gis?.revoke) {
      await new Promise<void>((resolve) => {
        try {
          gis.revoke!(tokenToRevoke, () => resolve());
        } catch {
          resolve();
        }
      });
    }
    this.emit();
  }
}

/** Singleton global manager shared across the entire MedAtlas SPA (survives all tab/view switches!) */
export const googleAuthManager = new GoogleAuthManager();
