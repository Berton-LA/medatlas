// The model store for OSPE is separate from the general reader's Ollama.
export const visionBase = 'http://127.0.0.1:11435/api/'
export class ServiceError extends Error {}

// Current Chrome separates loopback from LAN. Ask only about loopback when possible.
async function loopbackPermission(){
 for(const name of ['loopback-network','local-network-access']){
  try{return (await navigator.permissions.query({name:name as PermissionName})).state}
  catch{/* Older browsers may not expose either permission. */}
 }
}

export async function visionPost(model:string, route:'show'|'generate'|'chat', data:object, signal?:AbortSignal, progress?:(n:number)=>void) {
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
    const lines=buffer.split('\n')
    buffer=done?'':lines.pop()!
    for(const line of lines){
     if(!line.trim())continue
     const part=JSON.parse(line)
     if(part.error||part.model!==model)throw new ServiceError('本機回應中斷或模型改變，請重試。')
     answer+=part.response||''
     if(answer.length>48000)throw new ServiceError('本機模型輸出過長，請減少考點。')
     if(part.response)progress(answer.length)
     if(part.done)return {...part,response:answer}
    }
    if(done)throw new ServiceError('本機判讀中斷，未儲存不完整的結果。')
   }
  }finally{await reader.cancel().catch(()=>{})}
 }
 return res.json()
}
