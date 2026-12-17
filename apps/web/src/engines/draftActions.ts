import {db} from '../db/medatlasDb'
import {owner} from './occlusion'
import {isStructure} from './slideMarks'
import type {Target,Spec,Rect,XY} from './atlasTargets'
import {validBox,validPin} from './ospeScope'
import {covers} from './labReview'
import type {Indexed} from '../components/fieldIndex'

export function proposals(r:Indexed){
 const {a,s}=r
 if(!a.ready||a.hash!==s.sha256||s.isReferenceOnly)return []
 return a.tips.flatMap((tip,i)=>{
  if(!validPin(tip)||a.masks.some(m=>covers(m,tip,.009)))return []
  const radius=Math.min(.03,tip.u,tip.v,1-tip.u,1-tip.v)
  if(radius<.004)return []
  const rect:Rect={u:tip.u-radius,v:tip.v-radius,w:2*radius,h:2*radius}
  const polygon=Array.from({length:8},(_,k)=>({u:tip.u+radius*Math.cos(Math.PI*k/4),v:tip.v+radius*Math.sin(Math.PI*k/4)}))
  return validBox(rect)?[{i,tip,rect,polygon}]:[]
 })
}
export function pendingMark(s:Spec,tip:XY,text:string,source:string):Target{
 if(!validPin(tip)||!isStructure(text)||!source.trim()||s.isReferenceOnly)throw Error('請核對原始頁、名稱及位置')
 const now=new Date().toISOString()
 return {id:crypto.randomUUID(),specimenId:s.id,courseId:s.courseId,imageVersionHash:s.sha256,unitName:s.unitName,sourcePageNum:s.sourcePageOrSlideNum,
  origin:'textbook_extension',verificationStatus:'pending',nameEn:/[一-龥]/.test(text)?'':text,nameZh:/[一-龥]/.test(text)?text:'',aliases:[],
  identificationClues:'原圖箭尖與自行輸入資料，位置及答案仍待核對',sourceRef:source.trim(),differentialPoints:s.differentialPoints||'',
  acceptedRegions:[],points:[{...tip,id:crypto.randomUUID()}],createdAt:now,updatedAt:now}
}
export async function addPending(s:Spec,p:Target,scope:string){
 await db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints],async()=>{
  const current=await db.labSpecimens.get(s.id)
  if(!current||current.sha256!==p.imageVersionHash||s.updatedAt!==current.updatedAt||owner()!==scope||p.verificationStatus!=='pending'||p.acceptedRegions.length)throw Error('圖版已變更，請重讀')
  const existing=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
  if(existing.some(q=>q.verificationStatus!=='revoked'&&q.points.some(t=>Math.hypot(t.u-p.points[0].u,t.v-p.points[0].v)<.009)))throw Error('此位置已有標記')
  await db.labExtendedSpotterPoints.add(p)
 })
}
export async function reviseDraft(scope:string,s:Spec,p:Target,action:'correct'|'reject'|'split'|'restore',label:string){
 await db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints],async()=>{
  const a=await db.labSpecimens.get(s.id),q:Target|undefined=await db.labExtendedSpotterPoints.get(p.id)
  if(!a||!q||owner()!==scope||q.imageVersionHash!==a.sha256||s.updatedAt!==a.updatedAt||q.specimenId!==a.id||q.courseId!==a.courseId||JSON.stringify(q)!==JSON.stringify(p))throw Error('帳號、圖或標記已變更')
  const updatedAt=new Date().toISOString()
  if(action==='restore'){
   if(q.verificationStatus!=='revoked')throw Error('非退回項目')
   await db.labExtendedSpotterPoints.put({...q,updatedAt,verificationStatus:'pending'});return
  }
  if(q.verificationStatus!=='pending')throw Error('已核答案請由考點編輯器處理')
  if(action==='correct'){
   if(!isStructure(label))throw Error('請提供具體構造名稱')
   const next:Target={...q,nameZh:/[一-龥]/.test(label)?label:'',nameEn:/[一-龥]/.test(label)?'':label,structureId:undefined,aliases:[],updatedAt,verificationStatus:'pending',
     atlas:{...q.atlas,levels:q.atlas?.levels||['other'],tier:5,note:'前版候選 '+[q.nameZh,q.nameEn,...q.aliases,q.atlas?.note].filter(Boolean).join(' / ')}}
   await db.labExtendedSpotterPoints.put(next);return
  }
  if(action==='split'){
   if(q.points.length<2||q.linkedQuestionId||q.sharedLocationGroupId)throw Error('僅能拆分未連結的多針草稿')
   await db.labExtendedSpotterPoints.bulkAdd(q.points.map(t=>({...q,id:crypto.randomUUID(),points:[t],acceptedRegions:[],createdAt:updatedAt,updatedAt})))
  }
  await db.labExtendedSpotterPoints.put({...q,updatedAt,verificationStatus:'revoked'})
 })
}
