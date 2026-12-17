// A hashed, same-origin asset is fetched once per pool, never once per view.
// The original Vite asset remains available for older browsers and dev builds.
const digest='4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'
export async function runtimeAsset(url:string,signal:AbortSignal){
 const source=new URL(url,document.baseURI)
 if(source.origin!==location.origin)throw Error('運算檔來源不符')
 const read=async(packed:boolean)=>{
  const res=await fetch(source.href+(packed?'.gz.bin':''),{signal,mode:'same-origin',cache:'force-cache'})
  if(!res.ok||!res.body)throw Error('無法載入運算檔')
  const bytes=await (packed?new Response(res.body.pipeThrough(new DecompressionStream('gzip'))):res).arrayBuffer()
  signal.throwIfAborted()
  if(bytes.byteLength!==14848852||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')!==digest)
   throw Error('運算檔版本不符')
  return new Blob([bytes],{type:'application/wasm'})
 }
 if(typeof DecompressionStream!=='undefined'&&source.pathname.endsWith('.wasm')){
  try{return await read(true)}catch{signal.throwIfAborted()}
 }
 return read(false)
}
