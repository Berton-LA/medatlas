import {runtimeAsset} from './runtimeAsset'
// A view is still evaluated separately at 224 px. Results are placed by
// input index, never by completion order. Discard all partials on failure.
type Lane={worker:Worker;ready:boolean}
const pool:Lane[]=[]
let idle=0,inUse=false,unavailable=false
function dispose(){
 clearTimeout(idle)
 pool.splice(0).forEach(l=>l.worker.terminate())
}
export function workerCount(cores:number,memory?:number){
 if(cores<4||memory!==undefined&&memory<=4)return 0
 return cores>=8?3:2
}
function run(l:Lane,blob:Blob|undefined,wasm:Blob|undefined,pixels:Float32Array,signal:AbortSignal){
 return new Promise<Float32Array>((resolve,reject)=>{
  signal.throwIfAborted()
  const w=l.worker
  const fail=()=>{cleanup();reject(Error('特徵處理中止'))}
  const timer=setTimeout(fail,30000)
  function cleanup(){
   clearTimeout(timer)
   signal.removeEventListener('abort',fail)
   w.onmessage=w.onmessageerror=w.onerror=null
  }
  w.onerror=w.onmessageerror=fail
  w.onmessage=({data})=>{
   if(!(data instanceof Float32Array)||data.length!==257*384){fail();return}
   cleanup();l.ready=true;resolve(data)
  }
  signal.addEventListener('abort',fail,{once:true})
  try{w.postMessage({blob:l.ready?undefined:blob,wasm:l.ready?undefined:wasm,pixels},[pixels.buffer])}catch{fail()}
 })
}
export async function parallelViews(count:number,make:(i:number)=>Float32Array,weights:()=>Promise<Blob>,wasm:string,signal:AbortSignal,read=runtimeAsset){
 if(count<3||inUse||unavailable||typeof Worker==='undefined'||location.protocol==='file:')return
 const lanes=workerCount(navigator.hardwareConcurrency||1,(navigator as Navigator&{deviceMemory?:number}).deviceMemory)
 if(!lanes)return
 inUse=true;clearTimeout(idle)
 const stop=new AbortController()
 const cancel=()=>stop.abort()
 signal.addEventListener('abort',cancel,{once:true})
 try{
  signal.throwIfAborted()
  const blob=pool.length===lanes&&pool.every(l=>l.ready)?undefined:await weights()
  signal.throwIfAborted()
  const binary=blob?await read(wasm,signal):undefined
  signal.throwIfAborted()
  while(pool.length<lanes)pool.push({worker:new Worker(new URL('./featureWorker.ts',import.meta.url),{type:'module'}),ready:false})
  const result=new Array<Float32Array>(count)
  let next=0
  await Promise.all(pool.map(async lane=>{
   while(next<count){
    stop.signal.throwIfAborted()
    const i=next++
    result[i]=await run(lane,blob,binary,make(i),stop.signal)
   }
  }))
  signal.throwIfAborted()
  idle=window.setTimeout(dispose,45000)
  return result
 }catch{
  stop.abort();dispose()
  signal.throwIfAborted()
  unavailable=true;window.setTimeout(()=>{unavailable=false},30000)
  return
 }finally{
  signal.removeEventListener('abort',cancel)
  inUse=false
 }
}
