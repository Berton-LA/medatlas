// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach,expect,it,vi} from 'vitest'
import {inspectGallery} from '../components/GalleryAudit'
import {db} from '../db/medatlasDb'
import {LabOspeSimulator} from '../components/LabOspeSimulator'
import {SlidePractice} from '../components/SlidePractice'
import {StudyPlan} from '../components/StudyPlan'
import {eligiblePoints} from '../engines/labReview'
import {parsePlan,planKey,studyTasks,forGroup,shift,labFor} from '../engines/studyPlan'
import type {LabCourseConfig,LabSlideSpecimen,LabExtendedSpotterPoint} from '../types/labModels'

const s={id:'image',courseId:'histology',sha256:'v',annotations:[],imageBlob:new Blob(['fixture']),
  sourceMaterialTitle:'hidden filename',verificationStatus:'mask_confirmed_exam_ready',answerMaskConfirmed:true,
  spotterSafety:{safe:true,sha:'v',masks:'[]'}} as unknown as LabSlideSpecimen
const pt={id:'one',courseId:s.courseId,specimenId:s.id,imageVersionHash:'v',points:[{id:'tip',u:.4,v:.5}],
  verificationStatus:'verified',nameZh:'秘密標字',nameEn:'',aliases:[],acceptedRegions:[],origin:'past_exam'} as unknown as LabExtendedSpotterPoint
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear()})
import * as pixels from '../engines/examPixels'
import {detachedDecoder} from './decodeFixture'
afterEach(()=>vi.restoreAllMocks())
function mount(){
  detachedDecoder()
  vi.spyOn(pixels,'seal').mockResolvedValue(new Blob(['masked pixels']))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:test'} static revokeObjectURL(){}})
  const host=document.createElement('div')
  const root=createRoot(host)
  return {host,root}
}
it('uses one validated point with no originals and conceals the answer',async()=>{
  const {host,root}=mount()
  try{
    await act(async()=>root.render(<LabOspeSimulator courseConfig={{id:'histology',examScopes:[]} as unknown as LabCourseConfig}
      specimens={[s]} questions={[]} extendedPoints={[pt]} priorAttempts={[]} onRecordAttempt={vi.fn()}/>))
    const start=host.querySelector<HTMLButtonElement>('#btn-start-ospe-run')!
    expect(start.disabled).toBe(false)
    expect(start.textContent).toContain('已核對針點')
    await act(async()=>start.click())
    expect(host.querySelector('img')).toBeTruthy()
    expect(host.textContent).not.toContain('秘密標字')
    expect(host.textContent).not.toContain('hidden filename')
  }finally{await act(async()=>root.unmount())}
})
it('counts only stations that can open, without submitting answers or leaking private labels',async()=>{
  const seal=vi.spyOn(pixels,'seal').mockResolvedValue(new Blob(['checked']))
  // jsdom loses Blob.size on IndexedDB cloning. Keep the original image object in this unit test.
  vi.spyOn(db.labSpecimens,'toArray').mockResolvedValue([s])
  await db.labExtendedSpotterPoints.bulkPut([pt,{...pt,id:'stale',imageVersionHash:'old'},{...pt,id:'new',verificationStatus:'pending'}])
  const read=()=>inspectGallery({materials:[],versions:[]},new AbortController().signal,()=>{})
  try{
   const result=await read()
   expect(result.rows.find(r=>r.name==='組織學')).toMatchObject({images:1,blobs:1,pins:1,marks:3,original:0,reverse:0})
   expect(result.details).toHaveLength(3)
   expect(result.details.filter(x=>x.ready)).toHaveLength(1)
   expect(result.details.some(x=>x.issues.includes('圖版不符'))).toBe(true)
   expect(result.details.some(x=>x.issues.includes('答案待核'))).toBe(true)
   expect(JSON.stringify(result)).not.toMatch(/秘密標字|hidden filename|imageVersionHash/)
   seal.mockRejectedValue(new Error('mask blocks tip'))
   const blocked=await read()
   expect(blocked.rows.find(r=>r.name==='組織學')).toMatchObject({pins:0,failed:1})
   expect(await db.labPracticeAttempts.count()).toBe(0)
   expect(await db.labExtendedSpotterPoints.count()).toBe(3)
  }finally{
   await db.labExtendedSpotterPoints.bulkDelete(['one','stale','new'])
   vi.restoreAllMocks()
  }
})
it('never promotes unreviewed images, stale tips or missing masks',()=>{
  expect(eligiblePoints(s,[pt])).toHaveLength(1)
  expect(eligiblePoints({...s,hasEmbeddedAnswerText:true},[pt])).toEqual([])
  expect(eligiblePoints(s,[{...pt,imageVersionHash:'old'}])).toEqual([])
  expect(eligiblePoints(s,[{...pt,verificationStatus:'pending'}])).toEqual([])
  expect(eligiblePoints({...s,isReferenceOnly:true},[pt])).toEqual([])
})
it('opens a gallery round immediately, excluding answer sheets',async()=>{
  const {host,root}=mount()
  try{
    await act(async()=>root.render(<SlidePractice fromGallery mode="free" questions={[]} exit={vi.fn()}
      specimens={[{...s,verificationStatus:'unverified_gallery_only'},{...s,id:'key',imageAssetRole:'answer_sheet'}]}/>))
    expect(host.textContent).toContain('圖片 1 / 1')
    expect(host.querySelector('img')).toBeTruthy()
    expect(host.textContent).not.toContain('hidden filename')
  }finally{await act(async()=>root.unmount())}
})
it('keeps a sealed image across consecutive stations and replaces its URL between rounds',async()=>{
  const {host,root}=mount()
  let seq=0
  const revoked=new Set<string>()
  vi.spyOn(URL,'createObjectURL').mockImplementation(()=>'blob:station-'+(++seq))
  vi.spyOn(URL,'revokeObjectURL').mockImplementation(u=>{revoked.add(u)})
  const select=(name:string)=>act(async()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.includes(name))!.click())
  const region=(u:number)=>[{id:String(u),kind:'box' as const,box:{u:u-.04,v:.46,w:.08,h:.08},confirmedByUser:true}]
  const other={...pt,acceptedRegions:region(.75),id:'second',nameZh:'second target',points:[{...pt.points[0],u:.75}]}
  try{
    await act(async()=>root.render(<LabOspeSimulator courseConfig={{id:'histology',examScopes:[]} as unknown as LabCourseConfig}
      specimens={[s]} questions={[]} extendedPoints={[{...pt,acceptedRegions:region(.4)},other]} priorAttempts={[]} onRecordAttempt={vi.fn()}/>))
    await act(async()=>Array.from(host.querySelectorAll('label')).find(b=>b.textContent?.includes('正式模擬考'))!.querySelector('input')!.click())
    for(let i=0;i<2;i++){
      await select('反向定位 ·')
      await act(async()=>host.querySelector<HTMLButtonElement>('#btn-start-ospe-run')!.click())
      const url=host.querySelector<HTMLImageElement>('img[alt*="第 1 站"]')!.src
      expect(revoked.has(url)).toBe(false)
      await select('送出並進入下一站')
      expect(host.querySelector<HTMLImageElement>('img[alt*="第 2 站"]')?.src).toBe(url)
      expect(revoked.has(url)).toBe(false)
      await select('交卷並統一公布答案')
      expect(revoked.has(url)).toBe(true)
      await select('重新設定跑台')
    }
  }finally{await act(async()=>root.unmount())}
})
const day='2030-02-01'
const e={date:day,start:'10:00',end:'11:00',title:'組織學實驗',group:'A',source:'test',kind:'lab',note:'',block:'intro'}
const raw=JSON.stringify({version:1,name:'test',entries:[e,{...e,group:'B'},{...e,title:'exam',group:'',kind:'exam'}]})
it('separates groups while preserving common exams and crosses month boundaries',()=>{
  const {entries}=parsePlan(raw)
  expect(forGroup(entries,{})).toHaveLength(3)
  const a=forGroup(entries,{'微免':'A'})
  expect(a).toHaveLength(2)
  expect(labFor(a[0])).toBe('histology')
  expect(studyTasks(a,shift(day,-14))).toHaveLength(1)
  expect(studyTasks(a,shift(day,3))).toHaveLength(1)
  expect(studyTasks(a,shift(day,-1))).toHaveLength(2)
  expect(()=>parsePlan(raw.replace(day,'2030-02-30'))).toThrow()
  expect(()=>parsePlan(raw.replace('11:00','09:00'))).toThrow()
})
it('renders the stored timetable, switches to tasks and remembers completed items',async()=>{
  localStorage.setItem(planKey,raw)
  const {host,root}=mount()
  try{
    await act(async()=>root.render(<StudyPlan minutes={25}/>))
    expect(host.textContent).toContain(e.title)
    await act(async()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.includes('看當日任務'))!.click())
    await act(async()=>host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
    expect(JSON.parse(localStorage.getItem(planKey+'.progress')!).done).toHaveLength(1)
  }finally{await act(async()=>root.unmount())}
})
it('uses legacy confirmations only in a separate self-test, never writes to SRS',async()=>{
  const {host,root}=mount()
  const write=vi.fn()
  const old={...s,spotterSafety:undefined}
  try{
    const render=(spec:LabSlideSpecimen)=>act(async()=>root.render(
      <LabOspeSimulator courseConfig={{id:'histology',examScopes:[]} as unknown as LabCourseConfig}
       specimens={[spec]} questions={[]} extendedPoints={[pt]} priorAttempts={[]} onRecordAttempt={write}/>))
    await render({...old,spotterSafety:{sha:'v',safe:false,masks:''}})
    expect(host.querySelector('#btn-legacy-round')).toBeNull()
    await render(old)
    expect(host.querySelector<HTMLButtonElement>('#btn-start-ospe-run')!.disabled).toBe(true)
    await act(async()=>host.querySelector<HTMLButtonElement>('#btn-legacy-round')!.click())
    expect(host.querySelector('img')).toBeTruthy()
    expect(host.textContent).not.toContain('秘密標字')
    await act(async()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.includes('交卷並'))!.click())
    expect(host.textContent).toContain('本輪自測')
    expect(write).not.toHaveBeenCalled()
  }finally{await act(async()=>root.unmount())}
})
