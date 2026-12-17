// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {it,expect} from 'vitest'
import {db} from '../db/medatlasDb'
import {parsePacket,matchLeaf,proposal,filePending,type Leaf,type Check} from '../engines/lecturePacket'
import {missingSignOff,shortlist} from '../engines/finishPins'
import {owner} from '../engines/occlusion'
import {validRegion} from '../engines/ospeScope'
import {eligiblePoints} from '../engines/labReview'
import {numberPoints} from '../engines/pinAudit'
import type {Spec} from '../engines/atlasTargets'
import type {Preview,Group} from '../engines/pinQueue'

const pin={zh:'藍色圓形',en:'Blue circle',clue:'圖中藍色圓形',kind:'構造' as const,u:.4,v:.4,box:{u:.35,v:.35,w:.1,h:.1}}
const leaf:Leaf={id:'img',sha:'e'.repeat(64),width:400,height:360,page:1,style:'切片',source:'Synthetic',note:'compare',pins:[pin],masks:[]}
const parse=(extra:object={},duplicate=false)=>parsePacket(JSON.stringify({schema:'medatlas-local-pins-v1',pages:[{...leaf,...extra},...duplicate?[leaf]:[]]})).pages[0]
const s={id:leaf.id,sha256:leaf.sha,sourcePageOrSlideNum:1,sourceMaterialTitle:leaf.source,courseId:'histology',unitName:'自訂',annotations:[],imageBlob:{size:6,type:'image/png'},verificationStatus:'mask_confirmed_exam_ready',answerMaskConfirmed:true} as unknown as Spec
const prior={...proposal(leaf,s,pin,'now'),id:'sample',verificationStatus:'verified' as const}
it('does not transfer approvals, points or acceptable areas from input',()=>{
 const l=parse({pins:[{...pin,verificationStatus:'verified',acceptedRegions:[pin.box],box:{...pin.box,confirmedByUser:true}}]})
 const draft=proposal(l,s,l.pins[0],'now')
 expect(draft.verificationStatus).toBe('pending')
 expect(draft.acceptedRegions).toEqual([])
 expect(draft.lectureDraft?.region).toEqual(pin.box)
 expect(validRegion({id:'sample',kind:'box',box:draft.lectureDraft?.region,confirmedByUser:false})).toBe(false)
 expect(eligiblePoints(s,[draft])).toHaveLength(0)
 expect(numberPoints([draft,prior])[0].p.id).toBe('sample')
})
it('rejects invalid boxes, duplicate inputs, text pages, repeated positions and masks on a tip',()=>{
 for(const extra of [{pins:[{...pin,u:1.1}]},{pins:[{...pin,u:.55}]},{pins:[{...pin,box:{...pin.box,w:'0.1'}}]},{pins:[pin,pin]},{masks:[pin.box]},{style:'索引'},{page:0},{sha:'x'}])expect(()=>parse(extra)).toThrow()
 expect(()=>parse({},true)).toThrow()
 expect(()=>proposal({...leaf,style:'示意圖'},s,pin,'now')).toThrow()
})
it('rejects mismatched course, page, ID, source and hash',()=>{
 expect(matchLeaf(leaf,s)).toBe(true)
 for(const extra of [{courseId:'pathology'}, {sourcePageOrSlideNum:2},{id:'img2'},{sourceMaterialTitle:'other'},{sha256:'b'.repeat(64)}])expect(matchLeaf(leaf,{...s,...extra} as Spec)).toBe(false)
})
it('only proposes current, previously verified answers missing a single signoff',()=>{
 const pending={...prior,id:'new',verificationStatus:'pending' as const}
 const second={...prior,id:'other'}
 expect(missingSignOff(s,prior)).toBe(true)
 expect(missingSignOff(s,pending)).toBe(false)
 expect(missingSignOff({...s,spotterSafety:{safe:false,sha:s.sha256,masks:'[]'}},prior)).toBe(false)
 expect(missingSignOff(s,{...prior,imageVersionHash:'changed'})).toBe(false)
 const g={s,points:[pending,prior,second]} as Group
 const v={errors:new Map([['other','collision']]),blob:new Blob(['masked'])} as Preview
 expect(shortlist(g,v)).toEqual([prior])
 expect(shortlist(g,{...v,problem:'fail'})).toEqual([])
 expect(shortlist({...g,points:[{...second,id:'third',nameZh:'',nameEn:''},prior]},v)).toEqual([])
})
it('atomically rejects stale pages and skips duplicates, including revoked positions',async()=>{
 const row:Check={leaf,s,ms:1,reason:'',checks:[''],exists:[false]}
 await db.labSpecimens.add(s)
 const stale={...row,leaf:{...leaf,id:'stale'}}
 await expect(filePending([row,stale],owner())).rejects.toThrow()
 expect(await db.labExtendedSpotterPoints.count()).toBe(0)
 expect(await filePending([row],owner())).toBe(1)
 expect(await filePending([row],owner())).toBe(0)
 const first=(await db.labExtendedSpotterPoints.toArray())[0]
 await db.labExtendedSpotterPoints.update(first.id,{verificationStatus:'revoked'})
 expect(await filePending([row],owner())).toBe(0)
 expect((await db.labSpecimens.get(s.id))?.spotterSafety).toBeUndefined()
})
