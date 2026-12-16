import {afterEach,it,vi,expect} from 'vitest'
import {visionPost,VisionTimeout,resume4B} from '../components/VisionConnection'
import {matchBlind,blindPages} from '../components/VisionBenchmark'
import {batch} from '../components/qwenPractice'
import type {LabSlideSpecimen as Spec,LabExtendedSpotterPoint as Point} from '../types/labModels'
const model='qwen3-vl:2b'
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})
it('releases a hung first request and aborts the underlying fetch',async()=>{
 vi.useFakeTimers()
 let signal:AbortSignal|undefined
 vi.stubGlobal('fetch',async(_:string,opts:RequestInit)=>{
  signal=opts.signal!
  expect(JSON.parse(String(opts.body))).toMatchObject({stream:true,keep_alive:'3m'})
  return new Promise(()=>{})
 })
 const failed=expect(visionPost(model,'generate',{})).rejects.toThrow('90 秒')
 await vi.advanceTimersByTimeAsync(90001)
 await failed
 expect(signal?.aborted).toBe(true)
})
it('ends a stalled NDJSON response without returning the partial result',async()=>{
 vi.useFakeTimers()
 const progress=vi.fn()
 vi.stubGlobal('fetch',async()=>new Response(new ReadableStream({start(c){
  c.enqueue(new TextEncoder().encode(JSON.stringify({model,response:'hi',done:false})+'\n'))
 }}),{headers:{'content-type':'application/x-ndjson'}}))
 const failed=expect(visionPost(model,'generate',{},undefined,progress)).rejects.toThrow('25 秒')
 await vi.advanceTimersByTimeAsync(25001)
 await failed
 expect(progress).toHaveBeenCalledWith(2)
})
it('refuses concurrent generation without silently queuing an image',async()=>{
 vi.stubGlobal('navigator',{locks:{request:(_:string,opts:{ifAvailable:boolean},cb:(x:null)=>void)=>{expect(opts.ifAvailable).toBe(true);return cb(null)}}})
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch)
 await expect(visionPost(model,'generate',{})).rejects.toThrow('另一張')
 expect(fetch).not.toHaveBeenCalled()
})
it('keeps a batch going after one stalled image and stops after two consecutive stalls',async()=>{
 const process=vi.fn(async()=>{throw new VisionTimeout('timeout')})
 const update=vi.fn()
 await expect(batch(Array(5).fill({}),{questions:[],points:[]},model,new AbortController().signal,update,process)).rejects.toThrow('連續兩張')
 expect(process).toHaveBeenCalledTimes(2)
 expect(update).toHaveBeenLastCalledWith(expect.objectContaining({done:2,failed:2}))
})
it('uses verified pins matching the same image and strict reference names only',()=>{
 const s={id:'s',courseId:'histology',sha256:'hash',imageBlob:new Blob(['test']),annotations:[],answerMaskConfirmed:true,verificationStatus:'mask_confirmed_exam_ready'} as unknown as Spec
 const pt={id:'id',courseId:'histology',nameEn:'Sample name',nameZh:'範例',aliases:['sample alias'],points:[{u:.3,v:.5}],specimenId:'s',imageVersionHash:'hash',verificationStatus:'verified'} as unknown as Point
 expect(blindPages([s],[pt,{...pt,id:'2',imageVersionHash:'old'}])[0].points).toEqual([pt])
 expect(matchBlind(pt,' Sample NAME ')).toBe(true)
 expect(matchBlind(pt,'sample alias')).toBe(true)
 expect(matchBlind(pt,'sample')).toBe(false)
 expect(matchBlind(pt,'')).toBe(false)
})
it('checks actual generation without a picture before retrying an overloaded runner',async()=>{
 vi.useFakeTimers()
 const calls:Record<string,unknown>[]=[]
 vi.stubGlobal('fetch',async(_:string,init:RequestInit)=>{
  calls.push(JSON.parse(String(init.body)))
  return new Promise(()=>{})
 })
 const input={images:['private-fixture']}
 const other='qwen3-vl:4b'
 const stalled=expect(visionPost(other,'generate',input)).rejects.toThrow('150 秒')
 await vi.advanceTimersByTimeAsync(150001)
 await stalled
 const busy=expect(visionPost(other,'generate',input)).rejects.toThrow('12 秒')
 await vi.advanceTimersByTimeAsync(12001)
 await busy
 expect(calls).toHaveLength(2)
 expect(calls[1]).not.toHaveProperty('images')
 expect(calls[1].options).toMatchObject({num_predict:1})
 // Both the picture and its readiness probe stalled. Resume must be explicit.
 await expect(visionPost(other,'generate',input)).rejects.toThrow('佇列已暫停')
 expect(calls).toHaveLength(2)
 resume4B()
 vi.stubGlobal('fetch',async(_:string,init:RequestInit)=>{
  calls.push(JSON.parse(String(init.body)))
  return Response.json({model:other,done:true,eval_count:1,response:'ok'})
 })
 await expect(visionPost(other,'generate',input)).resolves.toMatchObject({response:'ok'})
 expect(calls[2]).not.toHaveProperty('images')
 expect(calls[3].images).toEqual(input.images)
})
