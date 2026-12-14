import { describe, expect, it } from 'vitest';
import { GoogleAuthManager } from '../engines/googleAuthManager';
import { ALLOWED_DRIVE_SCOPE } from '../engines/googleDriveSync';
import { DRIVE_MATERIAL_SCOPE_READONLY } from '../engines/driveMaterialLibrary';

describe('GoogleAuthManager — Long-Lived UX, 6-State Lifecycle, Prompt Reuse & Security', () => {
  function createMockGis(behavior: {
    scopeOverride?: string;
    expiresIn?: number;
    error?: string;
  } = {}) {
    const promptsReceived: Array<'' | 'consent' | 'select_account' | undefined> = [];
    const includeGrantedScopesValues: Array<boolean | undefined> = [];
    const revokedTokens: string[] = [];
    let callCount = 0;

    const gis = {
      initTokenClient: (cfg: {
        client_id: string;
        scope: string;
        include_granted_scopes?: boolean;
        callback: (resp: { access_token?: string; expires_in?: number; scope?: string; error?: string }) => void;
      }) => {
        includeGrantedScopesValues.push(cfg.include_granted_scopes);
        return {
          requestAccessToken: (opts?: { prompt?: '' | 'consent' | 'select_account' }) => {
            promptsReceived.push(opts?.prompt);
            callCount += 1;
            if (behavior.error) {
              cfg.callback({ error: behavior.error });
              return;
            }
            cfg.callback({
              access_token: `tok_${callCount}`,
              expires_in: behavior.expiresIn ?? 3600,
              scope: behavior.scopeOverride ?? cfg.scope,
            });
          },
        };
      },
      revoke: (token: string, done?: () => void) => {
        revokedTokens.push(token);
        done?.();
      },
    };

    return { gis, promptsReceived, includeGrantedScopesValues, revokedTokens };
  }

  it('uses prompt:"consent" on first login, preserves token across tab switches, and uses prompt:"" after expiry or normal sign-out', async () => {
    let fakeNow = 1_700_000_000_000;
    const { gis, promptsReceived, includeGrantedScopesValues, revokedTokens } = createMockGis({ expiresIn: 3600 });
    const mgr = new GoogleAuthManager({ gisGetter: () => gis, nowFn: () => fakeNow, initialOnline: true });

    // 1. Initial state: not_authorized
    expect(mgr.getSnapshot().appdata.state).toBe('not_authorized');

    // 2. First login uses prompt: 'consent' & include_granted_scopes: false
    const t1 = await mgr.acquireAccessToken({ channel: 'appdata', clientId: 'test-client-id' });
    expect(t1).toBe('tok_1');
    expect(promptsReceived[0]).toBe('consent');
    expect(includeGrantedScopesValues[0]).toBe(false);
    expect(mgr.getSnapshot().appdata.state).toBe('token_valid');

    // 3. Re-entering Sync page / switching tabs reuses valid token without opening popup!
    const tSame = await mgr.acquireAccessToken({ channel: 'appdata', clientId: 'test-client-id' });
    expect(tSame).toBe('tok_1');
    expect(promptsReceived.length).toBe(1);

    // 4. Token expires -> transitions cleanly to needs_token_refresh, next acquire uses prompt: '' (NO repeat consent!)
    fakeNow += 3600 * 1000;
    expect(mgr.getValidToken('appdata')).toBeNull();
    expect(mgr.getSnapshot().appdata.state).toBe('needs_token_refresh');

    const t2 = await mgr.acquireAccessToken({ channel: 'appdata', clientId: 'test-client-id' });
    expect(t2).toBe('tok_2');
    expect(promptsReceived[1]).toBe(''); // Silent/minimal refresh without forcing consent!

    // 5. Normal Sign-Out clears ONLY local memory token and NEVER calls Google revoke()!
    mgr.signOutLocalSession('appdata');
    expect(revokedTokens.length).toBe(0);
    expect(mgr.getValidToken('appdata')).toBeNull();
    expect(mgr.getSnapshot().appdata.state).toBe('needs_token_refresh');

    const t3 = await mgr.acquireAccessToken({ channel: 'appdata', clientId: 'test-client-id' });
    expect(t3).toBe('tok_3');
    expect(promptsReceived[2]).toBe('');
  });

  it('handles explicit Revoke Grant, HTTP 401 expiry, offline/online transitions, insufficient scope, and strict channel isolation', async () => {
    const mockOk = createMockGis();
    const mgr = new GoogleAuthManager({ gisGetter: () => mockOk.gis, initialOnline: true });

    // Authorize BOTH channels independently
    await mgr.acquireAccessToken({ channel: 'appdata', clientId: 'cid' });
    await mgr.acquireAccessToken({ channel: 'materials_readonly', clientId: 'cid' });
    expect(mgr.getSnapshot().appdata.grantedScope).toBe(ALLOWED_DRIVE_SCOPE);
    expect(mgr.getSnapshot().materials_readonly.grantedScope).toBe(DRIVE_MATERIAL_SCOPE_READONLY);

    // Offline -> Online transitions
    mgr.setOnlineStatus(false);
    expect(mgr.getSnapshot().appdata.state).toBe('network_offline');
    expect(mgr.getSnapshot().materials_readonly.state).toBe('network_offline');
    mgr.setOnlineStatus(true);
    expect(mgr.getSnapshot().appdata.state).toBe('token_valid');

    // HTTP 401 marks ONLY that channel expired without touching the other channel!
    mgr.markTokenExpired('appdata', 'HTTP 401 expired');
    expect(mgr.getSnapshot().appdata.state).toBe('needs_token_refresh');
    expect(mgr.getSnapshot().materials_readonly.state).toBe('token_valid');

    // Explicit Revoke Grant calls GIS revoke() and resets channel to revoked_by_user -> next auth uses prompt:'consent'
    await mgr.revokeGoogleGrant('materials_readonly');
    expect(mockOk.revokedTokens.length).toBe(1);
    expect(mgr.getSnapshot().materials_readonly.state).toBe('revoked_by_user');
    expect(mgr.resolvePromptMode('materials_readonly')).toBe('consent');

    // Insufficient scope rejected and immediately revoked
    const badScopeMock = createMockGis({ scopeOverride: 'https://www.googleapis.com/auth/drive' });
    const mgrBad = new GoogleAuthManager({ gisGetter: () => badScopeMock.gis, initialOnline: true });
    await expect(mgrBad.acquireAccessToken({ channel: 'appdata', clientId: 'cid' })).rejects.toThrow();
    expect(mgrBad.getSnapshot().appdata.state).toBe('insufficient_scope');
    expect(badScopeMock.revokedTokens.length).toBe(1);
  });
});
