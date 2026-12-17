import {it,expect} from 'vitest'
import {reverseDeck,gradeChoice,type Item} from '../engines/atlasTargets'
import {smartPool,plan,resume,stratify,type Saved} from '../engines/smartDeck'
const pin=(id:string,u:number)=>({s:{id:'slide',sha256:'sha',courseId:'histology',annotations:[]},rank:2,
 p:{id,courseId:'histology',specimenId:'slide',imageVersionHash:'sha',nameZh:id,nameEn:'',aliases:[],points:[{u,v:.5}],acceptedRegions:[],verificationStatus:'verified'}} as unknown as Item)
const all=[pin('first',.1),pin('second',.4),pin('third',.7)]
it('scores only the chosen reviewed anchor, without inventing regions',()=>{
 const deck=smartPool(all,'histology','','reverse',[])
 expect(deck).toHaveLength(3)
 for(const st of deck){
  expect(st.choices).toHaveLength(3)
  for(const a of all)expect(gradeChoice(st,a.p.points).outcome).toBe(a===st.items[0]?'correct':'incorrect')
  expect(gradeChoice(st,[]).outcome).toBe('blank')
  expect(gradeChoice(st,[{u:.33,v:.4}]).outcome).toBe('incorrect')
  expect(st.items[0].p.acceptedRegions).toEqual([])
 }
})
it('does not expose singleton, near-collision, ambiguous, stale, masked or draft choices',()=>{
 for(const b of [pin('b',.12),pin('first',.5),{...all[1],rank:3}, {...all[1],s:{...all[1].s,id:'other'}}])expect(reverseDeck([all[0],b])).toHaveLength(0)
 const b=pin('b',.42)
 b.p.verificationStatus='pending'
 expect(reverseDeck([all[0],b])).toHaveLength(0)
 b.p.verificationStatus='verified'
 b.p.imageVersionHash='other'
 expect(reverseDeck([all[0],b])).toHaveLength(0)
 b.p.imageVersionHash='sha'
 b.s.annotations.push({kind:'answer_mask',u:.4,v:.4,w:.2,h:.2} as typeof b.s.annotations[number])
 expect(reverseDeck([all[0],b])).toHaveLength(0)
})
it('keeps distractors versioned and separate from free localization',()=>{
 const list=plan(reverseDeck(all).slice(0,1)),run={list} as Saved
 expect(resume(run,all)[0].choices).toHaveLength(3)
 expect(resume(run,all.slice(0,2))).toHaveLength(0)
 expect(stratify({questionId:'pin-choice:1',structureKey:'abc',assessmentKind:'reverse_locate'} as Parameters<typeof stratify>[0])).toBe('反向選點')
})
