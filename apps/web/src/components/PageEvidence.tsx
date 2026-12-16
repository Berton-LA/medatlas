import {useEffect,useMemo,useState} from 'react'
import {liveQuery} from 'dexie'
import {db} from '../db/medatlasDb'
import {events,replay,write} from '../engines/coach'
import {getExpectedMaterialAccountKey} from '../engines/driveAction'
import {topic,topics,pattern,locate,pagesOf,proposal,official,links,linkKey,state,history,qText,type Link,type Page,type Edit} from '../engines/pageEvidence'
import type {Question} from '../types/models'
import './PageEvidence.css'

type Props={expanded?:boolean;question?:Question;at?:{id:string;version:string;page:number};jump:(id:string,page:number)=>void;initial?:string}
async function source(){
 const log=await events()
 if(replay(log).runs.some(r=>!r.finished))return null
 const [qs,exams,materials,index,attempts]=await Promise.all([db.questions.toArray(),db.examPapers.toArray(),db.materials.toArray(),db.materialKnowledgeIndices.toArray(),db.attempts.toArray()])
 const papers=new Map(exams.map(p=>[p.id,p]))
 const questions=qs.filter(q=>official(q,papers.get(q.examPaperId)))
 const edits=links(log)
 const versions=await db.materialVersions.bulkGet(materials.map(m=>m.currentVersionId))
 const pages=materials.flatMap((m,i)=>pagesOf(m,versions[i],index.find(x=>x.materialId===m.id&&x.contentSha256===versions[i]?.sha256)))
 const wrong=new Set(attempts.filter(a=>a.creditType==='incorrect').map(a=>a.questionId))
 return {questions,pages,edits,wrong}
}
async function matchesBlob(p:Page){
 const version=await db.materialVersions.get(p.version)
 if(!version?.localBlob||version.materialId!==p.material||version.sha256!==p.sha)return false
 const bytes=await crypto.subtle.digest('SHA-256',await version.localBlob.arrayBuffer())
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')===p.sha.toLowerCase()
}
type Source=NonNullable<Awaited<ReturnType<typeof source>>>
function identify(text:string){return topics.filter(g=>locate(text,g[0])).map(g=>g[0])}
const memoKey='medatlas-evidence-1'
type Memory={concept?:string;question?:string;at?:Props['at'];from?:Props['at']}
function remember(m:Memory){
 try{sessionStorage.setItem(memoKey+getExpectedMaterialAccountKey(),JSON.stringify(m))}catch{/* optional navigation state */}
}
function recall():Memory{
 try{return JSON.parse(sessionStorage.getItem(memoKey+getExpectedMaterialAccountKey())||'{}')||{}}catch{return {}}
}
const here=(p:Page,a?:Props['at'])=>p.material===a?.id&&p.page===a.page&&p.version===a.version
function Tile({p,q,concept,edits,open,account}:{p:Page;q?:Question;concept:string;edits:Edit[];open:()=>void;account:string|null}){
 const pos=locate(p.text,concept)!
 const heads=history(edits)
 const last=heads[0]
 const [kind,setKind]=useState(last?.kind||p.kind),[printed,print]=useState(last?.printed||'')
 const [base,set]=useState<Awaited<ReturnType<typeof proposal>>>()
 const [notice,tell]=useState(''),[working,busy]=useState(false),[checked,check]=useState(false)
 useEffect(()=>{
  let active=true
  set(undefined);check(false)
  if(q)void proposal(q,p,concept).then(r=>{if(active)set(r)}).catch(()=>tell('無法驗證頁面'))
  return ()=>{active=false}
 },[q,p,concept])
 const status=!q?'未選題':base?state(edits,base):'核對中'
 async function update(action:Link['action']){
  if(!base||working)return
  busy(true)
  try{
   const fresh=await source(),current=fresh?.pages.find(v=>v.version===p.version&&v.page===p.page&&v.material===p.material)
   const question=fresh?.questions.find(v=>v.id===q?.id)
   const next=current&&question&&await proposal(question,current,concept)
   if(!next||!await matchesBlob(p)||account!==getExpectedMaterialAccountKey()||JSON.stringify(next)!==JSON.stringify(base))throw Error('題目、帳號或版本已變，請重新比對')
   const evidence:Link={...base,action,kind,printed:printed.trim()||undefined,parents:heads.map(r=>r.id)}
   const device=(await db.settings.get('singleton'))?.deviceId
   if(!device||account!==getExpectedMaterialAccountKey())throw Error('裝置狀態已改變')
   await write(device,{evidence})
   check(false);tell('已寫入核對歷程')
  }catch(e){tell(String(e))}finally{busy(false)}
 }
 return <article className="ev-item">
  <div><b>{p.title}</b> · {p.slide?'PPTX 投影片 ':'PDF p.'}{p.page} · <strong>{status}</strong></div>
  <small>版本 {p.sha.slice(0,12)} · 文字 {pos.start+1}–{pos.end} · {p.ocr?'OCR 待比對':'全文索引'}</small>
  <blockquote>{pos.quote}</blockquote>
  <button onClick={open}>開啟原頁 p.{p.page}</button>
  {base&&<details><summary>核對與修正 · {edits.length} 筆歷程</summary>
   <label>教材種類 <select value={kind} onChange={e=>{setKind(e.target.value as Page['kind']);check(false)}}>
   {['待分類','共筆','教授簡報'].map(k=><option key={k}>{k}</option>)}</select></label>
   <label>印刷頁或投影片號 <input maxLength={12} value={printed} placeholder="無則留空" onChange={e=>{print(e.target.value);check(false)}}/></label>
   <label><input type="checkbox" checked={checked} onChange={e=>check(e.target.checked)}/> 我已對照本題與這個版本的原頁</label>
   <button disabled={working||!checked||kind==='待分類'} onClick={()=>void update('confirm')}>{status==='衝突'?'以本版解決衝突':status==='已核對'?'儲存修正':'確認關聯'}</button>
   <button disabled={working} onClick={()=>void update('reject')}>駁回</button>
   {!!last&&<button disabled={working} onClick={()=>void update('revoke')}>撤銷關聯</button>}
   {edits.map(v=><div key={v.id}><small>{v.time.slice(0,19)} · {v.kind} {v.printed} · {({confirm:'確認',reject:'駁回',revoke:'撤銷'})[v.action]} · {v.method} · {v.proof.slice(0,8)}</small></div>)}
   <div role="status">{notice}</div>
  </details>}
 </article>
}
function Results({data,account,question,at,jump,initial}:Props&{data:Source;account:string|null}){
 const current=at&&data.pages.find(p=>here(p,at))
 const original=question&&data.questions.find(q=>q.id===question.id)
 const saved=useMemo(recall,[])
 const restore=!!(at&&saved.at?.id===at.id&&saved.at.page===at.page&&saved.at.version===at.version)
 const options=useMemo(()=>{
  const list=data.edits.filter(e=>original?e.question===original.id:current?e.material===current.material&&e.page===current.page&&e.version===current.version:true).map(e=>e.concept)
  return [...new Set([...list,...identify(original?qText(original):current?.text||''),...(!at&&!question?topics.map(g=>g[0]):[])])]
 },[current,original,at,data,question])
 const [term,search]=useState(restore?saved.concept||'':initial||options[0]||'')
 const [selected,pick]=useState(original?.id||(restore?saved.question:''))
 const [limit,more]=useState(12),[message,say]=useState(''),[show,reveal]=useState(false)
 const concept=topic(term)
 const hits=useMemo(()=>{
  if(concept.length<2||concept.length>70)return {qs:[],pages:[]}
  const rx=pattern(concept)
  return {qs:data.questions.filter(q=>locate(qText(q),concept,rx)),pages:data.pages.filter(p=>locate(p.text,concept,rx))}
 },[concept,data])
 if(question&&!original)return <p>這題未開放國考關聯。</p>
 if(at&&!current)return <p>本頁缺件、版本已改變或目前沒有閱讀權限。請重新校驗教材。</p>
 const fromHere=!at||hits.pages.some(p=>here(p,at))
 const qs=fromHere?hits.qs:[],pages=fromHere?hits.pages:[]
 const q=qs.find(q=>q.id===selected)||(!selected?qs[0]:undefined)
 const edits=data.edits.filter(e=>e.concept===concept&&e.question===q?.id)
 const changes=(p:Page)=>edits.filter(e=>e.material===p.material&&e.page===p.page&&e.version===p.version)
 const old=edits.filter(e=>!pages.some(p=>here(p,{id:e.material,page:e.page,version:e.version})&&e.sha===p.sha))
 function choose(v:string){search(v);pick(original?.id);more(12);reveal(false)}
 async function open(p:Page){
  const fresh=await source()
  if(!await matchesBlob(p).catch(()=>false)||account!==getExpectedMaterialAccountKey()||!fresh?.pages.some(x=>here(x,{id:p.material,version:p.version,page:p.page})&&x.sha===p.sha&&x.text===p.text)){
   say('文件版本、權限或測驗狀態已改變，請重新核對');return
  }
  remember({at:{id:p.material,page:p.page,version:p.version},concept,question:q?.id,from:at})
  jump(p.material,p.page)
 }
 const back=data.pages.find(p=>here(p,saved.from))
 return <div className="ev-body">
  <label>知識點 <input aria-label="串聯知識點" value={term} maxLength={70} onChange={e=>choose(e.target.value)} placeholder="輸入考點或縮寫"/></label>
  {options.slice(0,16).map(v=><button key={v} aria-pressed={v===concept} onClick={()=>choose(v)}>{v}</button>)}
  {restore&&back&&<button onClick={()=>void open(back)}>返回原閱讀頁 p.{back.page}</button>}
  <p>{message||(!fromHere?'當頁沒有可定位的原文。':!qs.length?'無可用國考配對。':!pages.length?'沒有符合的可讀教材頁。':'請先看原文，再核對頁面與題意。')}</p>
  <small>限本機已下載並可校驗的 PDF 與 PPTX。投影片序號依簡報原順序，與匯出 PDF 頁碼分開。僅列可查的官方題。候選不代表考頻或正解。核對歷程隨私人同步傳送，原文與圖片留在本機。</small>
  <h4>相關國考題 · {qs.length} 題 · 曾答錯 {qs.filter(v=>data.wrong.has(v.id)).length} 題</h4>
  {qs.slice(0,limit).map(v=><button key={v.id} aria-pressed={q?.id===v.id} onClick={()=>{pick(v.id);reveal(false)}}>{v.yearSessionLabel}{data.wrong.has(v.id)?' · 錯題':''}</button>)}
  {q&&<div className="ev-question"><b>{q.yearSessionLabel}</b>　{q.stem}
   {q.officialEvidence&&<div><small>官方原卷 {q.officialEvidence.page?'p.'+q.officialEvidence.page:'頁碼待核'} · 歷次規則變動 {q.officialEvidence.history.length} 次</small>
   {Object.entries(q.officialEvidence.files).map(([k,url])=>url?.startsWith('https://wwwq.moex.gov.tw/exam/wHandExamQandA_File.ashx?')&&<a key={k} href={url} target="_blank" rel="noreferrer">　{k==='Q'?'試題':k==='S'?'答案':'更正'}</a>)}</div>}
   <button onClick={()=>reveal(!show)}>{show?'收合複習':'複習這一題'}</button>
   {show&&<div>{q.options.map(o=><p key={o.label}>{o.label}　{o.text}</p>)}<details><summary>對照答案與給分規則</summary>{q.scoringRule.acceptedOptionLabels.join(' / ')} {q.scoringRule.officialNote} · 此處自測不計分</details></div>}
  </div>}
  {old.length>0&&<details><summary>失效或缺件 · {old.length} 筆歷程</summary>{old.map(v=><div key={v.id}>{v.time.slice(0,10)} · {v.kind} p.{v.page} · 版本 {v.sha.slice(0,12)} · {v.action}</div>)}</details>}
  <div className="ev-groups">{(['共筆','教授簡報','待分類'] as const).map(kind=>{
   const items=pages.filter(p=>(history(changes(p))[0]?.kind||p.kind)===kind).sort((a,b)=>Number(here(b,at))-Number(here(a,at))||changes(b).length-changes(a).length)
   if(kind==='待分類'&&!items.length)return null
   return <section key={kind}><h4>{kind} · {items.length} 頁</h4>{!items.length&&<small>尚無可定位的版本</small>}
    {items.slice(0,limit).map(p=><Tile key={linkKey({question:q?.id||'',concept,...p})} q={q} p={p} concept={concept} open={()=>void open(p)} edits={changes(p)} account={account}/>)}
   </section>
  })}</div>
  {Math.max(qs.length,pages.length)>limit&&<button onClick={()=>more(limit+20)}>更多配對</button>}
 </div>
}
function Live(props:Props){
 const [data,set]=useState<Source|null>(),[err,tell]=useState('')
 const account=getExpectedMaterialAccountKey()
 useEffect(()=>{
  const s=liveQuery(source).subscribe({next:x=>{if(account===getExpectedMaterialAccountKey())set(x)},error:()=>tell('讀取失敗，請關閉後重開')})
  return ()=>s.unsubscribe()
 },[account])
 return data?<Results {...props} account={account} data={data}/>:<p>{err||(data===null?'正式測驗進行中，暫停查找。':'正在比對這台裝置的索引…')}</p>
}
export function PageEvidence(props:Props){
 const [on,open]=useState(!!props.expanded)
 return <div className="ev">
  <button className="btn btn-sm" aria-expanded={on} onClick={()=>open(!on)}>國考與教材互查</button>
  {on&&<Live key={JSON.stringify([getExpectedMaterialAccountKey(),props.at,props.question?.id])} {...props}/>}
 </div>
}
