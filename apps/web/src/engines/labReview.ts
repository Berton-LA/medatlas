import {unsupportedCell} from './histologyEvidence'
import type { LabSlideSpecimen as Spec, LabExtendedSpotterPoint as Point, LabImageAnnotation as Mask, LabOspeQuestion } from '../types/labModels'
import {practiceImage} from './ospeCourses'
import {getExpectedMaterialAccountKey} from './driveAction'
import { isStructure } from './slideMarks'
import { validPin,validBox } from './ospeScope'
import type { Hint, Sheet } from '../components/labVision'

export type Candidate = Hint & { clue?:string; extra?:boolean; differential?:string; status?:string; structureId?:string }
export type Pack = {model?:string; screened?:boolean; rejected?:number; maskScanned?:boolean; key:string; sha:string; pins:Candidate[]; labels:Hint[]}
export const keyFor=(s:Spec)=>JSON.stringify([getExpectedMaterialAccountKey(),s.courseId,s.id,s.sha256,s.updatedAt,maskVersion(s),'ospe-v2'])
export const allowedImage=(s:Spec)=>practiceImage(s)&&!s.isReferenceOnly&&!!s.sha256
export const maskVersion=(s:Spec)=>JSON.stringify(s.annotations?.filter(a=>a.kind==='answer_mask').map(a=>[a.u,a.v,a.w,a.h])||[])
export function safeForNewTarget(s:Spec){
 const review=s.spotterSafety
 return allowedImage(s)&&!!review?.safe&&review.sha===s.sha256&&review.masks===maskVersion(s)
}
export const norm=(v:string)=>v.normalize('NFKC').toLowerCase().trim().replace(/[\s‐‑–-]+/g,' ')
export function areaOf(b:number[],pad=.009){
 if(b.length!==4)return null
 const [x,y,w,h]=b
 if(![x,y,w,h].every(Number.isFinite)||w<=0||h<=0||x<0||y<0||x+w>1.00001||y+h>1.00001)return null
 const u=Math.max(0,x-pad),v=Math.max(0,y-pad)
 return {u,v,w:Math.min(1,x+w+pad)-u,h:Math.min(1,y+h+pad)-v}
}
type Location={u:number;v:number}
type Box=Location & {w?:number;h?:number}
export function covers(a:Box,p:Location,g=0){
 return p.u>=a.u-g&&p.v>=a.v-g&&p.u<=a.u+(a.w||0)+g&&p.v<=a.v+(a.h||0)+g
}
export function proposeMasks(s:Spec,labels:Hint[]){
 const existing=s.annotations.filter(a=>a.kind==='answer_mask'),out:Mask[]=[]
 for(const h of labels){
  const b=h.box&&areaOf(h.box)
  if(!b)continue
  const edge={u:b.u+b.w,v:b.v+b.h}
  if([...existing,...out].some(a=>covers(a,b,.00001)&&covers(a,edge,.00001)))continue
  out.push({...b,id:'mask9_'+s.id+'_'+[b.u,b.v,b.w,b.h].map(v=>v.toFixed(6)).join('_'),kind:'answer_mask',color:'#0f172a'})
 }
 return out
}
export function hasDuplicate(points:Point[],name:string,xy:Location){
 return points.some(p=>[p.nameEn,p.nameZh,...p.aliases].some(n=>norm(n)===norm(name))&&p.points.some(v=>Math.hypot(v.u-xy.u,v.v-xy.v)<.012))
}
export function mergeCandidates(spec:Spec,points:Point[],sheet?:Sheet,pack?:Pack){
 const labels=sheet&&spec.sha256===sheet.sha?sheet.labels:[]
 const batch=pack?.key===keyFor(spec)&&pack.sha===spec.sha256?pack:undefined
 const terms=[...labels,...(batch?.labels||[])].map(h=>norm(h.name)).filter(Boolean)
 const pins:Candidate[]=[]
 for(const h of [...labels,...(batch?.pins||[])] as Candidate[]){
  if(spec.courseId==='histology'&&!labels.includes(h)&&unsupportedCell(h.name+' '+(h.zh||''),h.clue||''))continue
   if(!h.pin||!isStructure(h.name)||h.clue?.includes("位置未核對"))continue
  const [u,v]=h.pin
  if(!validPin({u,v})||hasDuplicate(points,h.name,{u,v})||pins.some(a=>norm(a.name)===norm(h.name)&&a.pin&&Math.hypot(a.pin[0]-u,a.pin[1]-v)<.012))continue
  const name=norm(h.name)
  pins.push({...h,extra:!!h.extra&&!terms.some(t=>t===name||(t.length>3&&name.includes(t))||t.includes(name))})
 }
 return {pins,labels:[...labels,...(batch?.labels||[])]}
}
export type Review={
 snapshot:Spec; points:Point[]; picked:string[]; added:Candidate[]; masks:Mask[];
 topic:string; inspected:boolean; noText:boolean
}
export function reviewPlan(r:Review,s:Spec,pts:Point[],questions:LabOspeQuestion[],now:string){
 if(!r.inspected)throw Error('請先逐點核對並檢查遮罩預覽')
 if(!allowedImage(s)||keyFor(s)!==keyFor(r.snapshot)||s.updatedAt!==r.snapshot.updatedAt||s.unitName!==r.snapshot.unitName||
    JSON.stringify(s.annotations)!==JSON.stringify(r.snapshot.annotations))throw Error('切片已更新，請重新檢視')
 if(pts.length!==r.points.length||pts.some(p=>!r.points.some(a=>a.id===p.id&&JSON.stringify(a)===JSON.stringify(p))))
   throw Error('針點已變更，請重新檢視')
 const topic=r.topic.trim()
 if(!topic||topic==='未分類／待核對')throw Error('請指定考試單元')
 const masks=[...s.annotations.filter(a=>a.kind==='answer_mask'),...r.masks]
 if(masks.length===0&&(s.hasEmbeddedAnswerText||!r.noText))throw Error('請先補齊遮罩，或確認原圖無答案')
 const protect: Location[]=[...pts.filter(p=>p.verificationStatus!=='revoked'&&p.imageVersionHash===s.sha256).flatMap(p=>p.points),...questions.filter(q=>!q.imageVersionHash||q.imageVersionHash===s.sha256).flatMap(q=>q.subQuestions.flatMap(x=>x.locationSpots||[]))]
 const changed:Point[]=[]
 for(const id of new Set(r.picked)){
  const p=pts.find(q=>q.id===id)
  if(!p||p.specimenId!==s.id||p.courseId!==s.courseId||p.imageVersionHash!==s.sha256||
     p.verificationStatus!=='pending'||!(isStructure(p.nameEn)||isStructure(p.nameZh))||!p.points.length||!p.points.every(validPin))
    throw Error('無法核對此筆，請先確認名稱、針點與版本')
  const a=(p as import('./atlasTargets').Target).atlas
  // A previously pending model tier must follow a genuine, explicit human decision.
  // Preserve the originating model, evidence and all other version checks.
  if(a?.theoryOnly||a?.imageVersion&&a.imageVersion!==(s.driveVersion||s.sha256))throw Error('請核對原始版本與考點類型')
  changed.push({...p,...(a?.tier===3&&a.pixelProof?{atlas:{...a,tier:2}}:{}),topic:p.topic&&p.topic!=='未分類／待核對'?p.topic:topic,verificationStatus:'verified',updatedAt:now})
 }
 for(const h of r.added){
  const name=h.name.trim()
  if(h.status==='來源衝突'||h.status==='資料不足')throw Error('請先拒絕或依教材訂正有疑慮的候選')
  if(!h.pin||!isStructure(name)||!validPin({u:h.pin[0],v:h.pin[1]}))throw Error('請核對候選名稱與座標')
  const [u,v]=h.pin
  if(hasDuplicate([...pts,...changed],name,{u,v}))throw Error('同名同位置已存在，請取消重複項目')
  const id='lab9_'+crypto.randomUUID()
  protect.push({u,v})
  changed.push({id,specimenId:s.id,courseId:s.courseId,unitName:s.unitName,imageVersionHash:s.sha256,
   structureId:h.structureId?.trim()||norm(name),origin:h.from==='原圖箭頭'?'past_exam':'ai_suggested',verificationStatus:'verified',topic,aliases:[],nameEn:/[一-龥]/.test(name)?'':name,
   nameZh:/[一-龥]/.test(name)?name:(h.zh||''),points:[{id:id+'_tip',u,v}],acceptedRegions:[],
   identificationClues:h.clue||'',differentialPoints:h.differential||'',
   sourceRef:s.sourceMaterialTitle,sourcePageNum:s.sourcePageOrSlideNum,createdAt:now,updatedAt:now})
 }
 if(!changed.length&&!pts.some(p=>p.verificationStatus==='verified'&&p.imageVersionHash===s.sha256&&p.points.length&&p.points.every(validPin)))throw Error('請至少核對一個針點')
 for(const a of masks){
  if(a.kind!=='answer_mask'||!validBox({u:a.u,v:a.v,w:a.w||0,h:a.h||0})||protect.some(p=>covers(a,p)))
   throw Error('遮罩超界或覆蓋針尖，請調整位置')
 }
 if(new Set(masks.map(m=>m.id)).size!==masks.length)throw Error('遮罩重複')
 const updated:Spec={...s,annotations:[...s.annotations,...r.masks],hasEmbeddedAnswerText:masks.length>0,
   answerMaskConfirmed:true,verificationStatus:'mask_confirmed_exam_ready',updatedAt:now}
 updated.spotterSafety={sha:s.sha256,masks:maskVersion(updated),safe:true}
 return {updated,changed}
}

export function structureKey(p:Point){
 return norm(p.structureId||p.nameEn.trim()||p.nameZh)
}
export function independentGroups<T extends {specimen:Spec;extendedPoint?:Point}>(stations:T[]){
 const result=new Map<string,T[]>()
 for(const item of stations){
  const s=item.specimen,pt=item.extendedPoint
  if(!pt||!s.originImageGroupId||!s.sha256)continue
  const k=structureKey(pt)
  if(!k)continue
  const group=result.get(k)||[]
  if(group.some(a=>a.specimen.originImageGroupId===s.originImageGroupId||a.specimen.id===s.id||a.specimen.sha256===s.sha256))continue
  group.push(item);result.set(k,group)
 }
 for(const [k,g] of result)if(g.length<2)result.delete(k)
 return result
}
export function maskBlocks(s:Spec,p:Location){
 return s.annotations.some(a=>a.kind==='answer_mask'&&covers(a,p))
}
export async function recordIfLearning<T>(sandbox:boolean,write:(v:T)=>Promise<void>,value:T){
 if(!sandbox)await write(value)
}

export const namesOf=(p:Point)=>[structureKey(p),p.nameEn,p.nameZh,...p.aliases].filter(Boolean).map(norm)
export function checkedMasks(s:Spec){
 const masks=s.annotations.filter(a=>a.kind==='answer_mask')
 return !!s.answerMaskConfirmed&&(!s.hasEmbeddedAnswerText||masks.length>0)&&
   masks.every(a=>validBox({u:a.u,v:a.v,w:a.w||0,h:a.h||0}))
}
// Legacy confirmations can support masked self-tests only. Never treat missing safety
// metadata as a current review, or accept an explicit rejection or a changed mask.
export function legacyPracticePoints(s:Spec,all:Point[]){
 return !s.spotterSafety && allowedImage(s) ? checkedLocations(s,all) : []
}
export function eligiblePoints(s:Spec,all:Point[]){
 return safeForNewTarget(s) ? checkedLocations(s,all).filter(p=>!s.spotterSafety?.held?.includes(p.id)) : []
}
function checkedLocations(s:Spec,all:Point[]){
 if(s.verificationStatus!=='mask_confirmed_exam_ready'||!checkedMasks(s))return []
 return all.filter(p=>p.courseId===s.courseId&&p.specimenId===s.id&&p.imageVersionHash===s.sha256&&
  p.verificationStatus==='verified'&&!p.needsHigherMagOriginal&&!!(p.nameEn.trim()||p.nameZh.trim())&&
  p.points.length>0&&p.points.every(t=>validPin(t)&&!maskBlocks(s,t)))
}
// Distinct identifiers AND distinct checked synonyms. One station per structure.
export function alternatives(s:Spec,all:Point[],exclude:string[]=[]){
 const out:Point[]=[]
 const reserved=new Set(exclude.map(norm).filter(Boolean))
 for(const p of eligiblePoints(s,all)){
  const names=namesOf(p)
  if(names.some(n=>reserved.has(n)))continue
  out.push(p)
  names.forEach(n=>reserved.add(n))
 }
 return exclude.some(Boolean)||out.length>1?out:[]
}
