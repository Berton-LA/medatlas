import {onPhone,remoteOnly} from './platform'
import type {VideoAsset,VideoBookmark,TranscriptSegment,SyncEvent} from '../types/models'
import {parseAuthorizedVttOrSrt} from './videoBookmarkEngine'
import {db} from '../db/medatlasDb'
import {getInMemoryMaterialReadToken,DRIVE_MATERIAL_SCOPE_READONLY} from './driveMaterialLibrary'

export type Chapter={startSec:number;title:string;page?:number;basis:string}
export type LectureInfo={untimed?:string;availability?:string;version:string;hash:string;course:string;block:string;teacher:string;date:string;lesson:string;
 chapters:Chapter[];material?:string;boundVersion?:string;drive?:string;worker?:string;workerRevision?:string;changed?:boolean;frames?:boolean;pages?:number;pageKind?:'pdf'|'pptx';clock?:'recording'|'video'}
export type Lecture=VideoAsset&{lecture:LectureInfo}
export type Job={id:string;title:string;revision:string;hash:string;changed:boolean;status:string;progress:number;eta?:number;error:string}
export type Index={revision?:string;pageKind?:'pdf'|'pptx';clock?:'recording'|'video';durationSec:number;chapters:Chapter[];segments:TranscriptSegment[];source:TranscriptSegment['source'];playable:boolean;frames:boolean;pages:number}
export const endpoint='http://127.0.0.1:8765'
export function clean(s:unknown,max=200){
 if(typeof s!=='string'||s.length>max||/(?:data:|blob:|(?:https?|file):|[A-Z]:[\\/]|\\\\|(?:token|signature|code|key|auth)=|Bearer\s|<html|<script|[a-z0-9+/]{250,})/i.test(s))throw Error('請移除路徑、網址、登入資訊或超長內容')
 return s.trim()
}
export function sourceLink(input:string){
 try{
  const u=new URL(input)
  if(u.origin!=='https://eclass.ndmutsgh.edu.tw'||u.username||u.password||!/^\/(?:[a-z\d_-]{1,32}\/)*[a-z\d_.-]{1,40}\/?$/i.test(u.pathname)||
   /(?:login|sso|cookie|token|auth|credential|sign|session|download|password|\/[a-f\d]{18})/i.test(u.pathname))return ''
  return u.origin+u.pathname
 }catch{return ''}
}
export async function digest(s:string){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
export const validID=(x:unknown):x is string=>typeof x==='string'&&/^[\w.-]{1,150}$/.test(x)&&x!=='.'&&x!=='..'
export function emptyLecture(title:string,id:string=crypto.randomUUID()):Lecture{
 return {id:'lecture-'+id,title:clean(title)||'新講次',platform:'local_authorized',videoRef:'',subject:'INT',captionStatus:'unchecked',
  lecture:{version:'pending',hash:'',course:'',block:'',teacher:'',date:'',lesson:'',chapters:[]},segments:[]}
}
export function normalize(v:Lecture):Lecture{
 const l=v.lecture,d=v.durationSec
 if(!validID(v.id)||!validID(l.version)||!Array.isArray(v.segments)||v.segments.length>40000||
    (d!==undefined&&(!Number.isFinite(d)||d<0||d>86400))||l.chapters.length>2500)throw Error('內容或版本無效')
 const time=(n:number)=>Number.isFinite(n)&&n>=0&&n<=(d||86400)+.05
 const segments=v.segments.map((s,i)=>{
  if(!time(s.startSec)||!time(s.endSec)||s.startSec>=s.endSec||!clean(s.textOriginal,4000))throw Error('字幕時間或原稿無效')
  const source:TranscriptSegment['source']=s.source==='local_whisper_authorized'?s.source:'manual_vtt_srt'
  return {id:l.version+'-'+i,startSec:s.startSec,endSec:s.endSec,textOriginal:clean(s.textOriginal,4000),
   textEdited:s.textEdited?clean(s.textEdited,4000):undefined,source,needsReview:s.needsReview!==false}
 })
 const chapters=l.chapters.map(s=>{
  if(!time(s.startSec)||(s.page!=null&&(!Number.isInteger(s.page)||s.page<1||s.page>(l.pages||10000))))throw Error('章節時間或頁碼無效')
  return {startSec:s.startSec,title:clean(s.title),basis:clean(s.basis||'待核對'),page:s.page||undefined}
 }).sort((a,b)=>a.startSec-b.startSec)
 return {id:v.id,platform:v.platform==='campus_link'?'campus_link':'local_authorized',videoRef:'',durationSec:d,title:clean(v.title),
  lastCheckedAt:v.lastCheckedAt?clean(v.lastCheckedAt):undefined,subject:['INT','MUS','IMMUNO_MICRO'].includes(v.subject)?v.subject:'INT',
  captionStatus:segments.some(s=>s.needsReview)?'time_pending_review':segments.length?'verified_by_user':'no_captions',segments,
  lecture:{version:l.version,hash:/^[a-f0-9]{64}$/.test(l.hash)?l.hash:'',course:clean(l.course),block:clean(l.block),teacher:clean(l.teacher),
   date:clean(l.date),lesson:clean(l.lesson),material:validID(l.material)?l.material:undefined,boundVersion:validID(l.boundVersion)?l.boundVersion:undefined,drive:validID(l.drive)?l.drive:undefined,
   worker:validID(l.worker)?l.worker:undefined,workerRevision:validID(l.workerRevision)?l.workerRevision:undefined,changed:!!l.changed,frames:!!l.frames,pageKind:l.pageKind==='pptx'||l.pageKind==='pdf'?l.pageKind:undefined,pages:Number.isSafeInteger(l.pages)?l.pages:0,
   availability:l.availability?clean(l.availability):undefined,untimed:l.untimed?clean(l.untimed,500000):undefined,clock:l.clock==='recording'?'recording':'video',chapters}}
}
export function syncBookmark(b:VideoBookmark){
 if(!validID(b.id)||!validID(b.videoId)||!validID(b.eventId)||!Number.isFinite(b.timestampSec)||b.timestampSec<0)throw Error('書籤無效')
 return {id:b.id,eventId:b.eventId,videoId:b.videoId,timestampSec:b.timestampSec,tag:b.tag==='teacher_emphasized'||b.tag==='confused'?b.tag:'make_question',
  materialId:validID(b.materialId)?b.materialId:undefined,pageNum:Number.isSafeInteger(b.pageNum)?b.pageNum:undefined,knowledgePointIds:b.knowledgePointIds.filter(validID),
  createdAt:clean(b.createdAt),note:clean(b.note,2500),version:validID(b.version)?b.version:undefined} as VideoBookmark
}
export function mergeLecture(local:Lecture|undefined,incoming:Lecture){
 const next=normalize(incoming)
 if(!local)return next
 const old=normalize(local)
 if(old.lecture.version!==next.lecture.version)return {...old,lecture:{...old.lecture,changed:true}}
 const latest=(old.lastCheckedAt||'')>(next.lastCheckedAt||'')?old:next
 return {...latest,segments:old.segments.map((s,i)=>{
  const r=next.segments[i]
  if(!r||r.textOriginal!==s.textOriginal||s.startSec!==r.startSec||s.endSec!==r.endSec)return {...s,needsReview:true}
  if(s.textEdited&&r.textEdited&&s.textEdited!==r.textEdited)return {...s,needsReview:true}
  return s.textEdited?s:r
 })}
}
export function portable<T extends {events:SyncEvent[];snapshot:{data:{syncEvents:SyncEvent[];videoAssets:VideoAsset[];videoBookmarks:VideoBookmark[]}}}>(x:T){
 const data=x.snapshot.data
 const trim=(e:SyncEvent)=>e.entityType==='subtitle'&&e.entityId.startsWith('lecture-')?{...e,payload:{id:e.entityId,fromSnapshot:true}}:
 e.entityType==='bookmark'&&(e.payload as VideoBookmark)?.videoId?.startsWith('lecture-')?{...e,payload:syncBookmark(e.payload as VideoBookmark)}:e
 return {...x,events:x.events.map(trim),snapshot:{...x.snapshot,data:{...data,syncEvents:data.syncEvents.map(trim),
  videoAssets:data.videoAssets.map(v=>v.id.startsWith('lecture-')?normalize(v as Lecture):v),
  videoBookmarks:data.videoBookmarks.map(b=>b.videoId.startsWith('lecture-')?syncBookmark(b):b)}}}
}
export async function saveLecture(v:Lecture,deviceId:string){
 const createdAt=new Date().toISOString(),next=normalize({...v,lastCheckedAt:createdAt})
 await db.transaction('rw',db.videoAssets,db.syncEvents,async()=>{
  const old=await db.videoAssets.get(v.id) as Lecture|undefined
  if(old?.lecture&&old.lecture.version!==next.lecture.version&&old.segments.length){
   const archive=old.id.slice(0,126)+'.'+old.lecture.version.slice(0,20)
   if(!await db.videoAssets.get(archive))await db.videoAssets.put({...old,id:archive,title:'歷史版 · '+old.title,lecture:{...old.lecture,changed:true}})
   next.lecture.changed=true
  }
  await db.videoAssets.put(next)
  await db.syncEvents.add({entityType:'subtitle',eventId:crypto.randomUUID(),entityId:v.id,createdAt,deviceId,op:'upsert',payload:{id:v.id,fromSnapshot:true}})
 })
 return next
}
export function parseText(raw:string){
 if(!raw||raw.length>8000000||/<(?:html|script|form)\b/i.test(raw))throw Error('拒絕無效字幕')
 const list=parseAuthorizedVttOrSrt(raw)
 if(!list.length||list.length!==(raw.match(/-->/g)||[]).length||list.some(s=>s.startSec>=s.endSec))throw Error('請使用有效的 VTT／SRT 時間碼')
 return list.map(s=>({...s,needsReview:true}))
}
function stamp(n:number){
 const k=Math.round(1000*n),p=(x:number)=>String(Math.floor(x)).padStart(2,'0')
 return p(k/3600000)+':'+p(k/60000%60)+':'+p(k/1000%60)+'.'+String(k%1000).padStart(3,'0')
}
export function exportText(v:Lecture,format:string,edited:boolean){
 if(format==='json')return JSON.stringify(normalize(v),null,2)
 const srt=format==='srt',at=(s:number)=>srt?stamp(s).replace('.',','):stamp(s)
 return (srt?'':'WEBVTT\n\n')+v.segments.map((s,i)=>(srt?(i+1)+'\n':'')+at(s.startSec)+' --> '+at(s.endSec)+'\n'+(edited&&s.textEdited||s.textOriginal)).join('\n\n')+'\n'
}
let auth='',generation=0
export const workerHeaders=():Record<string,string>=>auth?{Authorization:'Bearer '+auth}:{}
export async function worker<T>(path:string,body?:string):Promise<T>{
 if(onPhone())throw Error(remoteOnly)
 const epoch=generation
 const r=await fetch(endpoint+path,{method:body===undefined?'GET':'POST',body,headers:workerHeaders(),credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)})
 if(epoch!==generation)throw Error('連線已更換')
 if(!r.ok)throw Error(r.status===401?'配對過期，請重新配對':r.status===404?'助手找不到講次，請重掃核准目錄':r.status===409?'工作忙碌或版本變更，請重新整理':'助手未授權或版本過舊')
 const result=await r.json() as T
 if(epoch!==generation)throw Error('連線已更換')
 return result
}
export async function pair(code:string){
 const attempt=++generation
 auth=''
 // Never replay a pairing code. Only the read-only readiness probe may retry.
 for(let i=0;i<3;i++){
  try{
   const h=await worker<{worker_bind:string;ready?:boolean}>('/api/health')
   if(h.worker_bind!=='127.0.0.1'||h.ready===false)throw Error('影音助手尚未就緒')
   break
  }catch(e){
   if(i===2||generation!==attempt||onPhone()||!(e instanceof TypeError))throw e
   await new Promise(r=>setTimeout(r,350*(i+1)))
  }
 }
 if(attempt!==generation)throw Error('配對已取消')
 const {token}=await worker<{token:string}>('/pair',code)
 if(attempt!==generation||!token)throw Error('配對無效')
 auth=token
}
export function disconnect(){generation++;auth=''}
export async function readyIndex(job:Job){
 const epoch=generation
 for(let i=0;i<3;i++){
  if(epoch!==generation)throw Error('連線已更換')
  try{
   const result=await worker<Index>('/index/'+job.id)
   if(result.revision&&result.revision!==job.revision)throw Error('講次已改版，請重載清單再核對')
   return result
  }catch(e){
   if(i===2||!(e instanceof TypeError||e instanceof Error&&/講次，請重掃|工作忙碌/.test(e.message)))throw e
   await new Promise(r=>setTimeout(r,400*(i+1)))
  }
 }
 throw Error('等待講次就緒逾時')
}
export function watchStream(v:Lecture,drive:boolean,fail:(msg:string)=>void){
 if(!drive&&onPhone())throw Error(remoteOnly)
 const sw=navigator.serviceWorker
 if(!sw?.controller)throw Error('請在線上重新載入一次，讓安全播放器啟用。')
 const nonce=crypto.randomUUID(),rev=v.lecture.workerRevision||v.lecture.version
 let stopped=false
 async function serve(ev:MessageEvent){
  if(ev.data?.type!=='lecture-range'||ev.data?.nonce!==nonce||ev.source!==sw.controller)return
  const port=ev.ports[0]
  try{
   const {drive:id,worker:key}=v.lecture
   const t=getInMemoryMaterialReadToken()
   if(drive&&(!id||!t?.grantedScope.includes(DRIVE_MATERIAL_SCOPE_READONLY)))throw Error('請在同步設定重新授權 Drive 唯讀權限')
   if(!drive&&(!key||!auth))throw Error('請在這台 Windows 電腦配對影音助手')
   const target=drive?'https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id!)+'?alt=media':endpoint+'/video/'+key
   const range=/^bytes=(\d+)-(\d*)$/.exec(ev.data.range)
   if(!range)throw Error('瀏覽器要求的範圍無效')
   const start=Number(range[1]),end=Math.min(range[2]?Number(range[2]):Infinity,start+1024*1024-1)
   const r=await fetch(target,{headers:{Range:'bytes='+start+'-'+end,...(drive?{Authorization:'Bearer '+t!.accessToken}:{...workerHeaders(),'X-Revision':rev})},redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(18000)})
   const content=r.headers.get('Content-Range')||''
   const parsed=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(content)
   const length=Number(r.headers.get('Content-Length'))
   if(r.status!==206||!parsed||+parsed[1]!==start||+parsed[2]>end||+parsed[2]>=+parsed[3]||length<1||length>1048576||length!==+parsed[2]-start+1){
    await r.body?.cancel()
    throw Error('無法分段讀取 '+r.status+'，請確認授權與檔案版本')
   }
   const bytes=await r.arrayBuffer()
   if(stopped||bytes.byteLength!==length)throw Error('播放已中止')
   port.postMessage({bytes,content,mime:drive?r.headers.get('Content-Type'):'video/mp4'},[bytes])
  }catch(e){port.postMessage({error:true});if(!stopped)fail((e as Error).message+'。請檢查本機網路權限或改用授權檔案。')}
 }
 sw.addEventListener('message',serve)
 return {src:new URL('./_lecture/'+nonce,document.baseURI).href,stop(){stopped=true;sw.removeEventListener('message',serve)}}
}
