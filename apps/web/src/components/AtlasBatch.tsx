import {nextBatch,failureAction,prepareInputs} from '../engines/backgroundPrep'
import {useEffect,useRef,useState} from 'react'
import {type Spec,type Attempt,type Target,type Item} from '../engines/atlasTargets'
import {analysis,queue,fingerprint,jobId,scan,partition,modelVersion,type Analysis,type Queue} from '../engines/atlasScan'
import {allowedImage} from '../engines/labReview'
import {localModels,type LocalModel} from './labVision'
import {TissuePanel} from './TissuePanel'
import {Audit} from './AtlasAudit'
import {db} from '../db/medatlasDb'

export function Batch({integrate,jump,reload,images,course,chosen,active,filtered,results,change,attempts,formal,pending,ai,go}:{
 integrate?:()=>Promise<void>;jump:(s:Spec,id:string)=>void;reload:()=>Promise<void>;images:Spec[];course:Spec['courseId'];chosen:string[];active?:Spec;filtered:Spec[];results:Analysis[];change:(a:Analysis)=>void;attempts:Attempt[];formal:Item[];pending:Target[];ai:number;go:()=>void}){
 const scope=partition(course)
 const pref='ma-prep-v1'+scope
 const [auto,watch]=useState(''),[loaded,seen]=useState(''),[fallback,offer]=useState(false)
 const started=useRef('')
 const [job,set]=useState<Queue>(),[model,pick]=useState<LocalModel>('qwen3-vl:2b'),[detail,mode]=useState(true)
 const [range,choose]=useState(chosen.length?'已勾選':'本張'),[filter,limit]=useState('尚未處理'),[night,schedule]=useState('')
 const [status,tell]=useState('尚未檢查'),[busy,run]=useState(false),[when,tick]=useState(Date.now()),[current,show]=useState('')
 const ctrl=useRef<AbortController|null>(null),pause=useRef(false),[paused,hold]=useState(false),timer=useRef(0)
 useEffect(()=>{let live=true;void queue.get(scope).then(q=>{if(live){set(q);watch(localStorage.getItem(pref)||'');seen(scope);if(q){pick(q.model);mode(q.detail)}}})
  const t=setInterval(()=>tick(Date.now()),5000)
  return()=>{live=false;ctrl.current?.abort();clearInterval(t);clearTimeout(timer.current)}
 },[scope])
 const src=range==='本張'?active?[active]:[]:range==='已勾選'?images.filter(s=>chosen.includes(s.id)):range==='本科圖庫'?images:filtered
 const miss=new Map<string,number>()
 for(const a of attempts)if(a.outcome!=='correct')miss.set(a.specimenId,1+(miss.get(a.specimenId)||0))
 const eligible=src.filter(allowedImage)
 const ids=eligible.filter(s=>{
  const a=results.find(r=>r.id===jobId(s)&&r.fingerprint===fingerprint(s)&&r.model===model&&r.detail===detail)
  if(filter==='僅失敗')return !!a?.error||!!job?.failed.includes(s.id)
  if(filter==='低品質或待核對')return a?.complete&&(!a.targets.length||pending.some(p=>p.specimenId===s.id))
  return true
 }).sort((a,b)=>(miss.get(b.id)||0)-(miss.get(a.id)||0)).map(s=>s.id)
 const count=job?job.ids.length-job.done.length-job.failed.length:0
 const avg=job&&job.done.length?job.seconds/job.done.length:0
 const fresh=results.filter(a=>a.complete&&a.model===model&&a.detail===detail&&images.some(s=>s.id===a.specimenId&&fingerprint(s)===a.fingerprint))
 const pendingN=ids.filter(id=>!fresh.some(a=>a.specimenId===id)).length
 // One bounded queue for each changed set, explicitly enabled per account and course.
 const incoming=images.filter(s=>s.courseId===course&&!formal.some(x=>x.s.id===s.id))
 const signature=JSON.stringify(incoming.map(s=>[s.id,s.sha256,s.updatedAt]))
 useEffect(()=>{
  if(!auto||loaded!==scope||!incoming.length||busy||count||job?.failed.length||started.current===signature)return
  let live=true
  const timer=setTimeout(async()=>{
   try{
    const points=await db.labExtendedSpotterPoints.toArray()
    const prior=(await analysis.bulkGet(incoming.map(jobId))).filter((a):a is Analysis=>!!a)
    if(!live||partition(course)!==scope||ctrl.current)return
    started.current=signature
    const ids=nextBatch(incoming,points,prior)
    if(ids.length)void start({id:scope,ids,model:'qwen3-vl:2b',detail:false,seconds:0,failed:[],done:[],prep:true})
   }catch{if(live)tell('無法讀取索引，請手動重試')}
  },1500)
  return()=>{live=false;clearTimeout(timer)}
 },[auto,scope,loaded,signature,busy,count,job])
 function stop(){clearTimeout(timer.current);ctrl.current?.abort();pause.current=false;hold(false);run(false);show('');tell('本輪已停止，進度保留')}
 async function start(q:Queue){
  if(ctrl.current)return
  offer(false)
  const abort=new AbortController(),signal=abort.signal
  ctrl.current=abort;run(true);hold(false);pause.current=false
  const persist=async()=>{signal.throwIfAborted();if(partition(course)!==scope)throw Error('帳號已切換');await queue.put(q);set({...q})}
  try{
   const work=async()=>{
    await persist()
    if(q.at&&q.at>Date.now()){
    tell('排程已儲存，等待開始')
    await new Promise<void>((res,rej)=>{timer.current=window.setTimeout(res,q.at!-Date.now());signal.addEventListener('abort',()=>rej(signal.reason),{once:true})})
   }
    q.at=undefined
    tell('檢查本機 11435…')
    const connect=async()=>{
     for(let i=0;;i++){
      try{return await modelVersion(q.model,AbortSignal.any([signal,AbortSignal.timeout(15000)]))}
      catch(e){
       if(signal.aborted||i>=2||/版本|視覺|權限|拒絕|中止/.test(String(e)))throw e
       tell('暫時離線，準備重連 '+(i+1)+' / 2')
       await new Promise(r=>setTimeout(r,(i+1)*1800))
       signal.throwIfAborted()
      }
     }
    }
    const digest=await connect()
    tell('已連線 · '+q.model+' · '+digest.slice(0,10))
    let consecutive=0
    for(const id of q.ids){
     if(q.done.includes(id)||q.failed.includes(id))continue
     while(pause.current&&!signal.aborted)await new Promise(r=>setTimeout(r,350))
     signal.throwIfAborted()
     if(partition(course)!==scope)throw Error('帳號已切換')
     const s=await db.labSpecimens.get(id),begin=Date.now()
     if(!s||s.courseId!==course||!allowedImage(s)){q.failed.push(id);q.last='缺圖或不適合分析';await persist();continue}
     show(s.sourceMaterialTitle)
     try{
      if(q.prep)await prepareInputs(s,signal,show)
      const a=await scan(s,q.model,digest,q.detail,signal,v=>{change(v);show(s.sourceMaterialTitle+' · 視野 '+v.steps+' / '+v.total)},q.retry)
      const latest=await db.labSpecimens.get(s.id)
      if(!latest||fingerprint(latest)!==a.fingerprint)throw Error('分析期間圖版已變更')
      consecutive=0;change(a);q.done.push(id);q.seconds+=(Date.now()-begin)/1000
     }catch(e){
      signal.throwIfAborted();q.failed.push(id);q.last=String(e);const a=await analysis.get(jobId(s));if(a)change(a)
      const action=failureAction(q.last,q.model,++consecutive)
      if(action!=='continue'){
       await persist()
       if(action==='offer2b')offer(true)
       throw Error(q.last+' · 已暫停，請檢查服務再續跑。已完成視野不重算。')
      }
     }
     await persist()
     if(q.failed.length>=3&&!q.done.length)throw Error('連續失敗，請先檢查模型與圖片')
    }
    if(integrate&&!signal.aborted)await integrate()
    tell('本輪完成 · '+q.model+' · '+q.done.length+' 張完成，'+q.failed.length+' 張失敗')
   }
   if(navigator.locks)await navigator.locks.request('medatlas-local-scan',{ifAvailable:true},async l=>{if(!l)throw Error('其他分頁正在分析');await work()})
   else await work()
  }catch(e){if(!signal.aborted)tell(String(e))}
  finally{if(ctrl.current===abort){ctrl.current=null;run(false);show('');hold(false)}}
 }
 const launch=()=>{
  const d=new Date()
  if(night){const [h,m]=night.split(':').map(Number);d.setHours(h,m,0,0);if(d.getTime()<Date.now())d.setDate(d.getDate()+1)}
  void start({id:scope,ids,model,detail,seconds:0,done:[],failed:[],retry:filter!=='尚未處理',at:d.getTime()})
 }
 return <section className="card stack-sm">
  <h3>AI 批次分析</h3>
  <label><input type="checkbox" disabled={busy} checked={!!auto} onChange={e=>{const on=e.target.checked?'on':'';localStorage.setItem(pref,on);started.current='';watch(on)}}/>開啟本頁或新增圖片後，自動準備本科未標記圖片</label>
  <small>每批最多十張。先核對版本、影像特徵與教材頁，缺文字才做本機 OCR，再交給這台電腦的 2B。離開可續跑，已有定位或完整分析會略過。考試不需啟動模型。</small>
  {fallback&&job&&!busy&&<button onClick={()=>{pick('qwen3-vl:2b');void start({id:scope,model:'qwen3-vl:2b',ids:job.ids.filter(id=>!job.done.includes(id)),detail:false,prep:true,seconds:0,done:[],failed:[]})}}>改用 2B 重新處理未完成項目</button>}
  <div className="atl-row">{['本張','已勾選','本次範圍','本科圖庫'].map(x=><button disabled={busy} aria-pressed={x===range} key={x} onClick={()=>choose(x)}>{x}</button>)}</div>
  {course==='histology'&&<TissuePanel key={scope} images={images} src={eligible} busy={busy} jump={jump} reload={reload} pending={pending}/>}
  <div className="atl-row">
   <select aria-label="處理方式" disabled={busy} value={filter} onChange={e=>limit(e.target.value)}>{['尚未處理','僅失敗','低品質或待核對','全部重新分析'].map(x=><option key={x}>{x}</option>)}</select>
   <select aria-label="分析模型" disabled={busy} value={model} onChange={e=>pick(e.target.value as LocalModel)}>{localModels.map(m=><option key={m}>{m}</option>)}</select>
   <label><input type="checkbox" checked={detail} disabled={busy} onChange={e=>mode(e.target.checked)}/>多尺度細查</label>
   <button disabled={busy} onClick={async()=>{tell('連線中…');try{tell('本機已連線 · '+model+' · '+(await modelVersion(model,AbortSignal.timeout(60000))).slice(0,10))}catch(e){tell(String(e))}}}>檢查本機模型</button>
   <label>夜間排程 <input type="time" disabled={busy} value={night} onChange={e=>schedule(e.target.value)}/></label>
  </div>
  <p>選取 {src.length} 張 · 可分析 {eligible.length} 張 · 排除 {src.length-eligible.length} 張 · {filter==='尚未處理'?'預計新分析 '+pendingN+' 張，啟動時核對模型版本':'符合條件 '+ids.length+' 張'}。</p>
  <Audit images={src} results={results} formal={formal} pending={pending}/>
  <small>整圖先找器官及可見特徵。細查會再依原始尺寸分區重疊裁切。本機逐張處理，切換考試範圍沿用已分析的影像。請保持 Windows 清醒並停留此工作區。進入作答、離開工作區或關閉後需手動續跑。人工核對結果會保留。</small>
  <div className="atl-row">
   <button className="btn btn-primary" disabled={!ids.length||busy} onClick={launch}>{night?'安排分析':'開始分析'}</button>
   {busy&&<><button onClick={()=>{pause.current=!paused;hold(!paused)}}>{paused?'繼續':'本張後暫停'}</button><button onClick={stop}>取消本輪</button></>}
   {job&&!busy&&count>0&&<button onClick={()=>void start({...job,at:job.at&&job.at>when?job.at:undefined})}>恢復佇列 · {count} 張</button>}
   {job&&!busy&&!!job.failed.length&&<button onClick={()=>void start({...job,ids:job.failed,done:[],seconds:0,failed:[],last:undefined,at:undefined})}>重試失敗項目</button>}
   <button onClick={go}>核對考點</button>
  </div>
  <output>{status} {current}</output>
  {job&&<><progress value={job.done.length+job.failed.length} max={job.ids.length||1}/><div>{job.model} · 總計 {job.ids.length} · 完成 {job.done.length} · 失敗 {job.failed.length} · 執行中 {Number(!!current)} · 等待 {Math.max(0,count-Number(!!current))} · 平均 {avg?Math.round(avg)+' 秒':'—'} · 預估剩餘 {avg?Math.ceil(avg*count/60)+' 分鐘':'—'} {job.at&&job.at>when?'預約 '+new Date(job.at).toLocaleString():''}</div>
   {job.last&&<p>{job.last}。確認本機服務、影像版本與記憶體後重試。</p>}</>}
  <div>本科已完成 {results.filter(a=>a.complete).length} 張 · 原始候選 {results.reduce((n,a)=>n+a.targets.length,0)} 點 · 待核 {pending.length} · 同模型候選 {ai} · 正式圖像考點 {formal.length}</div>
  {results.filter(a=>a.error).map(a=><small key={a.id}>{images.find(s=>s.id===a.specimenId)?.sourceMaterialTitle}　{a.error}</small>)}
 </section>
}
