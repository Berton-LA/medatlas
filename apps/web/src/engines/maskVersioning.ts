import {reshape,protectedTips,type Cut} from './maskRepair'
import type {Rect,Spec,XY} from './atlasTargets'
import type {Draft,Group,Preview} from './pinQueue'
import {validBox,validPin} from './ospeScope'
import {covers} from './labReview'
import type {LabImageAnnotation as Mark} from '../types/labModels'

export const manualBoxes=(s:Spec)=>s.annotations.filter(a=>a.kind==='answer_mask')
export const paintMask=(r:Rect):Mark=>({...r,id:crypto.randomUUID(),kind:'answer_mask',color:'#152130'})
export function replaceManual(s:Spec,d:Draft){
 if(!d.replacement)return s
 const boxes=d.replacement
 if(!boxes.length||boxes.length>100||boxes.some(b=>b.kind!=='answer_mask'||!validBox(b as Rect)))throw Error('手繪框版本無效')
 const old=(s as Spec&{maskArchive?:{at:string;sha:string;boxes:Mark[]}[]}).maskArchive||[]
 return {...s,annotations:[...s.annotations.filter(a=>a.kind!=='answer_mask'),...boxes],
  maskArchive:[...old,{at:s.updatedAt,sha:s.sha256,boxes:manualBoxes(s)}]}
}
export function restoreBoxes(s:Spec){
 const old=(s as Spec&{maskArchive?:{sha:string;boxes:Mark[]}[]}).maskArchive?.at(-1)
 return old?.sha===s.sha256?old.boxes:undefined
}
export function splitManual(g:Group,v:Preview,d:Draft,cut:Cut){
 const tips=[...protectedTips(v.scan),...g.points.flatMap(p=>d.moves?.[p.id]||p.points)]
 const original=d.replacement||manualBoxes(g.s)
 const replacement=original.flatMap(b=>{
  if(!tips.some(t=>covers(b,t,.003)))return [b]
  const parts=reshape({u:b.u,v:b.v,w:b.w!,h:b.h!},tips,cut)
  if(!parts.length)throw Error('原框會消失，請逐框重畫')
  return parts.map(paintMask)
 })
 return {...d,replacement,cut,combine:true,excluded:[]}
}
// Conservative horizontal bands cover the full drawn polygon, including sloped edges.
export function polygonBands(points:XY[],tips:XY[]){
 if(points.length<3||points.length>48||!points.every(validPin))throw Error('請在圖中選 3 至 48 個頂點')
 const lo=Math.min(...points.map(p=>p.v)),hi=Math.max(...points.map(p=>p.v))
 if(hi-lo<.003)throw Error('區域過小')
 const bands:Rect[]=[]
 for(let i=0;i<12;i++){
  const v=lo+(hi-lo)*i/12,b=lo+(hi-lo)*(i+1)/12,x:number[]=[]
  points.forEach((p,j)=>{
   const q=points[(j+1)%points.length]
   if(p.v>=v&&p.v<=b)x.push(p.u)
   for(const y of [v,b])if(p.v!==q.v&&y>=Math.min(p.v,q.v)&&y<=Math.max(p.v,q.v))x.push(p.u+(q.u-p.u)*(y-p.v)/(q.v-p.v))
  })
  const u=Math.min(...x),r={u,v,w:Math.max(...x)-u,h:b-v}
  if(!validBox(r)||tips.some(t=>covers(r,t,.006)))throw Error('區域無效或靠近針尖，請修改')
  bands.push(r)
 }
 return bands
}
