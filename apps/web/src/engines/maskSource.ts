import * as pdf from 'pdfjs-dist'
import JSZip from 'jszip'
import {officePages} from './prepared'
import {decoded,toBlob} from './examPixels'
import {computeBytesSha256} from './materialBlobSync'
import {type Rect,type Spec,type Target,names} from './atlasTargets'
import {type Mark,type Sheet,uid,bounds,clip,valid,reason,owner,pipeline} from './occlusion'
import {initials,printedMasks,darkLabels} from './practiceMasks'
import {findArrows,slideFrame} from './slideMarks'
import {eligiblePoints} from './labReview'
import {computeImageDHash64} from './labAtlasEngine'
import {digest,topics} from './pageEvidence'
import {createWorker,type Worker} from 'tesseract.js'

export type Source={blob:Blob;title:string;material?:string;spec?:Spec;points?:Target[];version?:string}
type Word=Rect&{text:string;why:string}
type Page={blob:Blob;words:Word[];warnings:string;scan:boolean}
export const hash=async(b:Blob)=>computeBytesSha256(new Uint8Array(await b.arrayBuffer()))
function box(u:number,v:number,w:number,h:number,pad=.003){
 const x=clip(u-pad),y=clip(v-pad)
 return {u:x,v:y,w:clip(u+w+pad)-x,h:clip(v+h+pad)-y}
}
const sheet=(w:number,h:number)=>{
 if(!Number.isFinite(w+h)||w<=0||h<=0||w*h>15000000)throw Error('頁面尺寸不支援')
 const c=document.createElement('canvas')
 c.width=Math.ceil(w);c.height=Math.ceil(h)
 const g=c.getContext('2d',{willReadFrequently:true})!
 g.fillStyle='#fff';g.fillRect(0,0,w,h);g.fillStyle='#162337'
 return {c,g}
}
const nodes=(d:Document|Element,k:string)=>Array.from(d.getElementsByTagNameNS('*',k))
const attr=(d:Element|undefined,k:string)=>Number(d?.getAttribute(k))
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export async function documentPages(src:Source){
 if(src.blob.size>120*1024**2)throw Error('單檔上限 120 MB')
 const data=new Uint8Array(await src.blob.arrayBuffer())
 if(data[0]===37&&data[1]===80){
  const load=pdf.getDocument({data}),doc=await load.promise
  return {n:doc.numPages,close:()=>load.destroy(),async page(n:number):Promise<Page>{
   const p=await doc.getPage(n),v=p.getViewport({scale:1}),view=p.getViewport({scale:1920/Math.max(v.width,v.height)})
   const {width:w,height:h}=view,{c,g}=sheet(w,h)
   await p.render({canvas:c,canvasContext:g,viewport:view}).promise
   const words:Word[]=[]
   for(const t of (await p.getTextContent()).items){
    if(!('str' in t)||!t.str.trim())continue
    const [a,b,,,x,y]=pdf.Util.transform(view.transform,t.transform)
    const angle=Math.atan2(b,a),cos=Math.cos(angle),sin=Math.sin(angle)
    const fs=Math.max(1,t.height*view.scale,Math.hypot(a,b))
    const len=t.width*view.scale
    const rect=bounds([0,len].flatMap(dx=>[-fs,fs*.26].map(dy=>({u:(x+dx*cos-dy*sin)/w,v:(y+dx*sin+dy*cos)/h}))))
    words.push({...box(rect.u,rect.v,rect.w,rect.h),text:t.str,why:'PDF 文字座標'})
   }
   p.cleanup()
   return {blob:await toBlob(c),words,warnings:'',scan:true}
  }}
 }
 if(data[0]===80&&data[1]===75){
  await officePages(data,true)
  const z=await JSZip.loadAsync(data)
  const parse=async(path:string)=>{
   const str=await z.file('ppt/'+path)?.async('string')||'<empty/>'
   if(/<!DOCTYPE/i.test(str)||str.length>8e6)throw Error('投影片無法安全解讀')
   return new DOMParser().parseFromString(str,'application/xml')
  }
  const pres=await parse('presentation.xml'),ids=nodes(pres,'sldId'),size=nodes(pres,'sldSz')[0]
  const cx=attr(size,'cx')||12192000,cy=attr(size,'cy')||6858000,k=1920/Math.max(cx,cy)
  const links=async(path:string)=>nodes(await parse(path),'Relationship').filter(x=>x.getAttribute('TargetMode')!=='External')
  const get=(list:Element[],id:string|null)=>list.find(x=>id&&x.getAttribute('Id')===id)?.getAttribute('Target')||''
  const index=await links('_rels/presentation.xml.rels')
  return {n:ids.length,close:()=>{},async page(n:number):Promise<Page>{
   const path=get(index,ids[n-1].getAttributeNS(rel,'id')).replace(/^\/ppt\//,'')
   const d=await parse(path),refs=await links(path.replace('slides/','slides/_rels/')+'.rels')
   // PowerPoint inherits placeholder geometry first from the layout then master.
   const layoutPath=refs.find(x=>x.getAttribute('Type')?.endsWith('/slideLayout'))?.getAttribute('Target')?.replace(/^\.\.\//,'')
   const layout=layoutPath&&/^slideLayouts\/slideLayout\d+\.xml$/.test(layoutPath)?await parse(layoutPath):undefined
   const masters=layout&&layoutPath?await links(layoutPath.replace('slideLayouts/','slideLayouts/_rels/')+'.rels'):[]
   const masterPath=masters.find(x=>x.getAttribute('Type')?.endsWith('/slideMaster'))?.getAttribute('Target')?.replace(/^\.\.\//,'')
   const master=masterPath&&/^slideMasters\/slideMaster\d+\.xml$/.test(masterPath)?await parse(masterPath):undefined
   function inherited(el:Element){
    const ph=nodes(el,'ph')[0]
    if(!ph||!layout)return
    const match=nodes(layout,'sp').find(s=>{
     const x=nodes(s,'ph')[0]
     return x&&(x.getAttribute('idx')||'0')===(ph.getAttribute('idx')||'0')
    })
    if(!match)return
    const tr=nodes(match,'xfrm')[0]
    if(tr)return tr
    const type=nodes(match,'ph')[0]?.getAttribute('type')||'body'
    const parent=master&&nodes(master,'sp').find(s=>nodes(s,'ph')[0]?.getAttribute('type')===type)
    if(parent)return nodes(parent,'xfrm')[0]
   }
   const {c,g}=sheet(cx*k,cy*k),words:Word[]=[]
   let count=0,skip=0
   for(const el of Array.from(nodes(d,'spTree')[0]?.children||[])){
    if(!['sp','pic'].includes(el.localName)){if(['grpSp','graphicFrame'].includes(el.localName))skip++;continue}
    const tr=nodes(el,'xfrm')[0]||inherited(el),o=tr&&nodes(tr,'off')[0],e=tr&&nodes(tr,'ext')[0]
    const x=attr(o,'x')*k,y=attr(o,'y')*k,w=attr(e,'cx')*k,h=attr(e,'cy')*k
    if(!tr||!w||!h){skip++;continue}
    g.save();g.translate(x+w/2,y+h/2);g.rotate(attr(tr,'rot')*Math.PI/10800000);g.translate(-w/2,-h/2)
    if(el.localName==='pic'){
     const file=get(refs,nodes(el,'blip')[0]?.getAttributeNS(rel,'embed')||'').replace(/^(\.\.\/|\/ppt\/)/,'')
     const bytes=/^media\/[\w.-]+\.(png|jpe?g|webp)$/i.test(file)&&await z.file('ppt/'+file)?.async('blob')
     if(bytes){await decoded(bytes,async im=>g.drawImage(im,0,0,w,h));count++}else skip++
    }else{
     const pars=nodes(el,'p').map(p=>p.textContent?.trim()||'').filter(Boolean)
     const fs=Math.min(h/Math.max(1,pars.length)*.8,(attr(nodes(el,'rPr')[0],'sz')||2000)*127*k)
     g.font=fs+'px sans-serif';g.textBaseline='top'
     pars.forEach((text,i)=>{
      const top=i*h/pars.length
      g.fillText(text,0,top,w);count++
      const r=bounds([0,Math.min(w,g.measureText(text).width)].flatMap(a=>[top,top+fs*1.22].map(b=>{
       const p=g.getTransform().transformPoint({x:a,y:b});return {u:p.x/c.width,v:p.y/c.height}
      })))
      words.push({...box(r.u,r.v,r.w,r.h),text,why:'PPTX 文字方塊'})
     })
    }
    g.restore()
   }
   if(!count)throw Error('此頁需先從 PowerPoint 匯出 PDF 保留版面')
   return {blob:await toBlob(c),words,warnings:'PPTX 重建預覽，字型、裁切、母片或圖層可能不同，請對照原頁。'+(skip?'未重建 '+skip+' 項，改用 PDF。':''),scan:true}
  }}
 }
 return {n:1,close:()=>{},page:async():Promise<Page>=>({blob:src.blob,words:[],warnings:'',scan:true})}
}
export class Reader {
 worker?:Worker
 close(){void this.worker?.terminate();this.worker=undefined}
 async read(img:HTMLImageElement,signal:AbortSignal,rotate=false,photo=false){
  const base=new URL('./vision156/',location.href).href
  let timer=0,expired=false
  const stop=()=>{expired=true;this.close()}
  const work=async()=>{
   if(!this.worker){
    const worker=await createWorker(['eng','chi_tra'],1,{workerPath:base+'worker.min.js',corePath:base+'tesseract-core-lstm.wasm.js',langPath:base,workerBlobURL:false,cacheMethod:'none',errorHandler:()=>{}})
    if(expired){void worker.terminate();throw Error('OCR 已停止')}
    this.worker=worker
    await worker.setParameters({tessedit_pageseg_mode:11 as never})
   }
   const max=rotate?1500:photo?960:1080,f=slideFrame(img,max),words:Word[]=[]
   for(const turn of rotate?[0,1,3,2]:[0]){
    signal.throwIfAborted()
    const w=turn%2?f.height:f.width,h=turn%2?f.width:f.height,z=Math.min(1.6,max/Math.max(w,h))
    const {c,g}=sheet(w*z,h*z)
    g.translate(c.width/2,c.height/2);g.rotate(turn*Math.PI/2);g.filter=photo&&!rotate?'none':'grayscale(1) contrast(145%)'
    g.drawImage(img,-f.width*z/2,-f.height*z/2,f.width*z,f.height*z)
    if(photo&&!rotate){
     // Suppress stained texture only in the OCR copy. The independent
     // full-resolution pixel audit and the source stay untouched.
     const frame=g.getImageData(0,0,c.width,c.height),d=frame.data
     for(let i=0;i<d.length;i+=4){
      const r=d[i],green=d[i+1],b=d[i+2]
      const low=Math.min(r,green,b),high=Math.max(r,green,b)
      const ink=high<150&&high-low<24||low>230&&high-low<17||
       b>146&&r<75&&green<114||r>203&&green<80&&b<90||green>170&&b<105
      d[i]=d[i+1]=d[i+2]=ink?0:255
     }
     g.putImageData(frame,0,0)
    }
    const r=await this.worker!.recognize(c,{},{blocks:true})
    if(expired)throw Error('OCR 已停止')
    for(const block of r.data.blocks||[])for(const p of block.paragraphs)for(const line of p.lines)for(const word of line.words){
     const b=word.bbox
     if(!word.text.trim()||word.confidence<45)continue
     const a=bounds([b.x0,b.x1].flatMap(x=>[b.y0,b.y1].map(y=>{
      const u=x/c.width,v=y/c.height
      return [{u,v},{u:v,v:1-u},{u:1-u,v:1-v},{u:1-v,v:u}][turn]
     })))
     words.push({...box(a.u,a.v,a.w,a.h),text:word.text,why:'本機 OCR '+Math.round(word.confidence)+'% · '+turn*90+'°'})
    }
   }
   return words
  }
  let abort!:()=>void
  try{
   return await Promise.race([work(),new Promise<never>((_,reject)=>{
    abort=()=>{stop();reject(Error('已取消'))}
    signal.addEventListener('abort',abort,{once:true})
    timer=window.setTimeout(()=>{stop();reject(Error('OCR 逾時，請縮小或改手繪'))},rotate?110000:45000)
   })])
  }finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
 }
}
export function joinWords(words:Word[]){
 const out:Word[]=[]
 for(const w of words){
  if(!valid(w))continue
  const a=out.at(-1),text=a?.text.trimEnd()||''
  const next=text.replace(/-$/,'')+w.text.trim()
  const hyphen=a&&text.endsWith('-')&&Math.abs(a.v+a.h-w.v)<a.h*.9&&topics.flat().some(t=>t.toLowerCase()===next.toLowerCase())
  if(hyphen){a.text=next;out.push({...w,text:next});continue}
  if(a&&a.why.split(' ')[0]===w.why.split(' ')[0]&&Math.abs(a.v-w.v)<Math.min(a.h,w.h)*.28&&
    w.u-a.u-a.w<.36*a.h&&w.u>a.u+a.w*.75&&w.u+w.w-a.u<.28&&next.length<28&&!/^[A-Z]$/.test(text)){
   a.text=text+(/[\u4e00-\u9fff-]$/.test(text)?'':' ')+w.text.trim()
   a.w=w.u+w.w-a.u;a.h=Math.max(a.h,w.v+w.h-a.v);continue
  }
  out.push({...w})
 }
 return out
}
// Text strings from PDF.js can cover an entire sentence. Project only a
// compact term onto its line, keep the surrounding question visible, and
// require review because font shaping may differ from the source.
export function fragments(row:Word,course:string,hints:string[],exam:string[],measure:(s:string)=>number){
 if(row.h>row.w*.9||row.text.length<6)return [row]
 const words:Word[]=[]
 const rx=/TAP\s*1\s*\/\s*2|invariant chain|HLA[- ]DM|[A-Za-z][A-Za-z0-9-]{1,32}|[\u4e00-\u9fff]{1,10}/gi
 const total=measure(row.text)
 if(!total)return [row]
 for(const m of row.text.matchAll(rx)){
  if(!reason(m[0],course,hints,exam))continue
  const start=row.u+row.w*measure(row.text.slice(0,m.index))/total
  const width=row.w*measure(m[0])/total
  words.push({...box(start,row.v,width,row.h,.004),text:m[0],why:row.why+' · 行內估位'})
 }
 return words.length?words:[row]
}
import {marginLabels} from './marginLabels'
import {textureRisk} from './reviewQueue'
import {analyzePractice} from './practiceMasks'
export async function probe(blob:Blob){
 return decoded(blob,async im=>{
  const f=slideFrame(im),arrows=findArrows(f,true)
  const boxes=[...printedMasks(f,arrows),...initials(f)]
  const protectedInk=[...marginLabels(f),...(boxes.length>100?darkLabels(f):[])]
  boxes.unshift(...protectedInk)
  // The exam also has a muted-ink pass. Include its previously unseen regions.
  const reading=analyzePractice({annotations:[],hasEmbeddedAnswerText:false,answerMaskConfirmed:false,isReferenceOnly:false},f,arrows)
  for(const b of reading.masks){
   if(!boxes.some(a=>a.u<=b.u&&a.v<=b.v&&a.u+a.w>=b.u+b.w&&a.v+a.h>=b.v+b.h))boxes.push(b)
  }
  return {arrows,boxes:boxes.map(b=>({...b,texture:!protectedInk.includes(b)&&(boxes.length>100||boxes.length>=20&&textureRisk(f,b))}))}
 })
}
export async function build(src:Source,p:Page,page:number,sha:string,course:string,opt:{reader?:Reader;signal:AbortSignal;rotate:boolean;hints:string[];exam:string[];exclude:string[]}){
 const image=await hash(p.blob),dh=await computeImageDHash64(p.blob)||''
 const id=await digest([owner(),sha,page,pipeline]),marks:Mark[]=[]
 const add=(r:Rect,name:string,why:string,skip=false)=>{if(valid(r))marks.push({...r,id:uid(),name,reason:why,skip})}
 const s=src.spec
 if(s){
  for(const a of s.annotations)if(a.kind==='answer_mask')add({u:a.u,v:a.v,w:a.w!,h:a.h!},'','原有遮罩',true)
  if(sha===s.sha256)for(const m of eligiblePoints(s,src.points||[])){
   const tip=m.points[0]
   if(!tip)continue
   const name=names(m).join('|')
   const r=m.acceptedRegions?.[0]
   marks.push({...box(tip.u,tip.v,.001,.001),id:uid(),name,tip,reason:'既有核對針點',verified:true,labelOnly:true,
    target:r?.confirmedByUser?r.box||(r.polygon?{...bounds(r.polygon),path:r.polygon,shape:'多邊形'}:undefined):undefined})
  }
 }
 const {arrows,boxes}=await probe(p.blob)
 let ocr:Word[]=[]
 if(opt.reader)try{
  ocr=await decoded(p.blob,im=>opt.reader!.read(im,opt.signal,opt.rotate,!p.words.length),120000)
 }catch(e){
  opt.signal.throwIfAborted()
  p.warnings+=' OCR 未完成，請檢視原圖或手動補畫。'+(e instanceof Error?e.message:'')
 }
 const covered=(b:Rect)=>marks.some(m=>!m.labelOnly&&b.u>=m.u-.004&&b.v>=m.v-.004&&b.u+b.w<=m.u+m.w+.004&&b.v+b.h<=m.v+m.h+.004)
 const ctx=document.createElement('canvas').getContext('2d')!
 ctx.font='24px Arial, sans-serif'
 const checks:Rect[]=[]
 const native=p.words.flatMap(w=>fragments(w,course,opt.hints,opt.exam,s=>ctx.measureText(s).width))
 for(const w of [...native,...joinWords(ocr)]){
  const name=w.text.trim(),why=reason(name,course,opt.hints,opt.exam)
  if(covered(w)||opt.exclude.includes(name)||w.h*w.w>.09||name.length>42||(!why&&p.words.length>6&&name.length>18))continue
  const {u,v,h,w:width}=w
  if(why)checks.push({u,v,h,w:width})
  if(p.words.length>6&&!why&&w.why.startsWith('PDF')&&name.length>8)continue
  add({u,v,h,w:width},name,w.why+' · '+(why||'標籤待核'),!why)
 }
 if(!p.words.length||s)for(const b of boxes)if(!covered(b))add(b,'','像素複查',true)
 for(const a of arrows.slice(0,20)){
  const tip={u:a.u,v:a.v}
  if(!marks.some(m=>m.tip&&Math.hypot(m.tip.u-a.u,m.tip.v-a.v)<.02))marks.push({...box(a.u,a.v,.001,.001),tip,labelOnly:true,name:'',skip:true,id:uid(),reason:'原圖箭尖，配對待核'})
 }
 if(!p.words.length||s)checks.push(...boxes)
 const out:Sheet={detected:native.length+ocr.length,id,owner:owner(),course,checks,refs:[course],title:src.title,sha,page,image,dh,blob:p.blob,marks,revision:0,version:src.version||pipeline,
  warnings:p.warnings+(!opt.reader?' 未執行 OCR，需檢查內嵌圖。':''),material:src.material,spec:s?.id,kind:'圖片遮字',native:!!p.words.length}
 return out
}
