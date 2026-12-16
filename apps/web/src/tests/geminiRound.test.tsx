// @vitest-environment jsdom
import 'fake-indexeddb/auto'
// Exercise the preserved legacy UI against the existing mock service only.
// Production forbids metered services. ospeLocalAI.test.ts covers the default.
vi.mock('../engines/aiPolicy',()=>({allowCloudInference:true}))
import {afterEach,it,expect,vi} from 'vitest'
import {act,StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {db} from '../db/medatlasDb'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {eligible,analyzeSlide,pairRound,slidePayload} from '../components/geminiRound'
import {model} from '../components/slideGemini'
import {detachedDecoder,decodedFixture} from './decodeFixture'
import {SlidePractice} from '../components/SlidePractice'
import {WINDOWS_SYNC_BASE_URL} from '../engines/windowsSyncClient'
import * as vision from '../engines/slideMarks'

const s={courseId:'histology',id:'one',unitName:'unit',imageBlob:new Blob(['a']),sha256:'hash',
 sourceType:'local_upload',annotations:[],sourceMaterialTitle:'PRIVATE',teacherNotes:'PRIVATE'} as unknown as Spec
const points=[{u:.35,v:.6,kind:'original' as const,answer:'PRIVATE'},{u:.65,v:.4,kind:'original' as const}]
const signal=new AbortController().signal
const result={label:'A',name:'Sample structure',zh:'示範',clue:'Visible bands here',differential:''}
function mockService(){
 const fillRect=vi.fn()
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage:vi.fn(),fillRect} as unknown as CanvasRenderingContext2D)
 vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/jpeg;base64,/9j/2Q==')
 const get=vi.spyOn(db.settings,'get').mockResolvedValue({cloudAiEnabled:true} as never)
 const requests:string[]=[]
 const network=vi.fn(async(url:string,opts:RequestInit)=>{
  expect(new URL(url).origin).not.toBe(WINDOWS_SYNC_BASE_URL)
  expect(url.startsWith('http://127.0.0.1:11437/')).toBe(true)
  if(url.endsWith('/session'))return Response.json({version:2,model,limit:528})
  requests.push(opts.body as string)
  const answers=[{...result,label:'B',name:'Second sample'},result]
  if(JSON.parse(requests[requests.length-1]).points.length===3)answers.unshift({...result,label:'C',name:'Third sample'})
  return Response.json({model,answers})
 })
 vi.stubGlobal('fetch',network)
 return {get,network,requests,fillRect}
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})

it('rejects private or stale sources, missing consent and disabled cloud settings before sending',async()=>{
 const {get,network,requests}=mockService()
 await expect(pairRound([s],null,'',true,'12345678',signal)).rejects.toThrow(/範圍/)
 await expect(pairRound([s],null,'personal_authored',false,'12345678',signal)).rejects.toThrow(/授權/)
 await expect(pairRound([{...s,sourceType:'gdrive_image',driveFileId:'unverified'}],null,'open_licensed',true,'12345678',signal)).rejects.toThrow(/範圍/)
 expect(network).not.toHaveBeenCalled()
 const round=await pairRound([s],null,'personal_authored',true,'12345678',signal)
 const input={s:{...s,sha256:'another'},targets:points,masks:[]}
 await expect(analyzeSlide(round,input,new Image(),signal)).rejects.toThrow(/授權/)
 get.mockResolvedValue({cloudAiEnabled:false} as never)
 await expect(analyzeSlide(round,{...input,s},new Image(),signal)).rejects.toThrow(/雲端/)
 expect(requests).toHaveLength(0)
})

it('redraws all masks, supports whole images, does not send labels, notes or IDs, and caches the response',async()=>{
 const {requests,fillRect}=mockService()
 const round=await pairRound([s],null,'personal_authored',true,'12345678',signal)
 const image=Object.assign(document.createElement('canvas'),{naturalWidth:600,naturalHeight:300}) as unknown as HTMLImageElement
 const masks=[{u:.1,v:.1,w:.1,h:.1}]
 expect(slidePayload(image,masks,[]).points).toEqual([])
 expect(fillRect).toHaveBeenCalledWith(59,29,62,32)
 expect(()=>slidePayload(image,masks,[{u:.14,v:.14,kind:'tissue'}])).toThrow()
 const input={s,targets:points,masks}
 const answers=await analyzeSlide(round,input,image,signal)
 expect(answers.map(a=>a.label)).toEqual(['A','B'])
 expect(await analyzeSlide(round,input,image,signal)).toEqual(answers)
 expect(requests).toHaveLength(1)
 expect(JSON.parse(requests[0])).toEqual({jpeg:'/9j/2Q==',points:[{x:350,y:600,kind:'structure'},{x:650,y:400,kind:'structure'}]})
})

it('pairs once, skips without sending, and reveals all answers on one click under StrictMode',async()=>{
 const {requests,network}=mockService()
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:local'} static revokeObjectURL(){}})
 const data=new Uint8ClampedArray(100*60*4)
 for(let i=0;i<data.length;i+=4)data.set([198,115,153,255],i)
 vi.spyOn(vision,'slideFrame').mockReturnValue({data,width:100,height:60} as ImageData)
 const three=[...points,{u:.8,v:.75,kind:'original' as const}]
 vi.spyOn(vision,'findArrows').mockReturnValue(three.map(p=>({...p,x:p.u,y:p.v-.1,w:.03,h:.1})))
 const host=document.createElement('div'),root=createRoot(host)
 const button=(txt:string)=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.startsWith(txt))!
 const click=(txt:string)=>act(async()=>button(txt).click())
 const load=()=>act(async()=>{
  const img=host.querySelector('img')!
  Object.defineProperties(img,{naturalWidth:{value:100},naturalHeight:{value:60}})
  decodedFixture(img)
 })
 try{
  await act(async()=>{detachedDecoder();} )
  await act(async()=>root.render(<StrictMode>
    <SlidePractice mode="free" specimens={[s,{...s,id:'two'}]} questions={[]} exit={()=>{}}/></StrictMode>))
  await act(async()=>host.querySelector<HTMLInputElement>('.card-subtle input[type=checkbox]')!.click())
  await act(async()=>{
   const sel=host.querySelector<HTMLSelectElement>('.card-subtle select')!
   sel.value='personal_authored';sel.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await act(async()=>{
   const pin=host.querySelector('input[type=password]')!
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(pin,'12345678')
   pin.dispatchEvent(new Event('input',{bubbles:true}))
   host.querySelectorAll<HTMLInputElement>('.card-subtle input[type=checkbox]')[1].click()
  })
  await click('配對並開始')
  await load()
  await click('下一張')
  await load()
  expect(requests.length).toBe(0)
  expect(host.textContent).not.toContain('Sample structure')
  await click('查看對照')
  expect(requests).toHaveLength(1)
  expect(host.textContent).toContain('A · 示範 / Sample structure')
  expect(host.textContent).toContain('B · 示範 / Second sample')
  expect(host.textContent).toContain('C · 示範 / Third sample')
  expect(JSON.parse(requests[0]).points).toHaveLength(3)
  await click('C')
  expect(network).toHaveBeenCalledTimes(2)
 }finally{await act(async()=>root.unmount())}
})

it('only includes explicitly licensed local document imports and never treats a remote document as local',()=>{
 const page={...s,sourceType:'gdrive_pdf_page' as const}
 expect(eligible(page,null,'')).toBe(false)
 expect(eligible(page,null,'open_licensed')).toBe(true)
 expect(eligible({...page,driveFileId:'drive'},null,'open_licensed')).toBe(false)
 expect(eligible({...page,sourceMaterialId:'private'},null,'personal_authored')).toBe(false)
 expect(eligible({...page,imageAssetRole:'answer_sheet'},null,'personal_authored')).toBe(false)
})
