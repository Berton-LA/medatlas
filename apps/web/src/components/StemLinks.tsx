import {useEffect,useMemo,useState} from 'react'
import type {Question,KnowledgePoint} from '../types/models'
import type {Passage} from '../engines/privateBook'
import {linkBatch,scanStem,terms} from '../engines/stemLinks'
export function StemLinks({bank,points,parts,jump,search}:{bank:Question[];points:KnowledgePoint[];parts:Passage[];jump:(n:number)=>void;search:(s:string)=>void}){
 const [rows,set]=useState<Awaited<ReturnType<typeof linkBatch>>>([])
 const [job,run]=useState<AbortController>()
 const [status,say]=useState('')
 const [keyword,filter]=useState('')
 useEffect(()=>()=>job?.abort(),[job])
 useEffect(()=>{set([]);say('');run(undefined)},[bank,points])
 async function scan(){
  const ctrl=new AbortController()
  run(ctrl)
  const targets=bank.filter(q=>q.sourceCategory==='moex_official'&&!q.knowledgePointIds.length)
  try{
   const result=await linkBatch(targets,points,ctrl.signal,n=>say('題幹比對 '+n+' / '+targets.length))
   if(!ctrl.signal.aborted){set(result);say('候選 '+result.length+' / '+targets.length+' 題，尚未人工驗證')}
  }catch{say('已停止，未修改題庫')}finally{if(!ctrl.signal.aborted)run(undefined)}
 }
 const selected=rows.filter(r=>r.matches.some(m=>m.term.includes(keyword.trim().toLowerCase())))
 const dict=useMemo(()=>terms(points),[points])
 return <details><summary>國考題幹與教材對照</summary>
 <p>依現有知識點中英文名稱找候選。選項不參與分類，候選不計入精熟度。</p>
 {job?<button onClick={()=>{job.abort();run(undefined)}}>停止比對</button>:<button onClick={()=>void scan()}>比對未映射國考題</button>}
 <output>{status}</output>
 {!!rows.length&&<><input placeholder="篩選候選考點" value={keyword} onChange={e=>filter(e.target.value)}/>
 <p>顯示前 20 筆，共 {selected.length} 題</p></>}
 {selected.slice(0,20).map(r=>{
  const q=bank.find(q=>q.id===r.qid)
  return <details key={r.qid}><summary>{q?.yearSessionLabel?.replace(/\s*#\d+$/, '')} #{q?.originalNumber} · {r.matches.map(m=>m.term).join('、')}</summary>
  <p>{q?.stem}</p>{r.matches.map(m=><div key={m.term}>
   <button onClick={()=>search(m.term)}>查校內及國考文字命中 · {m.term}</button>
   {parts.map((p,n)=>scanStem(p.original,dict.filter(d=>d.id===m.id)).length?<button key={p.id} onClick={()=>jump(n)}>第 {n+1} 段 · {p.refs[0]?.at}</button>:null)}
  </div>)}</details>
 })}
 </details>
}
