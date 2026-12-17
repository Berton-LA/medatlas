// A hashed, same-origin asset is fetched once per pool, never once per view.
// The original Vite asset remains available for older browsers and dev builds.
const digest='4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'
type Status=(msg:string)=>void
const name='medatlas-dino-verified-v1'
export async function runtimeAsset(url:string,signal:AbortSignal,show:Status=()=>{},persist=false){
 const source=new URL(url,document.baseURI)
 if(source.origin!==location.origin)throw Error('運算檔來源不符')
 const key=source.origin+'/.medatlas-runtime/'+digest
 const cache=typeof caches==='undefined'?undefined:await caches.open(name).catch(()=>undefined)
 const unpack=async(bytes:ArrayBuffer)=>{
  signal.throwIfAborted()
  if(bytes.byteLength!==14848852||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')!==digest)
   throw Error('運算檔版本不符')
  return new Blob([bytes],{type:'application/wasm'})
 }
 const hit=await cache?.match(key).catch(()=>undefined)
 if(hit){
  try{const b=await unpack(await hit.arrayBuffer());show('已命中並驗證離線運算檔');return b}
  catch{signal.throwIfAborted();await cache?.delete(key)}
 }
 const read=async(packed:boolean)=>{
  const res=await fetch(source.href+(packed?'.gz.bin':''),{signal,mode:'same-origin',cache:'force-cache'})
  if(!res.ok||!res.body)throw Error('無法載入運算檔')
  let total=0
  const stream=res.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>,Uint8Array<ArrayBuffer>>({transform(buf,c){
   total+=buf.byteLength
   if(total>16000000)throw Error('運算檔大小異常')
   show('運算檔 '+(total/1e6).toFixed(2)+' / '+(packed?'3.83':'14.85')+' MB')
   c.enqueue(buf)
  }}))
  return unpack(await new Response(packed?stream.pipeThrough(new DecompressionStream('gzip')):stream).arrayBuffer())
 }
 let blob:Blob|undefined
 if(typeof DecompressionStream!=='undefined'&&source.pathname.endsWith('.wasm')){
  try{blob=await read(true)}catch{signal.throwIfAborted();show('壓縮檔無法使用，改驗原檔')}
 }
 if(!blob)blob=await read(false)
 signal.throwIfAborted()
 if(persist){
  if(!cache)throw Error('瀏覽器未開放離線快取')
  await cache.put(key,new Response(blob))
  show('已驗證並快取 14.85 MB 運算檔')
 }
 return blob
}
