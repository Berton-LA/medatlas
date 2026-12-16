import type {Row} from './coach'
import {sources} from './coach'
export const formats=['PPTX 主動回憶','PPTX 考前速讀','列印／PDF','Anki TSV','CSV','Markdown']
export type Card={title:string;front:string;back:string;image?:string}
export function card({q,note,concepts,last}:Row):Card{
 const rule=q.scoringRule
 return {title:[sources[q.sourceCategory],q.yearSessionLabel,'#'+q.originalNumber].join(' · '),
 front:[q.stem,...q.options.map(o=>o.label+'　'+o.text)].join('\n'),image:q.imageDataUrl,
 back:['答案　'+(rule.type==='all_credit'?'依申覆一律給分':rule.acceptedOptionLabels.join(' 或 ')),rule.officialNote||'',
 '上次選擇　'+(last?.selectedLabels.join('')||'—'),...q.options.map(o=>o.label+'　'+(o.explanation||'詳解待補充')),
 '錯誤原因　'+(note.why.join('、')||'—'),'考點　'+concepts.join('、'),'筆記　'+note.text,
 rule.sourceRef||'',q.sourcePageNum?'教材 p.'+q.sourcePageNum:''].filter(Boolean).join('\n')}
}
const safe=(s:string)=>/^[\s]*[=+\-@]/.test(s)?"'"+s:s
const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>').replaceAll('\t',' ')
export function wrap(text:string,n:number){
 const out:string[]=[]
 for(const para of text.split('\n')){
  let line='',width=0
  for(const c of para){
   const w=/[^\x00-\x7f]|[MW@]/.test(c)?1:.63
   if(width+w>n){out.push(line);line='';width=0}
   line+=c;width+=w
  }
  out.push(line)
 }
 return out
}
const image=(c:Card)=>c.image&&/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(c.image)?c.image:''
export async function send(cards:Card[],kind:number,signal:AbortSignal,progress:(s:string)=>void){
 if(!cards.length)throw Error('未選擇可匯出的題目')
 if(kind===2){
  const w=window.open('','_blank')
  if(!w)throw Error('請允許開啟列印分頁')
  w.opener=null
  const d=w.document
  d.title='MedAtlas 複習'
  const style=d.createElement('style')
  style.textContent='body{font:16px/1.65 sans-serif;color:#182f49}article{break-before:page;white-space:pre-wrap;overflow-wrap:anywhere}img{display:block;max-width:99%;max-height:50vh}h3{break-after:avoid}'
  d.head.append(style)
  for(const c of cards){
   const el=d.createElement('article'),h=d.createElement('h3')
   h.textContent=c.title;el.append(h,c.front)
   if(image(c)){const im=d.createElement('img');im.src=image(c);el.append(im)}
   el.append('\n\n'+c.back);d.body.append(el)
  }
  await Promise.allSettled([...d.images].map(im=>im.decode()))
  w.print();return
 }
 const save=(blob:Blob,ext:string)=>{
  const link=document.createElement('a');link.href=URL.createObjectURL(blob)
  link.download='MedAtlas-review.'+ext;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000)
 }
 if(kind>2){
  const body=cards.map(c=>{
   if(kind===3)return [c.front,c.back,c.title].map(x=>safe(esc(x))).join('\t')
   if(kind===4)return [c.title,c.front,c.back].map(x=>'"'+safe(x).replaceAll('"','""')+'"').join(',')
   return '## '+esc(c.title)+'\n\n'+esc(c.front)+(image(c)?'\n\n![題圖]('+image(c)+')':'')+'\n\n'+esc(c.back)+'\n\n'
  }).join('\r\n')
  save(new Blob([kind===4?'\uFEFF來源,題目,答案與筆記\r\n':'',body],{type:'text/plain;charset=utf-8'}),['tsv','csv','md'][kind-3])
  return
 }
 const {default:Pptx}=await import('pptxgenjs'),deck=new Pptx()
 deck.layout='LAYOUT_WIDE';deck.author='MedAtlas'
 for(const [i,c] of cards.entries()){
  signal.throwIfAborted();progress('準備投影片 '+(i+1)+' / '+cards.length)
  const img=image(c)
  let size=[0,0]
  if(img){const im=new Image();im.src=img;await im.decode();const k=Math.min(4.7/im.naturalWidth,5.8/im.naturalHeight);size=[k*im.naturalWidth,k*im.naturalHeight]}
  const blocks=kind===0?[c.front,c.back]:[c.front+'\n\n'+c.back]
  for(const [side,body] of blocks.entries()){
   const lines=wrap(body,img?(kind?34:26):(kind?56:42)),step=kind?16:13
   for(let j=0;j<lines.length;j+=step){
    const slide=deck.addSlide()
    slide.background={color:side?'FFF9EA':'F5F9FC'}
    const opts={fontFace:'Microsoft JhengHei',color:'163D56',margin:0} as const
    slide.addText((i+1)+' / '+cards.length+'    '+(kind?'考前速讀':side?'解析':'主動回憶')+'    '+c.title.slice(0,45)+(j?'（續）':''),{...opts,x:.55,y:.32,w:12,h:.55,fontSize:15,bold:true,fit:'shrink'})
    slide.addText(lines.slice(j,j+step).join('\n'),{...opts,x:.55,y:1.04,w:img?7.25:12.15,h:6.08,fontSize:kind?14:17,lineSpacing:kind?24:29,valign:'top',fit:'shrink'})
    if(img)slide.addImage({data:img,x:8.04+(4.7-size[0])/2,y:1.04+(5.9-size[1])/2,w:size[0],h:size[1]})
   }
  }
  if(i%10===0)await new Promise(r=>setTimeout(r,0))
 }
 const blob=await deck.write({outputType:'blob',compression:true}) as Blob
 signal.throwIfAborted();save(blob,'pptx')
}
