import 'fake-indexeddb/auto'
import {it,describe,expect,vi,afterEach} from 'vitest'
import {webcrypto} from 'node:crypto'
import type {LabSlideSpecimen as Spec,LabExtendedSpotterPoint as Point,LabCourseId} from '../types/labModels'
import type {Question,ScoringRule} from '../types/models'
import {ospeCourses} from '../engines/ospeCourses'
import {eligiblePoints,alternatives,namesOf,keyFor,reviewPlan,safeForNewTarget} from '../engines/labReview'
import {evaluateReverseLocateClick,clientPointToNormalizedImageCoords} from '../engines/spotterExtensionEngine'
import {gradeOspeTextAnswer,importRealImageSpecimen} from '../engines/labAtlasEngine'
import {MedAtlasDatabase} from '../db/medatlasDb'
import {validRegion} from '../engines/ospeScope'
import {canPractice,references} from '../engines/slidePractice'
import {pinIssue,isStructure} from '../engines/slideMarks'
import {compareViews,viewAt,relocated} from '../components/spotterCheck'
import {conceptOnly,questionLesson,lessonKey,validLessonText,explain,lessons,shareRequest} from '../engines/lesson'
import {syncLesson} from '../engines/lessonSync'
import * as session from '../engines/driveAction'
import {googleAuthManager} from '../engines/googleAuthManager'
import {streamOllamaChat} from '../engines/aiTutorEngine'
import {allowCloudInference} from '../engines/aiPolicy'

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
const spec=(courseId:LabCourseId)=>({id:'one',sha256:'sha',courseId,imageBlob:new Blob(['abc']),annotations:[],unitName:'unit',
 originImageGroupId:'origin',answerMaskConfirmed:true,verificationStatus:'mask_confirmed_exam_ready',spotterSafety:{sha:'sha',masks:'[]',safe:true}} as unknown as Spec)
const pt=(s:Spec,nameEn:string,u:number)=>({id:nameEn+u,courseId:s.courseId,specimenId:s.id,structureId:nameEn,nameEn,nameZh:'',aliases:[],
 unitName:'unit',origin:'ai_suggested',identificationClues:'',differentialPoints:'',sourceRef:'',createdAt:'1',updatedAt:'1',imageVersionHash:s.sha256,verificationStatus:'verified',points:[{u,v:.4,id:'a'}],acceptedRegions:[
 {id:'box',kind:'box',confirmedByUser:true,box:{u:u-.02,v:.3,w:.04,h:.2}}]} as Point)
const courses=Object.keys(ospeCourses) as LabCourseId[]
describe.each(courses)('%s',course=>{
 const s=spec(course),x=pt(s,'left branch',.3),y=pt(s,'right branch',.8),z=pt(s,'left branch',.6)
 it('separates names, versions and positions',()=>{
  expect(canPractice(s)).toBe(true)
  expect(alternatives(s,[x,y,z],namesOf(x))).toEqual([y])
  expect(alternatives(s,[x,z])).toEqual([])
  expect(alternatives(s,[x])).toEqual([])
  expect(alternatives(s,[x,{...y,aliases:[x.nameEn]}])).toEqual([])
  expect(eligiblePoints(s,[{...x,imageVersionHash:'old'},{...y,verificationStatus:'revoked'},{...z,verificationStatus:'pending'}])).toEqual([])
  expect(eligiblePoints({...s,isReferenceOnly:true},[x])).toEqual([])
  expect(safeForNewTarget({...s,annotations:[{kind:'answer_mask',u:.2,v:.2,w:.2,h:.3,id:'a',color:'black'}]})).toBe(false)
  expect(gradeOspeTextAnswer('right branch',['left branch']).outcome).not.toBe('correct')
  expect(references(s,4,[{courseId:course,specimenId:'other',subQuestions:[]} as never])).toEqual([])
  expect(references(s,4,[{courseId:course,specimenId:s.id,imageVersionHash:'old',subQuestions:[{verifiedByUser:true,sourceQuestionNumber:4,acceptedAnswers:['bad']}]} as never])).toEqual([])
 })
 it('requires confirmed regions, rejecting a collinear polygon',()=>{
  expect(evaluateReverseLocateClick(.3,.4,x.acceptedRegions).outcome).toBe('correct')
  expect(evaluateReverseLocateClick(.8,.4,x.acceptedRegions).outcome).toBe('incorrect')
  expect(evaluateReverseLocateClick(.3,.4,[{...x.acceptedRegions[0],confirmedByUser:false}]).autoGradable).toBe(false)
  expect(validRegion({id:'p',kind:'polygon',confirmedByUser:true,polygon:[1,2,3].map(n=>({u:n/10,v:.2}))})).toBe(false)
 })
 it('abstains on blank pixels, boundary, blur, conflict and edited pins',()=>{
  const frame={width:80,height:50,data:new Uint8ClampedArray(80*50*4).fill(255)}
  expect(pinIssue(frame,.5,.5,[],course==='physiology')).toBeTruthy()
  expect(pinIssue(frame,0,.5)).toBeTruthy()
  const a={name:'alpha',zh:'甲',clue:'round and striped',differential:'test'}
  expect(compareViews(a,a,[]).status).toBe('待核對')
  expect(compareViews(a,a,['beta']).status).toBe('來源衝突')
  expect(compareViews(a,{...a,clue:'blurry image'},[]).status).toBe('資料不足')
  expect(isStructure('center')).toBe(false)
  const marker={...a,name:'Cyan circle'}
  expect(compareViews(marker,marker,[]).status).toBe('資料不足')
  const moved=relocated({...a,pin:[.3,.4]},.5,.6)
  expect(moved.name).toBe('')
  expect(moved.clue).toBeUndefined()
  expect(()=>reviewPlan({snapshot:s,points:[],picked:[],added:[{...moved,name:'alpha'}],masks:[],topic:'test',noText:true,inspected:true},s,[],[],'now')).toThrow()
 })
})
it('imports identical bytes independently across courses and dedupes within one',async()=>{
 vi.stubGlobal('crypto',webcrypto)
 const store=new MedAtlasDatabase('multi-'+Date.now())
 try{
  const add=(courseId:LabCourseId)=>importRealImageSpecimen({courseId,bytes:new Uint8Array([1,3,4]),sourceType:'local_upload',mimeType:'image/png',sourceMaterialTitle:'sample',database:store,unitName:'unit'})
  for(const c of courses)expect((await add(c)).status).toBe('created')
  expect((await add('histology')).status).toBe('duplicate_skipped')
  expect(new Set(courses.map(c=>keyFor(spec(c)))).size).toBe(6)
 }finally{await store.delete()}
})
it('re-centres actual crop coordinates even near edges',()=>{
 for(const u of [.01,.25,.75,.99]){
  const v=.4,b=viewAt(448,224,{u,v},true)
  expect((b.x+b.u*b.width)/448).toBeCloseTo(u)
  expect(b.u).toBeCloseTo(.5,2)
 }
})
const lesson=(type:ScoringRule['type']='single',acceptedOptionLabels=['B'],chosen=['B'])=>questionLesson({
 id:'q',stem:'何者為非？',options:['A','B','C'].map(label=>({label,text:'test'})),scoringRule:{type,acceptedOptionLabels}
} as Question,chosen,'測試')
it('reflects exact scoring and appeals without exposing the choice in the shared key',async()=>{
 vi.stubGlobal('crypto',webcrypto)
 expect(conceptOnly('內外層不對稱。選項B正確，而選項A不正確。')).toBe('內外層不對稱。')
 expect(lesson().principle).toContain('這個敘述錯')
 expect(lesson('any_of',['A','B'],['A']).selection).toContain('得分')
 expect(lesson('any_or_combo',['AC'],['C','A']).selection).toContain('得分')
 expect(lesson('any_or_combo',['AC'],['A']).selection).toContain('未得分')
 expect(lesson('all_credit',[],[]).answer).toContain('一律給分')
 const l=lesson(),key=(changes:Partial<typeof l>,account='a')=>lessonKey({...l,...changes},'qwen3-vl:2b',{pages:[]},account)
 expect(await key({selection:'C'})).toBe(await key({}))
 expect(new Set(await Promise.all([key({}),key({},'b'),key({pin:{u:.3,v:.4}}),key({answer:'C'}),key({prompt:'other'})])).size).toBe(5)
 expect(()=>validLessonText('未驗證的頁碼 p.222')).toThrow()
})
it('deduplicates work while letting one reader cancel independently',async()=>{
 const a=new AbortController(),b=new AbortController()
 const run=vi.fn(async(signal:AbortSignal)=>{await new Promise(r=>setTimeout(r,10));signal.throwIfAborted();return {key:'a',text:'x',observation:''}})
 const first=shareRequest('a',a.signal,()=>{},run),second=shareRequest('a',b.signal,()=>{},run)
 a.abort()
 await expect(first).rejects.toThrow()
 expect((await second).text).toBe('x')
 expect(run).toHaveBeenCalledTimes(1)
})
it('rejects truncation, closed streams without terminal records, quota and remote models',async()=>{
 vi.stubGlobal('crypto',webcrypto)
 const model='qwen3-vl:2b'
 for(const done_reason of ['length',undefined]){
  await expect(streamOllamaChat({model,baseUrl:'http://127.0.0.1:11435',messages:[],spotterPrompt:'test',preservePartialOnInterrupt:false,
   fetchImpl:async()=>Response.json({model,response:'incomplete',done:true,done_reason})})).rejects.toThrow()
 }
 for(const res of [new Response(null,{status:429}),Response.json({remote_host:'remote',capabilities:['vision']})]){
  const f=vi.fn(async()=>res)
  vi.stubGlobal('fetch',f)
  await expect(explain(lesson(),model,{pages:[]},new AbortController().signal,()=>{})).rejects.toThrow()
  expect(f).toHaveBeenCalledTimes(1)
  expect(String(f.mock.calls[0])).toContain('127.0.0.1')
 }
 expect(allowCloudInference).toBe(false)
})
it('syncs only an approved generic lesson to the same mocked appData account and reads it offline',async()=>{
 vi.stubGlobal('crypto',webcrypto)
 const model='qwen3-vl:2b',reading={pages:[],shareable:true},l={...lesson(),selection:'PRIVATE',pin:{u:.3,v:.4}}
 const account=vi.spyOn(session,'getExpectedMaterialAccountKey').mockReturnValue('acct_one')
 vi.spyOn(googleAuthManager,'getValidToken').mockReturnValue('token')
 const key=await lessonKey(l,model,reading),row={key,text:'教材解析',observation:''}
 let saved=''
 const f=vi.fn(async(url:string,init:RequestInit)=>{
  if(url.includes('/about?'))return Response.json({user:{permissionId:'one'}})
  if(url.includes('uploadType=')){
   const form=init.body as FormData
   expect(await (form.get('metadata') as Blob).text()).toContain('appDataFolder')
   saved=await (form.get('file') as Blob).text()
   return Response.json({id:'x'})
  }
  if(url.includes('alt=media'))return new Response(saved)
  return Response.json({files:saved?[{id:'x',size:saved.length}]:[]})
 })
 vi.stubGlobal('fetch',f)
 const sig=new AbortController().signal
 await syncLesson(l,model,reading,sig,row)
 expect(saved).not.toContain('PRIVATE')
 await lessons.delete(key)
 expect(await syncLesson(l,model,reading,sig)).toEqual(row)
 account.mockReturnValue('acct_two')
 await expect(syncLesson(l,model,reading,sig)).rejects.toThrow()
 account.mockReturnValue('acct_one')
 f.mockClear()
 expect(await explain(l,model,reading,sig,()=>{})).toEqual(row)
 expect(f).not.toHaveBeenCalled()
 await lessons.delete(key)
})

it('inverts rotated, cropped, scrolled and zoomed positions',()=>{
 expect(clientPointToNormalizedImageCoords({naturalWidth:800,naturalHeight:400,crop:{u:.1,v:.2,w:.5,h:.5},
  imgRect:{left:-100,top:-60,width:400,height:800},rotation:90,clientX:0,clientY:340})).toEqual({u:.35,v:.575})
})
