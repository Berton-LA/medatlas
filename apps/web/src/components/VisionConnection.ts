import {onPhone,remoteOnly} from '../engines/platform'
// The model store for OSPE is separate from the general reader's Ollama.
export const visionBase = 'http://127.0.0.1:11435/api/'
export class ServiceError extends Error {}

// Current Chrome separates loopback from LAN. Ask only about loopback when possible.
export async function loopbackPermission(){
 for(const name of ['loopback-network','local-network-access']){
  try{return (await navigator.permissions.query({name:name as PermissionName})).state}
  catch{/* Older browsers may not expose either permission. */}
 }
}

// One request at a time on the single-runner Windows service, including other tabs.
export class VisionTimeout extends Error {}
let active=false
const slowUntil=new Map<string,number>()
const four='qwen3-vl:4b'
const pausedKey='ma-vision-4b-stalls-v1'
let localStalls=0
function stalls(){
 try{return Number(localStorage.getItem(pausedKey)||0)}catch{return localStalls}
}
function record(n:number){
 localStalls=n
 try{if(n)localStorage.setItem(pausedKey,String(n));else localStorage.removeItem(pausedKey)}catch{/* local fallback */}
}
export const paused4B=()=>stalls()>=2
export function resume4B(){
 if(stalls())slowUntil.set(four,Date.now()+180000)
 record(0)
}
export function requireRunner(model:string){
 if(model===four&&paused4B())throw new ServiceError('4B 連續兩次逾時，圖片佇列已暫停。可改用 2B 重試本張，或稍後恢復 4B。')
}
export function noteTimeout(model:string){
 if(model===four)record(Math.min(2,stalls()+1))
}
export async function visionPost(model:string,route:'show'|'generate'|'chat',data:object,signal?:AbortSignal,progress?:(n:number)=>void,queueMs=0){
 if(route==='show'){
  const deadline=AbortSignal.timeout(20000)
  const stop=signal?AbortSignal.any([signal,deadline]):deadline
  let reject!:(reason:unknown)=>void
  const aborted=new Promise<never>((_,fail)=>{reject=fail})
  const cancel=()=>reject(deadline.aborted?new VisionTimeout('模型檢查逾時，可重試連線'):stop.reason)
  stop.addEventListener('abort',cancel,{once:true})
  if(stop.aborted)cancel()
  try{return await Promise.race([sendVision(model,route,data,stop),aborted])}
  finally{stop.removeEventListener('abort',cancel)}
 }
 signal?.throwIfAborted()
 const run=async()=>{
  signal?.throwIfAborted()
  requireRunner(model)
  const timer=new AbortController()
  const stop=signal?AbortSignal.any([timer.signal,signal]):timer.signal
  const slow=model!=='qwen3-vl:2b'
  const first=slow?150:90
  const expire=(msg:string)=>{
   if(timer.signal.aborted||signal?.aborted)return
   noteTimeout(model)
   slowUntil.set(model,Date.now()+180000)
   timer.abort(new VisionTimeout(msg+'，已停止。請先暫停其他模型工作或關閉閒置分頁。'))
  }
  const hard=setTimeout(()=>expire('單張判讀時間過長'),slow?225000:180000)
  let idle=setTimeout(()=>expire('等待模型輸出超過 '+first+' 秒'),first*1000)
  const tick=(n:number)=>{
   clearTimeout(idle)
   idle=setTimeout(()=>expire('模型連續 25 秒沒有新輸出'),25000)
   progress?.(n)
  }
  let cancel!:()=>void
  const canceled=new Promise<never>((_,reject)=>{
   cancel=()=>reject(stop.reason)
   stop.addEventListener('abort',cancel,{once:true})
  })
  try{
   // /show and empty preload requests can succeed while the runner itself is blocked.
   // After a timeout, test one token without a slide before queuing another image.
   if(route==='generate'&&'images' in data&&(slowUntil.get(model)||0)>Date.now()){
    clearTimeout(idle)
    idle=setTimeout(()=>expire('本機仍忙碌，12 秒內沒有通過回應測試，未送出本張圖'),12000)
    const probe=await Promise.race([canceled,sendVision(model,'generate',{
     raw:true,stream:false,prompt:'1 + 1 =',keep_alive:'3m',options:{num_ctx:4096,num_predict:1,temperature:0}
    },stop)])
    stop.throwIfAborted()
    if(probe.model!==model||!probe.done||!probe.eval_count)throw new ServiceError('模型未完成回應測試，未送出圖片。')
    slowUntil.delete(model)
    clearTimeout(idle)
    idle=setTimeout(()=>expire('等待模型輸出超過 '+first+' 秒'),first*1000)
   }
   const reply=await Promise.race([canceled,sendVision(model,route,{keep_alive:'3m',...data},stop,route==='generate'?tick:undefined)])
   stop.throwIfAborted()
   if(model===four&&reply?.done&&reply.model===model&&reply.response?.trim())record(0)
   return reply
  }catch(e){
   if(model===four&&!signal?.aborted&&e instanceof ServiceError&&/中斷|忙碌|未儲存/.test(e.message))slowUntil.set(model,Date.now()+180000)
   throw e
  }finally{
   if(model===four&&signal?.aborted)slowUntil.set(model,Date.now()+180000)
   stop.removeEventListener('abort',cancel)
   clearTimeout(idle);clearTimeout(hard)
  }
 }
 const locks=globalThis.navigator?.locks
 if(!locks){
  if(active)throw new ServiceError('本機模型正在處理上一張圖，請稍後重試。')
  active=true
  try{return await run()}finally{active=false}
 }
 // Only an explicit interactive request may wait. A bulk job must not
 // silently line up a queue of images behind a different tab.
 if(queueMs>0){
  const deadline=AbortSignal.timeout(Math.min(12000,queueMs))
  const wait=signal?AbortSignal.any([signal,deadline]):deadline
  let started=false
  try{
   return await locks.request('medatlas-vision-11435',{signal:wait},async()=>{
    wait.throwIfAborted();started=true;return run()
   })
  }catch(e){
   if(!started&&deadline.aborted)throw new VisionTimeout('其他分頁仍在判讀，排隊已超時，本張圖片尚未送出。')
   throw e
  }
 }
 return locks.request('medatlas-vision-11435',{ifAvailable:true},lock=>{
  if(!lock)throw new ServiceError('本機模型正在處理另一張圖。請先停止其他分頁的判讀或稍後重試。')
  return run()
 })
}
async function sendVision(model:string, route:'show'|'generate'|'chat', data:object, signal?:AbortSignal, progress?:(n:number)=>void) {
 if(onPhone())throw new ServiceError(remoteOnly)
 // Allow time to read the browser prompt. Call fetch directly from the user gesture.
 const probe=route==='show'?AbortSignal.timeout(60000):undefined
 const stop=probe&&signal?AbortSignal.any([probe,signal]):probe||signal
 let res:Response
 try{
  res=await fetch(visionBase+route,{method:'POST',signal:stop,credentials:'omit',redirect:'error',
   referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,model,...(progress&&route==='generate'?{stream:true}:{})})})
 } catch {
  signal?.throwIfAborted()
  const permission=await loopbackPermission()
  signal?.throwIfAborted()
  if(permission==='denied')throw new ServiceError('瀏覽器已封鎖本機網路。請在此網站設定允許連到這台電腦，再重新連線。')
  if(route==='show'&&permission==='prompt')throw new ServiceError('本機網路權限尚未確認。請再按一次檢查，留意網址列旁的提示，允許本站連到這台電腦後重試。')
  if(probe?.aborted)throw new ServiceError('等待 11435 回應逾時。請確認瀏覽器允許本機連線，並檢查 Windows 判讀服務是否已啟動。')
  throw new ServiceError(
    route==='show'?'無法連到本機 Ollama（11435）。請檢查服務和瀏覽器本機網路權限。':
    '已通過模型檢查，但推論時連線中斷。請檢查 11435 是否仍在執行，或改用 2B。')
 }
 if(!res.ok){
  if(res.status===429||res.status===503)throw new ServiceError('模型忙碌或正在喚醒，請等本機工作完成再重試。')
  if(res.status===404)throw new ServiceError('11435 未提供 '+model+'，請切換至此服務已安裝的視覺模型。')
  if(res.status===403)throw new ServiceError('11435 拒絕目前的網站來源。請使用 MedAtlas 專用啟動器。')
  const msg=await res.text().catch(()=>'')
  if(/out of memory|requires more|insufficient memory|allocate memory/i.test(msg))
   throw new ServiceError('可用記憶體不足。請關閉閒置程式並改選 qwen3-vl:2b。')
  throw new ServiceError('本機模型服務錯誤 HTTP '+res.status+'，請重新檢查服務。')
 }
 if(progress&&route==='generate'&&res.body&&res.headers.get('content-type')?.includes('ndjson')){
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer='',answer=''
  try{
   while(true){
    const {done,value}=await reader.read()
    signal?.throwIfAborted()
    buffer+=value||''
    if(buffer.length>262144)throw new ServiceError('模型回應超過上限，請減少考點。')
    const lines=buffer.split('\n')
    buffer=done?'':lines.pop()!
    for(const line of lines){
     if(!line.trim())continue
     const part=JSON.parse(line)
     if(!part||part.error||part.model!==model||typeof part.done!=='boolean'||(part.response!=null&&typeof part.response!=='string'))throw new ServiceError('本機回應中斷或模型改變，請重試。')
     answer+=part.response||''
     if(answer.length>48000)throw new ServiceError('本機模型輸出過長，請減少考點。')
     if(part.response)progress(answer.length)
     if(part.done)return {...part,response:answer}
    }
    if(done)throw new ServiceError('本機判讀中斷，未儲存不完整的結果。')
   }
  }catch(e){
   signal?.throwIfAborted()
   if(e instanceof ServiceError)throw e
   throw new ServiceError('本機串流中斷或資料不完整。已捨棄本輪輸出，可重新連線後重試。')
  }finally{void reader.cancel().catch(()=>{})}
 }
 return res.json()
}
