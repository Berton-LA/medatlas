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
 if((b>145&&r<90&&g<125)||(b>=70&&b-r>55&&b-g>32&&r<60&&g<100))return 6
 if(b>125&&r>100&&g<76&&b-g>75)return 7
 if(g>168&&b>166&&r<95)return 8
 return 0
}

// A second pass picks up muted labels which do not match the primary inks.
// Demand several aligned glyphs for these less distinctive colours.
function secondary(r:number,g:number,b:number){
 const high=Math.max(r,g,b),low=Math.min(r,g,b)
 if(high-low<=13&&high>=87&&high<=175)return 9
 if(r<75&&g>75&&b>66&&Math.abs(g-b)<48&&Math.min(g,b)-r>42)return 10
 if(r>188&&g>85&&g<166&&b<65&&r-g>63)return 11
 if(r<82&&b-r>42&&b-g>25&&b>100)return 12
 return 0
}
function parts({data,width:w,height:h}:PixelFrame,arrows:SlideArrow[],second:boolean,black=false){
 const palette=black?(r:number,g:number,b:number)=>Math.max(r,g,b)<96&&Math.max(r,g,b)-Math.min(r,g,b)<45?1:0:second?secondary:color
 const mask=new Uint8Array(w*h),queue=new Int32Array(w*h)
 for(let i=0;i<mask.length;i++)mask[i]=palette(data[4*i],data[4*i+1],data[4*i+2])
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

// A single initial in a thin dark frame is an answer too. Require straight
// rules on four sides so isolated nuclei and arrowheads do not become masks.
function boxedInitial({width:w,height:h,data}:PixelFrame,p:Part){
 const d=height(p),dx=width(p)
 if(d<Math.max(10,.009*Math.max(w,h))||dx<d*.22||dx>d*1.4||![1,6].includes(p.ink))return false
 function rule(vertical:boolean,edge:number,sign:number){
  const start=vertical?p.y:p.x,length=vertical?d:dx
  for(let i=Math.max(2,Math.floor(d*.14));i<d*1.2;i++){
   const pos=edge+sign*i
   if(pos<0||pos>=(vertical?w:h))break
   let count=0
   for(let j=start;j<start+length;j++){
    const off=4*(vertical?j*w+pos:pos*w+j)
    if(data[off]<100&&data[off+1]<110&&data[off+2]<165)count++
   }
   if(count>=.8*length)return true
  }
  return false
 }
 return rule(true,p.x,-1)&&rule(true,p.r,1)&&rule(false,p.y,-1)&&rule(false,p.b,1)
}

// Join baseline-aligned glyphs. Include ascenders, detached marks, punctuation
// and shadows in each cover. Separate rows avoid hiding tissue between labels.
function regions(frame:PixelFrame,arrows:SlideArrow[],second=false,black=false){
 const {width:w,height:h}=frame
 if(w<1||h<1||w*h>1800*1800||frame.data.length!==w*h*4)throw Error('invalid frame')
 const list=parts(frame,arrows,second,black).sort((a,b)=>a.x-b.x)
 const rows:{box:Part;glyphs:Part[];size:number}[]=[]
 for(const p of list){
  const d=height(p)
  const row=rows.findLast(({box:q,size})=>
   (!second||p.x>=q.r-.15*size&&Math.min(d,size)>=.63*Math.max(d,size)&&
    Math.abs(q.b-p.b)<=.18*Math.max(d,size)&&p.x-q.r<.9*Math.max(d,size))&&
   p.ink===q.ink&&p.x-q.r<Math.max(d,size)*1.25&&Math.min(d,size)>=.41*Math.max(d,size)&&
   Math.min(q.b,p.b)-Math.max(q.y,p.y)>=.54*Math.min(d,size)&&
   Math.abs(q.b-p.b)<=.42*Math.max(d,size))
  if(!row){rows.push({box:{...p},glyphs:[p],size:d});continue}
  const a=row.box
  row.glyphs.push(p);row.size=Math.max(d,row.size)
  a.r=Math.max(p.r,a.r);a.y=Math.min(a.y,p.y);a.b=Math.max(a.b,p.b)
 }
 const out:{normal:PracticeMask;tight:PracticeMask;glyphs:Part[]}[]=[]
 for(const {box:q,glyphs,size} of rows){
  const count=glyphs.length
  // Reject large, irregular patches of muted background. Only the secondary
  // palette needs this check. Preserve high-contrast and short primary labels.
  if(second&&(height(q)>.14*Math.min(w,h)||glyphs.filter(g=>width(g)<=size*1.45&&
    Math.abs(g.b-q.b)<=.19*size&&height(g)>=size*.63).length<Math.max(3,count*.65)))continue
  if(second&&(count<3||width(q)<size*1.6||height(q)>size*1.35))continue
  if(count===1?!boxedInitial(frame,q):width(q)<size*.62||(count===2&&size<Math.max(w,h)*.008))continue
  const pad=Math.max(3,Math.ceil(size*.27))
  const x=Math.max(0,q.x-pad*1.6),y=Math.max(0,q.y-pad)
  const r=Math.min(w,q.r+pad*1.6),b=Math.min(h,q.b+pad)
  // Small detached punctuation (e.g. the colon in a two-letter key)
  // can fall between runs when a diagram is downsampled.
  const prev=!second&&out.find(({normal:a})=>Math.abs((a.u+a.w)*w-x)<size*.65&&
    Math.abs((a.v+a.h/2)*h-(y+b)/2)<size*.27&&Math.abs(a.h*h-(b-y))<size*.48)
  const margin=Math.max(2,Math.ceil(size*.12))
  const tx=Math.max(x,q.x-margin),ty=Math.max(y,q.y-margin)
  const tight={u:tx/w,v:ty/h,w:(Math.min(r,q.r+margin)-tx)/w,h:(Math.min(b,q.b+margin)-ty)/h}
  const normal={u:x/w,v:y/h,w:(r-x)/w,h:(b-y)/h}
  if(prev){
   prev.glyphs.push(...glyphs)
   prev.normal=union(prev.normal,normal)
   prev.tight=union(prev.tight,tight)
  }else out.push({normal,tight,glyphs})
 }
 return out
}

function union(a:PracticeMask,b:PracticeMask){
 const u=Math.min(a.u,b.u),v=Math.min(a.v,b.v)
 return {u,v,w:Math.max(a.u+a.w,b.u+b.w)-u,h:Math.max(a.v+a.h,b.v+b.h)-v}
}

// An independent dark-ink pass for the review surface. Isolate short keys
// that the color pass may have joined to a large stained patch.
export function darkLabels(f:PixelFrame){
 return regions(f,[],false,true).filter(g=>g.glyphs.length>=2&&g.normal.h<.15).map(g=>g.normal)
}
export function printedMasks(frame:PixelFrame,arrows:SlideArrow[]=[]):PracticeMask[]{
 return regions(frame,arrows).map(r=>r.normal)
}

// Detect a free-standing printed P or T by the cap, stem and lower negative space.
// Work on source pixels alone. The system's A–E markers are drawn after the audit.
export function initials(f:PixelFrame){
 const out:PracticeMask[]=[]
 for(const p of parts(f,[],false)){
  const w=width(p),h=height(p)
  if(h<10||w/h<.35||w/h>1.12)continue
  const rows=Array(h).fill(0),cols=Array(w).fill(0)
  // Flat printed ink and clear space on both sides distinguish a glyph from
  // a curved cell edge or a highlight embedded in a stained cell cluster.
  let end=0,side=0,count=0,flat=0
  const band=Math.max(2,Math.round(w*.24))
  for(let y=p.y;y<p.b;y++)for(let x=p.x-band;x<p.r+band;x++){
   if(x<0||x>=f.width||x>=p.x&&x<p.r)continue
   const k=(y*f.width+x)*4
   if(color(f.data[k],f.data[k+1],f.data[k+2])===p.ink)side++
  }
  if(side>h*band*.18)continue
  for(let i=0;i<h;i++)for(let j=0;j<w;j++){
   const k=((p.y+i)*f.width+p.x+j)*4
   if(color(f.data[k],f.data[k+1],f.data[k+2])===p.ink){
    rows[i]++;cols[j]++;count++
    if([0,1,2].every(z=>Math.abs(f.data[k+z]-f.data[k+z+4])<5&&Math.abs(f.data[k+z]-f.data[k+z+4*f.width])<5))flat++
    if(i>h*.72&&j>w*.74)end++
   }
  }
  if(h>=17&&flat<count*.22||end>.019*w*h||Math.max(...rows.slice(0,Math.ceil(.22*h)))<.64*w||Math.max(...cols.slice(0,Math.ceil(.67*w)))<.9*h)continue
  const x=Math.max(0,p.x-3),y=Math.max(0,p.y-3)
  out.push({u:x/f.width,v:y/f.height,w:(Math.min(f.width,p.r+3)-x)/f.width,h:(Math.min(f.height,p.b+3)-y)/f.height})
 }
 return out
}
export type AuditIssue='textPage'|'missing'|'overlap'|'excess'|'check'|'ok'|'error'
export type AuditResult={obstruction?:{u:number;v:number};issue:AuditIssue;coverage:number;masks:PracticeMask[];arrows:SlideArrow[];extra:number;
 beforeCoverage?:number;split?:number;trimmed?:number;added?:number;retry?:boolean;failure?:'invalidMask'|'decode'|'timeout'|'frame'|'dense'|'analysis'}
type ImageSource=Pick<import('../types/labModels').LabSlideSpecimen,
 'annotations'|'answerMaskConfirmed'|'hasEmbeddedAnswerText'|'imageAssetRole'|'isReferenceOnly'>

function covers(m:PracticeMask,u:number,v:number){
 return m.u<=u&&m.v<=v&&m.u+m.w>=u&&m.v+m.h>=v
}

// Estimate the union, never double count auto masks overlapping manual masks.
// Measure how much of the remaining image is a plain white/dark background.
// A large continuous picture (including a grey micrograph) must not be lost
// just because the rest of the page is a white margin.
function surface(f:PixelFrame,masks:PracticeMask[]){
 const {data,width:w,height:h}=f
 const cols=160,rows=120
 const covered=new Uint8Array(cols*rows)
 for(const m of masks){
  const x=Math.max(0,Math.round(m.u*cols)),end=Math.min(cols,Math.round((m.u+m.w)*cols))
  for(let y=Math.max(0,Math.round(m.v*rows));y<Math.min(rows,Math.round((m.v+m.h)*rows));y++)
   covered.fill(1,y*cols+x,y*cols+end)
 }
 let count=0,light=0,dark=0,solid=0
 for(let by=0;by<rows;by+=10)for(let bx=0;bx<cols;bx+=10){
  let mid=0
  for(let y=by;y<by+10;y++)for(let x=bx;x<bx+10;x++){
   if(covered[y*cols+x])continue
   const p=(Math.floor((y+.5)*h/rows)*w+Math.floor((x+.5)*w/cols))*4
   const r=data[p],g=data[p+1],b=data[p+2]
   count++
   if(Math.min(r,g,b)>234||data[p+3]<20)light++
   else if(Math.max(r,g,b)<60)dark++
   else mid++
  }
  if(mid>=45)solid++
 }
 return {coverage:Math.round(100*(1-count/covered.length)),
  mostlyBlank:count>0&&(light+dark)/count>.91&&solid<5}
}

// Only open whitespace between two groups of glyphs. Keep an ink margin
// on both sides, and keep the mask intact if the tip touches a glyph.
function splitAtTips(box:PracticeMask,glyphs:Part[],tips:number[][],frame:PixelFrame){
 const {width:w,height:h,data}=frame
 const pieces=[box]
 for(const [u,v] of tips){
  const index=pieces.findIndex(m=>covers(m,u,v))
  if(index<0)continue
  const m=pieces[index]
  let left=0,right=w
  for(const g of glyphs){
   if(g.x<=u*w)left=Math.max(left,g.r)
   else right=Math.min(right,g.x)
  }
  const pad=Math.max(2,Math.ceil(Math.max(...glyphs.map(height))*.1))
  const end=(left+pad)/w,start=(right-pad)/w
  if(left&&right<w&&end>m.u&&start<m.u+m.w&&end+1/w<u&&start-1/w>u){
   // The arrow detector removes entire candidate rectangles before letters
   // are grouped. Check the original pixels too, in case this is a letter.
   let ink=false
   for(let y=Math.floor(m.v*h);!ink&&y<Math.min(h,Math.ceil((m.v+m.h)*h));y++){
    for(let x=Math.floor(end*w);x<Math.ceil(start*w);x++){
     const p=(y*w+x)*4,r=data[p],g=data[p+1],b=data[p+2]
     if(color(r,g,b)||secondary(r,g,b)){ink=true;break}
    }
   }
   if(ink)continue
   pieces.splice(index,1,{...m,w:end-m.u},{...m,u:start,w:m.u+m.w-start})
  }
 }
 return pieces
}

export function analyzePractice(s:ImageSource,frame:PixelFrame,detected:SlideArrow[],focus?:number[]):AuditResult{
 const manual=s.annotations.filter(m=>m.kind==='answer_mask').map(m=>({u:m.u,v:m.v,w:m.w||0,h:m.h||0}))
 const invalid=manual.some(m=>![m.u,m.v,m.w,m.h].every(Number.isFinite)||m.u<0||m.v<0||
   m.w<=0||m.h<=0||m.u+m.w>1.0001||m.v+m.h>1.0001)
 const primary=regions(frame,detected)
 const existing=[...manual,...primary.map(r=>r.normal)]
 const before=surface(frame,existing)
 const protectedPoints=detected.map(a=>[a.u,a.v])
 if(focus)protectedPoints.push(focus)
 const candidates=regions(frame,detected,true)
 // A diagonal pointer's bounding box may enclose unrelated printed words.
 if(detected.some(a=>a.w*frame.width>=14&&a.h*frame.height>=14))for(const row of regions(frame,[])){
  if(primary.some(p=>p.tight.u===row.tight.u&&p.tight.v===row.tight.v&&p.tight.w===row.tight.w&&p.tight.h===row.tight.h))continue
  if(row.glyphs.length>=3&&row.glyphs.every(g=>g.ink===1)&&
   detected.some(a=>a.x<row.tight.u+row.tight.w&&a.x+a.w>row.tight.u&&a.y<row.tight.v+row.tight.h&&a.y+a.h>row.tight.v))
   candidates.push(row)
 }
 // A second pass may itself be what crowds a previously clear slide.
 const crowded=before.coverage>=32||existing.length>45||candidates.length>0&&(
  existing.length+candidates.length>45||surface(frame,[...existing,...candidates.map(r=>r.normal)]).coverage>=32)
 let trimmed=0,split=0
 function fit({normal,tight,glyphs}:typeof primary[number],secondary=false){
  const touches=protectedPoints.some(([u,v])=>covers(normal,u,v))
  if((touches||crowded||secondary)&&(tight.w<normal.w||tight.h<normal.h)){
   trimmed++
   if(touches){
    const pieces=splitAtTips(tight,glyphs,protectedPoints,frame)
    split+=pieces.length-1
    return pieces
   }
   return [tight]
  }
  return [normal]
 }
 const masks=primary.flatMap(row=>fit(row))
 // Compare against the actual adjusted boxes. A previously covered label
 // might otherwise be lost on trimming. Leave manual rectangles untouched.
 const all=[...manual,...masks]
 let added=0
 for(const row of candidates){
  const m=row.tight
  if(all.some(a=>covers(a,m.u,m.v)&&covers(a,m.u+m.w,m.v+m.h)))continue
  const pieces=fit(row,true)
  masks.push(...pieces)
  all.push(...pieces)
  added+=pieces.length
 }
 const {coverage,mostlyBlank}=surface(frame,all)
 const risky=s.isReferenceOnly||s.hasEmbeddedAnswerText||s.imageAssetRole==='teacher_annotated'||s.imageAssetRole==='handout_figure'
 const extra=masks.filter(m=>!manual.some(a=>covers(a,m.u+m.w/2,m.v+m.h/2))).length
 // Some letter stems resemble pointers. Exclude contained stems, but flag
 // a mask landing on the tip of a genuine pointer rather than hiding it silently.
 const arrows=detected.filter(a=>!masks.some(m=>covers(m,a.x+a.w/2,a.y+a.h/2)&&covers(m,a.u,a.v)&&!a.number))
 const collision=all.some(m=>arrows.some(a=>covers(m,a.u,a.v))||!!focus&&covers(m,focus[0],focus[1]))
 let issue:AuditIssue='ok'
 if(invalid)issue='error'
 else if(mostlyBlank&&!focus&&!arrows.some(a=>a.number)&&!manual.length)issue='textPage'
 else if(collision)issue='overlap'
 else if(coverage>=48||all.length>100)issue='excess'
 else if(risky&&!all.length&&(!s.answerMaskConfirmed||s.hasEmbeddedAnswerText))issue='missing'
 else if(crowded||added||trimmed||coverage>=32||all.length>45||detected.length!==arrows.length||manual.length&&extra>0)issue='check'
 return {masks:all,coverage,issue,extra,arrows,trimmed,split,added,beforeCoverage:before.coverage,
  ...(invalid?{failure:'invalidMask' as const}:{})}
}
export function isHeld(issue:AuditIssue){return issue!=='ok'&&issue!=='check'}
