import {questionCaption} from './histologyEvidence'
// All coordinates refer to the full image, independent of CSS zoom and scroll.
export type PixelFrame = Pick<ImageData, 'width' | 'height' | 'data'>
export type SlideArrow = { u:number; v:number; x:number; y:number; w:number; h:number; number?:number }
type Glyph = { x:number; y:number; w:number; h:number; color:number; pixels:number[]; stride:number }
type Stamp = { digit:number; bits:Uint8Array }
export function isStructure(value:unknown):value is string {
 if(typeof value!=='string'||value.length>90||questionCaption(value))return false
 const s=value.normalize('NFKC').trim().toLowerCase().replace(/[\p{P}\s_]+/gu,' ').trim()
 return /[\p{L}]/u.test(s) && !/^(?:(?:center|centre|cyan ring|middle|structure|tissue|cell|organ|object|label|answer|arrow|point|region|area|unknown|unsure|test|placeholder|sample|image|question|number|target|histology|background|unidentified|none|null|n a|not sure|not visible|構造|組織|細胞|結構|未知|不確定|箭頭|題號|未辨識|答案|位置|標記|q|no|第)\s*(?:\d+|[a-z])?\s*題?|\d+\s*題|[a-z])$/u.test(s)
}
export function hasEvidence(clue?:string) {
 const s=clue?.trim()||''
 return s.length>=5&&!/位置未核對|^(?:center|centre|middle|visible (?:clue|evidence)|no clue|unknown|not sure|structure|tissue|none|n\/a|uncertain|not visible)[. ]*$/i.test(s)
}
function ink(r:number,g:number,b:number){
 if(Math.min(r,g,b)>226&&Math.max(r,g,b)-Math.min(r,g,b)<25)return 1
 if(Math.max(r,g,b)<39)return 2
 if(b>110&&r>70&&g<85&&b>g+75&&r>g+60)return 3
 return 0
}
export function pinIssue(f:PixelFrame,u:number,v:number,arrows:SlideArrow[]=[],curve=false){
 if(!Number.isFinite(u)||!Number.isFinite(v)||Math.min(u,v,1-u,1-v)<=.02)return '邊界'
 if(arrows.some(a=>u>=a.x&&u<=a.x+a.w&&v>=a.y&&v<=a.y+a.h))return '箭頭'
 const {data,width,height}=f,x=Math.floor(width*u),y=Math.floor(height*v)
 const rad=Math.max(2,Math.round(Math.min(width,height)*.007))
 let dark=0,light=0,paint=0,n=0,min=255,max=0
 for(let j=Math.max(0,y-rad);j<=Math.min(height-1,y+rad);j++){
  for(let i=Math.max(0,x-rad);i<=Math.min(width-1,x+rad);i++){
   const p=(j*width+i)*4,r=data[p],g=data[p+1],b=data[p+2]
   const l=(r+2*g+b)/4
   n++;if(l<34)dark++;if(l>238)light++
   if(ink(r,g,b)===1||ink(r,g,b)===3)paint++
   min=Math.min(l,min);max=Math.max(l,max)
  }
 }
 if(curve)return max-min<24?'背景或缺少曲線':''
 if(dark/n>.78||light/n>.9||max-min<9)return '背景或缺少紋理'
 if(paint/n>.3)return '疑似文字或標記'
 return ''
}

function components({width:w,height:h,data}:PixelFrame){
 const masks=new Uint8Array(w*h),todo=new Int32Array(w*h),out:Glyph[]=[]
 for(let i=0;i<masks.length;i++)masks[i]=ink(data[4*i],data[4*i+1],data[4*i+2])
 const min=Math.max(6,Math.round(Math.min(w,h)*.008))
 for(let i=0;i<masks.length&&out.length<600;i++){
  const color=masks[i]
  if(!color)continue
  let left=w,top=h,right=0,bottom=0,end=1
  todo[0]=i;masks[i]=0
  for(let k=0;k<end;k++){
   const p=todo[k],x=p%w,y=(p/w)|0
   left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y)
   for(const q of [p-w,p+w,x?p-1:-1,x<w-1?p+1:-1]){
    if(masks[q]===color){masks[q]=0;todo[end++]=q}
   }
  }
  const dx=right-left+1,dy=bottom-top+1
  if(end<min*min*.16||dx<min*.23||dy<min*.45||dx>w*.45||dy>h*.45||end<dx*dy*.18)continue
  out.push({x:left,y:top,w:dx,h:dy,color,pixels:Array.from(todo.subarray(0,end)),stride:w})
 }
 return out
}

// Fit a filled shaft and tapering triangular head. Require both features so
// numerals, dark field edges and round cells do not become arrow tips.
function fit(a:Glyph){
 const {pixels,stride}=a
 if(a.color===3||pixels.length<45||pixels.length>80000)return
 let best=.24,tip:{x:number;y:number;dx:number;dy:number;len:number}|undefined
 const xs=pixels.map(p=>p%stride),ys=pixels.map(p=>(p/stride)|0)
 for(let k=0;k<48;k++){
  const dx=Math.cos(k*Math.PI/24),dy=Math.sin(k*Math.PI/24)
  let start=Infinity,end=-Infinity,left=Infinity,right=-Infinity
  for(let i=0;i<xs.length;i++){
   const t=xs[i]*dx+ys[i]*dy,s=ys[i]*dx-xs[i]*dy
   start=Math.min(start,t);end=Math.max(end,t);left=Math.min(left,s);right=Math.max(right,s)
  }
  const len=end-start+1,width=right-left+1,mid=(left+right)/2
  if(len<width*1.08||len>width*3.5||len<11)continue
  const counts=new Array<number>(10).fill(0)
  for(let i=0;i<xs.length;i++){
   const t=(xs[i]*dx+ys[i]*dy-start)/len
   counts[Math.min(9,Math.floor(t*10))]++
  }
  const profile=counts.map(n=>n*10/len/width)
  if(profile[9]>.34||profile[0]<.24||Math.max(...profile.slice(4,8))<.67)continue
  for(const split of [.45,.5,.55,.6,.65,.7]){
   let outside=0
   for(let i=0;i<xs.length;i++){
    const t=(xs[i]*dx+ys[i]*dy-start+.5)/len
    const r=Math.abs(ys[i]*dx-xs[i]*dy-mid)/width
    if(r>(t<split ? .25 : .5*(1-t)/(1-split)))outside++
   }
   const area=len*width*.5
   const error=(2*outside+area-xs.length)/area
   if(error<best){
    best=error;tip={x:end*dx-mid*dy,y:end*dy+mid*dx,dx,dy,len}
   }
  }
 }
 return tip
}

function vector(a:Glyph){
 const bits=new Uint8Array(16*24)
 for(const p of a.pixels){
  const x=p%a.stride-a.x,y=Math.floor(p/a.stride)-a.y
  for(let j=Math.floor(y*24/a.h);j<Math.ceil((y+1)*24/a.h);j++)
   bits.fill(1,j*16+Math.floor(x*16/a.w),j*16+Math.ceil((x+1)*16/a.w))
 }
 return bits
}
let stamps:Stamp[]|undefined
function templates(){
 if(stamps)return stamps
 const c=document.createElement('canvas');c.width=220;c.height=220
 const ctx=c.getContext('2d',{willReadFrequently:true})
 if(!ctx)return []
 const result:Stamp[]=[]
 for(const font of ['bold 72px Arial','72px "Arial Black"','72px Arial','bold 72px "Times New Roman"']){
  for(let digit=0;digit<10;digit++){
   ctx.fillStyle='#888';ctx.fillRect(0,0,220,220)
   ctx.font=font;ctx.fillStyle='white';ctx.fillText(String(digit),8,80)
   const g=components(ctx.getImageData(0,0,220,220))
   if(g.length)result.push({digit,bits:vector(g[0])})
  }
 }
 stamps=result
 return result
}
function readDigit(g:Glyph){
 const bits=vector(g)
 const scores=new Array<number>(10).fill(1)
 for(const t of templates()){
  let diff=0
  for(let i=0;i<bits.length;i++)diff+=bits[i]^t.bits[i]
  scores[t.digit]=Math.min(scores[t.digit],diff/bits.length)
 }
 const sorted=scores.slice().sort((a,b)=>a-b)
 return sorted[0]<.17&&sorted[1]-sorted[0]>.022?scores.indexOf(sorted[0]):-1
}
export function findArrows(f:PixelFrame,readNumbers=true):SlideArrow[]{
 const glyphs=components(f),arrows:SlideArrow[]=[]
 for(const g of glyphs){
  if(Math.max(g.w,g.h)<Math.max(14,Math.min(f.width,f.height)*.02))continue
  const tip=fit(g)
  if(!tip)continue
  const {dx,dy,len}=tip
  const u=(tip.x+dx*.06*len)/f.width,v=(tip.y+dy*.06*len)/f.height
  if(u<=0||u>=1||v<=0||v>=1)continue
  const a:SlideArrow={u,v,x:g.x/f.width,y:g.y/f.height,w:g.w/f.width,h:g.h/f.height}
  arrows.push(a)
  if(!readNumbers||typeof document==='undefined')continue
  const nearby=glyphs.filter(d=>d!==g&&d.h>=len*.23&&d.h<len*1.1&&d.w/d.h<1.05&&
   Math.hypot(d.x+d.w/2-(tip.x-dx*len),d.y+d.h/2-(tip.y-dy*len))<len*2.1)
  const numbers:number[]=[]
  for(const dot of glyphs){
   if(dot.w/dot.h<.5||dot.w/dot.h>1.6||dot.h>len*.32)continue
   const row=nearby.filter(d=>d.color===dot.color&&d.x<dot.x&&dot.h<d.h*.42&&
     Math.abs(d.y+d.h-dot.y-dot.h)<d.h*.18&&dot.x-d.x<d.h*3.2).sort((a,b)=>b.x-a.x)
   let x=dot.x,str=''
   for(const d of row){
    if(x-d.x-d.w>d.h*.34)break
    const digit=readDigit(d)
    if(digit<0){str='';break}
    str=digit+str;x=d.x
   }
   if(/^[1-9]\d{0,2}$/.test(str))numbers.push(Number(str))
  }
  if(numbers.length===1)a.number=numbers[0]
 }
 return arrows
}
export function slideFrame(img:HTMLImageElement,max=1800){
 const canvas=document.createElement('canvas')
 const scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight))
 canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
 const ctx=canvas.getContext('2d',{willReadFrequently:true})
 if(!ctx)throw Error('無法讀取原圖')
 ctx.drawImage(img,0,0,canvas.width,canvas.height)
 return ctx.getImageData(0,0,canvas.width,canvas.height)
}
