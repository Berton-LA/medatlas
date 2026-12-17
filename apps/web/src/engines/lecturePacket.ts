import {db} from '../db/medatlasDb'
import {owner} from './occlusion'
import {isStructure} from './slideMarks'
import type {Point,Spec,Rect,XY} from './atlasTargets'
import {validBox,validPin} from './ospeScope'
import {allowedImage,covers} from './labReview'
import {decoded,seal} from './examPixels'
import {safeError} from './pinAudit'
import {computeBytesSha256} from './materialBlobSync'

export type Pin=XY&{zh:string;en:string;kind:'細胞'|'構造';clue:string;box:Rect}
export type Leaf={id:string;sha:string;page:number;source:string;width:number;height:number;style:'切片'|'示意圖'|'索引';note:string;pins:Pin[];masks:Rect[]}
export type Packet={schema:'medatlas-local-pins-v1';pages:Leaf[]}
const good=(a:unknown,n=180)=>typeof a==='string'&&!!a.trim()&&a.length<=n&&!/[\u0000-\u001f]/.test(a)
const rectangle=(b:Rect)=>!!b&&[b.u,b.v,b.w,b.h].every(Number.isFinite)&&validBox(b)
const near=(a:XY,b:XY)=>Math.hypot(a.u-b.u,a.v-b.v)<.009
export function parsePacket(input:string):Packet{
 const bad=()=>Error('候選檔格式、頁碼或座標不符，請重新選檔')
 if(input.length>2_000_000)throw bad()
 const p=JSON.parse(input) as Packet
 if(p?.schema!=='medatlas-local-pins-v1'||!Array.isArray(p.pages)||!p.pages.length||p.pages.length>100)throw bad()
 const seen=new Set<string>()
 for(const l of p.pages){
  if(!l||!good(l.id)||!good(l.source,300)||!good(l.note)||seen.has(l.id)||seen.has(l.sha)||!/^[0-9a-f]{64}$/.test(l.sha)||
    ![l.page,l.width,l.height].every(v=>Number.isSafeInteger(v)&&v>0)||!['切片','示意圖','索引'].includes(l.style)||
    !Array.isArray(l.pins)||l.pins.length>16||!Array.isArray(l.masks)||l.masks.length>50||!l.masks.every(rectangle)||
    (l.style==='索引'&&!!l.pins.length))throw bad()
  seen.add(l.id);seen.add(l.sha)
  for(const [i,t] of l.pins.entries()){
   if(!t||!good(t.zh,80)||!good(t.en,80)||!isStructure(t.zh)||!isStructure(t.en)||!good(t.clue)||!['細胞','構造'].includes(t.kind)||
     !validPin(t)||!rectangle(t.box)||!covers(t.box,t)||t.box.w*t.box.h>.15||l.pins.slice(0,i).some(b=>near(b,t))||
     l.masks.some(b=>covers(b,t,.003)))throw bad()
  }
 }
 return p
}
export function matchLeaf(l:Leaf,s?:Spec){
 return !!s&&s.id===l.id&&s.courseId==='histology'&&s.sourceMaterialTitle===l.source&&s.sourcePageOrSlideNum===l.page&&
   s.sha256===l.sha&&!!s.imageBlob?.size&&allowedImage(s)
}
function box({u,v,w,h}:Rect){return {u,v,w,h}}
export function proposal(l:Leaf,s:Spec,t:Pin,now:string):Point{
 if(!matchLeaf(l,s)||l.style!=='切片'||!l.pins.includes(t))throw Error('僅能加入相同圖版的切片候選')
 const id='zz_lecture_'+String(l.page).padStart(6,'0')+'_'+String(l.pins.indexOf(t)).padStart(2,'0')+'_'+crypto.randomUUID()
 return {id,specimenId:s.id,courseId:s.courseId,unitName:s.unitName,imageVersionHash:s.sha256,
  origin:'textbook_extension',verificationStatus:'pending',nameEn:t.en,nameZh:t.zh,aliases:[],
  identificationClues:t.kind+' · '+t.clue,differentialPoints:l.note,sourceRef:s.sourceMaterialTitle,sourcePageNum:l.page,
  points:[{id:id+'_tip',u:t.u,v:t.v}],acceptedRegions:[],lectureDraft:{region:box(t.box),masks:l.masks.map(box)},
  createdAt:now,updatedAt:now}
}
export type Check={leaf:Leaf;s?:Spec;reason:string;checks:string[];exists:boolean[];ms:number}
export async function checkLeaves(data:Packet,scope:string,progress:(v:number)=>void,signal:AbortSignal){
 const result:Check[]=[]
 for(const leaf of data.pages){
  signal.throwIfAborted()
  if(scope!==owner())throw Error('帳號已改變')
  const start=performance.now(),s=await db.labSpecimens.get(leaf.id)
  const checks:string[]=[],exists:boolean[]=[]
  let reason=''
  try{
   if(!s||!matchLeaf(leaf,s))throw Error('課程、來源頁、圖版或檔案不符')
   const blob=s.imageBlob!
   if(await computeBytesSha256(new Uint8Array(await blob.arrayBuffer()))!==leaf.sha)throw Error('原圖內容與 SHA 不符')
   await decoded(blob,async im=>{if(im.naturalWidth!==leaf.width||im.naturalHeight!==leaf.height)throw Error('原圖尺寸不符')})
   const prior=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
   let blocked=''
   if(leaf.style==='切片')try{await seal(s)}catch(e){blocked=safeError(e)}
   for(const pin of leaf.pins){
    exists.push(prior.some(p=>p.points.some(t=>near(t,pin))))
    if(leaf.style!=='切片'){checks.push('示意圖，僅對照');continue}
    if(blocked){checks.push(blocked);continue}
    try{await seal(s,[pin]);checks.push('圖面初檢通過')}catch(e){checks.push(safeError(e))}
   }
  }catch(e){reason=e instanceof Error?e.message:'無法檢查'}
  result.push({leaf,s:reason?undefined:s,reason,checks,exists,ms:Math.round(performance.now()-start)})
  progress(result.length)
 }
 if(scope!==owner())throw Error('帳號已改變')
 return result
}
export async function filePending(rows:Check[],scope:string){
 const now=new Date().toISOString()
 let count=0
 await db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints],async()=>{
  for(const r of rows){
   const {leaf:l}=r
   if(!r.s||r.reason||l.style!=='切片')continue
   const s=await db.labSpecimens.get(l.id)
   if(!s||!matchLeaf(l,s)||r.s.updatedAt!==s.updatedAt||owner()!==scope)throw Error('圖版或帳號變更，整批取消')
   const points=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
   for(const t of l.pins){
    if(points.some(p=>p.points.some(q=>near(q,t))))continue
    const p=proposal(l,s,t,now)
    await db.labExtendedSpotterPoints.add(p)
    points.push(p);count++
   }
  }
  if(owner()!==scope)throw Error('帳號已變更，整批取消')
 })
 return count
}
