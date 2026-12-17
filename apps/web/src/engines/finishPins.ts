import {db} from '../db/medatlasDb'
import {owner} from './occlusion'
import {pinIssues,numberPoints} from './pinAudit'
import {loadGroup,inspectDraft,commitGroup,type Group,type Preview} from './pinQueue'
import type {Point,Spec} from './atlasTargets'

const draft={masks:[],excluded:[],boxes:{}}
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
export async function openFinish(scope:string,item:{name:string;key:string}){
 const group=await loadGroup(item.name,scope,item.key)
 const view=await inspectDraft(group,draft)
 return {group,view,ready:shortlist(group,view)}
}
export async function finishVerified({group,view}:Awaited<ReturnType<typeof openFinish>>,topic:string,noText:boolean,inspected:boolean){
 if(!inspected||!shortlist(group,view).length)throw Error('請逐點核對原圖與預覽')
 return commitGroup(group,{...draft,picked:[],topic,noText,inspected},view)
}
