import type {AuditResult} from './practiceMasks'
import type {PixelFrame,SlideArrow} from './slideMarks'

// Narrow pointers on lecture slides have a long straight shaft and a short,
// symmetric flare at one end. Work only in free practice, outside grading.
function ink(r:number,g:number,b:number){
 if(r>180&&g<98&&b<96&&r-g>110)return 1
 if(g>165&&g-r>66&&g-b>65)return 2
 if(b>166&&r<86&&g<126&&b-g>85)return 3
 if(Math.max(r,g,b)<65)return 4
 if(Math.min(r,g,b)>219&&Math.max(r,g,b)-Math.min(r,g,b)<27)return 5
 return 0
}

export function slenderPointers({width:w,height:h,data}:PixelFrame):SlideArrow[]{
 const inkMap=new Uint8Array(w*h),queue=new Int32Array(w*h),out:SlideArrow[]=[]
 for(let i=0;i<inkMap.length;i++)inkMap[i]=ink(data[i*4],data[i*4+1],data[i*4+2])
 for(let i=0;i<inkMap.length;i++){
  if(!inkMap[i])continue
  const color=inkMap[i]
  let n=1,x=w,y=h,r=0,b=0
  queue[0]=i;inkMap[i]=0
  for(let j=0;j<n;j++){
   const p=queue[j],u=p%w,v=(p/w)|0
   x=Math.min(x,u);r=Math.max(r,u);y=Math.min(y,v);b=Math.max(b,v)
   for(let row=p-w;row<=p+w;row+=w)for(let q=u?row-1:row;q<=(u<w-1?row+1:row);q++){
    if(inkMap[q]===color){inkMap[q]=0;queue[n++]=q}
   }
  }
  if(n<36||n>18000||Math.max(r-x,b-y)<Math.max(17,Math.min(w,h)*.03)||r-x>w*.53||b-y>h*.65)continue
  let sx=0,sy=0,xx=0,yy=0,xy=0
  for(let k=0;k<n;k++){
   const u=queue[k]%w,v=(queue[k]/w)|0
   sx+=u;sy+=v;xx+=u*u;yy+=v*v;xy+=u*v
  }
  const angle=Math.atan2(2*(xy-sx*sy/n),xx-yy-(sx*sx-sy*sy)/n)/2
  const dx=Math.cos(angle),dy=Math.sin(angle)
  let l=Infinity,t=-Infinity
  const along=new Float32Array(n),across=new Float32Array(n)
  for(let k=0;k<n;k++){
   const u=queue[k]%w-sx/n,v=((queue[k]/w)|0)-sy/n
   along[k]=u*dx+v*dy;across[k]=v*dx-u*dy
   l=Math.min(l,along[k]);t=Math.max(t,along[k])
  }
  const len=t-l+1
  if(len<(color>=4?36:21)||n>len*len*.19)continue
  for(const sign of [1,-1]){
   const tip=sign===1?t:l
   let stem=0,before=0,right=0,left=0,outside=0,head=0,mid=0,near=0
   for(let k=0;k<n;k++){
    const d=(tip-along[k])*sign/len
    if(d>.45&&d<.9){stem++;mid+=across[k]}
   }
   const thick=stem/(len*.45)
   if(thick<.75||thick>len*.16)continue
   mid/=stem
   const radius=thick*.62+.5
   for(let k=0;k<n;k++){
    const d=(tip-along[k])*sign/len,z=across[k]-mid
    if(d>.8)before++
    if(d<.025)near++
    if(d<.45)head++
    if(Math.abs(z)<=radius)continue
    if(d>.45)outside++
    else if(z>0)right++
    else left++
   }
   if(outside>stem*.04||before<.14*len*thick||head<.47*len*thick||
    near>.12*len*thick||Math.min(left,right)<Math.max(2,thick*thick*.30)||
    Math.max(left,right)>Math.min(left,right)*2.2)continue
   const u=(sx/n+tip*dx-mid*dy)/w,v=(sy/n+tip*dy+mid*dx)/h
   if(u>.01&&u<.99&&v>.01&&v<.99)out.push({u,v,x:x/w,y:y/h,w:(r-x+1)/w,h:(b-y+1)/h})
   break
  }
 }
 return out
}

export function withPointers(frame:PixelFrame,result:AuditResult):AuditResult{
 // Mask text first. Suppressing the entire bounding rectangle of a diagonal
 // shaft can expose a label beside the shaft.
 if(result.issue!=='ok'&&result.issue!=='check')return result
 const arrows=result.arrows.slice()
 for(const p of slenderPointers(frame)){
  if(arrows.some(a=>Math.hypot((a.u-p.u)*frame.width,(a.v-p.v)*frame.height)<Math.max(8,.1*Math.hypot(p.w*frame.width,p.h*frame.height))))continue
  if(result.masks.some(m=>p.u>=m.u&&p.u<=m.u+m.w&&p.v>=m.v&&p.v<=m.v+m.h))return {...result,issue:'overlap',arrows,obstruction:{u:p.u,v:p.v}}
  arrows.push(p)
 }
 return {...result,arrows}
}
