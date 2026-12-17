import {db} from '../db/medatlasDb'
import {owner} from './occlusion'
import {pinIssues,numberPoints} from './pinAudit'
import {loadGroup,inspectDraft,commitGroup,type Group,type Preview} from './pinQueue'
import {journal,statusLog,preflight,hand,type Plan} from './studio'
import type {Draft} from './pinQueue'
import type {Point,Spec,Rect} from './atlasTargets'

import {splitManual,manualBoxes} from './maskVersioning'
export type Strategy='guarded'|'standard'|'split'|'layered'
// A full-slide proposal can only add masks, never replace a hand-drawn one.
// Reject crops, mismatched revisions, disputed pins and different per-pin layouts.
export function trimOverlap(a:Rect,base:Rect[]){
 // Trim only a whole strip already covered by an unchanged personal mask.
 let {u,v,w,h}=a
 for(const b of base){
  const r=u+w,d=v+h,x=b.u+b.w,y=b.v+b.h
  if(b.u<=u&&x>=r){
   if(b.v<=v&&y>v){v=y;h=d-v}
   else if(y>=d&&b.v<d)h=b.v-v
  }else if(b.v<=v&&y>=d){
   if(b.u<=u&&x>u){u=x;w=r-u}
   else if(x>=r&&b.u<r)w=b.u-u
  }
  if(w<=0||h<=0)return []
 }
 return [{u,v,w,h}]
}
export function layerFor(group:Group,views:Map<string,Plan>,hidden:Set<string>){
 const list=group.points.filter(p=>missingSignOff(group.s,p))
 const layouts=list.map(p=>{
  const plan=views.get(p.id)
  if(!plan||hidden.has(p.id)||plan.crop||preflight(group.s,p,plan)||!plan.masks.length)return
  return plan.masks.map(({u,v,w,h})=>({u,v,w,h}))
 })
 if(!layouts.length||!layouts[0]||layouts.some(x=>JSON.stringify(x)!==JSON.stringify(layouts[0])))throw Error('需要同圖一致、未裁切且版本相符的全圖草稿。可改用原始檢查或針尖分框。')
 return layouts[0].flatMap(m=>trimOverlap(m,hand(group.s))).map(m=>({...m,kind:'answer_mask' as const,color:'#17212c',id:crypto.randomUUID()}))
}
export function missingSignOff(s:Spec,p:Point){
 if(s.spotterSafety||p.verificationStatus!=='verified')return false
 const errors=pinIssues(p,s)
 return errors.length===1&&errors[0]==='未核舊標字與箭頭'
}
export function shortlist(group:Group,view:Preview){
 const ready=group.points.filter(p=>missingSignOff(group.s,p)&&!view.errors.has(p.id))
 // Save applies to an entire image. Never allow a second verified target to
 // become eligible without being shown on the confirmation sheet.
 if(!view.blob||view.problem||group.points.some(p=>p.verificationStatus==='verified'&&!view.errors.has(p.id)&&!ready.includes(p)))return []
 return ready
}
export async function findFinish(scope:string){
 const rows=numberPoints(await db.labExtendedSpotterPoints.toArray())
 const ids=[...new Set(rows.filter(x=>x.p.verificationStatus==='verified').map(x=>x.p.specimenId))]
 const specs=await db.labSpecimens.bulkGet(ids)
 const candidates=[]
 for(const s of specs){
  if(!s)continue
  const points=rows.filter(x=>x.p.specimenId===s.id)
  if(!points.some(x=>missingSignOff(s,x.p)))continue
  candidates.push({name:points[0].group,key:JSON.stringify(points.map(x=>[x.p.id,x.p.specimenId,x.p.imageVersionHash,x.p.updatedAt])),count:points.filter(x=>missingSignOff(s,x.p)).length})
 }
 if(scope!==owner())throw Error('帳號已切換')
 return candidates.sort((a,b)=>b.count-a.count)
}
export async function openFinish(scope:string,item:{name:string;key:string},strategy:Strategy='standard'){
 const group=await loadGroup(item.name,scope,item.key)
 const draft:Draft={masks:[],excluded:[],boxes:{}}
 if(strategy==='layered'){
  const {views,hidden}=statusLog(await journal(scope))
  draft.masks=layerFor(group,views,hidden)
 }
 if(strategy!=='standard'){draft.cut='split';draft.combine=true}
 if(strategy==='guarded'){
  if(!manualBoxes(group.s).length)throw Error('沒有手繪遮罩，請選用原始檢查或針尖分框')
  Object.assign(draft,splitManual(group,await inspectDraft(group,draft),draft,'split'))
 }
 const view=await inspectDraft(group,draft)
 return {group,view,draft,strategy,ready:shortlist(group,view)}
}
export async function finishVerified({group,view,draft,strategy}:Awaited<ReturnType<typeof openFinish>>,topic:string,noText:boolean,inspected:boolean,skipped:string[]=[]){
 if(!inspected||!shortlist(group,view).length)throw Error('請逐點核對原圖與預覽')
 if(strategy==='layered'){
  const {views,hidden}=statusLog(await journal(group.scope))
  const layout=(ms:Draft['masks'])=>JSON.stringify(ms.map(({u,v,w,h})=>[u,v,w,h]))
  if(layout(layerFor(group,views,hidden))!==layout(draft.masks))throw Error('草稿已變更，請重新核圖')
 }
 const available=shortlist(group,view)
 if(skipped.some(id=>!available.some(p=>p.id===id))||!available.some(p=>!skipped.includes(p.id)))throw Error('請保留至少一個已核答且通過圖面檢查的針點')
 const errors=new Map(view.errors)
 for(const id of skipped)errors.set(id,'本人暫緩')
 return commitGroup(group,{...draft,picked:[],topic,noText,inspected},{...view,errors})
}
