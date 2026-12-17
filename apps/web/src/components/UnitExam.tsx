import {useState,useEffect,useRef} from 'react'
import {liveQuery} from 'dexie'
import {events,replay,type Sheet,write} from '../engines/coach'
import {finishUnit,unitName} from '../engines/unitEvidence'
export function useExamGuard(){
 const [state,set]=useState<{active?:Sheet;formal?:boolean;error?:boolean}>()
 useEffect(()=>{
  const sub=liveQuery(async()=>{
   const runs=replay(await events()).runs.filter(r=>!r.finished)
   return {active:runs.find(r=>/^(BPUL|BINF|DAILY)\//.test(r.scope)),formal:runs.some(r=>!r.self)}
  }).subscribe({next:set,error:()=>set({error:true})})
  return ()=>sub.unsubscribe()
 },[])
 return state
}
export function UnitExam({run,device,done}:{run:Sheet;device:string;done:()=>void}){
 const q=run.questions[0]
 const [picked,pick]=useState<string[]>(run.answers[0].selected),[notice,say]=useState(''),[sending,send]=useState(false)
 const saved=useRef(run.revision)
 const multi=q.scoringRule.type==='any_or_combo'
 async function choose(label:string){
  if(sending)return
  const selected=multi?picked.includes(label)?picked.filter(k=>k!==label):[...picked,label]:[label]
  send(true)
  try{
   const revision=Math.max(Date.now(),run.revision+1,saved.current+1)
   await write(device,{step:{id:run.id,index:0,pos:0,answer:{...run.answers[0],selected},paused:false,revision}})
   saved.current=revision
   pick(selected)
  }catch{say('暫存失敗，請重試')}
  finally{send(false)}
 }
 useEffect(()=>pick(run.answers[0].selected),[run.revision])
 async function finish(){
  send(true)
  try{await finishUnit({...run,revision:Math.max(saved.current,run.revision)},picked,device);done()}
  catch(e){say(String(e));send(false)}
 }
 return <main className="main-content"><section className="card unit155 stack-md">
 <small>{run.scope.startsWith('BPUL/')?'BPUL · 呼吸系統 I':unitName} · 已核對題 · 作答時暫停影音與教材查找</small>
 <h2>{q.stem}</h2>
 {q.imageDataUrl?.startsWith('data:image/')&&<img alt="原題附圖" src={q.imageDataUrl} style={{maxWidth:'100%'}}/>}
 {q.options.map(o=><button key={o.optionId} className="unit-option" aria-pressed={picked.includes(o.label)}
 disabled={sending} onClick={()=>void choose(o.label)}>{o.label}　{o.text}</button>)}
 <div className="chooser"><button disabled={!picked.length||sending} onClick={()=>void finish()}>交卷並更新複習</button>
 <button disabled={sending} onClick={()=>{if(confirm('放棄此題且不記成績？'))void write(device,{finish:{...run,finished:Date.now(),scope:'discarded'}}).then(done).catch(e=>say(String(e)))}}>放棄作答</button></div><output>{notice}</output>
 </section></main>
}
