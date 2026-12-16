import Dexie from 'dexie'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import type {DriveInventoryItem as Item, DriveInventoryReport as Inventory} from './driveMaterialLibrary'
import {fetchAuthorizedDriveMaterialContent,findNearbyWordFiles,parseGoogleDriveFolderRef} from './driveMaterialLibrary'
import {parseAnswerDocxCandidates} from './labAtlasEngine'
import {answerKey,folderId,type SessionKey} from './slidePractice'
import {getExpectedMaterialAccountKey,materialAction} from './driveAction'
import {googleAuthManager} from './googleAuthManager'

const cache=new Dexie('MedAtlasPracticeAnswers')
cache.version(1).stores({keys:'scope'})
const keys=cache.table<{scope:string;sheet:SessionKey},string>('keys')
type Source=Partial<Pick<Spec,'courseId'>>&Pick<Spec,'sourceFolderPath'|'id'|'importBatchId'|'sha256'>
export const target=(d:Item)=>d.resolvedTargetId||d.id
function configuredRoot(){
 try{return parseGoogleDriveFolderRef(localStorage.getItem('medatlas_private_drive_folder_ref_local_only')||'')}
 catch{return null}
}
export function scopeFor(s:Source,inventory?:Inventory|null,account=getExpectedMaterialAccountKey()){
 return JSON.stringify([s.courseId||'histology',account||'',inventory?.rootFolderId||configuredRoot()?.folderId||'',
  folderId(s.sourceFolderPath)||['single',s.id,s.sha256]])
}
const pathOf=(s:string)=>folderId(s).split('/').pop()||''
function stem(s:string){
 return s.normalize('NFKC').toLowerCase().replace(/\.docx$/i,'')
  .replace(/(?:題目圖檔|題目圖片|題目|圖檔|圖片|試題|解答|答案|詳解|answer[s]?|questions?|images?)/gi,'')
  .replace(/[\s_.\-()[\]（）]+/g,'')
}
export function discoverSheets(s:Source,inventory?:Inventory|null){
 const folder=folderId(s.sourceFolderPath)
 if(!inventory||!folder)return {choices:[] as Item[],automatic:undefined}
 const parent=folder.split('/').slice(0,-1).join('/')
 const same=new Map<string,Item>(),nearby=new Map<string,Item>(),matching=new Map<string,Item>()
 for(const item of inventory.items){
  const names=[item.name,item.originalSourceName].filter(Boolean)
  if(!names.some(n=>/\.docx$/i.test(n))&&item.mimeType!=='application/vnd.openxmlformats-officedocument.wordprocessingml.document')continue
  if(!names.some(n=>/答案|解答|詳解|題解|answers?|answer.key/i.test(n)))continue
  const paths=[item.folderPath,...(item.duplicatePaths||[])].map(folderId)
  if(!paths.includes(folder)&&!(parent&&paths.includes(parent)))continue
  const id=target(item)
  nearby.set(id,item)
  if(paths.includes(folder))same.set(id,item)
  const base=stem(pathOf(folder).replace(/ \[捷徑\]$/,''))
  if(base.length>=4&&names.some(n=>stem(n)===base))matching.set(id,item)
 }
 const choices=[...nearby.values()]
 // A parent may contain several different exams. Never rank by file order.
 const automatic=matching.size===1?[...matching.values()][0]:
  choices.length===1&&same.size===1?choices[0]:undefined
 return {choices,automatic}
}
export function sheetApplies(key:SessionKey|undefined,s:Source,inv?:Inventory|null){
 if(!key||key.folder!==folderId(s.sourceFolderPath))return false
 if(key.scope&&key.scope!==scopeFor(s,inv))return false
 if(!key.folder&&!key.scope)return false
 if(key.docId&&inv){
  const current=inv.items.find(d=>target(d)===key.docId)
  if(!current&&!inv.isPartial&&!inv.isTruncatedByLimit&&
    (!key.liveScan||key.liveScan!==inv.scannedAt))return false
  if(current&&(current.canDownload===false||current.viewOnlyRestricted||
    (current.version&&key.driveVersion&&current.version!==key.driveVersion)||
    (current.modifiedTime&&key.modifiedTime&&current.modifiedTime!==key.modifiedTime)))return false
 }
 return true
}
export async function saveKey(sheet:SessionKey){
 if(!sheet.scope)throw Error('缺少對照範圍')
 await keys.put({scope:sheet.scope,sheet})
}
export async function cachedKey(s:Source,inv?:Inventory|null){
 const row=await keys.get(scopeFor(s,inv))
 if(row&&sheetApplies(row.sheet,s,inv))return row.sheet
}
export function bindDriveKey(key:SessionKey,doc:Item,inv?:Inventory|null,version?:string,modifiedTime?:string):SessionKey{
 return {...key,scope:key.scope||scopeFor({id:'',sha256:'',sourceFolderPath:key.folder},inv),
  docId:target(doc),driveVersion:version||doc.version,modifiedTime:modifiedTime||doc.modifiedTime}
}
export async function parsePracticeFile(s:Source,inv:Inventory|null|undefined,bytes:Uint8Array,name:string,version:string){
 const parsed=await parseAnswerDocxCandidates(bytes)
 const key=answerKey(s.sourceFolderPath||'',name,version,parsed.candidates,parsed.rawLines)
 if(!key.answers.size)throw Error('未讀到可用題號。請確認這是含編號的 Word 解答。')
 return {...key,scope:scopeFor(s,inv)}
}
export function hasMaterialSession(){
 return !!googleAuthManager.getValidToken('materials_readonly')
}
async function session(){
 const start=getExpectedMaterialAccountKey()
 let notice=''
 const token=await materialAction(msg=>{notice=msg})
 if(!token)throw Error(notice||'請重新連線唯讀教材庫')
 const account=getExpectedMaterialAccountKey()
 if(!account||account==='default_account'||(start&&start!=='default_account'&&start!==account))throw Error('教材帳號變更，請重新選擇答案檔')
 return {token,account}
}
export function canLookUp(s:Spec,inv?:Inventory|null){
 return !!(s.driveFileId&&folderId(s.sourceFolderPath)&&(inv?.rootFolderId||configuredRoot()))
}
export async function lookupPracticeDrive(s:Spec,inv?:Inventory|null){
 const ref=configuredRoot()
 const root=inv?.rootFolderId||ref?.folderId
 if(!root||!s.driveFileId||!s.sourceFolderPath)throw Error('缺少 Drive 原圖來源，請選擇解答檔')
 if(ref&&ref.folderId!==root)throw Error('教材庫已切換，請重新整理')
 const {token,account}=await session()
 const items=await findNearbyWordFiles({accessToken:token,account,root,rootKey:ref?.resourceKey,
  imageId:s.driveFileId,shortcutId:s.driveShortcutId,inventory:inv,path:folderId(s.sourceFolderPath)})
 if(account!==getExpectedMaterialAccountKey()||ref?.folderId!==configuredRoot()?.folderId)throw Error('教材庫或帳號已變更')
 return {...discoverSheets(s,{...inv,items} as Inventory),account}
}
export async function readPracticeDrive(s:Source,inv:Inventory|null|undefined,doc:Item,liveAccount?:string){
 const {token,account}=await session()
 if(liveAccount&&liveAccount!==account)throw Error('教材帳號已變更')
 const file=await fetchAuthorizedDriveMaterialContent({accessToken:token,item:doc,answerDocxOnly:true})
 if(!file.canDownload||file.mode!=='docx_bytes'||!file.bytes?.length)throw Error(file.notice||'此解答無法下載')
 const parsed=await parsePracticeFile(s,inv,file.bytes,doc.name,file.version||file.modifiedTime||doc.version||'v1')
 if(account!==getExpectedMaterialAccountKey())throw Error('教材帳號已變更')
 return {...bindDriveKey(parsed,doc,inv,file.version,file.modifiedTime),liveScan:liveAccount?inv?.scannedAt:undefined}
}
