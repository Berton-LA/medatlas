// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {expect,it} from 'vitest'
import {reviewNuclei} from '../engines/nucleus'
import {coalesce,reshape} from '../engines/maskRepair'
import {covers} from '../engines/labReview'
import {classify} from '../components/GalleryIntake'
import {visionPost} from '../components/VisionConnection'
import {vi,afterEach} from 'vitest'
afterEach(()=>vi.unstubAllGlobals())
it('keeps every source pixel in a dense fragmented layout',()=>{
 const grid=Array.from({length:152},(_,i)=>({u:i%16*.016,v:Math.floor(i/16)*.03,w:.015,h:.02}))
 const compact=coalesce(grid,[])
 expect(compact).toHaveLength(100)
 for(const b of grid)expect(compact.some(a=>covers(a,b,1e-9)&&covers(a,{u:b.u+b.w,v:b.v+b.h},1e-9))).toBe(true)
})
it('does not join across a tip, even when still above the target count',()=>{
 const b={u:.1,v:.1,w:.1,h:.1}
 const p={u:.205,v:.14}
 expect(coalesce([b,{...b,u:.21}],[p],1)).toHaveLength(2)
 for(const mode of ['split','shrink'] as const){
  const target={u:.15,v:.15}
  expect(reshape(b,[target],mode).every(x=>!covers(x,target,.003))).toBe(true)
  expect(reshape(b,[target])).toEqual([b])
 }
})
it('never infers cells from uniform or truncated pixels',()=>{
 const frame={data:new Uint8ClampedArray(200*200*4).fill(255),width:200,height:200}
 expect(reviewNuclei(frame,[],[])).toEqual([])
 expect(reviewNuclei({...frame,height:10},[],[])).toEqual([])
})
it('quarantines flat fields',()=>{
 expect(classify(new Uint8ClampedArray(100))).toBeTruthy()
 expect(classify(new Uint8ClampedArray([0,0,0,255,120,100,255,255]))).toBe('')
})
it('distinguishes a busy local model and frees the queue on malformed streams',async()=>{
 const call=()=>visionPost('qwen3-vl:2b','generate',{},undefined,()=>{})
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(new Response('broken',{headers:{'content-type':'application/x-ndjson'}})).mockResolvedValueOnce(Response.json({ok:true})))
 await expect(call()).rejects.toThrow(/忙碌/)
 await expect(call()).rejects.toThrow(/不完整/)
 await expect(call()).resolves.toEqual({ok:true})
})
