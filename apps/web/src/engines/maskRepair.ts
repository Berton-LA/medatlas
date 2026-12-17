import type {Rect,XY} from './atlasTargets'
import {covers} from './labReview'
import type {AuditResult} from './practiceMasks'

export type Cut='shrink'|'split'
export const protectedTips=(r:AuditResult)=>[...r.arrows,...(r.obstruction?[r.obstruction]:[])]
const area=(b:Rect)=>b.w*b.h
const edge=(b:Rect)=>b.u+b.w,bottom=(b:Rect)=>b.v+b.h
// Proposed variants are never accepted by the detector. They remove pixels,
// so require an explicit review of the newly visible area and a new signature.
export function cutAround(b:Rect,t:XY,mode:Cut):Rect[]{
 if(!covers(b,t,.003))return [b]
 const left=Math.min(edge(b),t.u-.009),right=Math.max(b.u,t.u+.009)
 const top=Math.min(bottom(b),t.v-.009),low=Math.max(b.v,t.v+.009)
 const sides=[{...b,w:left-b.u},{...b,u:right,w:edge(b)-right}]
 const center=mode==='split'?{u:Math.max(left,b.u),w:Math.min(right,edge(b))-Math.max(left,b.u)}:{u:b.u,w:b.w}
 const pieces=[...sides,{...center,v:b.v,h:top-b.v},{...center,v:low,h:bottom(b)-low}]
  .filter(m=>m.w>.003&&m.h>.003)
 return mode==='split'?pieces:pieces.sort((a,b)=>area(b)-area(a)).slice(0,1)
}
export function reshape(box:Rect,points:XY[],mode?:Cut){
 if(!mode)return [box]
 let list=[box]
 for(const t of points){
  const next=list.flatMap(m=>cutAround(m,t,mode))
  if(!next.length||next.length>24)return [box]
  list=next
 }
 return list
}
// Conservative rectangular cover. Never truncate, move a point, or bridge a
// protected location. Bound aggregate added area, even for chained merges.
export function coalesce(input:Rect[],tips:XY[],limit=100){
 const list=input.slice()
 let budget=.018
 if(list.length>400)return list
 while(list.length>limit){
  let best=Infinity,pair:{i:number;j:number;box:Rect}|undefined
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
   const a=list[i],b=list[j],u=Math.min(a.u,b.u),v=Math.min(a.v,b.v)
   const dx=Math.min(edge(a),edge(b))-Math.max(a.u,b.u)
   const dy=Math.min(bottom(a),bottom(b))-Math.max(a.v,b.v)
   if(dx<-.022||dy<-.022)continue
   const box={u,v,w:Math.max(edge(a),edge(b))-u,h:Math.max(bottom(a),bottom(b))-v}
   const cost=Math.max(0,area(box)-area(a)-area(b)+Math.max(0,dx)*Math.max(0,dy))
   if(cost>=best||cost>budget||cost>.0015||tips.some(t=>covers(box,t,.003)))continue
   best=cost;pair={i,j,box}
  }
  if(!pair)break
  list[pair.i]=pair.box;list.splice(pair.j,1);budget-=best
 }
 return list
}
export function effective(scan:AuditResult,excluded:number[],tips:XY[],mode?:Cut,merge=false){
 const keep=scan.masks.flatMap((b,i)=>excluded.includes(i)?[]:reshape(b,tips,mode))
 return merge?coalesce(keep,tips):keep
}
