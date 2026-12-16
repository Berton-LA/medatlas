import Dexie, {type Table} from 'dexie'
import {boundary, enabled} from './windowsCatalog'
import {signedFetch} from './windowsSyncClient'
import {googleAuthManager as auth} from './googleAuthManager'
import {materialAction} from './driveAction'
import * as drive from './driveMaterialLibrary'
import {saveUnifiedDriveInventory} from './knowledgeIndexEngine'
import {computeBytesSha256} from './materialBlobSync'
import {classifyMaterialCourse125,loadUserFolderCourseRules} from './courseRegistry125'
import * as pdf from 'pdfjs-dist'

import JSZip from 'jszip'
export async function officePages(data:Uint8Array,slides:boolean){
 const zip=await JSZip.loadAsync(data)
 const entries=Object.values(zip.files)
 let sum=0
 for(const f of entries){
   if(f.dir)continue
   const size=(f as unknown as {_data:{uncompressedSize:number}})._data.uncompressedSize
   if(!Number.isSafeInteger(size)||size<0||size>48*1024**2||entries.length>5000||(sum+=size)>160*1024**2)throw Error('Office 內容過大')
 }
 const parse=async(path:string)=>{
   const raw=await zip.file(path)?.async('string')
   if(!raw||raw.length>8000000||/<!DOCTYPE/i.test(raw))throw Error('無法解讀文件')
   const xml=new DOMParser().parseFromString(raw,'application/xml')
   if(xml.querySelector('parsererror'))throw Error('文件受損')
   return xml
 }
 const paragraphs=(xml:Document)=>Array.from(xml.getElementsByTagNameNS('*','p'),p=>p.textContent??'')
 if(!slides)return paragraphs(await parse('word/document.xml')).slice(0,4000)
 const ids=(await parse('ppt/presentation.xml')).getElementsByTagNameNS('*','sldId')
 const links=Array.from((await parse('ppt/_rels/presentation.xml.rels')).getElementsByTagNameNS('*','Relationship'))
 const pages:string[]=[]
 if(!ids.length||ids.length>600)throw Error('投影片數量不符或超過 600 張')
 for(const node of Array.from(ids)){
   const key=node.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')
   const path=links.find(n=>key&&n.getAttribute('Id')===key&&n.getAttribute('TargetMode')!=='External')?.getAttribute('Target')
   const target=path?.replace(/^\/ppt\//,'')
   if(!target||!/^slides\/slide[0-9]+\.xml$/i.test(target))throw Error('缺少投影片')
   pages.push(paragraphs(await parse('ppt/'+target)).join(' ').slice(0,18000))
 }
 return pages
}

import {forGroup,parsePlan,planKey,shift,taipeiDay} from './studyPlan'
export function schedulePriority(today=taipeiDay()){
 try{
   const plan=parsePlan(localStorage.getItem(planKey)??'')
   const groups=JSON.parse(localStorage.getItem(planKey+'.progress')||'{}')?.groups??{}
   const terms=forGroup(plan.entries,groups).filter(e=>e.kind!=='info'&&(e.date===today||e.date===shift(today,1)))
     .map(e=>({score:e.date===today?2:1,keys:[e.title,e.title.replace(/^(?:\S+(?:學|實驗)|[A-Z]{3})\s+/,'').replace(/區段考.*$/,''),e.block]
       .map(t=>t.normalize('NFKC').trim().toLowerCase()).filter(t=>t.length>=3)}))
   return (path:string)=>{
     const label=path.normalize('NFKC').toLowerCase()
     return Math.max(0,...terms.filter(r=>r.keys.some(k=>label.includes(k))).map(r=>r.score))
   }
 }catch{return ()=>0}
}
type Root=NonNullable<ReturnType<typeof boundary>>
export type Entry={id:string;version:string;handle:string;hash:string;mime:string;paths:string[]}
export type Prepared=Entry & {pages:string[];offline?:boolean}
type Manifest={indexFormat?:number;key:string;time:string;gen:number;rows:Prepared[];skipped:number;failed:number;reused:number;added:number;updated:number}
const vault=new Dexie('MedAtlasDeviceReadingV1')
vault.version(1).stores({books:'key',bytes:'key'})
const books:Table<Manifest,string>=vault.table('books')
const bytes:Table<{key:string;blob:Blob},string>=vault.table('bytes')
const announce=()=>window.dispatchEvent(new Event('ma-shelf'))
const limit=48*1024**2
const opt='ma.prepare.direct'
const digest=/^[a-f0-9]{64}$/
export function validEntry(e:Entry){
 return !!e && typeof e.id==='string'&&/^[\w-]+$/.test(e.id)&&typeof e.version==='string'&&!!e.version&&
 digest.test(e.hash)&&digest.test(e.handle)&&typeof e.mime==='string'&&Array.isArray(e.paths)&&e.paths.length>0&&e.paths.every(p=>typeof p==='string')
}
export function changes(previous:Entry[],rows:Entry[]){
 const map=new Map(previous.map(e=>[e.id,e]))
 return {added:rows.filter(e=>!map.has(e.id)).length,updated:rows.filter(e=>map.has(e.id)&&map.get(e.id)?.version!==e.version).length}
}
export function courses(row:Entry){
 const scopeKey=boundary()?.scope, userRules=loadUserFolderCourseRules(scopeKey)
 return [...new Set(row.paths.map(p=>classifyMaterialCourse125({fileName:p.split('/').pop()!,folderPath:p.split('/').slice(0,-1).join('/'),scopeKey,userRules}).courseLabel))]
}
export function current(m:Manifest){
 return m.key===boundary()?.match && (!m.gen || (enabled()?.match===m.key&&String(m.gen)===localStorage.getItem('medatlas_windows_catalog_optin_v2_generation')))
}
async function checked(m:Manifest,r:Entry){
 const record=await bytes.get(m.key+':'+r.hash)
 if(record && record.blob.size<=limit && await computeBytesSha256(new Uint8Array(await record.blob.arrayBuffer()))===r.hash && current(m))return record.blob
}
export async function library(){
 const b=boundary()
 if(!b)return
 const m=await books.get(b.match)
 if(!m||!current(m))return
 for(const row of m.rows)row.offline=!!await checked(m,row)
 if(current(m))return m
}
async function publish(m:Manifest,valid:()=>boolean){
 await vault.transaction('rw',books,async()=>{
   const previous=await books.get(m.key)
   if(!valid()||!current(m)||(previous&&Date.parse(previous.time)>Date.parse(m.time)))throw Error('已切換教材來源或版本')
   await books.put(m)
   if(!valid()||!current(m))throw Error('已切換帳號')
 })
 announce()
}
async function part(b:Root,g:number,part:string,handle=''){
 const q=new URLSearchParams({scope:b.scope,generation:String(g),part,handle})
 const res=await signedFetch('GET','/shelf?'+q)
 if(!res.ok)throw Error('本機索引尚未就緒，請在助手重新核准教材下載或等待掃描完成')
 return res.json()
}
export async function readPrepared(b:Root,gen:number,valid:()=>boolean,time:string){
 const previous=await books.get(b.match)
 if(!valid()||previous?.gen===gen&&previous.time===time)return
 const incoming=await part(b,gen,'list')
 const rows:Prepared[]=[]
 if(!valid()||incoming.scope!==b.scope||incoming.generation!==gen||!Array.isArray(incoming.rows))throw Error('清冊範圍錯誤')
 const seen=new Set<string>()
 for(const row of incoming.rows as Entry[]){
   if(!validEntry(row)||!valid()||seen.has(row.id))throw Error('清冊驗證失敗')
   seen.add(row.id)
   const old=previous&&previous.indexFormat===incoming.indexFormat?previous.rows.find(e=>e.hash===row.hash):undefined
   const index=old??await part(b,gen,'index',row.handle)
   if(index.hash!==row.hash||!Array.isArray(index.pages)||!index.pages.every((s:unknown)=>typeof s==='string'))throw Error('索引驗證失敗')
   rows.push({...row,pages:index.pages})
 }
 if(rows.length&&valid()){
   const end=await signedFetch('GET','/status').then(r=>r.json())
   if(end.lastSyncAt!==time||end.generation!==gen||end.isSyncing||end.isPaused||end.lastError)throw Error('正在更新，稍後重試')
 }
 await publish({key:b.match,gen,time,rows,indexFormat:incoming.indexFormat,skipped:incoming.skipped,failed:incoming.failed,reused:incoming.reused,...changes(previous?.rows??[],rows)},valid)
}
async function pin(key:string,hash:string,blob:Blob){
 if(blob.size>limit||blob.size===0||await computeBytesSha256(new Uint8Array(await blob.arrayBuffer()))!==hash)throw Error('檔案校驗失敗')
 const cap=await navigator.storage?.estimate?.()
 if(cap?.quota&&cap.quota-(cap.usage??0)<blob.size+8*1024**2)throw Error('本機容量不足')
 if(boundary()?.match!==key)throw Error('帳號已切換')
 await bytes.put({key:key+':'+hash,blob})
}
export async function readBook(m:Manifest,row:Prepared){
 const b=boundary()
 if(!b||!current(m))throw Error('請重新確認帳號與來源')
 const old=await checked(m,row)
 if(old)return old
 if(!m.gen)throw Error('檔案不在本機，請重新更新')
 const file=await part(b,m.gen,'file',row.handle)
 if(!current(m)||file.hash!==row.hash||typeof file.bytes!=='string'||file.bytes.length>limit*1.35)throw Error('原檔已變更')
 const blob=new Blob([Uint8Array.from(atob(file.bytes),c=>c.charCodeAt(0))],{type:row.mime})
 await pin(m.key,row.hash,blob)
 if(!current(m))throw Error('已切換來源')
 announce()
 return blob
}
export function pauseDirect(){localStorage.removeItem(opt)}
export async function direct(manual:boolean){
 const b=boundary()
 if(!b)throw Error('請在同步 B 區核對唯讀帳號與教材根目錄')
 const token=manual?await materialAction(()=>{}):auth.getValidToken('materials_readonly')
 if(!token)throw Error('唯讀教材連線待恢復，已下載內容可離線閱讀')
 const valid=()=>boundary()?.match===b.match&&auth.getValidToken('materials_readonly')===token&&localStorage.getItem(opt)===b.match
 if(manual&&b.match===boundary()?.match)localStorage.setItem(opt,b.match)
 const run=async()=>{
   if(!valid())return
   const prior=await books.get(b.match)
   if(!manual&&prior&&!prior.gen&&Date.now()-Date.parse(prior.time)<1800000)return
   if((await drive.fetchDriveAccountIdentity({accessToken:token})).accountKey!==b.config.accountKey||!valid())throw Error('教材帳號不符')
   const report=await drive.scanDriveFolderRecursive({accessToken:token,rootFolderId:b.config.rootFolderId,rootResourceKey:b.config.resourceKey,
     restrictFileShortcuts:true,rootFolderLabel:'教材',authMode:'drive_readonly',whitelistedExternalFolderIds:b.config.approvedFolders,concurrency:2})
   if(!valid()||report.isPartial||report.failedFolders?.some(f=>f.statusCode!==403&&f.statusCode!==404))throw Error('清冊未完成，保留上次版本')
   await saveUnifiedDriveInventory(report)
   const rows:Prepared[]=[]
   let skipped=0,failed=0,reused=0
   const time=report.scannedAt
   const commit=()=>publish({key:b.match,gen:0,time,rows,skipped,failed,reused,...changes(prior?.rows??[],rows)},valid)
   const unique=new Set<string>()
   const priority=schedulePriority()
   const queue=report.items.slice().sort((a,c)=>priority(c.folderPath+'/'+c.name)-priority(a.folderPath+'/'+a.name)||
     String(c.modifiedTime).localeCompare(String(a.modifiedTime)))
   for(const item of queue){
     if(!valid())throw Error('已停止更新，請確認教材授權')
     const id=item.resolvedTargetId||item.id
     if(unique.has(id))continue
     unique.add(id)
     if(!item.version||!item.canDownload||item.viewOnlyRestricted||item.indexStatus==='missing_or_revoked'||(item.sizeBytes??0)>limit){skipped++;continue}
     const paths=[...new Set([item.folderPath,...item.duplicatePaths??[]])].map(p=>p+'/'+item.name)
     const old=prior?.rows.find(e=>e.id===id&&e.version===item.version)
     if(old&&prior&&await checked(prior,old)){rows.push({...old,paths});reused++;continue}
     if(rows.length-reused+failed>=40){skipped++;continue}
     try{
       const file=await drive.fetchAuthorizedDriveMaterialContent({accessToken:token,item,prepareOnDevice:true,answerDocxOnly:/\.docx$/i.test(item.name)})
       if(!file.canDownload||!file.bytes||file.version!==item.version||file.bytes.length>limit){skipped++;continue}
       const hash=await computeBytesSha256(file.bytes)
       if(item.contentSha256&&item.contentSha256!==hash)throw Error()
       const mime=file.mode.includes('pdf')?'application/pdf':file.mimeType
       const pages:string[]=[]
       if(mime==='application/pdf'){
         const task=pdf.getDocument({data:file.bytes.slice()})
         const doc=await task.promise
         try{for(let i=1;i<=Math.min(doc.numPages,600)&&valid();i++){
           const page=await doc.getPage(i)
           pages.push((await page.getTextContent()).items.map(x=>'str' in x?x.str:'').join(' ').slice(0,18000))
         }}finally{await task.destroy()}
        }else if(file.mode==='docx_bytes'||file.mode==='pptx_bytes'){
         pages.push(...await officePages(file.bytes,file.mode==='pptx_bytes'))
       }else if(file.extractedText)pages.push(file.extractedText)
       if(!valid())break
       await pin(b.match,hash,new Blob([new Uint8Array(file.bytes)],{type:mime}))
       rows.push({id,version:item.version,paths,hash,handle:hash,mime,pages})
     }catch{failed++}
   }
   await commit()
 }
 return navigator.locks?navigator.locks.request(opt,run):run()
}
