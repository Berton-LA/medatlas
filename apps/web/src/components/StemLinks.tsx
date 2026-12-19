import {useEffect,useMemo,useState} from 'react'
import type {Question,KnowledgePoint} from '../types/models'
import type {Passage} from '../engines/privateBook'
import {bilingual,candidates} from "../engines/conceptLinks"
import {owner} from "../engines/occlusion"
import {scanStem,terms} from '../engines/stemLinks'
export function StemLinks({bank,points,parts,jump,search}:{bank:Question[];points:KnowledgePoint[];parts:Passage[];jump:(n:number)=>void;search:(s:string)=>void}){
 const [rows,set]=useState<Awaited<ReturnType<typeof candidates>>["output"]>([])
 const [job,run]=useState<AbortController>()
 const [status,say]=useState('')
 const [keyword,filter]=useState('')
 const [limit,more]=useState(20)
 useEffect(()=>()=>job?.abort(),[job])
 useEffect(()=>{set([]);say('');run(undefined)},[bank,points])
 async function scan(){
  const ctrl=new AbortController()
  run(ctrl)
  const targets=bank.filter(q=>q.sourceCategory==='moex_official'&&!q.knowledgePointIds.length)
  try{
   const {output:result,reused}=await candidates(bank,points,owner(),ctrl.signal,n=>say('題幹比對 '+n+' / '+targets.length))
   if(!ctrl.signal.aborted){set(result);say('候選 '+result.length+' / '+targets.length+' 題，尚未人工驗證。含相似題幹 '+result.filter(r=>r.matches.some(m=>m.score&&!m.vector)).length+' 題，向量候選 '+result.filter(r=>r.matches.some(m=>m.vector)).length+' 題，沿用快取 '+reused+' 題')}
  }catch{say('已停止，未修改題庫')}finally{if(!ctrl.signal.aborted)run(undefined)}
 }
 const selected=rows.filter(r=>r.matches.some(m=>m.term.includes(keyword.trim().toLowerCase())))
 const dict=useMemo(()=>terms(bilingual(points)),[points])
 return <details><summary>國考題幹與教材對照</summary>
 <p>比對中英文同義詞、TF-IDF 與本機題幹共現向量（PPMI）的餘弦相似度。分數是文字相似度，不代表答案正確率。選項不參與分類，候選不計入精熟度。</p>
 {job?<button onClick={()=>{job.abort();run(undefined)}}>停止比對</button>:<button onClick={()=>void scan()}>比對未映射國考題</button>}
 <output>{status}</output>
 {!!rows.length&&<><input placeholder="篩選候選考點" value={keyword} onChange={e=>filter(e.target.value)}/>
 <p>顯示 {Math.min(limit,selected.length)} 筆，共 {selected.length} 題</p></>}
 {selected.slice(0,limit).map(r=>{
  const q=bank.find(q=>q.id===r.qid)
  return <details key={r.qid}><summary>{q?.yearSessionLabel?.replace(/\s*#\d+$/, '')} #{q?.originalNumber} · {r.matches.map(m=>(m.vector?(points.find(p=>p.id===m.id)?.titleZh||m.term)+' · 向量':m.term)+(m.score?'（相似度 '+m.score.toFixed(2)+'）':'')).join('、')}</summary>
  <p>{q?.stem}</p>{r.matches.map(m=><div key={m.id+':'+m.term}>
   <button onClick={()=>search(m.term)}>{m.vector?'查共同語境詞':'查校內及國考文字命中'} · {m.term}</button>
   {parts.map((p,n)=>scanStem(p.original,dict.filter(d=>d.id===m.id)).length?<button key={p.id} onClick={()=>jump(n)}>第 {n+1} 段 · {p.refs[0]?.at}</button>:null)}
  </div>)}</details>
 })}
 {selected.length>limit&&<button onClick={()=>more(limit+20)}>再顯示 20 筆</button>}
 </details>
}
