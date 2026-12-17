// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {expect,it} from 'vitest'
import {db} from '../db/medatlasDb'
import {ledger} from '../components/fieldIndex'
import {withdraw,parseLayout,preflight,record,journal,statusLog,studyDeck,results,hit,safeZones,validZone,type Card,type Plan} from '../engines/studio'
import {eligiblePoints,maskVersion} from '../engines/labReview'
import {ospeCourses} from '../engines/ospeCourses'
import {emptyPoint,usable,type Spec} from '../engines/atlasTargets'
import {reviewPlan} from '../engines/labReview'
import {owner} from '../engines/occlusion'
import {selectDeck} from '../engines/smartDeck'

import {probeStation} from '../engines/studio'
import {layerFor,trimOverlap} from '../engines/finishPins'
import {corroborate,dominantRegions} from '../engines/smearReview'
import type {Group} from '../engines/pinQueue'

const b={u:.2,v:.3,w:.2,h:.2}
const s={id:'im',courseId:'histology',sourceMaterialTitle:'Fixture',sourcePageOrSlideNum:1,imageBlob:new Blob(['fake']),sha256:'b'.repeat(64),annotations:[],updatedAt:'t',unitName:'l1'} as unknown as Spec
const p={...emptyPoint(s),id:'target',nameEn:'Blue circle',identificationClues:'blue area next to orange square',lectureDraft:{region:b,masks:[]},points:[{id:'a',u:.3,v:.4}]}
const plan:Plan={id:p.id,hash:s.sha256,spec:s.id,updated:p.updatedAt,stamp:s.updatedAt,source:'Fixture',page:1,title:'Blue circle|',tip:{u:.3,v:.4},note:'fixture',masks:[],zones:[{box:b}],reason:''}
const card:Card={no:'X',group:'g',p,s,formal:false,issue:'',block:'',view:plan,zones:plan.zones,evidence:''}
const layout=(plans:Plan[])=>parseLayout(JSON.stringify({schema:'ospe-local-views/1',plans}))
it.each(Object.keys(ospeCourses) as Spec['courseId'][])('separates %s review, practice, official and stale evidence',courseId=>{
 const a={...s,courseId},x={...p,courseId}
 expect(preflight(a,x,plan)).toBe('')
 expect(preflight(a,{...x,verificationStatus:'revoked'},plan)).not.toBe('')
 expect(preflight(a,{...x,sourceRef:''},plan)).not.toBe('')
 expect(preflight(a,{...x,sourcePageNum:7},plan)).not.toBe('')
 expect(preflight(a,{...x,nameEn:'changed'},plan)).not.toBe('')
 expect(preflight(a,x,{...plan,stamp:'new'})).not.toBe('')
 expect(preflight(a,x,{...plan,tip:{u:.32,v:.4}})).not.toBe('')
 expect(preflight({...a,hasEmbeddedAnswerText:true},x,plan)).not.toBe('')
 expect(preflight(a,x,{...plan,masks:[b]})).not.toBe('')
 expect(eligiblePoints(a,[x])).toHaveLength(0)
 expect(usable(a,x)).toBe(false)
})
it('rejects malformed masks, repeated ids and oversized proposed hit regions',()=>{
 expect(layout([plan])).toBeTruthy()
 expect(()=>layout([plan,plan])).toThrow()
 expect(()=>layout([{...plan,masks:[{...b,w:2}]}])).toThrow()
 expect(validZone({box:{...b,w:.8,h:.7}})).toBe(false)
 expect(validZone({path:[plan.tip,plan.tip,plan.tip]})).toBe(false)
})
it('requires explicit geometry and keeps alternate polygon positions distinct from the formal answer',()=>{
 const path=[{u:.5,v:.3},{u:.7,v:.3},{u:.7,v:.7}]
 expect(hit({path},{u:.64,v:.35})).toBe(true)
 expect(hit({path},{u:.55,v:.6})).toBe(false)
 expect(safeZones(s,{...plan,zones:[{path}]})).toEqual([])
 expect(safeZones(s,{...plan,masks:[{...b,u:.38}]})).toEqual([])
 expect(safeZones(s,{...plan,zones:[{box:b},{path}]})).toHaveLength(2)
 expect(results(card,true,'',plan.tip,2,false).ok).toBe(true)
 expect(results({...card,zones:[]},true,'',plan.tip,2,false).ok).toBe(false)
 expect(p.acceptedRegions).toHaveLength(0)
})
it('never pads a swap, reuses a tip for a new name, or mixes pools',()=>{
 const shadow={...card,p:{...p,id:'shadow',nameEn:'Square'}}
 const another={...shadow,p:{...shadow.p,points:[{id:'a',u:.8,v:.7}]}}
 expect(studyDeck([card,shadow],'swap',10)).toHaveLength(0)
 expect(studyDeck([card,another],'swap',10)).toHaveLength(2)
 expect(studyDeck([{...card,formal:true},{...card,issue:'held'}],'single',10)).toHaveLength(0)
 expect(studyDeck([card,another],'wrong',2,new Set([p.id])).map(c=>c.p.id)).toEqual([p.id])
})
it('replays a reversible hold, never writes a formal score',async()=>{
 const account=owner()
 const before=await db.labPracticeAttempts.count()
 await record('回報',{id:p.id})
 expect(statusLog(await journal(account)).hidden.has(p.id)).toBe(true)
 await record('練習',{list:[results(card,false,'blue circle',undefined,2,false)]})
 await record('復原',{id:p.id})
 expect(statusLog(await journal(account)).hidden.has(p.id)).toBe(false)
 expect(await db.labPracticeAttempts.count()).toBe(before)
 expect(await ledger.count()).toBeGreaterThan(0)
})
it('requires an explicit review before a model point can enter a formal deck and drops revoked points',()=>{
 const a={...s,hasEmbeddedAnswerText:false,verificationStatus:'unverified_gallery_only' as const,answerMaskConfirmed:false}
 const q={...p,atlas:{levels:['structure'],tier:3 as const,pixelProof:true}}
 const request={snapshot:a,points:[q],masks:[],topic:'test',inspected:false,noText:true,picked:[q.id],added:[]}
 expect(()=>reviewPlan(request,a,[q],[],'now')).toThrow()
 const {changed,updated}=reviewPlan({...request,inspected:true},a,[q],[],'now')
 const sealed={...updated,spotterSafety:{safe:true,sha:s.sha256,masks:maskVersion(updated)}}
 expect(usable(sealed,changed[0])).toBe(true)
 expect(usable(sealed,{...changed[0],verificationStatus:'revoked'})).toBe(false)
 expect(q.verificationStatus).toBe('pending')
})
it('fills exact swap totals and prioritizes region-backed alternating seats',()=>{
 const cards=[3,3,3,2].flatMap((k,i)=>Array.from({length:k},(_,j)=>({...card,
 s:{...s,originImageGroupId:'group'+i},zones:j===0?[]:card.zones,
 p:{...p,id:i+'-'+j,nameEn:'Shape'+j,points:[{id:'t',u:.1+.1*j,v:.3}]}})))
 for(let i=0;i<24;i++){
  const run=studyDeck(cards,'swap',10)
  expect(new Set(run.map(c=>c.p.id)).size).toBe(10)
  expect(run.every(c=>run.filter(x=>x.s.originImageGroupId===c.s.originImageGroupId).length>1)).toBe(true)
  expect(studyDeck(cards,'mixed',10).filter((c,n)=>n%2&&c.zones.length)).toHaveLength(5)
 }
})
it('withdraws only the exact verified revision and preserves prior work',async()=>{
 const a={...s,id:'withdraw-image',imageBlob:undefined}
 const x={...p,id:'withdraw-target',specimenId:a.id,verificationStatus:'verified' as const}
 await db.labSpecimens.put(a);await db.labExtendedSpotterPoints.put(x)
 const c={...card,s:a,p:x,formal:true}
 const n=await db.labPracticeAttempts.count()
 await expect(withdraw({...c,p:{...x,updatedAt:'unknown'}},owner())).rejects.toThrow()
 expect((await db.labExtendedSpotterPoints.get(x.id))?.verificationStatus).toBe('verified')
 await withdraw(c,owner())
 expect((await db.labExtendedSpotterPoints.get(x.id))?.verificationStatus).toBe('revoked')
 expect(await db.labPracticeAttempts.count()).toBe(n)
})
it('permits twenty distinct stations with default controls still set to ten',()=>{
 const deck=Array.from({length:23},(_,i)=>({kind:'single' as const,items:[{rank:2,s:{...s,id:String(i),sha256:'v'+i},p:{...p,id:String(i),nameEn:'different'+i}}]}))
 expect(selectDeck(deck,'single',20,[])).toHaveLength(20)
})

it('tests hits, misses and blanks independently of learner attempts',()=>{
 for(const reverse of [true,false])expect(probeStation(card,reverse)).toEqual({positive:true,negative:true,blank:true})
 expect(probeStation({...card,zones:[]},true).positive).toBe(false)
})
it('keeps all mask coverage and removes only fully covered strips',()=>{
 const a={u:0,v:0,w:1,h:.25}
 expect(trimOverlap(a,[a])).toEqual([])
 expect(trimOverlap(a,[{...a,h:.125}])).toEqual([{u:0,v:.125,w:1,h:.125}])
 expect(trimOverlap(a,[{...a,u:.25,w:.5}])).toEqual([a])
 expect(trimOverlap(a,[])).toEqual([a])
 expect(trimOverlap(a,[{...a,w:.25},{...a,u:.75,w:.25}])).toEqual([{u:.25,v:0,w:.5,h:.25}])
})
it('does not transfer a crop, hidden, stale or unverified proposal',()=>{
 const image={...s,verificationStatus:'mask_confirmed_exam_ready' as const,answerMaskConfirmed:true}
 const group={s:image,points:[{...p,verificationStatus:'verified'}]} as unknown as Group
 const layout={...plan,masks:[{u:0,v:0,w:1,h:.1}]}
 const create=(a:Plan,hide=false)=>layerFor(group,new Map([[a.id,a]]),new Set(hide?[a.id]:[]))
 expect(create(layout)).toHaveLength(1)
 expect(()=>create(layout,true)).toThrow()
 expect(()=>create({...layout,crop:b})).toThrow()
 expect(()=>create({...layout,stamp:'old'})).toThrow()
 expect(()=>create({...layout,masks:[b]})).toThrow()
 group.points[0].verificationStatus='pending'
 expect(()=>create(layout)).toThrow()
})
it('suppresses satellite debris without adding or enlarging a cell',()=>{
 const fragment={u:.8,v:.8,w:.04,h:.04},peer={u:.5,v:.1,w:.15,h:.15}
 expect(dominantRegions([fragment,b,peer])).toEqual([b,peer])
 expect(dominantRegions([])).toEqual([])
})
it('rejects unsupported coordinates and refuses conflicting field evidence',()=>{
 const raw={kind:'smear',x:300,y:400}
 expect(corroborate(raw,[]).kind).toBe('unclear')
 expect(corroborate({...raw,kind:'other'},[b]).regions).toEqual([])
 expect(corroborate({...raw,kind:'other'},[b]).kind).toBe('unclear')
 expect(corroborate({...raw,x:1001},[b]).kind).toBe('unclear')
 expect(corroborate({...raw,x:0,y:0},[b]).aligned).toBe(false)
 expect(corroborate({...raw,x:0,y:0},[b]).regions).toEqual([b])
 expect(corroborate(raw,[b]).aligned).toBe(true)
})
