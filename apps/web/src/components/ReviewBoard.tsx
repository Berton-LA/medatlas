import {useState,useMemo,useEffect} from 'react'
import {ledger,queueSummary,byBand,layoutOnly,selfTest,visible} from '../engines/reviewQueue'
import {modes,plan,center,ready,type Mark,type Sheet,type Card} from '../engines/occlusion'
import {documentPages,hash} from '../engines/maskSource'
import {sourceFor} from '../engines/tissuePack'
import {libraries,findings} from '../engines/tissueStore'
import {partition} from '../engines/atlasScan'
import {version,type Library,type Finding,type Citation} from '../engines/tissueMatch'
import {db} from '../db/medatlasDb'
import {readable} from '../engines/unitEvidence'
import {Glyph,useURL} from './MaskEditor'
import type {Context} from './MaskStudy'

function Original({cite,books,ctx}:{cite:Citation;books:Map<string,File>;ctx:Context}){
 const [file,set]=useState<File|Blob>(),[page,display]=useState<Blob>(),[msg,tell]=useState('')
 const url=useURL(page)
 const material=ctx.materials.find(m=>ctx.versions.some(v=>v.versionId===m.currentVersionId&&v.sha256===cite.book&&readable(m,v)))
 useEffect(()=>{
  const source=books.get(cite.book)||ctx.versions.find(v=>material&&material.currentVersionId===v.versionId)?.localBlob
  if(source)set(source)
 },[books,material,ctx.versions,cite.book])
 useEffect(()=>{
  let live=true
  display(undefined)
  if(file)void (async()=>{
   if(await hash(file)!==cite.book)throw Error('需要與索引雜湊相同的原檔')
   const doc=await documentPages({blob:file,title:cite.file})
   try{const p=await doc.page(cite.page);if(live){display(p.blob);tell(p.warnings);if(file instanceof File)books.set(cite.book,file)}}
   finally{await doc.close()}
  })().catch(()=>{if(live)tell('原講義缺件、版本不符或無法解碼。請選取索引當時的原檔。')})
  return()=>{live=false}
 },[file,cite,books])
 return <section className="rq-source"><b>同圖教材 · {cite.file} p.{cite.page}</b>
 <p>{cite.label} · 僅為頁面類別。請比對原標籤及箭尖，不能據此核定細胞。</p>
 {!url&&<label>選擇同版原講義 <input type="file" accept=".pdf,.pptx" onChange={e=>set(e.target.files?.[0])}/></label>}
 {msg}{url&&<img alt="索引原頁" src={url}/>}</section>
}
function Compare({s,edit,selected}:{s:Sheet;selected:Mark[];edit:(id:string,m?:string)=>void}){
 const [i,pick]=useState(0),[masked,hide]=useState(false),[zoom,scale]=useState(false)
 const url=useURL(s.blob),m=s.marks[i],at=m?.tip||(m&&center(m))
 return <div>
 <div className="oc-row"><button onClick={()=>hide(!masked)}>{masked?'顯示原圖':'遮罩預覽'}</button>
 <button onClick={()=>scale(!zoom)}>{zoom?'全圖':'放大所選區域'}</button>
 <button onClick={()=>edit(s.id,m?.id)}>訂正或逐項核准</button></div>
 <div className="rq-preview"><div style={{position:'relative',transform:zoom&&at?'translate('+((.5-at.u)*300)+'%,'+((.5-at.v)*300)+'%) scale(3)':''}}>
 <img alt="待核原圖" src={url}/>
 <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
 {s.marks.map((x,j)=>visible(x)&&<Glyph key={x.id} b={x} fill={masked?'#152130':selected.includes(x)?'#ffb50044':x===m?'#ffb50066':'transparent'} stroke={masked?'#152130':x===m?'#ffd000':x.texture?'#ed8731':'#0586c0'} strokeWidth={x===m?4:2} onClick={()=>pick(j)}/>)}
 {!masked&&m?.target&&<Glyph b={m.target} fill="#04ad9d44" stroke="teal" strokeWidth={3}/>}
 {!masked&&m?.tip&&<><circle fill="red" cx={1000*m.tip.u} cy={1000*m.tip.v} r={8}/>{m.tail&&<line x1={1000*m.tail.u} x2={1000*m.tip.u} y1={1000*m.tail.v} y2={1000*m.tip.v} stroke="#fc0" strokeWidth={4}/>}</>}
 </svg></div></div>
 {m&&<><select aria-label="待核標記" value={i} onChange={e=>pick(+e.target.value)}>{s.marks.map((a,j)=><option key={a.id} value={j}>{j+1} · {ready(a)?'已核准':a.ignore?'駁回':a.skip?'只遮不考':'待核'} · {a.name||a.reason}</option>)}</select>
 <p>{m.name||'缺答案'} · {m.reason} · {m.tip?'有箭尖':'無定位'} · {m.target?'有區域':'無反向區域'}</p></>}
 </div>
}
export function ReviewBoard({data,edit,ctx,change,practice,books}:{data:Sheet[];edit:(id:string,m?:string)=>void;ctx:Context;change:(s:Sheet)=>void;practice:(card:Card)=>void;books:Map<string,File>}){
 const [key,select]=useState(''),[reason,set]=useState('全部'),[band,layout]=useState<Parameters<typeof byBand>[1]>('texture')
 const [lib,index]=useState<Library>(),[results,log]=useState<Finding[]>([])
 const [prev,undo]=useState<Sheet>(),[confirm,allow]=useState(false)
 useEffect(()=>{let live=true;const scope=partition('histology')
  void libraries.get(scope).then(async l=>{if(l?.version===version){const a=await findings.where('scope').equals(scope).toArray();if(live){index(l);log(a.filter(f=>f.library===l.revision))}}})
  return()=>{live=false}
 },[])
 const [specHashes,lookup]=useState(new Map<string,string>())
 useEffect(()=>{
  const ids=data.flatMap(v=>v.spec?[v.spec]:[])
  if(!ids.length)return
  let live=true
  void db.labSpecimens.bulkGet(ids).then(rows=>{if(live)lookup(new Map(rows.flatMap(x=>x?[[x.id,x.sha256]]:[])))})
  return()=>{live=false}
 },[data])
 const rows=useMemo(()=>data.map(s=>{
  const ref=lib&&sourceFor(lib,s.image),v=ledger(s)
  const invalid=!!(s.spec&&specHashes.get(s.spec)!==s.sha||s.material&&!ctx.materials.some(x=>x.id===s.material&&x.currentVersionId===s.version&&ctx.versions.some(v=>v.versionId===s.version&&v.sha256===s.sha&&readable(x,v))))
  const flags=[...v.flags,...(invalid?['教材改版']:[]),...(ref?['同圖原頁']:[])]
  return {s,ref,v,flags,invalid}
 }).sort((a,b)=>Number(!!b.ref)-Number(!!a.ref)||Number(b.flags.includes('遮蔽過多'))-Number(a.flags.includes('遮蔽過多'))),[data,lib,ctx.materials,ctx.versions,specHashes])
 const active=rows.filter(x=>reason==='全部'||x.flags.includes(reason))
 const current=active.find(x=>x.s.id===key)||active[0],s=current?.s
 const valid=active.filter(x=>!x.invalid).map(x=>x.s)
 const counts=queueSummary(valid),deck=modes.map((_,i)=>plan(valid,i).cards.length)
 const possible=s&&byBand(s.marks,band),card=s&&!current.invalid&&selfTest(s)
 const first=active.find(x=>!x.invalid&&(!x.s.sealed||!x.v.questions))
 const finding=results.find(f=>s?.spec&&f.specimen===s.spec)
 const issues=Array.from(new Set(rows.flatMap(x=>x.flags)))
 useEffect(()=>allow(false),[s?.id,s?.revision,band])
 return <section className="rq">
 <h3>待核工作台</h3>
 <button disabled={!active.length} onClick={()=>{
  const csv=['序號,修訂,文字,遮罩,標記,目標,已核,可出題,編輯操作,編輯秒數,整圖已核,排除原因',
   ...active.map(({s,v,invalid,flags},i)=>[i+1,s.revision,v.texts,v.masks,v.marks,v.targets,v.approved,invalid?0:v.questions,s.reviewActions??'',s.elapsed?.toFixed(2)??'',!invalid&&s.sealed?'是':'否',flags.join('｜')].join(','))]
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob(['\uFEFF',csv.join('\r\n')],{type:'text/csv'}))
  a.download='MedAtlas-review.csv';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
 }}>下載去識別工作量 CSV</button>
 <small>秒數按編輯器開啟至每次訂正或核准累計，含停留時間。操作數不含瀏覽與縮放。</small>
<small>只統計目前篩選、未改版的圖版。文字框為 OCR 或原生文字。可出題按同圖同義答案去重，各模式不可加總。作答前還會核對原圖版本。</small>
 <div className="rq-counts">{['原圖','文字框','遮罩','標記','可考目標','已核考點','可出題'].map((label,i)=><div key={label}>{label}<strong>{counts[i]}</strong></div>)}</div>
 <p>{deck.map((n,i)=>modes[i]+' '+n).join(' · ')}</p>
 <div className="oc-row"><select aria-label="待核原因" value={reason} onChange={e=>set(e.target.value)}><option>全部</option>{issues.map(x=><option value={x} key={x}>{x} · {rows.filter(r=>r.flags.includes(x)).length}</option>)}</select>
 {first&&<button onClick={()=>edit(first.s.id,first.s.marks.find(m=>!m.ignore&&!ready(m))?.id)}>從第一張可修正圖開始</button>}</div>
 <div className="rq-grid"><aside>{active.map(x=><button key={x.s.id} aria-pressed={x===current} onClick={()=>select(x.s.id)}>
 <b>{x.s.title} · p.{x.s.page}</b><small>{x.v.masks} 遮罩 · {x.v.marks} 標記 · {x.v.approved} 核准 · 可出 {x.invalid?0:x.v.questions} 題</small>
 <small>{x.flags.join(' · ')||'已通過'}</small></button>)}</aside>
 {s?<div><b>{s.title} p.{s.page} · v{s.revision} · {s.image.slice(0,12)}</b> <small>{s.elapsed?'核對累計 '+s.elapsed.toFixed(1)+' 秒':'尚無完成計時'} · 編輯 {s.reviewActions||0} 次</small>
 <Compare selected={possible||[]} s={s} key={s.id} edit={edit}/>
 {finding&&<p>跨圖 · {finding.reason||'候選待核'} {finding.match?.evidence}</p>}
 {current.ref?<Original key={s.id} cite={current.ref} ctx={ctx} books={books}/>:<small>無唯一同圖出處。請在實驗圖庫匯入已授權的組織學同圖索引。</small>}
 <div className="oc-row"><button disabled={!card} onClick={()=>card&&practice(card)}>安全遮字自測，不計分</button>
 <button onClick={()=>select(active[(active.indexOf(current)+1)%active.length].s.id)}>下一張待核</button></div>
 <details><summary>非答案版面規則 · 本張逐區確認</summary>
 <select aria-label="核對區域" value={band} onChange={e=>layout(e.target.value.length===1?Number(e.target.value):e.target.value as typeof band)}>{Array.from({length:9},(_,i)=><option key={i} value={i}>九宮格 {i+1} · {'上中下'[Math.floor(i/3)]}{'左中右'[i%3]}（{byBand(s.marks,i).length}）</option>)}<option value="texture">疑似染色紋理（橙框）</option><option value="top">頂端 9%</option><option value="bottom">底端 9%</option></select>
 <p>黃色底為待排除範圍。密集區可能包括文字，請先按九宮格逐區核對。限未具名、無目標及未核准的只遮框。套用後撤銷整圖核定，不會產生答案。</p>
 <label><input type="checkbox" checked={confirm} onChange={e=>allow(e.target.checked)}/>已逐一確認這些框沒有答案</label>
 <button disabled={!confirm||!possible?.length||possible.length>40} onClick={()=>{undo(s);change(layoutOnly(s,band));allow(false)}}>排除 {possible?.length} 個非答案框</button>{possible.length>40&&<small>一次最多 40 框，請選九宮格</small>}
 <button disabled={!prev||prev.id!==s.id||prev.revision+1!==s.revision} onClick={()=>{if(prev){change({...prev,revision:s.revision,sealed:false});undo(undefined)}}}>撤銷版面調整</button></details>
 </div>:<p>無符合圖版，請到匯入頁選擇檔案或更換篩選。</p>}</div>
 </section>
}
