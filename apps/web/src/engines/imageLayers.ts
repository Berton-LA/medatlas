import Dexie from 'dexie'
import {digest} from './pageEvidence'
import {owner} from './occlusion'
import {version,weights,type View} from './tissueMatch'
import type {Rect} from './atlasTargets'
const vectors=new Dexie('MedAtlasSlideFeatures')
vectors.version(1).stores({items:'key,created'})
const items=vectors.table<{key:string;created:number;vec:Float32Array[];sum:string},string>('items')
export const validVectors=(v:Float32Array[],n:number)=>Array.isArray(v)&&v.length===n&&v.every(a=>a instanceof Float32Array&&a.length===768&&a.every(Number.isFinite))
async function fingerprint(v:Float32Array[]){
 const a=new Float32Array(v.length*768)
 v.forEach((x,i)=>a.set(x,768*i))
 const b=await crypto.subtle.digest('SHA-256',a.buffer)
 return Array.from(new Uint8Array(b)).join('-')
}
// Descriptors depend on source pixels and masks, never on the class library.
// A new reference pack always requires ranking and confidence checks again.
export async function featureBank(hash:string,fields:Rect[],masks:Rect[],signal:AbortSignal,encode:()=>Promise<View[]>){
 const user=owner()
 const key=await digest([user,hash,weights,version,fields,masks,'rgb224-smooth-v1'])
 try{
  const row=await items.get(key)
  if(row&&validVectors(row.vec,fields.length)&&row.sum===await fingerprint(row.vec)&&owner()===user){
   signal.throwIfAborted()
   return fields.map((rect,i)=>({rect,vec:row.vec[i]}))
  }
 }catch{signal.throwIfAborted()}
 const result=await encode()
 signal.throwIfAborted()
 if(owner()!==user)throw Error('帳號已變更')
 const vec=result.map(x=>x.vec)
 if(!validVectors(vec,fields.length))throw Error('影像特徵格式異常')
 try{
  await items.put({key,created:Date.now(),vec,sum:await fingerprint(vec)})
  const count=await items.count()
  if(count>800)await items.bulkDelete(await items.orderBy('created').limit(count-800).primaryKeys())
 }catch{/* Storage pressure must not change the prediction. */}
 return result
}
type Task<T>={controller:AbortController;promise:Promise<T>;waiting:Set<(n:number)=>void>}
export function shareWork<T>(){
 const active=new Map<string,Task<T>>()
 return (key:string,signal:AbortSignal,run:(abort:AbortSignal,tick:(n:number)=>void)=>Promise<T>,progress?:(n:number)=>void)=>{
  signal.throwIfAborted()
  let row=active.get(key)
  if(!row||row.controller.signal.aborted){
   const controller=new AbortController(),waiting=new Set<(n:number)=>void>()
   const promise=Promise.resolve().then(()=>run(controller.signal,n=>waiting.forEach(fn=>fn(n)))).finally(()=>{
    if(active.get(key)?.controller===controller)active.delete(key)
   })
   row={controller,promise,waiting};active.set(key,row)
  }
  const task=row,listener=(n:number)=>progress?.(n)
  task.waiting.add(listener)
  return new Promise<T>((resolve,reject)=>{
   const stop=()=>{
    signal.removeEventListener('abort',stop)
    task.waiting.delete(listener)
    if(signal.aborted){
     if(!task.waiting.size)task.controller.abort()
     reject(signal.reason)
    }
   }
   signal.addEventListener('abort',stop,{once:true})
   task.promise.then(v=>{stop();resolve(v)},e=>{stop();reject(e)})
  })
 }
}
