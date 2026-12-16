import type {PixelFrame} from './slideMarks'
import type {Rect} from './atlasTargets'
import {components,type StainBox} from './cellFocus'
import {texture} from './atlasScan'

const width=(p:StainBox)=>p.r-p.l+1
const height=(p:StainBox)=>p.b-p.t+1
const size=(p:StainBox)=>Math.max(width(p),height(p))
const area=(p:StainBox)=>width(p)*height(p)
const distance=(a:StainBox,b:StainBox)=>Math.hypot(a.l+a.r-b.l-b.r,a.t+a.b-b.t-b.b)/2
const union=(a:StainBox,b:StainBox)=>({l:Math.min(a.l,b.l),t:Math.min(a.t,b.t),
 r:Math.max(a.r,b.r),b:Math.max(a.b,b.b),area:a.area+b.area})

// Join comparable adjacent lobes only when they form one compact region.
// Reject ambiguous chains of three or more neighbours.
function joinPairs(boxes:StainBox[]){
 function neighbours(a:StainBox){
  return boxes.filter(b=>{
   if(a===b||Math.min(a.area,b.area)<.46*Math.max(a.area,b.area))return false
   const c=union(a,b)
   return distance(a,b)<1.12*Math.max(size(a),size(b))&&c.area/area(c)>.32&&
    Math.min(width(c),height(c))>=.45*size(c)
  })
 }
 const result:StainBox[]=[]
 for(const [i,a] of boxes.entries()){
  const near=neighbours(a)
  if(!near.length)result.push(a)
  else if(near.length===1&&neighbours(near[0]).length===1&&boxes.indexOf(near[0])>i)result.push(union(a,near[0]))
 }
 return result
}

// Run only on unlabelled images. Coordinates come exclusively from the
// query, never from neighbours. Return nuclear regions, not cell outlines.
export function stableStain(frame:PixelFrame,hard:Rect[],automatic:Rect[]){
 const {width:w,height:h,data}=frame,n=w*h,s=Math.min(w,h)
 const cells:Rect[]=[]
 if(s<190||n>4e6||data.length!==n*4)return {cells,blue:false}
 let bluePixels=0,bright=0
 for(let i=0;i<data.length;i+=4){
  if(data[i+3]<240)continue
  const r=data[i],g=data[i+1],b=data[i+2]
  if(b-r>40&&b-g>56&&g<180)bluePixels++
  if(g>=120&&Math.max(r,g,b)-Math.min(r,g,b)<75)bright++
 }
 const blue=bluePixels>n*.003
 if(bright<n*.52)return {cells,blue}
 const bitmap=new Uint8Array(n),queue=new Int32Array(n)
 function segment(strict:boolean){
  let count=0
  for(let i=0;i<n;i++){
   const r=data[4*i],g=data[4*i+1],b=data[4*i+2]
   const ok=blue?b-g>(strict?55:38)&&b-r>(strict?30:18)&&g<185:
    b-g>(strict?65:36)&&r-g>13&&b>=r-46&&g<120
   bitmap[i]=Number(ok&&data[4*i+3]>=240)
   count+=bitmap[i]
  }
  if(count/n<.003||count/n>.22)return []
  const list=components(bitmap,queue,w,h).filter(p=>p.area>n*(blue?.004:.0025)&&
   size(p)>s*.10&&Math.min(width(p),height(p))>.40*size(p)&&p.area/area(p)>.28)
  if(list.length>8)return []
  return joinPairs(list)
 }
 const outer=segment(false),inner=segment(true)
 for(const a of outer){
  const d=size(a),x=a.l+width(a)/2,y=a.t+height(a)/2
  if(d>s*.54||d<s*.13||a.area/area(a)<.31)continue
  // A compact blue nucleus may be peripheral. Require a visible rim on
  // all four sides, and agreement at both stain thresholds below.
  if(blue?Math.min(a.l,a.t,w-1-a.r,h-1-a.b)<Math.max(3,.02*d):Math.min(x,w-x,y,h-y)<.68*d)continue
  if(outer.some(b=>a!==b&&distance(a,b)<.55*Math.max(d,size(b))&&Math.min(a.r,b.r)>=Math.max(a.l,b.l)&&Math.min(a.b,b.b)>=Math.max(a.t,b.t)))continue
  const core=inner.filter(b=>distance(a,b)<.16*d&&b.area>=a.area*.45&&size(b)>.65*d)
  if(core.length!==1||inner.some(b=>b!==core[0]&&distance(a,b)<.50*d))continue
  if(hard.some(m=>x+d>=m.u*w&&x-d<=(m.u+m.w)*w&&y+d>=m.v*h&&y-d<=(m.v+m.h)*h))continue
  const rect={u:a.l/w,v:a.t/h,w:width(a)/w,h:height(a)/h}
  const q=texture(frame,rect)
  if(q.edge<1.4||q.contrast<10)continue
  if(automatic.some(m=>m.u<rect.u+rect.w&&rect.u<m.u+m.w&&m.v<rect.v+rect.h&&rect.v<m.v+m.h)){
   let ink=0
   for(let j=a.t;j<=a.b;j++)for(let i=a.l;i<=a.r;i++){
    const k=4*(j*w+i),r=data[k],g=data[k+1],b=data[k+2]
    if(Math.max(r,g,b)<60||Math.min(r,g,b)>234)ink++
   }
   if(ink>area(a)*.01)continue
  }
  // A lobe can extend far past the dense part of the stain. Use the
  // high-chroma centre of mass when it stays within the verified region.
  let cx=0,cy=0,count=0,sum=0,square=0
  for(let j=a.t;j<=a.b;j++)for(let i=a.l;i<=a.r;i++){
   const k=4*(j*w+i),r=data[k],g=data[k+1],b=data[k+2]
   if(data[k+3]<240)continue
   if(blue?b-g>55&&b-r>30&&g<185:b-g>65&&r-g>13&&b>=r-46&&g<120){
    cx+=i+.5;cy+=j+.5;count++;sum+=g;square+=g*g
   }
  }
  if(!count||square/count-(sum/count)**2<9||Math.hypot(cx/count-x,cy/count-y)>.16*d)continue
  const u=cx/count/w-rect.w/2,v=cy/count/h-rect.h/2
  if(u<0||v<0||u+rect.w>1||v+rect.h>1)continue
  cells.push({...rect,u,v})
 }
 return {cells:cells.length>4?[]:cells,blue}
}
