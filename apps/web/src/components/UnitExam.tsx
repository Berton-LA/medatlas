import {useState,useEffect} from 'react'
import {liveQuery} from 'dexie'
import {events,replay,type Sheet,write} from '../engines/coach'
import {finishUnit,unitName} from '../engines/unitEvidence'
export function useExamGuard(){
 const [state,set]=useState<{active?:Sheet;formal?:boolean;error?:boolean}>()
 useEffect(()=>{
  const sub=liveQuery(async()=>{
   const runs=replay(await events()).runs.filter(r=>!r.finished)
   return {active:runs.find(r=>r.scope?.startsWith('BINF/')),formal:runs.some(r=>!r.self)}
  }).subscribe({next:set,error:()=>set({error:true})})
  return ()=>sub.unsubscribe()
 },[])
 return state
}
export function UnitExam({run,device,done}:{run:Sheet;device:string;done:()=>void}){
 const q=run.questions[0]
 const [picked,pick]=useState<string[]>([]),[notice,say]=useState(''),[sending,send]=useState(false)
 const multi=q.scoringRule.type==='any_or_combo'
 async function finish(){
  send(true)
  try{await finishUnit(run,picked,device);done()}
  catch(e){say(String(e));send(false)}
 }
 return <main className="main-content"><section className="card unit155 stack-md">
 <small>{unitName} · 已核對題 · 作答時暫停影音與教材查找</small>
 <h2>{q.stem}</h2>
 {q.imageDataUrl?.startsWith('data:image/')&&<img alt="原題附圖" src={q.imageDataUrl} style={{maxWidth:'100%'}}/>}
 {q.options.map(o=><button key={o.optionId} className="unit-option" aria-pressed={picked.includes(o.label)}
 onClick={()=>pick(multi?picked.includes(o.label)?picked.filter(k=>k!==o.label):[...picked,o.label]:[o.label])}>{o.label}　{o.text}</button>)}
 <div className="chooser"><button disabled={!picked.length||sending} onClick={()=>void finish()}>交卷並更新複習</button>
 <button disabled={sending} onClick={()=>{if(confirm('放棄此題且不記成績？'))void write(device,{finish:{...run,finished:Date.now(),scope:'discarded'}}).then(done).catch(e=>say(String(e)))}}>放棄作答</button></div><output>{notice}</output>
 </section></main>
}
