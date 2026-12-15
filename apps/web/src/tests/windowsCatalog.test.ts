import 'fake-indexeddb/auto';
import {it,expect,vi} from 'vitest';
import {db} from '../db/medatlasDb';
import {applyPage, windowsItem} from '../engines/windowsCatalog';
import {receive,activeWindowsInventory} from '../engines/windowsCatalog';
import type {WindowsDeltaEvent} from '../engines/windowsSyncClient';

const scope='acct_demo::folder';
function event(sequence:number):WindowsDeltaEvent{
  return {schemaVersion:1,scope,generation:4,sequence,batchId:'batch',cursor:String(sequence),
    op:'upsert',materialId:'file',targetDriveId:'file',version:'2',sha256:'',sourcePath:'INF',
    fileName:'lecture.pdf',mimeType:'application/pdf',primaryCourseId:'INF',courseIds:['INF'],
    courseLabel:'INF',isLab:false,canDownload:false,sizeBytes:5,createdAt:'2026-01-01'};
}
it('keeps restricted files view-only, including when the course is recognized',()=>{
  const i=windowsItem(event(1));
  expect(i.classification).toBe('view_only');
  expect(i.courseBucket).toBe('INF');
  expect(i.contentVerified).toBe(false);
  expect(()=>windowsItem({...event(1),targetDriveId:'other'})).toThrow();
});
it('applies once across retries and rolls back a changed boundary without touching a manual report',async()=>{
  const get=()=>db.driveInventories.get('windows:pending:'+scope);
  const valid=()=>true;
  const original=await db.driveInventories.get('singleton');
  await applyPage(scope,4,[event(1)],valid);
  await applyPage(scope,4,[event(1)],valid);
  expect((await get())?.report).toHaveLength(1);
  await expect(applyPage(scope,4,[{...event(2),op:'disable'}],vi.fn().mockReturnValueOnce(true).mockReturnValue(false))).rejects.toThrow();
  expect((await get())?.through).toBe(1);
  await expect(applyPage(scope,3,[event(2)],valid)).rejects.toThrow();
  await applyPage(scope,4,[{...event(2),op:'disable'}],valid);
  expect((await get())?.report).toHaveLength(0);
  expect(await db.driveInventories.get('singleton')).toEqual(original);
});
it('keeps a partial batch hidden until a valid receipt, then isolates it by account', async()=>{
  const folder='demo_folder_01';
  const activeScope='acct_demo::'+folder;
  const storage=new Map<string,string>([
    ['medatlas_drive_account_key_local_v1','acct_demo'],
    ['medatlas_private_drive_folder_ref_local_only',folder],
    ['medatlas_windows_catalog_optin_v2',JSON.stringify([activeScope,[]])],
    ['medatlas_windows_catalog_optin_v2_generation','4'],
  ]);
  vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v)});
  let retry=false;
  vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{
    expect((init.headers as Record<string,string>)['X-MedAtlas-Signature']).toBeTruthy();
    if(url.endsWith('/status'))return Response.json({accountKey:'acct_demo',rootFolderId:folder,generation:4,
      lastSyncAt:'2026-01-01T00:00:00Z',totalIndexedMaterials:1});
    if(url.includes('/delta?'))return Response.json({schemaVersion:1,scope:activeScope,generation:4,
      cursor:'0',nextCursor:'1',hasMore:false,events:[{...event(1),scope:activeScope}]});
    if(url.endsWith('/ack')){
      expect((await db.driveInventories.get('windows:pending:'+activeScope))?.through).toBe(1);
      return Response.json({acked:retry,scope:activeScope,generation:4,ackedSeq:1});
    }
    throw Error('Unexpected call');
  });
  try{
    await expect(receive()).rejects.toThrow('回條');
    expect(await activeWindowsInventory()).toBeUndefined();
    retry=true;
    await receive();
    expect((await activeWindowsInventory())?.items).toHaveLength(1);
    storage.set('medatlas_drive_account_key_local_v1','acct_other');
    expect(await activeWindowsInventory()).toBeUndefined();
  }finally{vi.unstubAllGlobals();}
});
