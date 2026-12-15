import type {PixelFrame,SlideArrow} from './slideMarks'

export type PracticeMask={u:number;v:number;w:number;h:number}
type Part={x:number;y:number;r:number;b:number;ink:number}
const height=(p:Part)=>p.b-p.y
const width=(p:Part)=>p.r-p.x

// Printed labels on micrographs are usually near-neutral black/white or
// primary overlay colors. Work on a bounded preview, never on the source blob.
function color(r:number,g:number,b:number){
 const high=Math.max(r,g,b),low=Math.min(r,g,b)
 if(high<144&&high-low<17)return 1
 if(low>202&&high-low<24)return 2
 if(r>195&&g>165&&b<100)return 3
 if(g>175&&r<145&&b<145)return 4
 if(r>186&&g<86&&b<92)return 5
 if(b>145&&r<90&&g<125)return 6
 if(b>125&&r>100&&g<76&&b-g>75)return 7
 if(g>168&&b>166&&r<95)return 8
 return 0
}

function parts({data,width:w,height:h}:PixelFrame,arrows:SlideArrow[]){
 const mask=new Uint8Array(w*h),queue=new Int32Array(w*h)
 for(let i=0;i<mask.length;i++)mask[i]=color(data[4*i],data[4*i+1],data[4*i+2])
 for(const a of arrows){
  for(let y=Math.max(0,Math.floor(h*a.y));y<Math.min(h,Math.ceil(h*(a.y+a.h)));y++)
   mask.fill(0,y*w+Math.floor(w*a.x),y*w+Math.min(w,Math.ceil(w*(a.x+a.w))))
 }
 const out:Part[]=[]
 const minimum=Math.max(6,Math.round(Math.max(w,h)*.004))
 for(let i=0;i<mask.length;i++){
  const ink=mask[i]
  if(!ink)continue
  let x=w,y=h,r=0,b=0,end=1,core=0
  mask[i]=0;queue[0]=i
  for(let k=0;k<end;k++){
   const p=queue[k],u=p%w,v=(p/w)|0
   if(ink===1?data[p*4+1]<87:ink===2?data[p*4+1]>235:true)core++
   x=Math.min(x,u);y=Math.min(y,v);r=Math.max(r,u+1);b=Math.max(b,v+1)
   for(let t=p-w;t<=p+w;t+=w){
    if(t<0||t>=mask.length)continue
    for(let q=u?t-1:t;q<=(u+1<w?t+1:t);q++){
     if(mask[q]===ink){mask[q]=0;queue[end++]=q}
    }
   }
  }
  const dx=r-x,dy=b-y
  if(core<end*.17||dy<minimum||dy>Math.max(w,h)*.22||dx<2||dx>dy*3.4||end<dx*dy*.075||end<minimum*.95)continue
  // Exclude long rules, frame edges and solid regions.
  if(dx<dy*.07||(dx>dy*.4&&end>dx*dy*.94))continue
  out.push({x,y,r,b,ink})
  if(out.length>3000)throw Error('too many marks')
 }
 return out
}

// Join baseline-aligned glyphs. Include ascenders, detached marks, punctuation
// and shadows in each cover. Separate rows avoid hiding tissue between labels.
export function printedMasks(frame:PixelFrame,arrows:SlideArrow[]=[]):PracticeMask[]{
 const {width:w,height:h}=frame
 if(w<1||h<1||w*h>1800*1800||frame.data.length!==w*h*4)throw Error('invalid frame')
 const list=parts(frame,arrows).sort((a,b)=>a.x-b.x)
 const rows:{box:Part;count:number;size:number}[]=[]
 for(const p of list){
  const d=height(p)
  const row=rows.findLast(({box:q,size})=>
   p.ink===q.ink&&p.x-q.r<Math.max(d,size)*1.25&&Math.min(d,size)>=.41*Math.max(d,size)&&
   Math.min(q.b,p.b)-Math.max(q.y,p.y)>=.54*Math.min(d,size)&&
   Math.abs(q.b-p.b)<=.42*Math.max(d,size))
  if(!row){rows.push({box:{...p},count:1,size:d});continue}
  const a=row.box
  row.count++;row.size=Math.max(d,row.size)
  a.r=Math.max(p.r,a.r);a.y=Math.min(a.y,p.y);a.b=Math.max(a.b,p.b)
 }
 const out:PracticeMask[]=[]
 for(const {box:q,count,size} of rows){
  if(count<2||width(q)<size*.62||(count===2&&size<Math.max(w,h)*.008))continue
  const pad=Math.max(3,Math.ceil(size*.27))
  const x=Math.max(0,q.x-pad*1.6),y=Math.max(0,q.y-pad)
  const r=Math.min(w,q.r+pad*1.6),b=Math.min(h,q.b+pad)
  // Small detached punctuation (e.g. the colon in a two-letter key)
  // can fall between runs when a diagram is downsampled.
  const prev=out.find(a=>Math.abs((a.u+a.w)*w-x)<size*.65&&
    Math.abs((a.v+a.h/2)*h-(y+b)/2)<size*.27&&Math.abs(a.h*h-(b-y))<size*.48)
  if(prev){
   const top=Math.min(prev.v,y/h),bottom=Math.max(prev.v+prev.h,b/h)
   prev.w=Math.max(prev.w,r/w-prev.u);prev.v=top;prev.h=bottom-top
  }else out.push({u:x/w,v:y/h,w:(r-x)/w,h:(b-y)/h})
 }
 return out
}
