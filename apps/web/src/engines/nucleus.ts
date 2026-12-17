import type {PixelFrame} from './slideMarks'
import type {Rect} from './atlasTargets'
// Independent two-radius stain density check. Only for a confirmed
// cross-field blood smear background, never a candidate cell subtype.
export function nucleus(frame:PixelFrame,masks:Rect[]):Rect|undefined{
 const {width:w,height:h,data:p}=frame
 const s=Math.min(w,h)
 if(s<190||w*h>4e6||p.length!==4*w*h)return
 const n=96,heat=new Float64Array(n*n),green=new Float64Array(n*n)
 let light=0
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const k=4*(Math.floor((y+.5)*h/n)*w+Math.floor((x+.5)*w/n))
  const r=p[k],g=p[k+1],b=p[k+2]
  if(p[k+3]<240)return
  if(g>=120&&Math.max(r,g,b)-Math.min(r,g,b)<75)light++
  green[y*n+x]=g
  if(b>=g+20&&b>=r-21&&g<165)heat[y*n+x]=(b-g+.35*(r-g))*(190-g)
 }
 if(light<n*n*.52)return
 const threshold=Math.max(1500,heat.slice().sort()[Math.floor(.996*n*n)]*.47)
 const ids=Array.from(heat.keys()).filter(i=>heat[i]>=threshold)
 if(ids.length<70||ids.length>1700)return
 const total=ids.reduce((v,i)=>v+heat[i],0)
 function mode(radius:number){
  let peak=0,u=0,v=0,sd=0,count=0
  for(let a=6;a<n;a+=4)for(let c=6;c<n;c+=4){
   let mass=0,sx=0,sy=0,k=0,g=0,gg=0
   for(const i of ids){
    const x=i%n+.5,y=Math.floor(i/n)+.5
    if((x-a)**2+(y-c)**2>radius**2)continue
    mass+=heat[i];sx+=x*heat[i];sy+=y*heat[i];g+=green[i];gg+=green[i]**2;k++
   }
   if(mass>peak){peak=mass;u=sx/mass/n;v=sy/mass/n;sd=gg/k-(g/k)**2;count=k}
  }
  if(peak<total*.57||count<65||sd<9)return
  return {u,v}
 }
 const a=mode(12),b=mode(17)
 if(!a||!b||Math.hypot(a.u-b.u,a.v-b.v)>=.04||Math.min(b.u,b.v,1-b.u,1-b.v)<=.07||
  masks.some(m=>m.u<=b.u+.06&&m.u+m.w>=b.u-.06&&m.v<=b.v+.06&&m.v+m.h>=b.v-.06))return
 return {u:b.u-.06,v:b.v-.06,w:.12,h:.12}
}
export function reviewNuclei(frame:PixelFrame,masks:Rect[],cells:Rect[]){
 if(cells.length===1)return cells
 const peak=nucleus(frame,masks)
 if(!cells.length)return peak?[peak]:[]
 // Several tiny peripheral fragments without a corroborated nucleus
 // are too ambiguous for localization. Never synthesize a point there.
 return !peak&&cells.every(c=>Math.min(c.w,c.h)<.13&&Math.min(c.u,c.v,1-c.u-c.w,1-c.v-c.h)<.13)?[]:cells
}
