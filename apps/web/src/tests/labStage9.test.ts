import 'fake-indexeddb/auto'
import {it,expect} from 'vitest'
import {reviewPlan,proposeMasks,mergeCandidates,independentGroups,recordIfLearning,keyFor,maskBlocks,allowedImage} from '../engines/labReview'
import {confirmReview} from '../components/LabReview'
import {matchesTopic,validPin} from '../engines/ospeScope'
import {MedAtlasDatabase} from '../db/medatlasDb'
import {parseFindings} from '../components/labVision'
import type {LabSlideSpecimen,LabExtendedSpotterPoint,LabPracticeAttempt} from '../types/labModels'

const s={courseId:'histology',unitName:'unit',id:'s',imageBlob:new Blob(['mock']),sha256:'a'.repeat(64),originImageGroupId:'one',
 annotations:[],updatedAt:'1',sourceMaterialTitle:'mock',hasEmbeddedAnswerText:true,answerMaskConfirmed:false} as unknown as LabSlideSpecimen
const p={id:'p',nameEn:'alpha',nameZh:'',aliases:[],courseId:s.courseId,specimenId:s.id,imageVersionHash:s.sha256,
 verificationStatus:'pending',points:[{id:'1',u:.5,v:.5}],updatedAt:'1'} as unknown as LabExtendedSpotterPoint
const box={name:'alpha',box:[0,0,.2,.1]}
const masks=proposeMasks(s,[box,box])
const r={snapshot:s,points:[p],picked:['p'],added:[],masks,topic:'unit',inspected:true,noText:false}

it('pads, clips and deduplicates without modifying the original',()=>{
 expect(masks.length).toBe(1)
 expect(masks[0].u).toBe(0)
 expect(masks[0].w).toBeGreaterThan(.2)
 expect(s.annotations.length).toBe(0)
 expect(proposeMasks({...s,annotations:masks},[box]).length).toBe(0)
})
it('requires explicit inspection even with masks',()=>{
 expect(()=>reviewPlan({...r,inspected:false},s,[p],[],'2')).toThrow()
 expect(()=>reviewPlan({...r,masks:[],noText:true},s,[p],[],'2')).toThrow()
})
it('blocks stale points and changed images',()=>{
 expect(()=>reviewPlan(r,{...s,sha256:'b'},[p],[],'2')).toThrow()
 expect(()=>reviewPlan(r,s,[{...p,nameEn:'other'}],[],'2')).toThrow()
 expect(()=>reviewPlan(r,s,[],[],'2')).toThrow()
})
it('rejects masks on top of tips',()=>{
 const overlays=proposeMasks(s,[{name:'a',box:[.4,.4,.2,.2]}])
 expect(maskBlocks({...s,annotations:overlays},p.points[0])).toBe(true)
 expect(()=>reviewPlan({...r,masks:overlays},s,[p],[],'2')).toThrow()
})
it('verifies exactly the selected pending point and preserves prior data',()=>{
 const q={...p,id:'q'}
 const plan=reviewPlan({...r,points:[p,q]},s,[p,q],[],'2')
 expect(plan.changed.length).toBe(1)
 expect(plan.changed[0].verificationStatus).toBe('verified')
 expect(plan.updated.verificationStatus).toBe('mask_confirmed_exam_ready')
 expect(plan.updated.imageBlob).toBe(s.imageBlob)
 expect(q.verificationStatus).toBe('pending')
})
it('excludes duplicate tips and reference or answer-only photos',()=>{
 expect(allowedImage({...s,isReferenceOnly:true})).toBe(false)
 expect(allowedImage({...s,imageAssetRole:'answer_sheet'})).toBe(false)
 const hint={name:'alpha',pin:[.501,.501] as [number,number]}
 const pack={key:keyFor(s),sha:s.sha256,labels:[],pins:[hint]}
 expect(mergeCandidates(s,[p],undefined,pack).pins.length).toBe(0)
 expect(mergeCandidates(s,[],undefined,{...pack,sha:'other'}).pins.length).toBe(0)
})
it('labels alone do not imply tissue locations',()=>{
 const sheet={file:'test',page:1,unit:'unit',sha:s.sha256,labels:[box]}
 expect(mergeCandidates(s,[],sheet).pins.length).toBe(0)
 const data=parseFindings(JSON.stringify({labels:[{name:'alpha',x:1,y:1,w:180,h:75}],points:[
  {name:'alpha',x:30,y:30},{name:'bad',x:1001,y:1},{name:'other',x:600,y:400,unlabeled:true}]}))
 expect(data.pins.length).toBe(1)
 expect(mergeCandidates(s,[],sheet,{...data,key:keyFor(s),sha:s.sha256}).pins[0].extra).toBe(true)
 expect(()=>parseFindings('{"points":[]}')).toThrow()
})
it('requires independent originals, excludes crops and duplicate bytes',()=>{
 const item={specimen:s,extendedPoint:p}
 const crop={specimen:{...s,id:'b',sha256:'b'},extendedPoint:p}
 const dup={specimen:{...s,id:'c',originImageGroupId:'two'},extendedPoint:p}
 expect(independentGroups([item,crop,dup]).size).toBe(0)
 const second={specimen:{...s,id:'d',sha256:'d',originImageGroupId:'three'},extendedPoint:{...p,nameEn:' ALPHA '}}
 expect(independentGroups([item,crop,dup,second]).get('alpha')?.length).toBe(2)
})
it('test sessions never write any answers',async()=>{
 const writes:string[]=[]
 for(const outcome of ['timeout','correct','blank','incorrect'])await recordIfLearning(true,async x=>{writes.push(x)},outcome)
 expect(writes.length).toBe(0)
 await recordIfLearning(false,async x=>{writes.push(x)},'learning')
 expect(writes.length).toBe(1)
})
it('commits one-stop review atomically in Dexie and rejects stale concurrent edits without polluting DB',async()=>{
 const store=new MedAtlasDatabase(`MedAtlasS9Tx_${Date.now()}`)
 await store.labSpecimens.put(s)
 await store.labExtendedSpotterPoints.put(p)
 await confirmReview(r,store)
 const savedSpec=await store.labSpecimens.get(s.id)
 const savedPt=await store.labExtendedSpotterPoints.get(p.id)
 expect(savedSpec?.verificationStatus).toBe('mask_confirmed_exam_ready')
 expect(savedPt?.verificationStatus).toBe('verified')
 // Stale snapshot must reject without overwriting DB
 await expect(confirmReview(r,store)).rejects.toThrow()
 expect((await store.labExtendedSpotterPoints.toArray()).length).toBe(1)
 await store.delete()
})
it('4 synthetic images with 13 pins: verified 心臟=3, 消化道=4, combined=7, unrelated=0',()=>{
 const specs=Array.from({length:4},(_,i)=>({...s,id:'img_'+i,sha256:String(i).repeat(64),originImageGroupId:'grp_'+i,
  answerMaskConfirmed:true,verificationStatus:'mask_confirmed_exam_ready'})) as LabSlideSpecimen[]
 const topics=['心臟','心臟','心臟','消化道','消化道','消化道','消化道','心臟','消化道','呼吸系統','泌尿系統','心臟','消化道']
 const pts:LabExtendedSpotterPoint[]=topics.map((topic,i)=>({
  ...p,id:'pt_'+i,specimenId:specs[i%4].id,imageVersionHash:specs[i%4].sha256,topic,
  verificationStatus:i<7?'verified':'pending',points:[{id:'tip_'+i,u:.2+(i%5)*.1,v:.3}]
 }))
 const eligible=(sel:string[])=>pts.filter(pt=>pt.verificationStatus==='verified'&&matchesTopic(sel,pt.topic)&&pt.points.every(validPin))
 expect(eligible(['心臟'])).toHaveLength(3)
 expect(eligible(['消化道'])).toHaveLength(4)
 expect(eligible(['心臟','消化道'])).toHaveLength(7)
 expect(eligible(['呼吸系統'])).toHaveLength(0)
})
it('sandbox mode leaves Dexie attempts and SRS completely unchanged while normal mode writes cleanly',async()=>{
 const store=new MedAtlasDatabase(`MedAtlasS9Sandbox_${Date.now()}`)
 const makeAtt=(id:string,outcome:LabPracticeAttempt['outcome']):LabPracticeAttempt=>({
  id,specimenId:s.id,originImageGroupId:s.originImageGroupId,structureKey:'histology::alpha',
  courseId:'histology',unitName:'心臟',mode:'ospe_practice',isUnseenImage:true,userAnswer:'',expectedAnswer:'alpha',
  outcome,confidence:2,usedHintsCount:0,durationMs:1000,createdAt:'2026-12-15T00:00:00Z'
 })
 for(const [i,out] of (['timeout','blank','incorrect','correct'] as const).entries()){
  await recordIfLearning(true,async a=>{await store.labPracticeAttempts.put(a)},makeAtt('sb_'+i,out))
 }
 expect(await store.labPracticeAttempts.count()).toBe(0)
 expect(await store.labVisualSrs.count()).toBe(0)
 await recordIfLearning(false,async a=>{await store.labPracticeAttempts.put(a)},makeAtt('real_1','incorrect'))
 expect(await store.labPracticeAttempts.count()).toBe(1)
 await store.delete()
})
