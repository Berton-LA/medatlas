import {useEffect,useRef,useState} from 'react'
import type {LocalModel} from './labVision'
import {checkLocal} from './qwenPractice'

export function VisionHelp({model,onReady}:{model:LocalModel;onReady?:()=>void}){
 const [status,set]=useState('')
 const [busy,wait]=useState(false)
 const job=useRef<AbortController|null>(null)
 useEffect(()=>()=>{job.current?.abort();job.current=null},[model])
 async function reconnect(){
  if(job.current)return
  const c=new AbortController()
  job.current=c
  wait(true)
  try{
   for(let i=0;i<15;i++){
    set('正在檢查 '+model+' · '+(i+1)+'/15，請留意瀏覽器的本機連線提示。')
    try{
     await checkLocal(model,c.signal)
     c.signal.throwIfAborted()
     set('已連上本機視覺模型 '+model)
     onReady?.()
     return
    }catch(e){
     if(c.signal.aborted)return
     const msg=e instanceof Error?e.message:'連線失敗'
     if(!msg.includes('無法連到本機')||i===14){set(msg);return}
     await new Promise(resolve=>setTimeout(resolve,2000))
     c.signal.throwIfAborted()
    }
   }
  }catch{if(!c.signal.aborted)set('檢查失敗，請重新連線。')}
  finally{if(job.current===c){job.current=null;wait(false)}}
 }
 return <div className="stack-xs small" style={{overflowWrap:'anywhere'}}>
  <a href="http://127.0.0.1:11435/api/version" target="_blank" rel="noopener noreferrer">檢查這台電腦的 11435 服務（新分頁）</a>
  <div>看到 version 代表服務已啟動。回到本站重試，若瀏覽器詢問，請允許本機連線。若連不到，請先執行啟動器。</div>
  <a href="./MedAtlas-Local-Windows.zip" download>下載 Windows 本機啟動器</a>
  <div>請在安裝模型的 Windows 電腦解壓縮，執行 Start-MedAtlas-OSPE.cmd。看到 Ready 後回到這裡。重新登入 Windows 後須再啟動一次。</div>
  <div>瀏覽器若詢問，請允許本站存取本機網路。iPad 無法透過 127.0.0.1 使用 Windows 模型，可先在電腦判讀再同步解析。</div>
  <div className="row" style={{flexWrap:'wrap',gap:8}}>
   <button type="button" className="btn btn-sm" onClick={()=>{if(busy){job.current?.abort();set('已取消') }else void reconnect()}}>
    {busy?'取消連線檢查':onReady?'等待連線並重試本圖':'檢查連線'}
   </button>
   <span role="status">{status}</span>
  </div>
 </div>
}
