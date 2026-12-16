import type {PixelFrame} from './slideMarks'
import type {Rect} from './atlasTargets'

export type StainBox={l:number;r:number;t:number;b:number;area:number}

// For Wright-style peripheral smears only. Use a stained component as a
// candidate leukocyte, reject clipped, masked or densely stained fields.
// The enclosing cell membrane and leukocyte subtype are not inferred.
export function smearCells(frame:PixelFrame,masks:Rect[],minChroma=36):Rect[]{
 const {width:w,height:h,data}=frame
 const size=Math.min(w,h),n=w*h
 if(size<190||n>4e6||data.length!==n*4)return []
 const purple=new Uint8Array(n),queue=new Int32Array(n)
 let colored=0,light=0
 for(let i=0;i<n;i++){
  const r=data[i*4],g=data[i*4+1],b=data[i*4+2]
  if(data[i*4+3]<240)continue
  if(b-g>minChroma&&r-g>13&&b>=r-46&&g<120){purple[i]=1;colored++}
  if(g>=120&&Math.max(r,g,b)-Math.min(r,g,b)<75)light++
 }
 if(colored/n<.001||colored/n>.23||light/n<.52)return []
 return pinkBoxes(components(purple,queue,w,h),w,h,masks)
}

export function components(purple:Uint8Array,queue:Int32Array,w:number,h:number){
 const size=Math.min(w,h),n=w*h
 const parts:StainBox[]=[]
 for(let i=0;i<n;i++){
  if(!purple[i])continue
  let l=w,r=0,t=h,b=0,area=1
  queue[0]=i;purple[i]=0
  for(let k=0;k<area;k++){
   const p=queue[k],x=p%w,y=Math.floor(p/w)
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
   for(const q of [x?p-1:-1,x<w-1?p+1:-1,p-w,p+w])if(purple[q]){
    purple[q]=0;queue[area++]=q
   }
  }
  if(area>Math.max(10,size*size*.00018))parts.push({l,r,t,b,area})
  if(parts.length>40)return []
 }
 parts.sort((a,b)=>b.area-a.area)
 return parts
}
function pinkBoxes(parts:StainBox[],w:number,h:number,masks:Rect[]){
 const size=Math.min(w,h)
 const result:Rect[]=[]
 for(const a of parts){
  const dx=a.r-a.l+1,dy=a.b-a.t+1,d=Math.max(dx,dy)
  const x=(a.r+a.l+1)/2,y=(a.t+a.b+1)/2
  if(d<size*.045||d>size*.54||Math.min(dx,dy)<d*.44||a.area/(dx*dy)<.31)continue
  if(Math.min(w-x,x,h-y,y)<.72*d||masks.some(m=>x+d>=m.u*w&&x-d<=(m.u+m.w)*w&&y+d>=m.v*h&&y-d<=(m.v+m.h)*h))continue
  if(result.some(q=>Math.hypot(x-(q.u+q.w/2)*w,y-(q.v+q.h/2)*h)<1.25*Math.max(q.w*w,d)))continue
  result.push({u:a.l/w,v:a.t/h,w:dx/w,h:dy/h})
 }
 return result.length<=6?result:[]
}
