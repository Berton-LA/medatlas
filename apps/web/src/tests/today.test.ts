import {it,expect} from 'vitest'
import {analyse,compose,diary,history,initial,lengths,retention,total,type Hit,type Log} from '../engines/today'
import {day,event,type Row} from '../engines/coach'
import type {LabPracticeAttempt} from '../types/labModels'
function sample(i:number,seen=false){
 return {q:{id:'q'+i,sourceCategory:'school_past',examInstanceId:'s',originalNumber:i,difficulty:1},priority:i,
 words:'histo topic',courses:['組織學'],usable:true,paper:{},misses:[],last:seen?{}:undefined,history:[]} as unknown as Row
}
const row=(i:number,ok=true,skill='筆試',hint=false)=>({date:i*day,ok,skill,hint,key:'k',ms:100,unit:'A',name:'x'} as Hit)
it('caps every length and applies a fresh quota after deduplication',()=>{
 expect(lengths.map(total)).toEqual([3,5,8,10,10,10])
 const r=Array.from({length:20},(_,i)=>sample(i+1,i>=10))
 const a=compose([...r,...r],initial,90)
 expect([a.pool.length,a.deck.length,a.unseen]).toEqual([20,10,4])
 expect(compose(r,{...initial,past:'new'},5).unseen).toBe(5)
})
it('removes draft, missing image and unrelated questions before composing',()=>{
 const a=sample(1),b=sample(2)
 a.usable=false;b.q.officialEvidence={missing:true,figure:true,files:{},history:[]}
 expect(compose([a,b,sample(3)],{...initial,block:'組織學'},3).deck.map(x=>x.q.id)).toEqual(['q3'])
 expect(compose([sample(3)],{...initial,block:'BINF'},2).deck).toHaveLength(0)
})
it('does not count recalled paper copies as unseen',()=>{
 const a=sample(1),b=sample(1)
 b.q.id='copy'
 expect(compose([a,b],{...initial,past:'new'},3,[{question:a.q.id} as Log]).pool).toHaveLength(0)
})
it('keeps high-confidence errors distinct and respects timed weighting',()=>{
 const a=sample(1,true),b=sample(2,true)
 a.misses.push({creditType:'incorrect',confidence:3} as Row['misses'][number])
 expect(compose([a,b],{...initial,past:'high'},3).deck).toEqual([a])
 expect(compose([a,b],{...initial,date:'2026-02-01'},1,[],'2026-02-01').deck).toEqual([a])
 expect(compose([a,b],{...initial,date:'2026-02-01'},1,[],'2026-01-01').deck).toEqual([b])
})
it('uses first eligible return without cherry-picking repeats or hints',()=>{
 const a=[row(0),row(1,false),row(1.2),row(6),row(7,true,'筆試',true),row(7.5)]
 expect(retention(a,1)).toEqual([0,1])
 expect(retention(a,7)).toEqual([0,0])
 expect(retention([row(0),row(2),row(7)],1)).toEqual([0,0])
 expect(retention([row(0),row(7)],7)).toEqual([1,1])
})
it('separates coarse, cellular, spatial, unfamiliar and withheld photo results',()=>{
 const source={structureKey:'s',outcome:'correct',createdAt:new Date().toISOString(),unitName:'u',usedHintsCount:0}
 const images=[{questionId:'unit_a'},{questionId:'cell:c'},{assessmentKind:'reverse_locate'},{isUnseenImage:true},{needsManualReview:true}].map((a,i)=>({...source,...a,id:String(i)} as LabPracticeAttempt))
 const stats=analyse(history([],images,[]))
 expect(stats.lines).toHaveLength(4)
 expect(stats.lines.every(g=>g.n===1&&g.d1[1]===0)).toBe(true)
})
it('replays progress once and resolves read status deterministically',()=>{
 const log={question:'q'} as Log
 const a=event('a',{learning:{log,read:{key:'x',done:true}}},'01'),b={...event('b',{learning:{read:{key:'x',done:false}}},'02'),createdAt:a.createdAt}
 expect(diary([b,a,a]).logs).toHaveLength(1)
 expect(diary([a,b]).pages.has('x')).toBe(false)
 expect(diary([b,a]).pages.has('x')).toBe(false)
})
it('counts confusion pairs only on mistakes',()=>{
 expect(analyse([{...row(1),confused:'Y'},{...row(2,false),confused:'Y'}]).matrix.map(([k,a])=>[k,a.length])).toEqual([['x → Y',1]])
})
