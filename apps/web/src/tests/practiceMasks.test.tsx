// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach,expect,it,vi} from 'vitest'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {SlidePractice} from '../components/SlidePractice'
import {printedMasks} from '../engines/practiceMasks'
import * as vision from '../engines/slideMarks'

const sample={id:'sample',courseId:'histology',unitName:'unit',imageBlob:new Blob(['fixture']),
 annotations:[],sha256:'fixture',sourceMaterialTitle:'hidden source'} as unknown as Spec
const makeFrame=()=>{
 const width=600,height=360,data=new Uint8ClampedArray(width*height*4)
 for(let i=0;i<data.length;i+=4)data.set([206,115+(i%19),145,255],i)
 function paint(x:number,y:number,w:number,h:number,rgb:number[]){
  for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++)data.set(rgb,4*(j*width+i))
 }
 function letters(x:number,y:number,n:number,rgb:number[]){
  for(let i=0;i<n;i++){
   const l=x+i*23
   paint(l,y,4,25,rgb);paint(l+13,y,4,25,rgb);paint(l,y+11,17,4,rgb)
  }
 }
 return {width,height,data,paint,letters}
}
function covered(boxes:ReturnType<typeof printedMasks>,x:number,y:number){
 return boxes.some(m=>m.u<=x/600&&(m.u+m.w)>=x/600&&m.v<=y/360&&(m.v+m.h)>=y/360)
}
it('covers light, dark and saturated text rows, including short abbreviations',()=>{
 const f=makeFrame()
 f.letters(45,20,9,[30,30,30]);f.letters(110,85,4,[250,249,251])
 f.letters(60,215,2,[0,0,0]);f.letters(48,270,5,[253,233,10])
 const masks=printedMasks(f)
 for(const [x,y] of [[45,20],[245,43],[111,85],[195,109],[60,215],[99,239],[48,270],[156,294]])expect(covered(masks,x,y)).toBe(true)
 for(const [x,y] of [[130,60],[261,224],[420,31],[55,150]])expect(covered(masks,x,y)).toBe(false)
})
it('preserves isolated arrow marks and leaves clean fields alone',()=>{
 const f=makeFrame()
 expect(printedMasks(f)).toHaveLength(0)
 f.paint(190,30,20,50,[255,255,255])
 for(let j=0;j<33;j++)f.paint(177+Math.floor(j*.7),80+j,46-2*Math.floor(j*.7),1,[255,255,255])
 const arrows=vision.findArrows(f,false)
 expect(arrows).toHaveLength(1)
 f.letters(33,30,4,[255,255,255])
 const masks=printedMasks(f,arrows)
 expect(covered(masks,44,40)).toBe(true)
 expect(covered(masks,200,82)).toBe(false)
 expect(covered(masks,200,115)).toBe(false)
})

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals()})
async function mount(s=sample){
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 vi.stubGlobal('URL',class extends URL{
  static createObjectURL(){return 'blob:local'}
  static revokeObjectURL(){}
 })
 const host=document.createElement('div')
 const root=createRoot(host)
 const img=()=>host.querySelector('img')!
 const hidden=()=>img().parentElement!.parentElement!.style.display==='none'
 const masks=()=>host.querySelectorAll('[data-practice-mask]')
 const load=()=>act(async()=>{img().dispatchEvent(new Event('load'))})
 const click=(text:string)=>act(async()=>{
  const b=Array.from(host.querySelectorAll('button')).find(el=>el.textContent?.startsWith(text))
  expect(b).toBeDefined()
  b!.click()
 })
 await act(async()=>root.render(<SlidePractice specimens={[s,{...s,id:'next'}]} mode="free" exit={()=>{}} questions={[]}/>))
 await click('開始練習')
 return {host,hidden,masks,click,load,close:()=>act(async()=>root.unmount())}
}
it('keeps image hidden until masked, zoom aligned and timed-out answers concealed until explicit reveal',async()=>{
 const f=makeFrame()
 f.letters(80,60,5,[255,255,255])
 vi.spyOn(vision,'slideFrame').mockReturnValue(f as unknown as ImageData)
 vi.useFakeTimers()
 const p=await mount()
 try{
  expect(p.hidden()).toBe(true)
  await p.load()
  expect(p.hidden()).toBe(false)
  expect(p.masks()).toHaveLength(1)
  const mask=p.masks()[0] as HTMLElement
  expect(mask.style.width).toMatch(/%$/)
  await p.click('放大兩倍')
  expect(mask.parentElement?.style.width).toBe('200%')
  for(let i=0;i<30;i++)await act(async()=>{vi.advanceTimersByTime(1000)})
  expect(p.host.textContent).toContain('時間到')
  expect(p.masks()).toHaveLength(1)
  expect(p.host.textContent).not.toContain('hidden source')
  await p.click('查看對照')
  expect(p.host.textContent).toContain('hidden source')
  expect(p.masks()).toHaveLength(0)
  await p.click('下一張')
  expect(p.hidden()).toBe(true)
  await p.load()
  expect(p.masks()).toHaveLength(1)
 }finally{await p.close()}
})
it('retains manual covers and protects the remaining arrows until the final comparison',async()=>{
 vi.spyOn(vision,'slideFrame').mockReturnValue(makeFrame() as unknown as ImageData)
 vi.spyOn(vision,'findArrows').mockReturnValue([.5,.8].map(u=>({u,v:.5,x:u,y:.4,w:.04,h:.09})))
 const p=await mount({...sample,annotations:[{id:'manual',kind:'answer_mask',color:'black',u:.1,v:.1,w:.2,h:.05}]})
 try{
  await p.load();await p.click('查看對照')
  expect(p.masks()).toHaveLength(1)
  await p.click('下一個箭頭')
  expect(p.masks()).toHaveLength(1)
  await p.click('查看對照')
  expect(p.masks()).toHaveLength(0)
 }finally{await p.close()}
})
it.each([true,false])('never falls back to a raw labeled image if detection fails or finds nothing, failure=%s',async(failure)=>{
 vi.spyOn(vision,'slideFrame').mockImplementation(()=>{
  if(failure)throw Error('unavailable')
  return makeFrame() as unknown as ImageData
 })
 const p=await mount({...sample,hasEmbeddedAnswerText:true})
 try{
  await p.load()
  expect(p.hidden()).toBe(true)
  expect(p.host.textContent).toContain('已隱藏本圖')
  await p.click('查看對照')
  expect(p.hidden()).toBe(false)
 }finally{await p.close()}
})
