import 'fake-indexeddb/auto'
import {it,expect,vi} from 'vitest'
import {schedulePriority} from '../engines/prepared'
import {planKey} from '../engines/studyPlan'
import {db} from '../db/medatlasDb'
import {loadUnifiedDriveInventory,saveUnifiedDriveInventory} from '../engines/knowledgeIndexEngine'
import {importRealImageSpecimen} from '../engines/labAtlasEngine'
import {fetchAuthorizedDriveMaterialContent,type DriveInventoryItem,type DriveInventoryReport} from '../engines/driveMaterialLibrary'
import {mergeSyncEventLogs} from '../engines/syncEngine'
import type {SyncEvent} from '../types/models'

it('prioritizes only the chosen group today and tomorrow, without changing the calendar',()=>{
 const raw=JSON.stringify({version:1,name:'fixture',entries:['A','B'].map((group,i)=>({group,
   date:'2026-02-0'+(i+1),title:'微免實驗 '+(i?'beta':'alpha'),start:'09:00',end:'10:00',block:'',kind:'lab',note:'',source:''}))})
 let active='A'
 vi.stubGlobal('localStorage',{getItem:(k:string)=>k===planKey?raw:JSON.stringify({groups:{微免:active}})})
 try{
   expect(schedulePriority('2026-02-01')('alpha.pdf')).toBe(2)
   expect(schedulePriority('2026-02-01')('beta.pdf')).toBe(0)
   active='B'
   expect(schedulePriority('2026-02-01')('beta.pdf')).toBe(1)
   expect(schedulePriority('2026-02-01')('alpha.pdf')).toBe(0)
 }finally{vi.unstubAllGlobals()}
})
it('quarantines the legacy singleton instead of handing it to the next account or root',async()=>{
 const s=new Map<string,string>()
 vi.stubGlobal('window',new EventTarget())
 vi.stubGlobal('localStorage',{getItem:(k:string)=>s.get(k)??null})
 try{
  const account='medatlas_drive_account_key_local_v1',root='medatlas_private_drive_folder_ref_local_only'
  const source={items:[],rootFolderId:'root_folder_11',scannedAt:'2026-01-01'} as unknown as DriveInventoryReport
  await db.driveInventories.put({id:'singleton',updatedAt:source.scannedAt,report:{unowned:true}})
  s.set(account,'acct_demo');s.set(root,source.rootFolderId!)
  expect(await loadUnifiedDriveInventory()).toBeNull()
  await saveUnifiedDriveInventory(source)
  expect(await loadUnifiedDriveInventory()).toEqual(source)
  s.set(root,'another_folder_22')
  expect(await loadUnifiedDriveInventory()).toBeNull()
  s.set(root,source.rootFolderId!);s.set(account,'acct_another')
  expect(await loadUnifiedDriveInventory()).toBeNull()
  s.delete(account)
  expect(await loadUnifiedDriveInventory()).toBeNull()
  expect((await db.driveInventories.get('singleton'))?.report).toEqual({unowned:true})
 }finally{vi.unstubAllGlobals()}
})
it('does not cache a source that loses permission or changes version during transfer',async()=>{
 const item={id:'fixture',name:'text.pdf',version:'v1',mimeType:'application/pdf'} as DriveInventoryItem
 const good={...item,capabilities:{canDownload:true}}
 for(const bad of [{...good,version:'v2'},{...item,capabilities:{canDownload:false}},item]){
   const fetchImpl=vi.fn().mockResolvedValueOnce(Response.json(good)).mockResolvedValueOnce(new Response('synthetic')).mockResolvedValueOnce(Response.json(bad))
   await expect(fetchAuthorizedDriveMaterialContent({item,accessToken:'test',fetchImpl,prepareOnDevice:true})).rejects.toThrow()
   expect(fetchImpl).toHaveBeenCalledTimes(3)
 }
 for(const denied of [{...item,capabilities:{canDownload:false}},item]){
   const fetchImpl=vi.fn().mockResolvedValueOnce(Response.json(denied))
   const data=await fetchAuthorizedDriveMaterialContent({item,accessToken:'test',fetchImpl,prepareOnDevice:true})
   expect(data.canDownload).toBe(false)
   expect(data.bytes).toBeUndefined()
   expect(fetchImpl).toHaveBeenCalledTimes(1)
 }
})
it('opens provisional images without serializing restricted pixels into the gallery',async()=>{
 const previous=await db.labSpecimens.count()
 const row=await importRealImageSpecimen({previewOnly:true,courseId:'histology',sourceMaterialTitle:'image',
   bytes:new Uint8Array([1,2,3,4]),mimeType:'image/png',hasEmbeddedAnswerText:true,sourceType:'gdrive_image'})
 expect(row.specimen.answerMaskConfirmed).toBe(false)
 expect(row.specimen.verificationStatus).toBe('unverified_gallery_only')
 expect(await db.labSpecimens.count()).toBe(previous)
})
it('retains both conflicting submissions and counts the identity only once',()=>{
 const event={eventId:'finish-one',entityId:'one',entityType:'coach',deviceId:'desk',payload:{choice:1}} as unknown as SyncEvent
 const other={...event,deviceId:'mobile',payload:{choice:2}} as unknown as SyncEvent
 const merged=mergeSyncEventLogs([event],[other])
 expect(merged.duplicateSkippedIds).toEqual([event.eventId])
 expect(merged.newlyAppliedIds).toEqual([])
 expect(merged.conflicts[0]).toMatchObject({localVersion:event.payload,remoteVersion:other.payload,resolved:false})
})
