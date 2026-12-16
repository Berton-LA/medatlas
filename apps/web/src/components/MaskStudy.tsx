import {useState,useEffect,useRef} from 'react'
import {decoded,toBlob,fillShape} from '../engines/examPixels'
import {pages as savedPages,audit,type Card,type Mark,type Sheet,visibleMasks,grade,terms,submit,center,ready,owner,modes} from '../engines/occlusion'
import {useURL} from './MaskEditor'
import type {XY} from '../engines/atlasTargets'
import type {Material,MaterialVersion,VideoAsset,Question,ExamPaper} from '../types/models'
import {qText,locate,pagesOf} from '../engines/pageEvidence'
import {searchCues} from '../engines/lectureNavigation'
import type {Lecture} from '../engines/media15'
import {sources} from '../engines/coach'
import {usable} from '../engines/unitEvidence'
import {formatTimestamp} from '../engines/videoBookmarkEngine'
import {hash,probe} from '../engines/maskSource'
import {db} from '../db/medatlasDb'

export type Context={materials:Material[];versions:MaterialVersion[];videos:VideoAsset[];questions:Question[];papers:ExamPaper[]
 jump:(id:string,page:number)=>void;play:(id:string,at:number)=>void;question:(q:Question)=>void;device:string}
export const checked=(ctx:Context)=>ctx.questions.filter(q=>usable(q,ctx.papers.find(p=>p.id===q.examPaperId)))
export function Evidence({ctx,m}:{ctx:Context;m:Mark}){
 const term=terms(m.name)[0]
 if(!term||term.length<2)return null
 const pages=ctx.materials.flatMap(a=>pagesOf(a,ctx.versions.find(v=>v.versionId===a.currentVersionId))).filter(p=>locate(p.text,term))
 const qs=checked(ctx).filter(q=>locate(qText(q),term))
 const clips=ctx.videos.flatMap(v=>v.lecture?searchCues(v as Lecture,term).map(h=>({...h,id:v.id})):[])
 return <details><summary>回查「{term}」· 教材 {pages.length} · 字幕 {clips.length} · 已核題 {qs.length}</summary>
 <small>跨課文字命中，關聯待核。找不到時請回原頁核對。</small>
 {pages.slice(0,12).map(p=><button key={p.version+p.page} onClick={()=>ctx.jump(p.material,p.page)}>{p.kind} · {p.title} p.{p.page}</button>)}
 {clips.slice(0,12).map(({s,id,snippet,version},i)=><button key={i} onClick={()=>ctx.play(id,s.startSec)}>{version} · {formatTimestamp(s.startSec)} {snippet}</button>)}
 {qs.slice(0,12).map(q=><button key={q.id} onClick={()=>ctx.question(q)}>{sources[q.sourceCategory]} · {q.yearSessionLabel} #{q.originalNumber}</button>)}
 </details>
}
export async function paint(s:Sheet,items:Mark[],mode:number){
 if(s.owner!==owner()||await hash(s.blob)!==s.image)throw Error('影像版本不符')
 if(items.length){
  const snapshot=await savedPages.get(s.id)
  if(!snapshot?.sealed||snapshot.revision!==s.revision)throw Error('圖版核定已變更')
  if(!s.native&&!s.sourceReview&&audit(s.marks,(await probe(s.blob)).boxes).length)throw Error('偵測到新版遮字缺件，請到稽核補框')
 }
 if(s.material){
  const a=await db.materials.get(s.material),v=await db.materialVersions.get(s.version)
  if(a?.currentVersionId!==s.version||v?.sha256!==s.sha||a.accessPolicy!=='downloadable'||['view_only','campus_restricted'].includes(a.classification||''))throw Error('教材改版，需重新核對')
 }
 if(s.spec&&(await db.labSpecimens.get(s.spec))?.sha256!==s.sha)throw Error('切片改版，需重新核對')
 return decoded(s.blob,async img=>{
  const c=document.createElement('canvas'),w=c.width=img.naturalWidth,h=c.height=img.naturalHeight
  const g=c.getContext('2d')!
  g.drawImage(img,0,0)
  for(const m of visibleMasks(s,items[0],mode)){
   fillShape(g,m)
  }
  if(mode!==3)items.forEach((m,i)=>{
   const pt=m.tip||center(m),z=Math.max(12,Math.min(w,h)*.028)
   const x=pt.u*w,y=pt.v*h,l=x>w/2?x-z*1.8:x+z*1.8,t=y>h/2?y-z*1.5:y+z*1.5
   g.strokeStyle='#ffb525';g.lineWidth=Math.max(2,z/7)
   if(m.tip){g.beginPath();g.moveTo(l,t);g.lineTo(x,y);g.stroke()}
   else g.strokeRect(m.u*w,m.v*h,m.w*w,m.h*h)
   g.fillStyle='#ffcf60';g.beginPath();g.arc(m.tip?l:x,m.tip?t:y,z*.63,0,2*Math.PI);g.fill()
   g.fillStyle='#102335';g.textAlign='center';g.textBaseline='middle';g.font='bold '+z+'px sans-serif'
   g.fillText('ABCDE'[i],m.tip?l:x,m.tip?t:y)
  })
  return toBlob(c)
 })
}
export function Face({s,items,mode,click,point,raw=false}:{s:Sheet;items:Mark[];mode:number;click?:(v:XY)=>void;point?:XY;raw?:boolean}){
 const [blob,set]=useState<Blob>(),[error,fail]=useState(false),url=useURL(raw?s.blob:blob)
 useEffect(()=>{let live=true;void paint(s,items,mode).then(b=>{if(live)set(b)}).catch(()=>{if(live)fail(true)});return()=>{live=false}},[s,items,mode])
 return error?<p role="alert">原頁缺件或版本失效，請返回重核</p>:<div style={{position:'relative'}}>
 {url?<img alt="作答圖版" src={url} draggable={false} onClick={e=>{const r=e.currentTarget.getBoundingClientRect();click?.({u:(e.clientX-r.left)/r.width,v:(e.clientY-r.top)/r.height})}}/>:'準備遮字圖…'}
 {point&&<i className="oc-dot" style={{left:point.u*100+'%',top:point.v*100+'%'}}/>}</div>
}
export type Session={card:Card;mode:number;id:string}
export function Study({ctx,session,done,free}:{ctx:Context;session:Session;done:()=>void;free?:boolean}){
 const {card,mode,id}=session,{s,items,peer,other}=card
 const [values,set]=useState<string[]>([]),[point,click]=useState<XY>(),[results,reveal]=useState<boolean[]>(),[raw,show]=useState(false)
 const [note,tell]=useState(''),lock=useRef(false),[zoom,scale]=useState(false)
 const flow=s.kind==='流程排序'&&mode===2
 const rows=other?[...items,other]:items
 const label=(i:number)=>peer?(i?'右':'左'):'ABCDE'[i]
 async function send(){
  if(lock.current)return
  lock.current=true
  try{
   const scored=rows.map((m,j)=>{
    const page=j&&peer?peer:s
    const ok=flow?Number(values[j])===m.order:grade(page,m,values[j]||'',point)
    return {s:page,m,ok}
   })
   await paint(s,items,mode)
   if(peer&&other)await paint(peer,[other],mode)
   if(!free&&mode!==1)await submit(ctx.device,id,mode,scored)
   reveal(scored.map(a=>a.ok));tell('')
  }catch(e){tell((e as Error).message+' · 未計分');lock.current=false}
 }
 return <section><div className="oc-row"><h3>{modes[mode]} · {s.kind}</h3>
 {mode===1||free?'學習，不計分':'已核對卡片 · 獨立複習'}
 <button onClick={()=>scale(!zoom)}>縮放</button><button onClick={done}>返回題組</button></div>
 {mode===3&&<b>點出「{terms(items[0].name)[0]}」的位置</b>}
 {flow&&<p>填入各處對應的流程步驟序號</p>}
 <div style={{overflow:'auto',maxHeight:'58vh'}}><div className={peer?'oc-pair':''} style={{width:zoom?'200%':'100%'}}>
 <Face s={s} items={items} mode={mode} raw={raw} point={point} click={mode===3&&!results?click:undefined}/>
 {peer&&other&&<Face s={peer} items={[other]} mode={mode} raw={raw}/>}</div></div>
 {mode!==3&&rows.map((m,i)=><label key={m.id}>{label(i)} <input aria-label={label(i)} disabled={!!results} value={values[i]||''} onChange={e=>{const v=[...values];v[i]=e.target.value;set(v)}}/></label>)}
 {!results?<button className="primary" disabled={mode===3&&!point} onClick={send}>交卷核對</button>:<>
 <button onClick={()=>show(!raw)}>{raw?'重新遮字':'手動揭露原圖'}</button>
 {rows.map((m,i)=>{
 const a=i&&peer?peer:s
 return <article key={m.id}><strong>{label(i)} · {free?'待自行對照':results[i]?'命中':'再複習'} · {flow?m.order+' · ':''}{m.name}</strong>
 <p>{a.title} · p.{a.page} · {m.reason} · {m.clue||'鑑別依據待核'}</p>
 {a.material&&<button onClick={()=>ctx.jump(a.material!,a.page)}>回教材原頁</button>}
 <Evidence ctx={ctx} m={m}/></article>})}
 <button onClick={done}>完成核對</button></>}
 <p role="status">{note}</p></section>
}
export function flowCard(c:Card,mode:number):Card{
 return mode===2&&c.s.kind==='流程排序'?{...c,items:c.s.marks.filter(ready).slice(0,5).sort(()=>Math.random()-.5)}:c
}
