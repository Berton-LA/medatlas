import { describe, it, vi, expect, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  token: null as string | null, key: 'acct_alpha' as string | null, online: true,
  obtain: vi.fn(), lookup: vi.fn(), expire: vi.fn(), report: vi.fn()
}));
vi.mock('../engines/googleAuthManager', () => ({googleAuthManager: {
  getSnapshot: () => ({isOnline:h.online, materials_readonly:{everAuthorized:true, state:'needs_token_refresh'}}),
  getValidToken: () => h.token, acquireAccessToken:h.obtain, markTokenExpired:h.expire,
}}));
vi.mock('../engines/googleDriveSync', () => ({
  ensureGisLoaded:async()=>{}, getConfiguredGoogleClientId:()=> 'example'
}));
vi.mock('../engines/driveMaterialLibrary',()=>({fetchDriveAccountIdentity:h.lookup}));

beforeEach(()=>{
  vi.resetModules();
  vi.clearAllMocks();
  h.token=null; h.key='acct_alpha'; h.online=true;
  vi.stubGlobal('navigator',{onLine:true});
  vi.stubGlobal('localStorage',{getItem:()=>h.key, setItem:(_:string,v:string)=>{h.key=v}});
  h.obtain.mockImplementation(async()=>{h.token='fake-alpha';return h.token});
  h.lookup.mockResolvedValue({accountKey:'acct_alpha'});
  h.expire.mockImplementation(()=>{h.token=null});
});
afterEach(()=>vi.unstubAllGlobals());

describe('Drive materials · on demand',()=>{
  it('coalesces the initial request and reuses a checked session',async()=>{
    const {materialAction:run}=await import('../engines/driveAction');
    expect(await Promise.all([run(h.report),run(h.report)])).toEqual(['fake-alpha','fake-alpha']);
    expect(await run(h.report)).toBe('fake-alpha');
    expect(h.obtain).toHaveBeenCalledTimes(1);
    expect(h.obtain).toHaveBeenCalledWith(expect.objectContaining({channel:'materials_readonly',forceConsent:false}));
    expect(h.lookup).toHaveBeenCalledTimes(1);
  });
  it('does not prompt offline',async()=>{
    h.online=false;
    const {materialAction:run}=await import('../engines/driveAction');
    expect(await run(h.report)).toBeNull();
    expect(h.obtain).not.toHaveBeenCalled();
  });
  it('rejects a different account on initial acquisition',async()=>{
    h.lookup.mockResolvedValue({accountKey:'acct_beta'});
    const {materialAction:run}=await import('../engines/driveAction');
    expect(await run(h.report)).toBeNull();
    expect(h.key).toBe('acct_alpha');
    expect(h.expire).toHaveBeenCalledTimes(1);
  });
  it('does not return the old live token after another tab changes the account',async()=>{
    const {materialAction:run}=await import('../engines/driveAction');
    expect(await run(h.report)).toBe('fake-alpha');
    h.key='acct_beta';
    expect(await run(h.report)).toBeNull();
    expect(h.key).toBe('acct_beta');
    expect(h.obtain).toHaveBeenCalledTimes(1);
    expect(h.expire).toHaveBeenCalledTimes(1);
  });
  it('checks a preexisting token that was acquired outside the helper',async()=>{
    h.token='fake-beta';
    h.lookup.mockResolvedValue({accountKey:'acct_beta'});
    const {materialAction:run}=await import('../engines/driveAction');
    expect(await run(h.report)).toBeNull();
    expect(h.obtain).not.toHaveBeenCalled();
    expect(h.key).toBe('acct_alpha');
  });
});
