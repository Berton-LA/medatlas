import type {PixelFrame} from './slideMarks'
import type {PracticeMask} from './practiceMasks'

// Detect small dark type on a light, tinted flat field. Grayscale anti-aliasing
// thresholds alone miss the fringes. A repeated background and aligned strokes
// keep this pass out of most stained specimens. Only adds covers, never removes.
export function marginLabels({width:w,height:h,data:a}:PixelFrame):PracticeMask[]{
 if(w<120||h<100)return []
 const colors=new Map<number,number>()
 let samples=0
 for(let y=2;y<h-2;y+=5)for(let x=2;x<w-2;x+=5){
  if(x>w*.22&&x<w*.78&&y>h*.15&&y<h*.85)continue
  const i=4*(y*w+x),r=a[i],g=a[i+1],b=a[i+2]
  samples++
  if(Math.min(r,g,b)<100||Math.max(r,g,b)-Math.min(r,g,b)<18)continue
  if([i+8,i+8*w,i-8,i-8*w].some(p=>Math.abs(r-a[p])+Math.abs(g-a[p+1])+Math.abs(b-a[p+2])>11))continue
  const k=(r>>4)*256+(g>>4)*16+(b>>4)
  colors.set(k,(colors.get(k)||0)+1)
 }
 const common=[...colors].filter(([,n])=>n>=samples*.055).map(([k])=>[(k>>8)*16+8,((k>>4)&15)*16+8,(k&15)*16+8])
 if(!common.length)return []
 const mask=new Uint8Array(w*h)
 for(let i=0;i<mask.length;i++){
  const p=i*4,r=a[p],g=a[p+1],b=a[p+2]
  if(common.some(c=>c[0]-r>45&&c[1]-g>45&&c[2]-b>45&&Math.max(r,g,b)<150))mask[i]=1
 }
 // Long leader lines are not glyphs. Don't let one horizontal run
 // expand a whole label across a structure.
 for(let j=0;j<h;j++){
  let i=j*w
  while(i<(j+1)*w){
   const start=i
   while(i<(j+1)*w&&mask[i])i++
   if(i-start>Math.max(13,w*.018))mask.fill(0,start,i)
   i++
  }
 }
 const rows:{x:number;r:number;y:number;b:number;hits:number}[]=[]
 const gap=Math.max(8,Math.round(.012*Math.max(w,h)))
 for(let y=0;y<h;y++){
  let x=0
  while(x<w){
   if(!mask[y*w+x]){x++;continue}
   const l=x
   let end=x,strokes=0
   for(;x<w&&x-end<=gap;x++)if(mask[y*w+x]){
    if(x===l||x>end+1)strokes++
    end=x
   }
   if(strokes<3||end-l<12||end-l>.33*w)continue
   if(l>w*.25&&end<w*.75&&y>h*.15&&y<h*.85)continue
   const row=rows.findLast(q=>y-q.b<=3&&y-q.y<.06*h&&l<=q.r+3&&end>=q.x-3)
   if(row){row.x=Math.min(row.x,l);row.r=Math.max(row.r,end);row.b=y;row.hits++}
   else rows.push({x:l,r:end,y,b:y,hits:1})
  }
 }
 return rows.flatMap(({x,r,y,b,hits})=>{
  if(hits<2||b-y<2||r-x<b-y)return []
  const pad=Math.max(7,Math.min(gap,Math.ceil(.6*(b-y))))
  const u=Math.max(0,x-pad),v=Math.max(0,y-pad)
  let bg=0,total=0,dark=0
  for(let j=v;j<=Math.min(h-1,b+pad);j++)for(let i=u;i<=Math.min(w-1,r+pad);i++){
   const p=4*(j*w+i)
   total++
   if(Math.max(a[p],a[p+1],a[p+2])<91&&Math.max(a[p],a[p+1],a[p+2])-Math.min(a[p],a[p+1],a[p+2])<35)dark++
   if(common.some(c=>Math.abs(c[0]-a[p])+Math.abs(c[1]-a[p+1])+Math.abs(c[2]-a[p+2])<44))bg++
  }
  if(bg<total*.22||dark<Math.max(2,total*.008))return []
  return [{u:u/w,v:v/h,w:(Math.min(w,r+pad+1)-u)/w,h:(Math.min(h,b+pad+1)-v)/h}]
 })
}
