import {it,expect,vi} from 'vitest'
import {emptyLecture,normalize,parseText,sourceLink} from '../engines/media15'
import {searchCues,stableCode,fromCode,sourceKey} from '../engines/lectureNavigation'
import {anchorState,inUnit,type Anchor} from '../engines/unitEvidence'
import {onPhone} from '../engines/platform'

it('keeps the 61st hit, corrected evidence and exact offset across languages',()=>{
 const v=emptyLecture('sample','unit')
 const first=parseText('1\n01:20:03,250 --> 01:20:05,125\noriginal\n')[0]
 v.segments=Array.from({length:61},(_,i)=>({...first,id:'s'+i,textOriginal:i<60?'MHC':'original',textEdited:i===60?'prefix '.repeat(80)+'MHC':''}))
 const hits=searchCues(v,'主要組織相容性複合體')
 expect(hits).toHaveLength(61)
 expect(hits[60].s.startSec).toBe(4803.25)
 expect(hits[60].version).toBe('校正版')
 expect(hits[60].snippet).toContain('MHC')
 expect(searchCues(v,'original')[0].version).toBe('原稿')
 expect(searchCues(v,'ＭＨＣ')).toHaveLength(61)
})
it('remembers only validated identifiers scoped to a local account',async()=>{
 const base='https://eclass.ndmutsgh.edu.tw/'
 const safe=base+'course/55/media/108'
 expect(sourceLink(safe+'?token=demo#secret')).toBe(safe)
 expect(fromCode(stableCode(safe))).toBe(safe)
 for(const code of ['login/4','course/1?token=x','course/12#abc','course/abc','../media/1','course/1/token/2','course/1/extra'])expect(fromCode(code)).toBe('')
 expect(stableCode('https://example.invalid/video/1')).toBe('')
 const v=emptyLecture('sample','unit')
 expect(await sourceKey(v,'A')).not.toBe(await sourceKey(v,'B'))
})
it('keeps slide numbers distinct from pdf pages',()=>{
 const v=emptyLecture('sample','unit')
 v.lecture.pageKind='pptx'
 v.lecture.pages=3
 expect(normalize(v).lecture.pageKind).toBe('pptx')
})
it('requires a fresh human check after edits and moved pages',()=>{
 const a:Anchor={kind:'page',concept:'MHC',proof:'v1',version:'first',checked:true,id:'book',at:12}
 expect(anchorState(a,[])).toBe('候選')
 expect(anchorState(a,[a])).toBe('已核對')
 expect(anchorState({...a,proof:'v2'},[a])).toContain('重核')
 expect(anchorState({...a,version:'second',at:21},[a])).toContain('重核')
 expect(anchorState(a,[a,{...a,checked:false}])).toBe('已撤回')
 expect(inUnit('INF')).toBe(true)
 expect(inUnit('MICRO')).toBe(false)
})
it('does not send mobile clients to a Windows loopback',()=>{
 try{
  for(const env of [{userAgent:'iPhone'},{userAgent:'Android'},{platform:'MacIntel',maxTouchPoints:5}]){
   vi.stubGlobal('navigator',env)
   expect(onPhone()).toBe(true)
  }
  vi.stubGlobal('navigator',{platform:'Win32',userAgent:'Chrome'})
  expect(onPhone()).toBe(false)
 }finally{vi.unstubAllGlobals()}
})
