// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {webcrypto} from 'node:crypto'
import {afterEach,beforeEach,it,expect,vi} from 'vitest'
import {createRoot} from 'react-dom/client'
import {act,StrictMode} from 'react'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {batch,localAnswer,checkLocal,initialStats,copiedReading,readPrintedLabel} from '../components/qwenPractice'
import {clearResults,checkedTranslation} from '../components/practiceCache'
import {analyzeSlide,pairRound} from '../components/geminiRound'
import {model as googleModel} from '../components/slideGemini'
import {detachedDecoder,decodedFixture} from './decodeFixture'
import {SlidePractice} from '../components/SlidePractice'
import {db} from '../db/medatlasDb'
import * as vision from '../engines/slideMarks'

const model='qwen3-vl:4b'
const signal=new AbortController().signal
const s={id:'one',courseId:'histology',unitName:'unit',sha256:'digest',imageBlob:new Blob(['img']),
 sourceType:'local_upload',annotations:[],teacherNotes:'PRIVATE'} as unknown as Spec
const targets=[.2,.5,.8].map(u=>({u,v:.6,kind:'original' as const,answer:'PRIVATE'}))
const masks=[{u:.1,v:.1,w:.1,h:.1}]
const input={s,targets,masks}
const image={naturalWidth:500,naturalHeight:400} as HTMLImageElement
const sample={name:'Sample structure',zh:'範例',clue:'distinct visible pattern'}
const response={C:{...sample,name:'Third sample'},B:{...sample,name:'Second sample'},A:sample}
const info={details:{family:'qwen3vl'},capabilities:['vision']}
const local='http://127.0.0.1:11435/api/'
it('rejects cloned five-tip evidence but permits repeated structures with distinct clues',()=>{
 const rows=Array.from('ABCDE',label=>({...sample,label,clue:label+' cyan circle shows identical evidence',differential:''}))
 expect(copiedReading(rows)).toBe(true)
 rows.forEach((a,i)=>{a.clue='Thin walls at the '+(i%2?'upper right':'lower left')+' corner of the image.'})
 expect(copiedReading(rows)).toBe(true)
 rows[1].clue='Several clearly separated pale areas'
 expect(copiedReading(rows)).toBe(false)
})
const fill=vi.fn()
function mockServer(){
 const requests:string[]=[]
 const send=vi.fn(async(url:string,options:RequestInit)=>{
  if(url===local+'show')return Response.json(info)
  if(url!==local+'generate')throw Error('external call')
  requests.push(String(options.body))
  const req=JSON.parse(String(options.body))
  const withLabels=req.format?.properties?.A?.required?.includes('caption')
  const mock=withLabels?Object.fromEntries(Object.entries(response).map(([label,a])=>[label,{...a,caption:a.name}])):response
  return Response.json({done_reason:'stop',model:req.model,response:JSON.stringify(mock)})
 })
 vi.stubGlobal('fetch',send)
 return {requests,send}
}
beforeEach(async()=>{
 vi.stubGlobal('crypto',webcrypto)
 await clearResults()
 fill.mockReset()
 const noop=()=>{}
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({fillRect:fill,drawImage:noop,beginPath:noop,arc:noop,stroke:noop,strokeText:noop,fillText:noop} as unknown as CanvasRenderingContext2D)
 vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/jpeg;base64,/9j/2Q==')
})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
it('reads only the selected label on the validated local model and rejects an incomplete transcript',async()=>{
 const {send,requests}=mockServer()
 const canvas=document.createElement('canvas')
 send.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(Response.json({done_reason:'stop',model,response:'Sample label'}))
 expect(await readPrintedLabel(model,canvas,signal)).toBe('Sample label')
 const req=JSON.parse(String(send.mock.calls[1][1].body))
 expect(req.images).toEqual(['/9j/2Q=='])
 expect(req.prompt).not.toContain('PRIVATE')
 expect(send.mock.calls.map(([url])=>url)).toEqual([local+'show',local+'generate'])
 send.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(Response.json({done_reason:'length',model,response:'Label'}))
 await expect(readPrintedLabel(model,canvas,signal)).rejects.toThrow('無法可靠讀取')
 expect(requests.length).toBe(0)
})

it('pairs CBA once and reuses the cache offline, separating model, image, mask, reference and point changes',async()=>{
 const {send,requests}=mockServer()
 const answer=await localAnswer(model,input,image,signal)
 expect(answer.source).toBe('saved')
 expect(answer.answers.map(a=>a.label)).toEqual(['A','B','C'])
 expect(requests[0]).not.toContain('PRIVATE')
 expect(JSON.parse(requests[0]).images).toHaveLength(1)
 expect(fill).toHaveBeenCalledTimes(1)
 expect((await localAnswer(model,input,image,signal)).source).toBe('cached')
 expect(send).toHaveBeenCalledTimes(2)
 await localAnswer(model,{...input,useText:true},image,signal)
 expect(fill).toHaveBeenCalledTimes(1)
 await localAnswer(model,{...input,targets:targets.slice().reverse()},image,signal)
 await localAnswer(model,{...input,masks:[]},image,signal)
 await localAnswer(model,{...input,s:{...s,sha256:'changed'}},image,signal)
 await localAnswer('qwen3-vl:2b',input,image,signal)
 expect(requests).toHaveLength(6)
 await clearResults()
 expect((await localAnswer(model,input,image,signal)).source).toBe('saved')
})
it('withholds a question stem, unsupported cell guesses and blank captions without caching them',async()=>{
 const {send}=mockServer()
 const params={s,targets:[{kind:'original' as const,u:.67,v:.26}],masks,useText:true}
 for(const [caption,name] of [['52.細胞名稱','neuroblast'],['','Sample structure'],['neuroblast','neuroblast'],['Cell name','Podocyte'],['腎皮質','Sample structure']]){
  send.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(Response.json({done_reason:'stop',model,
   response:JSON.stringify({A:{...sample,name,caption,clue:'a single cell with a prominent nucleus and cytoplasmic granules'}})}))
  const result=await localAnswer(model,params,image,signal)
  expect(result.source).toBe('uncertain')
  expect(result.answers[0].name).toBe('')
 }
 expect(send).toHaveBeenCalledTimes(10)
})
it('rejects cloud-backed models, unknown names and non-vision servers before any image transfer',async()=>{
 const {send,requests}=mockServer()
 await expect(checkLocal('remote' as never,signal)).rejects.toThrow()
 expect(send).not.toHaveBeenCalled()
 for(const bad of [{...info,remote_model:'x'},{...info,remote_host:'x'},{...info,capabilities:[]}]){
  send.mockResolvedValueOnce(Response.json(bad))
  await expect(localAnswer(model,input,image,signal)).rejects.toThrow(/無法確認/)
 }
 expect(requests).toHaveLength(0)
})
it('runs sequentially, tracks skipped and failed rows, and stops before the next image',async()=>{
 const stop=new AbortController()
 let count=0
 const process=vi.fn(async()=>{
  count++
  if(count===2)throw Error('decode')
  if(count===3)return 'skipped' as const
  return 'cached' as const
 })
 let status=initialStats
 await expect(batch(Array(528).fill({s}),{points:[],questions:[]},model,stop.signal,stats=>{
  status=stats
  if(stats.done===3)stop.abort()
 },process)).rejects.toThrow()
 expect(count).toBe(3)
 expect(status).toMatchObject({cached:1,failed:1,skipped:1,done:3})
})
it('uses persistent Gemini results only with opt-in, consent and cloud checks, and always masks on a cloud request',async()=>{
 const get=vi.spyOn(db.settings,'get').mockResolvedValue({cloudAiEnabled:true} as never)
 const send=vi.fn(async(url:string)=>{
  if(url.endsWith('/session'))return Response.json({version:2,model:googleModel,limit:1})
  return Response.json({model:googleModel,answers:Object.entries(response).map(([label,a])=>({...a,label,differential:''}))})
 })
 vi.stubGlobal('fetch',send)
 const start=async(remember:boolean)=>({...await pairRound([s],null,'personal_authored',true,'12345678',signal),remember})
 const extra={...input,useText:true}
 await analyzeSlide(await start(true),extra,image,signal)
 await analyzeSlide(await start(true),extra,image,signal)
 expect(fill).toHaveBeenCalledTimes(1)
 await analyzeSlide(await start(false),extra,image,signal)
 expect(send.mock.calls.filter(([url])=>url.endsWith('/slide'))).toHaveLength(2)
 const round=await start(true)
 get.mockResolvedValue({cloudAiEnabled:false} as never)
 await expect(analyzeSlide(round,extra,image,signal)).rejects.toThrow(/雲端/)
})
it('a practice round only sends a masked local image on reveal, and opening review alone cannot send it to Google',async()=>{
 const {send,requests}=mockServer()
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:local'} static revokeObjectURL(){}})
 const data=new Uint8ClampedArray(100*60*4)
 for(let i=0;i<data.length;i+=4)data.set([198,115,153,255],i)
 vi.spyOn(vision,'slideFrame').mockReturnValue({data,width:100,height:60} as ImageData)
 vi.spyOn(vision,'findArrows').mockReturnValue(targets.map(p=>({...p,x:p.u,y:p.v-.1,w:.03,h:.1})))
 const host=document.createElement('div'),root=createRoot(host)
 const click=(text:string)=>act(async()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.startsWith(text))!.click())
 try{
  await act(async()=>{detachedDecoder();} )
  await act(async()=>root.render(<StrictMode>
    <SlidePractice mode="free" specimens={[s]} questions={[]} exit={()=>{}}/></StrictMode>))
  await click('開始練習')
  await act(async()=>{
   const img=host.querySelector('img')!
   Object.defineProperties(img,{naturalWidth:{value:100},naturalHeight:{value:60}})
   decodedFixture(img)
  })
  expect(send).not.toHaveBeenCalled()
  expect(host.textContent).not.toContain('用原圖標字解析')
  expect(host.textContent).not.toContain('Third sample')
  await click('查看對照')
  await act(async()=>{await vi.waitFor(()=>expect(requests.length).toBe(1));await new Promise(r=>setTimeout(r,50))})
  expect(host.textContent).toContain('C · 範例 / Third sample')
  expect(host.textContent).not.toContain('請以教材核對本圖')
  expect(host.textContent).toContain('AI 解題解析')
  await act(async()=>host.querySelector('summary')!.click())
  await click('B')
  expect(send.mock.calls.map(([url])=>url)).toEqual([local+'show',local+'generate'])
 }finally{await act(async()=>root.unmount())}
})

it('processes a synthetic 528-card deck serially and reuses a previously analyzed image across the batch',async()=>{
 const {requests}=mockServer()
 const data=new Uint8ClampedArray(100*60*4)
 for(let i=0;i<data.length;i+=4)data.set([198,115,153,255],i)
 vi.spyOn(vision,'slideFrame').mockReturnValue({data,width:100,height:60} as ImageData)
 vi.spyOn(vision,'findArrows').mockReturnValue(targets.map(p=>({...p,x:p.u,y:p.v-.1,w:.03,h:.1})))
 let pending=0,peak=0
 const revoke=vi.fn()
 vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:local'} static revokeObjectURL=revoke})
 vi.stubGlobal('Image',class {
  naturalWidth=100
  naturalHeight=60
  async decode(){pending++;peak=Math.max(pending,peak);await Promise.resolve();pending--}
  removeAttribute(){}
 })
 const deck=Array.from({length:528},(_,i)=>({s:{...s,id:String(i),sha256:'hash-'+(i%3)}}))
 let progress=initialStats
 await batch(deck,{questions:[],points:[],useText:true},model,signal,v=>{progress=v})
 expect(progress).toMatchObject({done:528,cached:525,saved:3,failed:0,skipped:0})
 expect(peak).toBe(1)
 expect(requests).toHaveLength(3)
 expect(revoke).toHaveBeenCalledTimes(528)
},30000)

it('does not cache invalid, ungrounded or canceled local answers',async()=>{
 const {send,requests}=mockServer()
 for(const value of [{A:sample},{A:sample,B:sample,X:sample}]){
  send.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(Response.json({done_reason:'stop',model,response:JSON.stringify(value)}))
  await expect(localAnswer(model,input,image,signal)).rejects.toThrow()
 }
 const weak={name:'Structure 1',zh:'不確定',clue:'Structure 1'}
 send.mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(Response.json({done_reason:'stop',model,response:JSON.stringify({A:weak,B:weak,C:weak})}))
 expect((await localAnswer(model,input,image,signal)).source).toBe('uncertain')
 await expect(localAnswer(model,input,image,AbortSignal.abort())).rejects.toThrow()
 expect(requests.length).toBe(0)
 expect((await localAnswer(model,input,image,signal)).source).toBe('saved')
})

it('normalizes only unambiguous whole terms and never substitutes a more specific structure',()=>{
 expect(checkedTranslation('Renal tubules','')).toBe('腎小管')
 expect(checkedTranslation(' renal  cortex. ','')).toBe('腎皮質')
 expect(checkedTranslation('Glomeruli','')).toBe('腎絲球')
 expect(checkedTranslation('Renal cortex with vessels','原譯')).toBe('原譯')
 expect(checkedTranslation('','')).toBe('')
})

it('asks for original captions only in local reference mode and keeps their text out of cached fields',async()=>{
 const {requests}=mockServer()
 await localAnswer(model,{...input,useText:true},image,signal)
 await localAnswer(model,input,image,signal)
 expect(JSON.parse(requests[0]).format.properties.A.required).toContain('caption')
 expect(JSON.parse(requests[1]).format.properties.A.required).not.toContain('caption')
 expect(requests[0]).not.toContain('PRIVATE')
})

it('skips inference on a fully keyed reveal and still supports independent rechecks',async()=>{
 const {send,requests}=mockServer()
 const points=targets.map((p,i)=>({id:String(i),specimenId:s.id,courseId:s.courseId,verificationStatus:'verified',imageVersionHash:s.sha256,nameEn:'Verified '+i,nameZh:'',points:[{u:p.u,v:p.v}]}))
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:local'} static revokeObjectURL(){}})
 const data=new Uint8ClampedArray(100*60*4)
 for(let i=0;i<data.length;i+=4)data.set([198,115,153,255],i)
 vi.spyOn(vision,'slideFrame').mockReturnValue({data,width:100,height:60} as ImageData)
 vi.spyOn(vision,'findArrows').mockReturnValue(targets.map(p=>({...p,x:p.u,y:p.v-.1,w:.03,h:.1})))
 const host=document.createElement('div'),root=createRoot(host)
 const click=(text:string)=>act(async()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.startsWith(text))!.click())
 try{
  await act(async()=>{detachedDecoder();} )
  await act(async()=>root.render(<StrictMode>
    <SlidePractice mode="free" points={points as unknown as import("../types/labModels").LabExtendedSpotterPoint[]} specimens={[s]} questions={[]} exit={()=>{}}/></StrictMode>))
  await click('開始練習')
  await act(async()=>{
   const img=host.querySelector('img')!
   Object.defineProperties(img,{naturalWidth:{value:100},naturalHeight:{value:60}})
   decodedFixture(img)
  })
  expect(send).not.toHaveBeenCalled()
  expect(host.textContent).not.toContain('用原圖標字解析')
  expect(host.textContent).not.toContain('Third sample')
  await click('查看對照')
  expect(host.textContent).toContain('已核對構造 · Verified 0')
  expect(send).not.toHaveBeenCalled()
  await click('另用本機 AI 判讀')
  await act(async()=>{await vi.waitFor(()=>expect(requests.length).toBe(1))})
  expect(requests[0]).not.toContain('Verified 0')
 }finally{await act(async()=>root.unmount())}
})
