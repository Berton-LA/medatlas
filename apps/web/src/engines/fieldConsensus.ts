import {rank,type View,type Ref,type Match} from './tissueMatch'
import {smearCells} from './cellFocus'
import type {Rect} from './atlasTargets'
import type {PixelFrame} from './slideMarks'

// Independent of document provenance. Remove the common feature direction
// separately from the CLS and patch heads. Only corroborate a winner when
// the raw and residual descriptors agree against the full competing bank.
export function fieldConsensus(views:View[],refs:Ref[],bloodOnly=false):Match|undefined{
 if(views.length!==11||refs.length<20||new Set(refs.map(r=>r.book)).size<3)return
 const raw=rank(views,refs)
 if(!raw||raw.score<.85||raw.votes<8||!['Skin','Small intestine','Blood smear'].includes(raw.label)||
    (bloodOnly&&raw.label!=='Blood smear')||!refs.some(r=>r.extension&&r.id===raw.ref))return
 const supporting=refs.filter(r=>r.label===raw.label)
 if(new Set(supporting.map(r=>r.book+'-'+r.page)).size<2)return
 return review(views,refs,raw)
}

export function centered(views:View[],refs:Ref[]){
 const avg=new Float64Array(768)
 let n=0
 for(const r of refs)for(const v of r.views){
  for(let i=0;i<768;i++)avg[i]+=v.vec[i]
  n++
 }
 function center(v:View){
  const x=new Float32Array(768)
  for(let i=0;i<x.length;i++)x[i]=v.vec[i]-avg[i]/n
  for(const head of [x.subarray(0,384),x.subarray(384)]){
   const len=Math.hypot(...head)
   if(!Number.isFinite(len)||len<=1e-8)throw Error('特徵失效')
   for(let j=0;j<head.length;j++)head[j]/=len
  }
  return {...v,vec:x}
 }
 return {z:views.map(center),bank:refs.map(r=>({...r,views:r.views.map(center)}))}
}

function review(views:View[],refs:Ref[],raw:Match){
 const supporting=refs.filter(r=>r.label===raw.label)
 try{
  const {z,bank}=centered(views,refs)
  const m=rank(z,bank)
  if(!m||m.label!==raw.label||m.score<.60||m.score-m.other<.05||m.votes<7||raw.votes+m.votes<15)return
  if(m.label==='Blood smear'&&(m.votes<10||raw.votes<10))return
  if(m.label!=='Blood smear'&&new Set(supporting.map(r=>r.book)).size<2)return
  // A single near-duplicate reference cannot carry the decision.
  const drop=bank.filter(r=>r.id!==m.ref)
  const second=rank(z,drop)
  if(!second||second.label!==m.label||second.votes<6)return
  return {...raw,reason:'',rect:{u:0,v:0,w:1,h:1},consensus:{score:m.score,gap:m.score-m.other,votes:m.votes}}
 }catch{return}
}

// A printed-text detector can mistake a multi-lobed nucleus for a word.
// Only review the chromatic component if two segmentations corroborate it.
// Never remove a mask or change the exam/answer layer.
export function cellReview(frame:PixelFrame,hard:Rect[],automatic:Rect[]){
 const visible=smearCells(frame,[...hard,...automatic])
 if(!automatic.length)return visible
 const {width:w,height:h,data}=frame
 const strong=smearCells(frame,hard,65)
 for(const r of smearCells(frame,hard)){
  const x=(r.u+r.w/2)*w,y=(r.v+r.h/2)*h,d=Math.max(r.w*w,r.h*h)
  const distance=(q:Rect)=>Math.hypot(x-(q.u+q.w/2)*w,y-(q.v+q.h/2)*h)
  const lobes=strong.filter(q=>distance(q)<.48*d)
  const paired=lobes.length===2&&Math.hypot(
   (lobes[0].u+lobes[0].w/2+lobes[1].u+lobes[1].w/2)*w/2-x,
   (lobes[0].v+lobes[0].h/2+lobes[1].v+lobes[1].h/2)*h/2-y)<.17*d
  if(visible.some(q=>distance(q)<d)||(!paired&&!lobes.some(q=>distance(q)<.32*d)))continue
  let ink=0,stained=0,total=0
  for(let j=Math.floor(r.v*h);j<Math.round((r.v+r.h)*h);j++)for(let i=Math.floor(r.u*w);i<Math.round((r.u+r.w)*w);i++){
   const k=4*(j*w+i),a=data[k],g=data[k+1],b=data[k+2]
   if(Math.max(a,b,g)<60||Math.min(a,b,g)>234)ink++
   if(b-g>60&&a-g>20&&g<120)stained++
   total++
  }
  if(stained>total*.12&&ink<total*.01&&automatic.some(m=>m.u<r.u+r.w&&r.u<m.u+m.w&&m.v<r.v+r.h&&r.v<m.v+m.h))visible.push(r)
 }
 return visible
}
