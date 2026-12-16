import {audit,plan,ready,same,terms,contains,type Sheet,type Mark,type Shape} from './occlusion'
import type {PixelFrame} from './slideMarks'

// Keep even low-contrast detections covered until a person reviews the source.
// This ranking is never used for embeddings or for granting a passing audit.
export function textureRisk(f:PixelFrame,b:Shape){
 const {width:w,height:h,data:a}=f
 const x=Math.max(1,Math.floor(w*b.u)),y=Math.max(1,Math.floor(h*b.v))
 const r=Math.min(w-1,Math.ceil(w*(b.u+b.w))),d=Math.min(h-1,Math.ceil(h*(b.v+b.h)))
 let glyph=0,flat=0,ink=0,edges=0,count=0
 for(let j=y;j<d;j++)for(let i=x;i<r;i++){
  const p=4*(j*w+i),red=a[p],g=a[p+1],blue=a[p+2]
  const diff=(q:number)=>Math.max(Math.abs(a[q]-red),Math.abs(a[q+1]-g),Math.abs(a[q+2]-blue))
  const delta=Math.max(diff(p+4),diff(p+4*w))
  if(delta>85)edges++
  const hi=Math.max(red,g,blue),lo=Math.min(red,g,blue)
  if((hi<=74&&hi-lo<=32)||(lo>235&&hi-lo<=12&&delta<8)||
     (hi>214&&lo<62&&delta<6&&(red>220&&g<90||g>207&&blue<70)))glyph++
  if(Math.max(red,g,blue)-Math.min(red,g,blue)<24||Math.max(red,g,blue)-Math.min(red,g,blue)>125){
   ink++
   if(delta<8)flat++
  }
  count++
 }
 return count>0&&(glyph<Math.max(4,count*.003)||edges/count<.025&&(ink<.07*count||flat<ink*.14))
}
export const visible=(m:Mark)=>!m.ignore&&!m.labelOnly
export function overlap(a:Shape,b:Shape){
 return Math.max(0,Math.min(a.u+a.w,b.u+b.w)-Math.max(a.u,b.u))*Math.max(0,Math.min(a.v+a.h,b.v+b.h)-Math.max(a.v,b.v))
}
export function flags(s:Sheet){
 const a=s.marks,active=a.filter(x=>!x.ignore)
 const list=audit(a,s.checks)
 if(active.some(m=>!m.skip&&!terms(m.name).length||m.labelOnly&&!m.name))list.push('缺答案')
 if(active.some(m=>m.skip&&!m.labelOnly))list.push('僅遮字')
 if(active.some(m=>m.target&&!m.tip||m.tip&&!m.target))list.push('箭尖不明')
 if(active.some(m=>m.texture))list.push('疑似染色紋理')
 if(active.some((m,i)=>active.slice(0,i).some(n=>same(m,n)||visible(m)&&visible(n)&&overlap(m,n)>.8*Math.min(m.w*m.h,n.w*n.h))))list.push('重複')
 if(s.warnings.includes('未重建')||s.warnings.includes('未完成'))list.push('來源待查')
 if(!s.sealed)list.push('圖面待核')
 if(!active.some(ready))list.push('未核准考點')
 return list
}
export function ledger(s:Sheet){
 const a=s.marks
 const approved=a.filter(ready)
 return {texts:s.detected??a.filter(m=>!m.labelOnly&&!!terms(m.name).length).length,
  masks:a.filter(visible).length,marks:a.length,targets:a.filter(m=>!m.ignore&&!m.skip&&(!!m.tip||!m.labelOnly)).length,
  approved:approved.length,questions:plan([s],0).cards.length,flags:flags(s)}
}
export function queueSummary(sheets:Sheet[]){
 const ids=new Set<string>()
 const count=[0,0,0,0,0,0]
 for(const s of sheets){
  const l=ledger(s)
  ;[l.texts,l.masks,l.marks,l.targets,l.approved].forEach((v,i)=>count[i]+=v)
  for(const {items:[m]} of plan([s],0).cards)ids.add(JSON.stringify([s.image,m.concept||terms(m.name)[0].toLowerCase()]))
 }
 count[5]=ids.size
 return [new Set(sheets.map(x=>x.image)).size,...count]
}
export function byBand(a:Mark[],band:'top'|'bottom'|'texture'|number){
 return a.filter(m=>!m.verified&&!m.ignore&&!m.labelOnly&&!m.target&&!m.tip&&!m.name&&m.skip&&
  (typeof band==='number'?m.texture&&Math.min(2,Math.floor((m.u+m.w/2)*3))+3*Math.min(2,Math.floor((m.v+m.h/2)*3))===band:band==='top'?m.v+m.h<=.09:band==='bottom'?m.v>=.91:m.texture)&&
  !a.some(t=>t.tip&&contains(m,t.tip)))
}
export const layoutOnly=(s:Sheet,band:Parameters<typeof byBand>[1])=>{
 const selected=byBand(s.marks,band)
 return {...s,sealed:false,reviewActions:(s.reviewActions||0)+1,sourceReview:false,review:undefined,marks:s.marks.map(m=>selected.includes(m)?{...m,ignore:true,verified:false}:m)}
}
export function selfTest(s:Sheet){
 if(!s.sealed||audit(s.marks,s.checks).length)return
 const item=s.marks.find(visible)
 return item?{s,items:[item]}:undefined
}
