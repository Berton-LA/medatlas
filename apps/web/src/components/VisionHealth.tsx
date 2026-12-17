import {useEffect,useRef,useState} from 'react'
import {checkLocal} from './qwenPractice'
import {visionBase,visionPost,resume4B,paused4B} from './VisionConnection'
import {owner} from '../engines/occlusion'
export function VisionHealth(){
 const [model,choose]=useState<'qwen3-vl:2b'|'qwen3-vl:4b'>('qwen3-vl:2b')
 const work=useRef<AbortController|null>(null)
 const [report,tell]=useState('未啟動，已核試卷可離線開卷')
 const [busy,wait]=useState(false)
 const [enabled,monitor]=useState(false)
 async function check(warm=false){
  const account=owner(),t=performance.now()
  if(work.current)return
  const c=work.current=new AbortController()
  wait(true);tell('檢查 11435 本機模型…')
  const signal=AbortSignal.any([c.signal,AbortSignal.timeout(60000)])
  try{
   await checkLocal(model,signal)
   if(warm){
    tell('預熱中，未傳送圖片')
    const r=await visionPost(model,'generate',{raw:true,prompt:'1+1=',options:{num_ctx:4096,num_predict:1,temperature:0}},signal,undefined,5000)
    if(!r.done||!r.eval_count||r.model!==model)throw Error('推論尚未完成')
   }
   const res=await fetch(visionBase+'ps',{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal})
   const tasks=(await res.json()).models as {size:number;size_vram:number}[]
   if(owner()!==account)return
   const mb=(bytes:number)=>Math.round(bytes/1048576)
   tell(model+' · '+(warm?'回應測試':'服務檢查')+'通過 · '+Math.round(performance.now()-t)+' ms · '+tasks.length+' 個載入模型 · 模型 '+mb(tasks.reduce((t,x)=>t+x.size,0))+' MiB · 顯存 '+mb(tasks.reduce((t,x)=>t+x.size_vram,0))+' MiB')
  }catch(e){tell(c.signal.aborted?'已取消，可重試':signal.aborted?'服務逾時，請確認 Windows 助手':e instanceof Error?e.message:'請確認服務和權限')}
  finally{work.current=null;wait(false)}
 }
 useEffect(()=>{
  const wake=()=>{if(enabled&&document.visibilityState==='visible'&&!work.current)void check()}
  window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake)
  return()=>{window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake);work.current?.abort()}
 },[enabled,model])
 return <details className="card"><summary>本機判讀與故障恢復</summary>
  <p>已核答案直接使用。重複的影像請求共用推論，批次連續兩次超時會停止，保留前面結果。</p>
  <select aria-label="檢查模型" disabled={busy} value={model} onChange={e=>choose(e.target.value as typeof model)}><option>qwen3-vl:2b</option><option>qwen3-vl:4b</option></select>
  <button disabled={busy} onClick={()=>void check()}>檢查模型與資源</button>
  <button disabled={busy} onClick={()=>void check(true)}>預熱並測一個 token</button>
  {busy&&<button onClick={()=>work.current?.abort()}>取消</button>}
  <label><input disabled={busy} type="checkbox" checked={enabled} onChange={e=>monitor(e.target.checked)}/>回線或返回時自動複查</label>
  {model==='qwen3-vl:4b'&&<><button onClick={()=>choose('qwen3-vl:2b')}>改測 2B</button>{paused4B()&&<button onClick={()=>{resume4B();void check(true)}}>解除暫停並試跑</button>}</>}
  <div role="status">{report}</div>
  <a href="./MedAtlas-Local-Windows.zip">下載 Windows 本機判讀啟動器</a>
 </details>
}
