// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach,expect,it,vi} from 'vitest'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {slenderPointers,withPointers} from '../engines/practicePointers'
import {targetsFor,letter} from '../engines/practiceTargets'
import {detachedDecoder,decodedFixture} from './decodeFixture'
import {SlidePractice} from '../components/SlidePractice'
import {inspectFrame,scanPractice,summary,type Row} from '../engines/practiceAudit'
import {analyzePractice,printedMasks} from '../engines/practiceMasks'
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
it('masks single initials inside outlined boxes without covering an isolated unboxed mark',()=>{
 const f=makeFrame(),ink=[15,38,85]
 for(const x of [40,200]){
  f.letters(x+13,100,1,[42,42,42])
  f.paint(x,88,44,2,ink);f.paint(x,136,44,2,ink)
  f.paint(x,88,2,50,ink);f.paint(x+42,88,2,50,ink)
 }
 f.letters(400,180,1,[42,42,42])
 const r=analyzePractice(sample,f,[])
 expect(covered(r.masks,54,101)).toBe(true)
 expect(covered(r.masks,227,123)).toBe(true)
 expect(covered(r.masks,401,181)).toBe(false)
})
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
 detachedDecoder()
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
 const load=()=>act(async()=>{decodedFixture(img())})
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
  expect(p.host.textContent).toContain('針指構造或組織為何？')
  expect(p.host.querySelector('[aria-label="本題針點"] svg')).toBeTruthy()
  expect(p.host.textContent).toContain('組織辨識 · 待核對')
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
  expect(p.masks()).toHaveLength(1)
  await p.click('顯示原圖標字')
  expect(p.masks()).toHaveLength(0)
  await p.click('重新遮字')
  expect(p.masks()).toHaveLength(1)
  await p.click('下一張')
  expect(p.hidden()).toBe(true)
  await p.load()
  expect(p.masks()).toHaveLength(1)
 }finally{await p.close()}
})
it('reveals A B C together after three separate responses and preserves manual masks',async()=>{
 vi.spyOn(vision,'slideFrame').mockReturnValue(makeFrame() as unknown as ImageData)
 vi.spyOn(vision,'findArrows').mockReturnValue([.35,.53,.8].map((u,j)=>({u,number:41+j,v:.5,x:u,y:.4,w:.04,h:.09})))
 const p=await mount({...sample,annotations:[{id:'manual',kind:'answer_mask',color:'black',u:.1,v:.1,w:.2,h:.05}]})
 try{
  await p.load()
  expect(p.host.textContent).toContain('A、B、C 分別指的是什麼構造或組織？')
  expect(p.host.querySelectorAll('button[aria-label^="針點 "]')).toHaveLength(3)
  expect(p.host.querySelectorAll('input[aria-label$=" 作答"]')).toHaveLength(3)
  expect(Array.from(p.host.querySelectorAll('label input'),e=>(e as HTMLInputElement).value)).toEqual(['41','42','43'])
  expect(p.masks()).toHaveLength(1)
  for(const tag of ['A','B','C']){
   const el=p.host.querySelector('input[aria-label="'+tag+' 作答"]') as HTMLInputElement
   await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,'test '+tag)
    el.dispatchEvent(new Event('input',{bubbles:true}))
   })
  }
  await p.click('B')
  expect(Array.from(p.host.querySelectorAll('input[aria-label$=" 作答"]'),e=>(e as HTMLInputElement).value)).toEqual(['test A','test B','test C'])
  expect(p.host.querySelector('[aria-label="針點 B"]')?.getAttribute('aria-pressed')).toBe('true')
  expect(p.host.textContent).not.toContain('hidden source')
  expect(p.masks()).toHaveLength(1)
  await p.click('查看對照')
  expect(p.host.textContent).toContain('A · 第 41 題')
  expect(p.host.textContent).toContain('C · 第 43 題')
  expect(p.host.querySelectorAll('input[aria-label$=" 作答"]:disabled')).toHaveLength(3)
  expect(p.masks()).toHaveLength(1)
  await p.click('顯示原圖標字')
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
  expect(p.hidden()).toBe(true)
  await p.click('顯示原圖標字')
  expect(p.hidden()).toBe(false)
 }finally{await p.close()}
})

it('detects navy headers, skips outlines, and keeps slides with a picture',async()=>{
 const f=makeFrame()
 f.paint(0,0,600,360,[255,255,255])
 f.letters(20,15,12,[5,32,93])
 f.letters(200,165,8,[15,15,15])
 const result=analyzePractice(sample,f,[])
 expect(result.issue).toBe('textPage')
 expect(covered(result.masks,20,15)).toBe(true)
 vi.spyOn(vision,'slideFrame').mockReturnValue(f as unknown as ImageData)
 vi.spyOn(vision,'findArrows').mockReturnValue([])
 const p=await mount()
 try{
  await p.load()
  expect(p.host.textContent).toContain('已自動略過 1 張')
  expect(p.hidden()).toBe(true)
  await p.load()
  expect(p.host.textContent).toContain('已走完 0 張圖片')
 }finally{await p.close()}
 f.paint(65,195,440,150,[182,129,145])
 expect(analyzePractice(sample,f,[]).issue).toBe('ok')
})
it('measures union area, protects pins and holds excessive and suspect masks',()=>{
 const f=makeFrame()
 const m={kind:'answer_mask' as const,id:'a',u:.25,v:.25,w:.5,h:.5,color:'black'}
 const s={...sample,annotations:[m,{...m,id:'b'}]}
 expect(analyzePractice(s,f,[]).coverage).toBe(25)
 expect(analyzePractice(s,f,[],[.45,.27]).issue).toBe('overlap')
 expect(analyzePractice(s,f,[{x:.29,y:.15,w:.05,h:.2,u:.31,v:.32}]).issue).toBe('overlap')
 expect(analyzePractice({...s,annotations:[{...m,u:0,w:1}]},f,[]).issue).toBe('excess')
 expect(analyzePractice({...s,annotations:[{...m,v:.8}]},f,[]).issue).toBe('error')
 expect(analyzePractice({...sample,hasEmbeddedAnswerText:true},f,[]).issue).toBe('missing')
})
it('visits all 528 synthetic records once, counts a failure and omits identifying fields',async()=>{
 const pool=Array.from({length:528},(_,i)=>({...sample,id:'private-'+i}))
 const rows:Row[]=[],seen=new Set<string>()
 await scanPractice(pool,new AbortController().signal,r=>rows.push(r),async s=>{
  seen.add(s.id)
  if(s===pool[42])throw Error(s.id)
  return {issue:'ok',coverage:0,extra:0,arrows:[],masks:[]}
 })
 expect(seen.size).toBe(528)
 expect(rows.map(r=>r.n)).toEqual(pool.map((_,i)=>i+1))
 const data=summary(pool.length,rows)
 expect(data.complete).toBe(true)
 expect(data.counts).toMatchObject({ok:527,error:1})
 expect(JSON.stringify(data)).not.toMatch(/private|fixture|hidden source|imageBlob/)
})
it('stops without publishing a stale result after cancelling',async()=>{
 const ctrl=new AbortController(),progress=vi.fn()
 await scanPractice([sample,sample],ctrl.signal,progress,async()=>{
  ctrl.abort()
  return {issue:'ok',coverage:0,extra:0,arrows:[],masks:[]}
 })
 expect(progress).not.toHaveBeenCalled()
 expect(summary(2,[]).complete).toBe(false)
})
it('runs the audit page against 528 synthetic browser records and releases every image',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 const free=vi.fn()
 vi.stubGlobal('URL',class extends URL{
  static createObjectURL(){return 'blob:local'}
  static revokeObjectURL=free
 })
 vi.stubGlobal('Image',class {
  src=''
  decode(){return Promise.resolve()}
  removeAttribute(){}
 })
 const f={width:60,height:36,data:new Uint8ClampedArray(60*36*4)}
 for(let i=0;i<f.data.length;i+=4)f.data.set([207,123,155,255],i)
 vi.spyOn(vision,'slideFrame').mockReturnValue(f as ImageData)
 const {db}=await import('../db/medatlasDb')
 const {PracticeAudit}=await import('../components/PracticeAudit')
 // jsdom Blobs lose their size on structured clone. Mock the blob and decoder, keep real filtering and pixel analysis.
 const pool=Array.from({length:528},(_,i)=>({...sample,id:'local-'+i,imageBlob:{size:4} as Blob}))
 await db.labSpecimens.bulkPut([...pool,{...pool[0],id:'key',imageAssetRole:'answer_sheet'}])
 const host=document.createElement('div')
 const root=createRoot(host)
 try{
  await act(async()=>root.render(<PracticeAudit/>))
  for(let n=0;n<100&&!host.textContent?.includes('檢查結束');n++){
   await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20))})
  }
  expect(host.textContent).toContain('檢查結束 · 528 / 528 張')
  expect(host.textContent).toContain('未發現明顯異常 · 528')
  expect(free).toHaveBeenCalledTimes(528)
  expect(await db.labSpecimens.count()).toBe(529)
 }finally{
  await act(async()=>root.unmount())
  await db.labSpecimens.clear()
 }
})

it('uses verified locations on the same image only, without assigning labels to guessed tissue areas',()=>{
 const f=makeFrame()
 const point={specimenId:sample.id,courseId:sample.courseId,verificationStatus:'verified',imageVersionHash:sample.sha256,
  points:[{u:.3,v:.4},{u:.8,v:.7}],nameZh:'target'}
 const list=targetsFor(sample,[],[point,{...point,imageVersionHash:'old',points:[{u:.4,v:.4}]}] as unknown as Parameters<typeof targetsFor>[2],f,[{u:.2,v:.3,w:.2,h:.2}],[])
 expect(list).toEqual([{u:.8,v:.7,kind:'verified',answer:'target'}])
 const field=targetsFor(sample,[],[],f,[{u:.35,v:.35,w:.3,h:.3}],[])[0]
 expect(field.kind).toBe('tissue')
 expect(field.answer).toBeUndefined()
 expect(Math.max(Math.abs(field.u-.5),Math.abs(field.v-.5))).toBeGreaterThan(.2)
 f.paint(0,0,600,360,[255,255,255])
 expect(targetsFor(sample,[],[],f,[],[])).toHaveLength(0)
 expect([0,1,25,26,27].map(letter)).toEqual(['A','B','Z','AA','AB'])
})

it('detects a thin coloured shaft with a flared head, ignores rules and deduplicates original tips',()=>{
 const f=makeFrame()
 f.paint(95,148,94,5,[239,8,19])
 for(let j=0;j<18;j++)f.paint(189+j,141+Math.floor(j/2),1,19-2*Math.floor(j/2),[239,8,19])
 f.paint(10,300,210,4,[0,0,0])
 f.letters(88,74,6,[0,0,239])
 const found=slenderPointers(f)
 expect(found).toHaveLength(1)
 expect(found[0].u*600).toBeCloseTo(206,0)
 expect(found[0].v*360).toBeCloseTo(150,0)
 const result=analyzePractice(sample,f,[])
 expect(withPointers(f,{...result,arrows:found}).arrows).toHaveLength(1)
 expect(withPointers(f,{...result,masks:[{u:.31,v:.4,w:.1,h:.1}]}).issue).toBe('overlap')
})

it('covers missed muted labels even when a conventional label was already found',()=>{
 const f=makeFrame()
 f.letters(60,50,5,[10,10,10])
 f.letters(60,150,5,[118,118,118])
 f.letters(60,220,5,[22,116,120])
 const a=analyzePractice(sample,f,[])
 expect(a.added).toBe(2)
 expect(a.issue).toBe('check')
 for(const y of [50,150,220])expect(covered(a.masks,61,y+1)).toBe(true)
})
it('recovers an arrow tip under padding without exposing ink or shrinking a manual box',()=>{
 const f=makeFrame()
 f.letters(100,100,5,[0,0,0])
 const p={u:92/600,v:110/360,x:.01,y:.24,w:.04,h:.05,number:1}
 expect(covered(printedMasks(f,[p]),92,110)).toBe(true)
 const a=analyzePractice(sample,f,[p])
 expect(a.trimmed).toBe(1)
 expect(covered(a.masks,92,110)).toBe(false)
 expect(covered(a.masks,100,100)).toBe(true)
 expect(analyzePractice(sample,f,[{...p,u:101/600}]).issue).toBe('overlap')
 const m={kind:'answer_mask' as const,id:'a',u:.1,v:.25,w:.1,h:.1,color:'black'}
 const b=analyzePractice({...sample,annotations:[m]},f,[p])
 expect(b.issue).toBe('overlap')
 expect(b.masks[0]).toEqual({u:m.u,v:m.v,w:m.w,h:m.h})
})
it('tightens crowded rows and still covers the endpoints of every detected word',()=>{
 const f=makeFrame()
 for(let y=25;y<315;y+=43)f.letters(40,y,21,[0,0,0])
 const a=analyzePractice(sample,f,[])
 expect(a.trimmed).toBe(7)
 expect(a.coverage).toBeLessThan(a.beforeCoverage!)
 for(let y=25;y<315;y+=43){
  expect(covered(a.masks,40,y)).toBe(true)
  expect(covered(a.masks,516,y+24)).toBe(true)
 }
})
it('reports decode failure without serializing private exception details or a duplicate sequence as complete',async()=>{
 vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:local'} static revokeObjectURL(){}})
 vi.stubGlobal('Image',class{src='';decode(){return Promise.reject(Error('hidden source'))} removeAttribute(){}})
 const rows:Row[]=[]
 await scanPractice([sample],new AbortController().signal,row=>rows.push(row))
 expect(rows[0].failure).toBe('decode')
 expect(JSON.stringify(rows)).not.toContain('hidden source')
 expect(summary(2,[rows[0],rows[0]]).complete).toBe(false)
})

it('splits between words only when the original pixels are clear, including strokes suppressed as pointers',()=>{
 const f=makeFrame()
 f.letters(100,100,2,[0,0,0]);f.letters(160,100,2,[0,0,0])
 const a={u:150/600,v:110/360,x:147/600,y:94/360,w:7/600,h:36/360,number:4}
 const result=analyzePractice(sample,f,[a])
 expect(result.split).toBe(1)
 expect(result.issue).toBe('check')
 expect(covered(result.masks,150,110)).toBe(false)
 for(const x of [100,139,160,199])expect(covered(result.masks,x,110)).toBe(true)
 f.paint(149,101,3,23,[0,0,0])
 const blocked=analyzePractice(sample,f,[a])
 expect(blocked.split).toBe(0)
 expect(blocked.issue).toBe('overlap')
 expect(covered(blocked.masks,150,110)).toBe(true)
})
it('ignores uneven secondary fragments and broad muted shapes while retaining aligned labels',()=>{
 const f=makeFrame()
 for(let i=0;i<4;i++){
  f.letters(50+23*i,50+8*(i%2),1,[112,112,112])
  const x=60+i*105
  f.paint(x,180,8,85,[112,112,112]);f.paint(x+56,180,8,85,[112,112,112]);f.paint(x,216,60,7,[112,112,112])
 }
 f.letters(200,114,5,[112,112,112])
 const result=analyzePractice(sample,f,[])
 expect(result.added).toBe(1)
 expect(covered(result.masks,52,54)).toBe(false)
 expect(covered(result.masks,62,202)).toBe(false)
 expect(covered(result.masks,201,115)).toBe(true)
})
it('uses a bounded preview after repeated dense frames, without clearing the slide for practice',()=>{
 const f=makeFrame()
 for(let x=0;x<590;x+=6)for(let y=0;y<350;y+=10){
  f.paint(x,y,2,7,[0,0,0]);f.paint(x+2,y,2,2,[0,0,0])
 }
 const frame=vi.spyOn(vision,'slideFrame').mockImplementation((_,max)=>
  ((max||1800)>=720?f:makeFrame()) as unknown as ImageData)
 vi.spyOn(vision,'findArrows').mockReturnValue([])
 const audited=inspectFrame(sample,new Image()).result
 expect(frame.mock.calls.map(c=>c[1])).toEqual([1800,1200,720,360])
 expect(audited.retry).toBe(true)
 expect(audited.issue).toBe('excess')
})
