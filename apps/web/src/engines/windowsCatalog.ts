import {db, type StoredDriveInventoryRecord} from '../db/medatlasDb';
import {pullAndAckWindowsDeltas,signedFetch,type WindowsDeltaEvent} from './windowsSyncClient';
import {loadUnifiedDriveInventory,notifyInventoryListeners} from './knowledgeIndexEngine';
import * as drive from './driveMaterialLibrary';
import {classifyMaterialCourse125,loadUserFolderCourseRules} from './courseRegistry125';

const opt='medatlas_windows_catalog_optin_v2';
const account='medatlas_drive_account_key_local_v1';
const root='medatlas_private_drive_folder_ref_local_only';
export function boundary() {
  const accountKey=localStorage.getItem(account);
  const ref=drive.parseGoogleDriveFolderRef(localStorage.getItem(root)??'');
  if(!accountKey?.startsWith('acct_')||accountKey.length<=5||!ref) return;
  const scope=drive.buildWhitelistScopeKey(accountKey,ref.folderId);
  const approvedFolders=drive.getActiveWhitelistedFolderIds(drive.loadScopedWhitelistStore(),scope).sort();
  const config={accountKey,rootFolderId:ref.folderId,approvedFolders,resourceKey:ref.resourceKey};
  return {scope,config,match:JSON.stringify([scope,approvedFolders])};
}
export function enabled(){
  const saved=localStorage.getItem(opt);
  if(!saved) return;
  const b=boundary();
  return b?.match===saved?b:undefined;
}
export function disableCatalog(){
  localStorage.removeItem(opt);
  void publish().catch(()=>{});
}
export async function configureCatalog(){
  const b=boundary();
  if(!b) return '請先在同步頁 B 區驗證教材根目錄與帳號。';
  const res=await signedFetch('POST','/configure',b.config);
  const response=res.ok?await res.json():null;
  if(!response?.configured || !Number.isSafeInteger(response.generation) || b.match!==boundary()?.match)
    return '尚未啟用。請檢查助手登入、帳號、核准範圍及配對。';
  localStorage.setItem(opt+'_generation',String(response.generation));
  localStorage.setItem(opt,b.match);
  void receive().catch(()=>{});
  return '已核准。首次完整掃描後將自動接收清冊。';
}

export async function activeWindowsInventory(existing?:StoredDriveInventoryRecord) {
  try{
    const b=enabled();
    if(!b)return undefined;
    const row=await db.driveInventories.get('windows:active:'+b.scope);
    if(b.match!==enabled()?.match)return null;
    if(!row || row.migratedFrom!==b.match || localStorage.getItem(opt+'_generation')!==String(row.generation))return undefined;
    const manual=existing?.report as drive.DriveInventoryReport|undefined;
    if(existing && manual?.rootFolderId===b.config.rootFolderId && existing.updatedAt>row.updatedAt)return undefined;
    return row.report as drive.DriveInventoryReport;
  }catch{return undefined;}
}
async function publish(){
  notifyInventoryListeners(await loadUnifiedDriveInventory());
}
export function windowsItem(e:WindowsDeltaEvent):drive.DriveInventoryItem{
  const {fileName:name,sourcePath:folderPath,mimeType,canDownload}=e;
  if(!name||typeof name!=='string'||typeof folderPath!=='string'||typeof mimeType!=='string'||
    typeof canDownload!=='boolean'||!/^[a-zA-Z0-9_-]+$/.test(e.targetDriveId)||e.materialId!==e.targetDriveId||
    typeof e.version!=='string'||!Number.isSafeInteger(e.sizeBytes)||e.sizeBytes<0)throw Error('無效教材');
  const meta=drive.detectMaterialCategoryAndCredibility(folderPath,name);
  const course=classifyMaterialCourse125({folderPath,fileName:name,scopeKey:e.scope,userRules:loadUserFolderCourseRules(e.scope)});
  const id=course.primaryCourseId;
  const courseBucket=id==='INF'||id==='PUL'||id==='INT'||id==='MUS'||id==='IMMUNO_MICRO'?id:drive.detectCourseBucket(folderPath,name);
  return {id:e.targetDriveId,name,folderPath,mimeType,canDownload,courseBucket,
    originalSourceName:name,category:meta.category,credibilityTier:meta.credibilityTier,
    classification:canDownload?meta.classification:'view_only',viewOnlyRestricted:!canDownload,
    gradeTerm:drive.detectGradeTerm(folderPath,name),cohortYear:drive.extractCohortYear(folderPath,name),
    formatKind:drive.detectFileFormatKind(mimeType,name),discipline:drive.detectDiscipline(folderPath,name),
    chapterHint:drive.detectChapterHint(name),version:e.version,sizeBytes:e.sizeBytes,
    isShortcut:false,shortcutResolutionStatus:'not_shortcut',contentVerified:false,
    linkedKnowledgePointIds:[],sourceOrigin:'google_drive_api'};
}
export async function applyPage(scope:string,gen:number,events:WindowsDeltaEvent[],valid:()=>boolean){
  const id=`windows:pending:${scope}` as const;
  await db.transaction('rw',db.driveInventories,async()=>{
    const row=await db.driveInventories.get(id);
    if(!valid()||(row?.generation??0)>gen)throw Error('教材範圍已變更');
    const prior=row?.generation===gen?row:undefined;
    const index=new Map((prior?.report as drive.DriveInventoryItem[]??[]).map(i=>[i.id,i]));
    let through=prior?.through??0;
    for(const e of events){
      if(e.scope!==scope||e.generation!==gen||e.op==='revoke_scope')throw Error('範圍失效');
      if(e.sequence<=through)continue;
      if(e.op==='disable')index.delete(e.materialId);
      else index.set(e.materialId,windowsItem(e));
      through=e.sequence;
    }
    if(!valid())throw Error('教材範圍已變更');
    await db.driveInventories.put({id,generation:gen,through,updatedAt:new Date().toISOString(),report:[...index.values()]});
  });
}
async function sync(){
  const b=enabled();
  if(!b)return '未啟用或帳號、資料夾、白名單已改變。請重新核准同步範圍。';
  const status=await signedFetch('GET','/status');
  if(!status.ok)return '尚未配對。';
  const s=await status.json();
  if(s.isPaused)return '助手已暫停，請在 Windows 查看。';
  if(s.accountKey!==b.config.accountKey||s.rootFolderId!==b.config.rootFolderId)return '帳號或教材根目錄不符，停止收件。';
  if(s.isSyncing)return '助手掃描中，稍後自動更新。';
  if(!s.lastSyncAt||s.lastError)return s.lastError?'助手上次更新失敗。請查看本機訊息。':'首次完整掃描尚未結束。';
  const gen=s.generation as number;
  if(String(gen)!==localStorage.getItem(opt+'_generation'))return '助手核准範圍已變更，請重新確認。';
  const scope=b.scope;
  const key=`windows:active:${scope}` as const;
  const last=await db.driveInventories.get(key);
  const valid=()=>enabled()?.match===b.match && String(gen)===localStorage.getItem(opt+'_generation');
  if(!valid())throw Error('範圍已變更');
  const afterSeq=last?.generation===gen?last.through??0:0;
  const result=await pullAndAckWindowsDeltas({scopeKey:scope,generation:gen,afterSeq,
    onApplyBatch:events=>applyPage(scope,gen,events,valid)});
  if(result.appliedCount||last?.generation!==gen||last?.migratedFrom!==b.match){
    const verify=await signedFetch('GET','/status');
    const current=verify.ok?await verify.json():null;
    if(!current || current.generation!==gen || current.lastSyncAt!==s.lastSyncAt || current.isPaused || current.lastError)throw Error('掃描狀態已變更');
    await db.transaction('rw',db.driveInventories,async()=>{
      const row=await db.driveInventories.get('windows:pending:'+scope);
      const items=row?.generation===gen?row.report as drive.DriveInventoryItem[]:[];
      if(!valid()||items.length!==s.totalIndexedMaterials||(row?.generation===gen?row.through:0)!==result.nextSeq)
        throw Error('完整清冊尚未送達');
      const report=drive.summarizeInventoryReport({items,rootFolderId:b.config.rootFolderId,
        rootFolderLabel:'Windows 同步教材',authMode:'drive_readonly',shortcutCount:0,resolvedShortcutCount:0,
        duplicateShortcutCount:0,brokenShortcutCount:0,viewOnlyCount:items.filter(i=>!i.canDownload).length,
        pendingExternalFolderShortcuts:[],gapsAndWarnings:['此為 Windows 教材清冊，未包含檔案內容。外部捷徑請在網頁掃描後核准。']});
      report.scannedAt=s.lastSyncAt;
      await db.driveInventories.put({id:key,generation:gen,through:result.nextSeq,report,
        migratedFrom:b.match,updatedAt:report.scannedAt});
    });
    await publish();
    localStorage.setItem(opt+'_updated',String(Date.now()));
  }
  if(s.helperVersion && s.helperVersion!=='12.5.3'&&valid()&&!s.isSyncing){
    const {readPrepared}=await import('./prepared')
    await readPrepared(b,gen,valid,s.lastSyncAt)
  }
  return '助手清冊 '+s.totalIndexedMaterials+' 筆，最後掃描 '+new Date(s.lastSyncAt).toLocaleString();
}
let running:Promise<string>|undefined;
export function receive(){
  return running??=(navigator.locks?navigator.locks.request(opt,async()=>sync()):sync()).finally(()=>{running=undefined;});
}
export function watchWindowsCatalog(){
  const tick=()=>{try{if(enabled()&&!document.hidden)void receive().catch(()=>{});}catch{/* storage disabled */}};
  const update=(e:StorageEvent)=>{if(e.key===opt+'_updated'||e.key===opt||e.key===account||e.key===root)void publish().catch(()=>{});};
  const auto=()=>{if(!document.hidden&&navigator.onLine&&localStorage.getItem('ma.prepare.direct')&&boundary()?.match===localStorage.getItem('ma.prepare.direct'))
    void import('./prepared').then(p=>p.direct(false)).catch(()=>{})}
  tick();auto();
  window.addEventListener('online',auto)
  document.addEventListener('visibilitychange',auto)
  const timer=setInterval(tick,90000);
  window.addEventListener('focus',tick);
  window.addEventListener('online',tick);
  window.addEventListener('storage',update);
  document.addEventListener('visibilitychange',tick);
  return ()=>{
    window.removeEventListener('online',auto)
    document.removeEventListener('visibilitychange',auto)
    clearInterval(timer);
    window.removeEventListener('focus',tick);
    window.removeEventListener('online',tick);
    window.removeEventListener('storage',update);
    document.removeEventListener('visibilitychange',tick);
  };
}