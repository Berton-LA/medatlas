import 'fake-indexeddb/auto'
import {it,expect,describe,beforeAll} from 'vitest'
import {webcrypto} from 'node:crypto'
import {checked,stations,grade,scoped,emptyFilter,markKind,closeImage,choose,validCandidate,type Spec,type Target,type Item,type Question} from '../engines/atlasTargets'
import {evidence,tiles,locate,texture,patch,fingerprint,queue,analysis,sha} from '../engines/atlasScan'
import {imageXY,validMark} from '../components/AtlasLens'
import {approve,mergePoints} from '../components/AtlasReview'
import {db,exportDatabaseToJson} from '../db/medatlasDb'
import {hasRealUserData,mergeLabRecords} from '../engines/googleDriveSync'
import {usableDraft} from '../engines/slidePractice'
import {checkImageLesson,explain,lessonKey,lessons} from '../engines/lesson'
import {keyFor} from '../engines/labReview'
beforeAll(()=>{if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto})})
const s={id:'1',courseId:'histology',sha256:'h',verificationStatus:'mask_confirmed_exam_ready',imageBlob:new Blob(['example']),annotations:[],originImageGroupId:'g',answerMaskConfirmed:true,spotterSafety:{safe:true,masks:'[]',sha:'h'},unitName:'u',examScopeId:'mid',updatedAt:'1'} as unknown as Spec
const p={id:'a',courseId:s.courseId,specimenId:s.id,unitName:'u',imageVersionHash:s.sha256,verificationStatus:'verified',nameEn:'North stripe',nameZh:'北線',aliases:['NS'],points:[{id:'a1',u:.2,v:.25}],acceptedRegions:[{confirmedByUser:true,id:'r',kind:'box',box:{u:.1,v:.1,w:.3,h:.3}}],atlas:{levels:['layer'],system:'one',children:['Dots']},identificationClues:'several bands',differentialPoints:'lines',updatedAt:'1'} as Target
const b={...p,id:'b',nameEn:'Dots',aliases:[],nameZh:'點狀',atlas:{levels:['cell'],parents:['North stripe'],confused:['North stripe']},points:[{id:'b',u:.7,v:.2}],acceptedRegions:[]} as Target
const a:Item={s,p,rank:2}
const two=checked(s,[p,b],[])
describe('independent evidence, grouping and scope',()=>{
 it('groups locations; not cloned concepts',()=>{
 const more={...p,id:'a2',points:[{id:'a3',u:.66,v:.42}],acceptedRegions:[{...p.acceptedRegions[0],box:{u:.6,v:.4,w:.1,h:.1}}]}
 const same=checked(s,[p,more],[])
 expect(same).toHaveLength(1);expect(stations(same,'swap')).toHaveLength(0)
 expect(grade(same[0],'reverse','',[{u:.66,v:.42}],[]).label).toBe('正確')
 expect(grade(same[0],'seek','',[{u:.21,v:.22}],[]).label).toBe('正確')
 expect(grade(same[0],'seek','',[{u:.8,v:.81}],[]).outcome).toBe('incorrect')
 expect(grade(same[0],'seek','',[{u:.1,v:.1},{u:.95,v:.95}],[]).review).toBeTruthy()
 })
 it.each(['ladder','swap','many','contrast','tissue','cell','seek','reverse'] as const)('creates %s from verified data',kind=>expect(stations(two,kind).length).toBeGreaterThan(0))
 it('rejects same group, digest and perceptually similar photos',()=>{
  const other={...s,id:'2',originImageGroupId:'new',sha256:'other',dhash64:'0000000000000001'}
  expect(closeImage(s,{...other,sha256:s.sha256})).toBeTruthy()
  expect(closeImage(s,{...other,originImageGroupId:'g'})).toBeTruthy()
  expect(closeImage({...s,dhash64:'0000000000000000'},other)).toBeTruthy()
  expect(stations([a,{...a,s:other}],'transfer')).toHaveLength(2)
  expect(stations([a,{...a,s:other}],'compare')).toHaveLength(1)
 })
 it('never converts a theoretical mention into an image target',()=>{
  expect(checked(s,[{...p,atlas:{levels:['layer'],theoryOnly:true}}],[])).toHaveLength(0)
  expect(scoped({...emptyFilter,units:['wrong']},s,p)).toBe(false)
  expect(scoped({...emptyFilter,systems:['other']},s,p)).toBe(false)
  expect(scoped({...emptyFilter,levels:['cell']},s,p)).toBe(false)
  expect(scoped({...emptyFilter,structures:['north stripe'],scopes:['mid']},s,p)).toBe(true)
  expect(choose(stations(two,'single'),20,'wrong',[],[])).toHaveLength(0)
 })
 it('blocks unverified region masks and mismatched credentials',()=>{
  expect(checked({...s,annotations:[{kind:'answer_mask',u:0,v:0,w:.4,h:.6,id:'mask',color:'#222'}]},[p],[])).toHaveLength(0)
  for(const changed of [{imageVersionHash:'old'},{courseId:'pathology' as const},{needsHigherMagOriginal:true},{verificationStatus:'pending' as const}]){
   expect(checked(s,[{...p,...changed}],[])).toHaveLength(0)
  }
  expect(checked({...s,spotterSafety:undefined},[p],[])).toHaveLength(0)
  const q={id:'test',courseId:s.courseId,specimenId:s.id,imageVersionHash:'old',subQuestions:[{acceptedAnswers:['North stripe'],verifiedByUser:true,locationSpots:p.points}]} as Question
  expect(checked(s,[],[q])).toHaveLength(0)
  expect(checked(s,[],[{...q,imageVersionHash:s.sha256}])).toHaveLength(1)
 })
 it('requires a source and specific proof for function, stain and contextual questions',()=>{
  const item={...a,p:{...p,sourceRef:'slide',functionAndExtension:'move',atlas:{levels:['organ'],source:'material' as const,stain:'test',proposed:{u:.1,v:.1,w:.5,h:.5}}}}
  for(const k of ['function','stain','context','organ'] as const){
    expect(stations([a],k)).toHaveLength(0);expect(stations([item],k)).toHaveLength(1)
  }
 })
 it('grades bilingual aliases by target, not another item on the same slide',()=>{
  for(const v of ['north stripe','North stripes','NS','北線（North stripe）','北線 NS'])expect(grade(a,'single',v,[],[p,b]).outcome).toBe('correct')
  expect(grade(a,'single','North strpe',[],[p,b]).review).toBeTruthy()
  expect(grade(a,'single','Dots',[],[p,b]).outcome).not.toBe('correct')
  expect(grade(two[1],'single','North stripe',[],[p,b]).label).toBe('答案過於廣泛')
  expect(grade({...a,rank:3},'single','NS',[],[p]).review).toBeTruthy()
  expect(grade(a,'single','',[],[],true).outcome).toBe('timeout')
 })
 it('withholds AI conflict, empty view and missing pixel evidence',()=>{
  const t={level:'layer',x:200,y:250,clue:'long parallel bands',name:'north stripe',zh:'',alternative:''}
  expect(evidence(t,t)).toBe(3);expect(evidence(t,{...t,level:'tissue'})).toBe(4)
  expect(evidence(t,{...t,name:'marker',clue:'cyan marker'})).toBe(5)
  expect(evidence(t,undefined)).toBe(5)
  const pending={...p,verificationStatus:'pending' as const,atlas:{levels:['layer'],tier:3 as const}}
  expect(validCandidate(s,pending)).toBeFalsy()
  expect(usableDraft(s,{sha:s.sha256,screened:true,key:keyFor(s),pins:[{name:'north stripe',status:'來源衝突',clue:t.clue,pin:[.2,.25]}],labels:[]})).toHaveLength(0)
 })
})
describe('image evidence at all explanation entry points',()=>{
 const l={id:'test',spec:s,pin:{u:.2,v:.3},answer:'shape',selection:'',principle:'verified clue',contrast:[],source:'test',prompt:'identify'}
 it.each(['來源衝突 · 不採用本次圖像推測。','資料不足',''])('hides unsupported text and prevents follow-up %s',async observation=>{
  const row={key:'k',text:'unsupported text',observation}
  const checked=checkImageLesson(l,row)
  expect(checked.evidenceOnly).toBe(true)
  expect(checked.text).not.toContain(row.text)
  await expect(explain(l,'qwen3-vl:2b',{pages:[]},new AbortController().signal,()=>{},{ask:'why',history:'',observation})).rejects.toThrow(/核對/)
 })
 it('hides an old conflicting cached draft without deleting user data',async()=>{
  const key=await lessonKey(l,'qwen3-vl:2b',{pages:[]})
  await lessons.put({key,text:'unsupported text',observation:'來源衝突'})
  const safe=await explain(l,'qwen3-vl:2b',{pages:[]},new AbortController().signal,()=>{})
  expect(safe.evidenceOnly).toBe(true)
  expect((await lessons.get(key))?.text).toBe('unsupported text')
 })
 it('preserves matched observations and bank lessons',()=>{
  const row={key:'k',text:'study',observation:'全圖與局部複核（待核對） · shape'}
  expect(checkImageLesson(l,row)).toEqual(row)
  expect(checkImageLesson({...l,spec:undefined},{...row,observation:''}).text).toBe('study')
 })
})
describe('geometry, offline work and persistence',()=>{
 it('preserves regions and downgrades an unsupported polygon',()=>{
  expect(markKind({...p,atlas:{levels:['layer'],marker:'polygon'}})).toBe('arrow')
  expect(markKind({...p,atlas:{levels:['organ']}})).toBe('whole')
  expect(markKind(p)).toBe('box')
  expect(validMark({...p,points:b.points})).toBe(false)
  expect(mergePoints({...b,acceptedRegions:[]},p).points).toHaveLength(2)
 })
 it.each([0,1,2,3])('inverts zoom, scroll and quarter-turn %d',i=>{
  const view=[[.25,.75],[.25,.25],[.75,.25],[.75,.75]][i]
  expect(imageXY(view[0]*800-50,view[1]*480+70,{left:-50,top:70,width:800,height:480},i)).toEqual({u:.25,v:.75})
 })
 it('tiles overlap, rejected blank and normalized edge crop',()=>{
  const views=tiles(1800,2600,true);expect(views.length).toBeGreaterThan(4)
  expect(views[1].w).toBeGreaterThan(views[2].u);expect(locate(views[1],500,500).u).toEqual(views[1].w/2)
  expect(patch(1400,1200,{u:.998,v:0}).v).toBe(0)
  expect(texture({width:80,height:80,data:new Uint8ClampedArray(25600).fill(252)},views[0]).contrast).toBe(0)
  expect(fingerprint(s)).not.toBe(fingerprint({...s,driveVersion:'next'}))
  expect(fingerprint(s)).toBe(fingerprint({...s,examScopeId:'final'}))
 })
 it('persists queue checkpoints independently from grades',async()=>{
  await queue.put({id:'example',ids:['a','b'],done:['a'],failed:[],model:'qwen3-vl:2b',detail:true,seconds:2})
  expect((await queue.get('example'))?.done).toEqual(['a']);expect(await analysis.count()).toBe(0)
 })
 it('approves a version-checked real blob and rejects an outdated edit',async()=>{
  const hash=await sha(s.imageBlob!),im={...s,sha256:hash},pt={...p,imageVersionHash:hash}
  await db.labSpecimens.put(im)
  await approve(im,pt,undefined)
  expect((await db.labExtendedSpotterPoints.get(p.id))?.verificationStatus).toBe('verified')
  await expect(approve(im,pt,undefined)).rejects.toThrow()
  const local=await exportDatabaseToJson(db)
  expect(hasRealUserData(local)).toBe(true)
  const different=structuredClone(local)
  different.data.labExtendedSpotterPoints![0].nameZh='另有修訂'
  await expect(mergeLabRecords(db,local,different)).rejects.toThrow(/衝突/)
  expect((await db.labExtendedSpotterPoints.get(p.id))?.nameZh).toEqual(p.nameZh)
  const extra=structuredClone(local);extra.data.labExtendedSpotterPoints!.push(b)
  expect((await mergeLabRecords(db,local,extra)).pulled).toBe(1)
  expect((await db.labExtendedSpotterPoints.count())).toBe(2)
 })
})
