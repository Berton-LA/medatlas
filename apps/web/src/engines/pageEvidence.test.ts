import {expect,it} from 'vitest'
import {history,links,linkKey,locate,official,pagesOf,proposal,state,type Edit,type Page} from './pageEvidence'
import type {Question,ExamPaper,Material,MaterialVersion,SyncEvent} from '../types/models'
import {parseMoexOfficialScoringRule as rule} from './moexExamEngine'
import {evaluateAnswer} from './scoringEngine'
const q={id:'x',stem:'HLA-DM 與 CD74、TAP1/2',examPaperId:'p',options:[],sourceCategory:'moex_official',reviewStatus:'approved'} as unknown as Question
const p={id:'p',category:'moex'} as ExamPaper
const pg={material:'a',version:'v',page:3,text:'MHC CD74、HLA DM、TAP-1、CLIP',sha:'x',kind:'共筆'} as Page
it('guards ambiguous abbreviations and uses only index-backed exact locations',()=>{
 expect(locate('type II','Ii')).toBeUndefined()
 expect(locate('paper clip','CLIP')).toBeUndefined()
 expect(locate('TAP12','TAP1')).toBeUndefined()
 expect(locate('MHC II 的 Ii','CD74')?.start).toBe(9)
 expect(locate(pg.text,'CLIP')).toBeTruthy()
 expect(locate(q.stem,'TAP2')).toBeTruthy()
 expect(locate('[foo]','[foo]')).toBeTruthy()
})
it('excludes sealed, orphan, test and nonofficial questions',()=>{
 expect(official(q,p)).toBe(true)
 expect(official(q)).toBe(false)
 expect(official(q,{...p,holdoutForMock:true})).toBe(false)
 expect(official({...q,sourceCategory:'moex_extension'},p)).toBe(false)
 expect(official({...q,isTestFixture:true},p)).toBe(false)
})
it('indexes only the active, readable copy and respects revocation',()=>{
 const m={id:'m',title:'共筆',currentVersionId:'v',accessPolicy:'downloadable',syncStatus:'parsed'} as Material
 const v={versionId:'v',materialId:'m',sha256:'a',localBlob:new Blob(['x']),pageCount:2,pageTextIndex:{1:{pageNum:1,text:'TAP1',source:'local_ocr'}}} as unknown as MaterialVersion
 expect(pagesOf(m,v)[0].ocr).toBe(true)
 expect(pagesOf({...m,currentVersionId:'v2'},v)).toEqual([])
 expect(pagesOf({...m,syncStatus:'auth_required'},v)).toEqual([])
 expect(pagesOf({...m,accessPolicy:'view_only'},v)).toEqual([])
 expect(pagesOf(m,{...v,localBlob:undefined})).toEqual([])
})
it('supports both directions, several concepts and several sources without copying text',async()=>{
 const result=[]
 for(const question of [q,{...q,id:'y'}])for(const concept of ['CD74','HLA-DM'])for(const page of [pg,{...pg,material:'b',kind:'教授簡報' as const}]){
  const row=await proposal(question,page,concept)
  expect(row).toBeTruthy()
  result.push(row!)
 }
 expect(new Set(result.map(linkKey)).size).toBe(8)
 expect(result.filter(x=>x.question==='y')).toHaveLength(4)
 expect(result.filter(x=>x.material==='b'&&x.concept==='HLA-DM')).toHaveLength(2)
 expect(await proposal(q,pg,'CLIP')).toBeUndefined()
 expect(JSON.stringify(result)).not.toContain(pg.text)
})
it('preserves concurrent offline edits until an explicit merge and never follows a moved page',async()=>{
 const base=(await proposal(q,pg,'CD74'))!
 const a={...base,id:'a',action:'confirm',parents:[],time:'1'} as Edit
 const b={...a,id:'b',action:'reject' as const}
 const event={eventId:'a',createdAt:'1',entityType:'coach',payload:{evidence:base}} as unknown as SyncEvent
 const ok={...event,payload:{evidence:a}}
 expect(links([ok,ok,event])).toHaveLength(1)
 expect(state([a],base)).toBe('已核對')
 expect(state([b,a],base)).toBe('衝突')
 expect(state([a],await proposal(q,{...pg,text:'a '+pg.text},'CD74'))).toBe('失效')
 expect(state([a],await proposal({...q,stem:'CD74'},pg,'CD74'))).toBe('失效')
 const resolved={...a,id:'c',parents:['b','a']}
 expect(history([b,resolved,a])).toEqual([resolved])
 expect(state([a,resolved,b,{...a,action:'revoke',id:'d',parents:['c']}],base)).toBe('已撤銷')
})
it('distinguishes conditional answer credit, acceptance of combinations and universal credit',()=>{
 const multi=rule('A','答Ｂ或Ｄ或BD者均給分').rule
 expect(multi.type).toBe('any_or_combo')
 expect(evaluateAnswer(multi,['D','B']).isCorrectForScore).toBe(true)
 expect(evaluateAnswer(multi,['A']).isCorrectForScore).toBe(false)
 const any=rule('A','除未作答者不給分外，其餘均給分').rule
 expect(evaluateAnswer(any,[]).isCorrectForScore).toBe(false)
 expect(evaluateAnswer(any,['C']).isCorrectForScore).toBe(true)
 expect(rule('A','一律給分').rule.type).toBe('all_credit')
})
