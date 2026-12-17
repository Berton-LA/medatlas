import {db} from '../db/medatlasDb'
import type {Spec,Point,Rect,Question,XY} from './atlasTargets'
import type {LabImageAnnotation} from '../types/labModels'
import {owner} from './occlusion'
import {seal,reviewedMasks} from './examPixels'
import {inspect} from './practiceAudit'
import {layoutKey} from './pinCorrections'
import {allowedImage,covers,eligiblePoints,maskVersion,reviewPlan} from './labReview'
import {validBox,validPin} from './ospeScope'
import {numberPoints,safeError} from './pinAudit'

export type Group={scope:string;s:Spec;points:Point[];numbers:string[];bank:Question[];revision:number}
import {replaceManual} from './maskVersioning'
export type Draft={replacement?:LabImageAnnotation[];masks:LabImageAnnotation[];excluded:number[];boxes:Record<string,Rect>;moves?:Record<string,XY>;cut?:'split'|'shrink';combine?:boolean}
export type Decision=Draft&{picked:string[];topic:string;inspected:boolean;noText:boolean}
export async function loadGroup(name:string,scope:string,expected?:string){
 const records=numberPoints(await db.labExtendedSpotterPoints.toArray()).filter(row=>row.group===name)
 if(!records.length)throw Error('找不到標記，請重新盤點')
 const id=records[0].p.specimenId
 if(expected&&JSON.stringify(records.map(x=>[x.p.id,x.p.specimenId,x.p.imageVersionHash,x.p.updatedAt]))!==expected)throw Error('針點清冊已改版，請重新盤點')
 const s=await db.labSpecimens.get(id)
 if(!s||!allowedImage(s)||!s.imageBlob)throw Error('缺原圖或非可考圖版，請回圖庫補件')
 const bank=await db.labOspeQuestions.where('specimenId').equals(id).toArray()
 const {revision}=await reviewedMasks(s)
 if(scope!==owner())throw Error('帳號已切換')
 return {scope,s,points:records.map(x=>x.p),numbers:records.map(x=>x.no),bank,revision}
}
export const compatible=(s:Spec,p:Point)=>p.specimenId===s.id&&p.courseId===s.courseId&&p.imageVersionHash===s.sha256&&
 ['pending','verified'].includes(p.verificationStatus)&&!p.needsHigherMagOriginal&&p.points.length>0&&p.points.every(validPin)
export const movable=(s:Spec,p:Point)=>compatible(s,p)&&p.points.length===1&&!p.acceptedRegions.length&&!p.linkedQuestionId&&!p.sharedLocationGroupId
export function positions(s:Spec,points:Point[],draft:Draft){
 return points.map(p=>{
  const xy=draft.moves?.[p.id]
  if(!xy)return p
  if(!movable(s,p)||!validPin(xy))throw Error('請在原編輯器調整有連結或多位置的標記')
  return {...p,points:[{...p.points[0],u:xy.u,v:xy.v}]}
 })
}
export const staged=(s:Spec,masks:LabImageAnnotation[])=>{
 const annotations=[...s.annotations,...masks]
 return {...s,annotations,hasEmbeddedAnswerText:annotations.some(m=>m.kind==='answer_mask'),answerMaskConfirmed:true}
}
export async function inspectDraft(group:Group,draft:Draft){
 const s=staged(replaceManual(group.s,draft),draft.masks)
 const scan=await inspect(s)
 const layout=layoutKey(scan)
 const tips=positions(s,group.points,draft).filter(p=>compatible(s,p)).flatMap(p=>p.points.map(({u,v})=>({u,v})))
 const correction=draft.excluded.length||draft.combine||draft.cut?{layout,excluded:draft.excluded,cut:draft.cut,combine:draft.combine,tips}:undefined
 // In-memory raster only. No candidate statuses or stored flags are touched here.
 const preview={...s,spotterSafety:{sha:s.sha256,masks:maskVersion(s),safe:true,correction}}
 const errors=new Map<string,string>()
 let blob:Blob|undefined,problem=''
 try{
  blob=await seal(preview)
  for(const p of positions(s,group.points,draft)){
   if(!compatible(s,p)){errors.set(p.id,'狀態、倍率、座標或圖版不符');continue}
   try{await seal(preview,p.points)}catch(e){errors.set(p.id,safeError(e))}
  }
 }catch(e){problem=safeError(e)}
 if(group.scope!==owner())throw Error('帳號已切換')
 return {scan,layout,blob,errors,problem,correction,revision:JSON.stringify([draft.moves,draft.masks,draft.excluded,...draft.replacement?[draft.replacement]:[],...draft.cut||draft.combine?[draft.cut,draft.combine]:[]])}
}
export type Preview=Awaited<ReturnType<typeof inspectDraft>>
const meta=(s:Spec)=>JSON.stringify({...s,imageBlob:[s.imageBlob?.size,s.imageBlob?.type]})
export function prepare(group:Group,d:Decision,view:Preview,s:Spec,pts:Point[],bank:Question[],now:string){
 if(!view.blob||view.problem||group.scope!==owner()||meta(group.s)!==meta(s)||JSON.stringify(group.bank)!==JSON.stringify(bank))
  throw Error('圖面、帳號或題庫已變更，請重開核對')
 if(view.revision!==JSON.stringify([d.moves,d.masks,d.excluded,...d.replacement?[d.replacement]:[],...d.cut||d.combine?[d.cut,d.combine]:[]]))throw Error('調整後請重新檢查預覽')
 if(d.picked.some(id=>view.errors.has(id)))throw Error('所選針點仍有阻擋')
 s=replaceManual(s,d)
 const {updated,changed}=reviewPlan({snapshot:s,points:group.points,...d,added:[]},s,pts,bank,now)
 const all=positions(s,pts.map(p=>changed.find(x=>x.id===p.id)||p),d)
 const held=all.filter(p=>p.verificationStatus==='verified'&&view.errors.has(p.id)).map(p=>p.id)
 updated.spotterSafety={...updated.spotterSafety!,held,correction:view.correction}
 const ready=eligiblePoints(updated,all)
 if(!ready.length||[...changed.map(p=>p.id),...Object.keys(d.moves||{})].some(id=>!ready.some(x=>x.id===id)))throw Error('尚無通過圖面檢查的已核答案')
 const save=new Map(changed.map(p=>[p.id,p]))
 for(const p of ready)if(d.moves?.[p.id])save.set(p.id,{...p,updatedAt:now})
 for(const [id,box] of Object.entries(d.boxes)){
  const p=ready.find(p=>p.id===id)
  if(!p||!validBox(box)||!p.points.some(t=>covers(box,t)))throw Error('反向框必須包含該題針尖，且答案已核對')
  save.set(id,{...p,updatedAt:now,acceptedRegions:[...p.acceptedRegions,{id:crypto.randomUUID(),kind:'box',box,confirmedByUser:true}]})
 }
 return {updated,changes:[...save.values()],ready,held}
}
export async function commitGroup(group:Group,d:Decision,view:Preview){
 if(!d.inspected)throw Error('請本人核對後再轉題')
 const now=new Date().toISOString()
 const planned=prepare(group,d,view,group.s,group.points,group.bank,now)
 const {updated,ready}=planned
 if((await reviewedMasks(updated)).revision!==group.revision)throw Error('智慧遮罩已更新，請重開核對')
 for(const p of ready)await seal(updated,p.points)
 await db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints,db.labOspeQuestions],async()=>{
  const id=updated.id
  const s=await db.labSpecimens.get(id)
  if(!s)throw Error('找不到圖版')
  const pts=await db.labExtendedSpotterPoints.where('specimenId').equals(id).toArray()
  const bank=await db.labOspeQuestions.where('specimenId').equals(id).toArray()
  const plan=prepare(group,d,view,s,pts,bank,now)
  if(plan.changes.length)await db.labExtendedSpotterPoints.bulkPut(plan.changes)
  await db.labSpecimens.put(plan.updated)
  if(group.scope!==owner())throw Error('帳號已切換')
 })
 return planned
}
