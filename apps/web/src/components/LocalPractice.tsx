import {evidenceHelp} from '../engines/histologyEvidence'
import {visionBase,paused4B,resume4B} from './VisionConnection'
import {VisionHelp} from './VisionHelp'
import {allowCloudInference} from '../engines/aiPolicy'
import {useEffect,useEffectEvent,useRef,useState,type RefObject} from 'react'
import {localModels,type LocalModel} from './labVision'
import {localAnswer,checkLocal,batch,initialStats,type Inputs,type Scope,type Card} from './qwenPractice'
import {clearResults} from './practiceCache'
import {roundPolicy,type Round} from './geminiRound'
import {GeminiAnswers,StartPractice} from './GeminiAnswers'
import type {DriveInventoryReport as Inventory} from '../engines/driveMaterialLibrary'

export type Choice=LocalModel|''
const reason=(e:unknown)=>e instanceof Error?e.message:'本機判讀失敗。'
type Options=Scope&{setText:(b:boolean)=>void;cards:Card[];disabled:boolean;model:Choice;choose:(m:Choice)=>void;busy:boolean;lock:(b:boolean)=>void}
export function LocalSetup({model,choose,useText,setText,cards,questions,points,disabled,busy,lock}:Options){
 const job=useRef<AbortController|null>(null)
 const [stats,update]=useState(initialStats),[message,tell]=useState('')
 const [tested,setTested]=useState(false)
 const [single,setSingle]=useState(false)
 const failedCard=stats.lastFailure
 const retryCard=failedCard&&cards.some(c=>c.s===failedCard.s&&c.hint===failedCard.hint)?failedCard:undefined
 const total=single?1:cards.length
 const [wake,showWake]=useState(false)
 useEffect(()=>{
  if(!busy||tested||!navigator.wakeLock)return
  let active=true
  let lock:WakeLockSentinel|undefined
  async function acquire(){
   if(document.visibilityState!=='visible'||(lock&&!lock.released))return
   try{
    const granted=await navigator.wakeLock.request('screen')
    if(!active){void granted.release();return}
    lock=granted;showWake(true)
    granted.addEventListener('release',()=>{if(active&&lock===granted)showWake(false)},{once:true})
   }catch{if(active)showWake(false)}
  }
  void acquire()
  document.addEventListener('visibilitychange',acquire)
  return ()=>{active=false;document.removeEventListener('visibilitychange',acquire);void lock?.release();showWake(false)}
 },[busy,tested])
 useEffect(()=>()=>{job.current?.abort();job.current=null;lock(false)},[lock])
 async function run(test:boolean,override?:LocalModel,one?:Card){
  const actual=override||model
  if(!actual||job.current)return
  const c=new AbortController()
  setSingle(!!one)
  job.current=c
  lock(true);setTested(test);tell(test?'正在檢查本機模型… 若瀏覽器詢問，請允許本站連到這台電腦。':'正在檢查圖片並逐張判讀…')
  update({...initialStats})
  try{
   if(test)await checkLocal(actual,c.signal)
   else await batch(one?[one]:cards,{questions,points,useText},actual,c.signal,update)
   if(job.current===c)tell(test?'已確認 '+model+' 可在本機看圖。':actual+' · 本輪已結束，請確認失敗與證據不足數。')
  }catch(e){
   if(job.current===c)tell(c.signal.aborted?'已停止。下次可接續，已保存的答案會直接讀取。':reason(e))
  }finally{if(job.current===c){job.current=null;lock(false)}}
 }
 async function clear(){
  if(!window.confirm('清除這個瀏覽器內所有 Qwen 和 Gemini 練習答案？原始教材、核對答案與題庫都會保留。'))return
  try{await clearResults();tell('已清除本機練習答案。');update({...initialStats})}catch{tell('無法清除，請檢查瀏覽器儲存權限。')}
 }
 return <section aria-label="本機判讀" className="local-practice" style={{padding:14,borderRadius:14,border:"1px solid var(--border, #cbd5e1)",display:'grid',gap:10}}>
  <div className="row-between" style={{flexWrap:'wrap',gap:8}}>
   <strong>本機判讀 · 圖片留在這台電腦</strong>
   <label>練習模型 <select value={model} disabled={busy} onChange={e=>{choose(e.target.value as Choice);tell('');update({...initialStats})}}>
    {localModels.map(m=><option key={m} value={m}>{m}</option>)}<option value="">關閉本機判讀</option>
   </select></label>
  </div>
  {model&&<>
   <label><input type="checkbox" disabled={busy} checked={useText} onChange={e=>{setText(e.target.checked);tell('');update({...initialStats})}}/> 允許本機模型參考原圖標字（作答時仍遮字）</label>
   <small>按「查看對照」開始判讀。原圖標字需另行展開。批次只在本機逐張處理，略過純文字頁、遮罩異常和已保存的答案。請保留分頁並接上電源。</small>
   <div className="row" style={{flexWrap:'wrap',gap:8}}>
    <button className="btn btn-sm" disabled={busy} onClick={()=>void run(true)}>檢查本機模型</button>
    <button className="btn btn-sm" disabled={disabled||busy} onClick={()=>void run(false)}>批次判讀／接續 · {cards.length} 張</button>
    {!busy&&model==='qwen3-vl:4b'&&(paused4B()||stats.failed>0)&&<>
     {retryCard&&<button disabled={disabled} onClick={()=>{choose('qwen3-vl:2b');void run(false,'qwen3-vl:2b',retryCard)}}>改用 2B 重試最近失敗的圖片</button>}
     <button disabled={disabled} onClick={()=>{resume4B();void run(false)}}>稍後恢復 4B · 接續</button></>}
    {busy&&<button className="btn btn-sm" onClick={()=>job.current?.abort()}>停止</button>}
   </div>
   {!tested&&(busy||stats.done>0)&&<div style={{display:'grid',gap:4}}>
    {busy&&<small>{wake?'批次進行中，停留此分頁可保持螢幕喚醒。':'請保持此頁開啟並避免電腦睡眠。'}</small>}
    <progress aria-label="本機批次進度" style={{width:'100%'}} max={Math.max(1,total)} value={stats.done}/>
    <small>{stats.done} / {total} · 新保存 {stats.saved} · 讀取快取 {stats.cached} · 略過 {stats.skipped} · 證據不足 {stats.uncertain} · 未保存 {stats.unsaved} · 失敗 {stats.failed}</small>
    {stats.lastError&&<small>最近錯誤 · {stats.lastError}</small>}
   </div>}
  </>}
  {model&&!busy&&<details><summary>啟動 Windows 判讀服務或排查連線</summary><VisionHelp key={model} model={model}/></details>}
  {message&&<small role="status">{message}</small>}
  <details><summary>本機儲存與清除</summary>
   <p>AI 判讀僅供複習，不會改動正式答案。結果保存在這個瀏覽器，清除網站資料後將遺失。換模型、改箭頭或改遮罩會重新判讀。</p>
   <button disabled={busy} className="btn btn-sm" onClick={()=>void clear()}>清除已保存的 AI 答案</button>
  </details>
 </section>
}

export type PracticeReading={model:LocalModel;result?:Awaited<ReturnType<typeof localAnswer>>;error?:string}
type Props=Inputs&{model:LocalModel;image:RefObject<HTMLImageElement|null>;inventory?:Inventory|null;report?:(r:PracticeReading)=>void}
export function LocalResults(props:Props){
 const [model,choose]=useState(props.model)
 return <LocalOutput key={model} {...props} model={model} choose={choose}/>
}
function LocalOutput({model,s,image,inventory,masks,targets,useText,choose,report}:Props&{choose:(model:LocalModel)=>void}){
 const [result,set]=useState<Awaited<ReturnType<typeof localAnswer>>>()
 const [seconds,elapsed]=useState(0),[chars,progress]=useState(-1)
 const [notice,tell]=useState(''),[attempt,retry]=useState(0)
 const [review,pair]=useState<Round>()
 const [resident,showResident]=useState<LocalModel>()
 const probing=chars===0&&seconds>=6&&!result&&!notice
 useEffect(()=>{
  showResident(undefined)
  if(!probing)return
  const c=new AbortController()
  // Observe only. A busy runner may belong to a different application.
  const probe=async()=>{
   try{
    const response=await fetch(visionBase+'ps',{signal:AbortSignal.any([c.signal,AbortSignal.timeout(3500)]),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
    const payload=await response.json()
    const loaded=localModels.find(m=>payload.models?.some((r:{name:string})=>r.name===m))
    if(!c.signal.aborted)showResident(loaded===model?undefined:loaded)
   }catch{/* A status endpoint is optional. Never interrupt generation. */}
  }
  void probe()
  const timer=window.setInterval(()=>void probe(),12000)
  return ()=>{c.abort();window.clearInterval(timer)}
 },[model,probing])
 const job=useRef<AbortController|null>(null)
 const submit=useEffectEvent((signal:AbortSignal)=>{
  if(!image.current)throw Error('圖片尚未載入。')
  return localAnswer(model,{s,masks,targets,useText},image.current,signal,attempt>0,n=>{if(!signal.aborted)progress(n)})
 })
 useEffect(()=>{
  const c=new AbortController()
  job.current=c
  let active=true
  const start=Date.now()
  report?.({model});elapsed(0);progress(-1)
  const tick=window.setInterval(()=>elapsed(Math.floor((Date.now()-start)/1000)),1000)
  void Promise.resolve().then(()=>{c.signal.throwIfAborted();return submit(c.signal)})
   .then(r=>{if(active){set(r);report?.({model,result:r})}})
   .catch(e=>{if(active){
    const error=c.signal.aborted?'已取消本機判讀。':reason(e)
    tell(error);report?.({model,error})
   }})
   .finally(()=>{window.clearInterval(tick);if(active)job.current=null})
  return ()=>{active=false;window.clearInterval(tick);c.abort()}
 },[attempt,model,report])
 const block=roundPolicy(s,inventory)
 return <section aria-label="本機參考答案" style={{display:'grid',gap:10}}>
  <strong>Qwen · {model.split(':')[1].toUpperCase()} · {useText?'可參考原圖標字':'遮字判讀'} · 待核對</strong>
  {notice?<span role="alert">{notice}</span>:!result?
   <div>{chars<0?'檢查本機模型與快取':chars===0?'模型正在讀圖':'已生成 '+chars+' 字元'} · {Math.max(1,targets.length)} 個考點 · {seconds} 秒
    <button className="btn btn-sm" onClick={()=>job.current?.abort()}>取消判讀</button>
    {resident&&<div>目前載入的是 {resident}，切換模型可能需要較久。請避免其他分頁同時判讀。
     <button type="button" className="btn btn-sm" onClick={()=>{job.current?.abort();choose(resident)}}>取消後改用 {resident}</button></div>}
    {seconds>=20&&<div>{chars>0?'連續 25 秒沒有新輸出會自動停止。':'首次載入模型可能較久，等待輸出上限 '+(model==='qwen3-vl:2b'?90:150)+' 秒。'}切換下一張會取消判讀。</div>}
   </div>:
   <>
    {result.answers.length>1&&result.answers[0]?.name&&result.answers.every(a=>a.name===result.answers[0].name)&&<small>多支箭頭得到相同答案，請逐一核對原圖。</small>}
    {'repeated' in result&&result.repeated?<div>模型對所有針點重複同一段推測，已捨棄這次結果。請按「顯示原圖標字」核對，或切換模型重試。</div>:result.answers.map(a=><div key={a.label} style={{display:'grid',gap:4}}>
     <strong>{result.answers.length>1?a.label+' · ':''}{a.name?[a.zh,a.name].filter(Boolean).join(' / '):'形態證據不足，請對照教材。'}</strong>
     {a.clue&&<span>{a.clue}</span>}{!a.name&&s.courseId==='histology'&&<small>{evidenceHelp}</small>}
    </div>)}
    <small>{{cached:'已讀取本機快取',saved:'已保存在本機',uncertain:'證據不足，未保存',unsaved:'未保存，請檢查儲存空間'}[result.source]} · 以原始解答為準</small>
   </>}
  {notice&&/11435|本機網路|Ollama|連線中斷/.test(notice)&&<VisionHelp key={model} model={model} onReady={()=>{set(undefined);tell('');retry(n=>n+1)}}/>}
  {(notice||result?.source==='uncertain')&&model!=='qwen3-vl:2b'&&<button type="button" className="btn btn-sm" onClick={()=>choose('qwen3-vl:2b')}>本圖改用較省記憶體的 2B 重試</button>}
  {notice&&model==='qwen3-vl:4b'&&paused4B()&&<button onClick={()=>{resume4B();set(undefined);tell('');retry(n=>n+1)}}>稍後恢復 4B</button>}
  {(notice||result)&&<div><button className="btn btn-sm" onClick={()=>{set(undefined);tell('');retry(n=>n+1)}}>重新本機判讀</button></div>}
  {!allowCloudInference?<details><summary>僅限本機</summary>雲端 AI 已停用。</details>:block?<small>{block}</small>:review?
   <GeminiAnswers s={s} inventory={inventory} round={review} image={image} targets={targets} masks={masks}/>:
   <details><summary style={{cursor:'pointer'}}>以 Gemini 複核這一張</summary>
    <StartPractice single pool={[s]} inventory={inventory} begin={pair} disabled={false} title="確認並送出單張複核"/>
   </details>}
 </section>
}
