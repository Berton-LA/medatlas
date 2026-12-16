import type {PixelFrame} from './slideMarks'
import type {Rect} from './atlasTargets'
import {labelKey} from './tissueMatch'

type Node={x:number;y:number;w:number;h:number;score:number}
const rays=Array.from({length:24},(_,i)=>[Math.cos(i*Math.PI/12),Math.sin(i*Math.PI/12)])

// Segment closed light components and verify the local rim on radial samples.
// This is only used after independent tissue retrieval. No annotations, names
// of files, reference coordinates or author arrow locations are inputs.
export function microFocus(frame:PixelFrame,label:string,avoid:Rect[]){
 const {width:w,height:h,data}=frame
 const hyaline=['hyalinecartilage','透明軟骨','玻璃軟骨'].includes(labelKey(label))
 const bone=['groundbone','骨磨片'].includes(labelKey(label))
 const size=Math.min(w,h)
 if((!hyaline&&!bone)||size<420||w*h>4e6)return []
 const pixels=new Uint8Array(w*h),queue=new Int32Array(w*h)
 const min=hyaline?Math.max(4,size*.0025):Math.max(14,size*.018),max=size*(hyaline?.025:.175)
 for(let i=0;i<w*h;i++){
  const r=data[4*i],g=data[4*i+1],b=data[4*i+2]
  if(data[4*i+3]>240&&g>(hyaline?112:100)&&b>=g-14&&r<239&&Math.max(r,g,b)-Math.min(r,g,b)<(hyaline?86:120))pixels[i]=1
 }
 const out:Node[]=[]
 for(let i=0;i<w*h;i++){
  if(!pixels[i])continue
  let l=w,r=0,t=h,b=0,n=1,sumX=0,sumY=0,light=0
  queue[0]=i;pixels[i]=0
  for(let k=0;k<n;k++){
   const p=queue[k],x=p%w,y=(p/w)|0
   l=Math.min(x,l);r=Math.max(r,x);t=Math.min(y,t);b=Math.max(b,y)
   sumX+=x;sumY+=y;light+=data[4*p+1]
   if(x&&pixels[p-1]){pixels[p-1]=0;queue[n++]=p-1}
   if(x<w-1&&pixels[p+1]){pixels[p+1]=0;queue[n++]=p+1}
   if(pixels[p-w]){pixels[p-w]=0;queue[n++]=p-w}
   if(pixels[p+w]){pixels[p+w]=0;queue[n++]=p+w}
  }
  const dx=r-l+1,dy=b-t+1,short=Math.min(dx,dy),long=Math.max(dx,dy)
  if(short<min||long>max||short/long<.54||n/(dx*dy)<(bone?.31:.48))continue
  const x=sumX/n,y=sumY/n
  if(Math.min(x,w-x,y,h-y)<long*.92||Math.hypot(x-(l+r)/2,y-(t+b)/2)>short*.2)continue
  // A broad canal can abut a mask. Only offer its inner quarter, never a
  // point inside or on a mask. Segmentation never changes the exam overlay.
  const padX=bone?dx/8+2:dx,padY=bone?dy/8+2:dy
  if(avoid.some(m=>x+padX>=m.u*w&&x-padX<=(m.u+m.w)*w&&y+padY>=m.v*h&&y-padY<=(m.v+m.h)*h))continue
  let count=0,contrast=0,context=0
  for(const [u,v] of rays){
   const sample=(k:number)=>4*(Math.round(y+dy*v*k)*w+Math.round(x+dx*u*k))
   const j=sample(.615),k=sample(.86)
   const diff=light/n-data[j+1]
   if(diff>42)count++
   if(hyaline?data[k+2]-data[k+1]>30&&data[k]-data[k+1]>20:data[k]>data[k+1]+10&&data[k+1]<135)context++
   contrast+=diff
  }
  if(count<19||context<16||contrast/24<52)continue
  out.push({x,y,w:bone?dx/4:dx,h:bone?dy/4:dy,score:count+context+contrast/140+short/long})
 }
 if(hyaline&&(out.length<12||out.length>4500))return []
 const selected:Node[]=[]
 for(const p of out.sort((a,b)=>b.score-a.score)){
  if(hyaline&&out.filter(q=>q!==p&&Math.hypot(q.x-p.x,q.y-p.y)<size*.05).length<3)continue
  if(selected.some(q=>Math.hypot(q.x-p.x,q.y-p.y)<Math.max(size*.11,p.w,q.w)))continue
  selected.push(p)
  if(selected.length===3)break
 }
 return selected.map(p=>({name:hyaline?'Cartilage lacuna':'Central canal',rect:{u:(p.x-p.w/2)/w,v:(p.y-p.h/2)/h,w:p.w/w,h:p.h/h}}))
}
