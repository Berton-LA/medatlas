import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

it('refreshes the bare Pages URL, preserves explicit queries and falls back to an intact offline bundle',async()=>{
 const address='https://example.test/medatlas/',calls:string[]=[],saved=new Map<string,Response>()
 let offline=false,missing=false,fetcher:(event:unknown)=>void=()=>{}
 const self={registration:{scope:address},location:new URL(address),addEventListener:(k:string,f:typeof fetcher)=>{if(k==='fetch')fetcher=f}}
 const fetch=async(req:string|Request)=>{
  if(offline)throw Error('offline')
  calls.push(typeof req==='string'?req:req.url)
  return new Response('<script src="./assets/'+(missing?'missing':'next')+'.js"></script>',{headers:{'content-type':'text/html'}})
 }
 const cache={match:async(k:string)=>saved.get(k)?.clone(),add:async(k:string)=>{if(missing)throw Error('broken');saved.set(k,new Response('js'))},put:async(k:string,v:Response)=>saved.set(k,v)}
 runInNewContext(readFileSync('public/sw.js','utf8'),{self,fetch,caches:{open:async()=>cache,match:cache.match},URL})
 async function navigate(path:string){
  let response:Promise<Response>|undefined,complete:Promise<void>|undefined
  fetcher({request:{url:address+path,method:'GET',mode:'navigate',headers:new Headers()},respondWith:(p:Promise<Response>)=>{response=p},waitUntil:(p:Promise<void>)=>{complete=p}})
  await complete
  return (await response)?.text()
 }
 await navigate('')
 expect(calls[0]).toMatch(/medatlas\/\?ma_shell=\d+$/)
 expect(saved.has('./assets/next.js')).toBe(true)
 await navigate('?release=latest')
 expect(calls[1]).toEqual(address+'?release=latest')
 missing=true;await navigate('')
 offline=true
 expect(await navigate('')).toContain('next.js')
})
