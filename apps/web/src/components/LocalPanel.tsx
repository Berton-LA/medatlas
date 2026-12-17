import {workerHeaders} from '../engines/media15'
import {loopbackPermission} from './VisionConnection'
import {useState,useEffect,useRef} from 'react'

export function InstallLinks(){
 const zip='./MedAtlas-Windows-12.5.4.zip'
 return <p className="install-links"><a href={zip} download>下載 Windows 助手 12.5.4 · x64</a><a href={zip+'.sha256'} target="_blank" rel="noreferrer">SHA-256</a></p>
}
export const school='https://eclass.ndmutsgh.edu.tw/'
export function campusUrl(raw:string){
 try{
  const u=new URL(raw)
  if(u.origin===new URL(school).origin&&!u.username&&!u.password&&!u.search&&!u.hash)return u.href
 }catch{/* incomplete input */}
 return ''
}
export const services=[[8765,'Windows 同步助手'],[11434,'Ollama 文字家教'],[11435,'切片視覺模型']] as const
import {onPhone,remoteOnly} from '../engines/platform'
export async function probe(port:typeof services[number][0]){
 if(onPhone())return remoteOnly
 const worker=port===8765
 try{
  const r=await fetch('http://127.0.0.1:'+port+(worker?'/api/health':'/api/tags'),{headers:worker?workerHeaders():{},credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)})
  if(worker&&r.status===404)return '舊版助手未提供健康檢查，請更新'
  if(r.status===429||r.status===503)return '服務忙碌或正在喚醒'
  if(r.status===401)return '已連線 · 未配對或授權已失效'
  if(r.status===403)return '拒絕存取 · 請核對來源與本機權限'
  if(!r.ok)return '服務回應異常 '+r.status
  const data=await r.json()
  if(worker)return data.worker_bind==='127.0.0.1'?'已連線 · '+(data.paired===true?'已配對':data.paired===false?'未配對':'舊版未提供配對狀態'):'服務格式不符'
  if(!Array.isArray(data.models))return '模型清單無效'
  return '已連線 · '+(data.models.map((m:{name?:string})=>m?.name).filter(Boolean).join('、')||'無模型')
 }catch(e){
  if((e as Error).name==='TimeoutError')return '連線逾時'
  if((e as Error).name==='NotAllowedError')return '本機網路權限遭拒'
  const state=await loopbackPermission()
  if(state==='denied')return '瀏覽器已封鎖本機連線'
  if(state==='prompt')return '本機連線權限未確認，請手動重試'
  if(state==='granted')return '權限已開放，服務未啟動、已中斷或網站來源未獲允許'
  return navigator.onLine?'未啟動或瀏覽器阻擋 · 請檢查本機網路權限':'離線 · 無法連線至本機服務'
 }
}
function Service({port,title}:{port:typeof services[number][0];title:string}){
 const [status,set]=useState('')
 const active=useRef(false)
 useEffect(()=>{
  let live=true,hidden=0
  const probeAgain=()=>{
   if(!active.current||document.hidden)return
   set('檢查中')
   void probe(port).then(v=>{if(live)set('重連 · '+v)})
  }
  const resume=()=>{if(document.hidden)hidden=Date.now();else if(hidden&&Date.now()-hidden>30000)probeAgain()}
  document.addEventListener('visibilitychange',resume)
  window.addEventListener('online',probeAgain)
  window.addEventListener('pageshow',probeAgain)
  return()=>{live=false;document.removeEventListener('visibilitychange',resume);window.removeEventListener('online',probeAgain);window.removeEventListener('pageshow',probeAgain)}
 },[port])
 return <div className="guide145"><b>{title}</b><small>http://127.0.0.1:{port}</small>
 <output>{status||'未檢查'}</output>
 <button className="btn btn-sm" disabled={status==='檢查中'} onClick={async()=>{set('檢查中');const value=await probe(port);active.current=value.startsWith('已連線');set(value+' · 最後檢查 '+new Date().toLocaleString('zh-TW'))}}>{status?'重試':'檢查連線'} · {port}</button></div>
}
export function LocalPanel(){
 return <section className="card stack-sm"><h2 className="section-title">本機服務</h2>
 <div className="grid-3">{services.map(([port,title])=><Service key={port} port={port} title={title}/>)}</div>
 <small>8765 是 Python 助手。下方 Windows 桌面版使用獨立的 11436 配對。行動裝置的本機位址無法連到電腦。</small><InstallLinks/></section>
}
