import {db} from '../db/medatlasDb'
import {owner} from './occlusion'
import {digest} from './pageEvidence'
import {allowedImage,covers,norm} from './labReview'
import {sha} from './atlasScan'
import {decoded} from './examPixels'
import {validBox,validPin} from './ospeScope'
import {isStructure} from './slideMarks'
import {holdPlate} from './safeFrames'
import {importViews,parseLayout,preflight,type Plan} from './studio'
import type {Point,Spec,Rect,XY} from './atlasTargets'
type Reference={image:string;id:string;hash:string;course:string;source:string;page:number;en:string;zh:string;aliases?:string[];cell:boolean;tip:XY;tail:XY}
type Plate={data:string;sha:string;crop:Rect}
type Pack={schema:'local-plates/1';images:Record<string,Plate>;entries:Reference[]}
export function mapToPlate(p:XY,b:Rect){
 if(!validPin(p)||!validBox(b)||!covers(b,p))throw Error('箭尖不在此視野')
 return {u:(p.u-b.u)/b.w,v:(p.v-b.v)/b.h}
}
export function comparePixels(a:Uint8ClampedArray,b:Uint8ClampedArray){
 if(a.length!==b.length||a.length<4096||a.length%4)return false
 let ok=0,sum=0,sum2=0
 for(let i=0;i<b.length;i+=4){
  const v=b[i+1]
  sum+=v;sum2+=v*v
  if(Math.max(...[0,1,2].map(k=>Math.abs(a[i+k]-b[i+k])))<=32)ok++
 }
 const n=a.length/4
 return ok/n>=.85&&sum2/n-(sum/n)**2>49
}
async function checkPhoto(s:Spec,b:Plate,user:string){
 if(!s.imageBlob||await sha(s.imageBlob)!==s.sha256||!b?.data||b.data.length>12000000||!validBox(b.crop))throw Error('來源版本錯誤')
 const blob=new Blob([Uint8Array.from(atob(b.data),x=>x.charCodeAt(0))],{type:'image/webp'})
 const sample=(image:Blob,crop?:Rect)=>decoded(image,async im=>{
  const c=document.createElement('canvas'),g=c.getContext('2d')!
  c.width=c.height=96
  const {u,v,w,h}=crop||{u:0,v:0,w:1,h:1}
  g.imageSmoothingQuality='high'
  g.drawImage(im,u*im.naturalWidth,v*im.naturalHeight,w*im.naturalWidth,h*im.naturalHeight,0,0,96,96)
  return g.getImageData(0,0,96,96).data
 })
 if(!comparePixels(await sample(s.imageBlob,b.crop),await sample(blob)))throw Error('局部內容未對齊')
 await holdPlate(s,blob,b.sha,user)
}
export async function importPlates(json:string,user:string,progress:(s:string)=>void,review?:(rows:string[][])=>void){
 const a=JSON.parse(json) as Pack
 if(a?.schema!=='local-plates/1'||!Array.isArray(a.entries)||!a.entries.length||a.entries.length>1500||!a.images)throw Error('不支援的定位包')
 let skipped=0,added=0
 const bc=new Map<string,string>(),plans:Plan[]=[],audit:string[][]=[]
 for(const [i,x] of a.entries.entries()){
  if(user!==owner())throw Error('帳號切換，請重新載入')
  progress('逐點核對同版教材與乾淨視野 '+(i+1)+' / '+a.entries.length)
  const note=(reason:string)=>{audit.push([String(i+1),reason]);skipped++}
  const s=await db.labSpecimens.get(x.id),b=a.images[x.image]
  if(!s||!allowedImage(s)||s.sha256!==x.hash||x.source!==s.sourceMaterialTitle||s.courseId!==x.course||
   !Number.isInteger(x.page)||x.page<1||s.sourcePageOrSlideNum!==x.page||!isStructure(x.zh)||!isStructure(x.en)||
   !validPin(x.tip)||!validPin(x.tail)||Math.hypot(x.tip.u-x.tail.u,x.tip.v-x.tail.v)<.04||!b){note('請核對圖版、科目、來源頁、構造名稱及箭頭長度');continue}
  if(!validBox(b.crop)||!covers(b.crop,x.tip)){note('箭尖不在配對視野');continue}
  const key=JSON.stringify([s.id,x.image])
  if(!bc.has(key)){
   try{await checkPhoto(s,b,user);bc.set(key,'')}catch(e){bc.set(key,e instanceof Error&&['來源版本錯誤','局部內容未對齊'].includes(e.message)?e.message:'無法驗證底圖，請檢查檔案或空間')}
  }
  if(bc.get(key)){note(bc.get(key)!);continue}
  const {u,v}=x.tip
  const r={u:u-.013,v:v-.016,w:.026,h:.032}
  const id='zzv_'+await digest([x.id,x.hash,b.sha,u,v,x.en,x.zh])
  const now=new Date().toISOString()
  const others=a.entries.filter(t=>t.image===x.image&&t.en!==x.en).map(t=>t.en)
  const prior=await db.labExtendedSpotterPoints.get(id)
  const pos=mapToPlate(x.tip,b.crop)
  const p:Point=prior||{id,specimenId:s.id,courseId:s.courseId,unitName:s.unitName,imageVersionHash:s.sha256,origin:'textbook_extension',
   verificationStatus:'pending',nameEn:x.en,nameZh:x.zh,aliases:(x.aliases||[]).filter(v=>isStructure(v)&&v.length<90).slice(0,10),
   identificationClues:(x.cell?'細胞':'構造')+' · 原頁箭尾連至標籤，底圖內相對位置 '+Math.round(pos.u*100)+'% / '+Math.round(pos.v*100)+'%。請與原頁核對。',
   differentialPoints:others.length?'同視野可比較 '+others.join('、'):'待補辨識特徵',sourceRef:x.source,sourcePageNum:x.page,
   points:[{id:id+'_tip',u,v}],acceptedRegions:[],lectureDraft:{region:r,masks:[]},createdAt:now,updatedAt:now}
  const plan:Plan={spec:s.id,hash:s.sha256,stamp:s.updatedAt,id,updated:p.updatedAt,title:x.en+'|'+x.zh,tip:{u,v},source:x.source,page:x.page,plate:b.sha,
   crop:b.crop,masks:[],zones:[{box:r}],reason:'',note:'原頁箭頭連線與底圖像素配對，中文為暫譯。定位框是建議範圍。'}
  const blocked=!validBox(r)?'反向範圍越界':preflight(s,p,plan)
  if(blocked||p.verificationStatus!=='pending'||p.createdAt!==p.updatedAt){note(blocked||'保留既有核對或訂正');continue}
  const saved=await db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints],async()=>{
   const current=await db.labSpecimens.get(s.id)
   if(!current||current.updatedAt!==s.updatedAt||current.sha256!==s.sha256||user!==owner())throw Error('圖版已更新，請重讀')
   const all=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
   if(all.some(q=>q.id===id))return true
   if(all.some(q=>q.points.some(t=>Math.hypot(t.u-u,t.v-v)<.012)||norm(q.nameEn)===norm(x.en)&&q.verificationStatus==='revoked'))return false
   await db.labExtendedSpotterPoints.add(p);added++;return true
  })
  if(saved)plans.push(plan);else note('位置重複或已有撤銷紀錄')
 }
 if(plans.length)await importViews(parseLayout(JSON.stringify({schema:'ospe-local-views/1',plans})),user)
 if(user!==owner())throw Error('帳號已切換')
 review?.(audit)
 return '已配對 '+plans.length+' 筆，新增待核 '+added+' 筆，略過 '+skipped+' 筆。未核准任何答案。'
}
