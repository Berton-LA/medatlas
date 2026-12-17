// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {it,expect,vi,afterEach} from 'vitest'
import {db} from '../db/medatlasDb'
import {getPilot,correct,cloze,savePilot,collectProofs,lessons,timetable,lessonId,knowledge} from '../engines/infPilot'
import {emptyLecture,parseText} from '../engines/media15'
import {planKey,type Lesson} from '../engines/studyPlan'
import {events,write,begin} from '../engines/coach'
import {digest} from '../engines/pageEvidence'
import {mergeSyncEventLogs} from '../engines/syncEngine'

afterEach(async()=>{
 vi.useRealTimers()
 localStorage.removeItem(planKey)
 localStorage.removeItem(planKey+'.progress')
 await db.syncEvents.clear()
 await db.srsStates.clear()
})
it('keeps M125, personal INF and cross-course labs apart and respects group selection',()=>{
 expect(timetable().schedule.length).toBeGreaterThan(0)
 const entries:Lesson[]=['INF','MICRO','MICRO','BPUL'].map((block,i)=>({block,group:i===1?'A':i===2?'B':'',kind:'class',
  title:'Course',date:'2027-01-01',start:'09:00',end:'10:00',note:'',source:'sample'}))
 localStorage.setItem(planKey,JSON.stringify({version:1,name:'demo',entries}))
 expect(timetable().schedule.map(lessonId)).toEqual(entries.slice(0,3).map(lessonId))
 for(const group of ['A','B']){
  localStorage.setItem(planKey+'.progress',JSON.stringify({groups:{微免:group}}))
  expect(timetable().schedule.map(x=>x.group)).toEqual(['',group])
 }
})
it('tests causes, order, full recall, acronym aliases and repeated cloze',()=>{
 expect(lessons.length).toBeLessThanOrEqual(10)
 expect(new Set(lessons.map(knowledge)).size).toBe(lessons.length)
 for(const item of lessons){
  expect(correct(item,[],'' )).toBe(false)
  expect(correct(item,item.steps?[0,1,2,3]:item.options?[+item.answer[0]]:[],item.answer[0]||'')).toBe(true)
 }
 expect(correct(lessons[1],[1,0,2,3],'')).toBe(false)
 expect(correct(lessons[5],[],' tap1/tap2 ')).toBe(true)
 expect(cloze('MHC and mhc','MHC')?.masked).toBe('▰▰▰ and ▰▰▰')
 expect(cloze('TAP2','TAP1')).toBeUndefined()
})
it('excludes withdrawn, edited, changed and superseded cue evidence',async()=>{
 const v=emptyLecture('sample','test')
 const s=parseText('1\n00:00:14,000 --> 00:00:15,000\noriginal\n')[0]
 s.textEdited='MHC sample'
 v.segments=[s]
 const cue={id:v.id,kind:'cue' as const,at:14,version:v.lecture.version,checked:true,proof:await digest([s,v.lecture.chapters]),concept:'MHC'}
 const collect=(list=[cue])=>collectProofs(list,[],[],[v],[],[])
 expect((await collect())[0].excerpt).toBe('MHC sample')
 expect(await collect([cue,{...cue,checked:false}])).toHaveLength(0)
 expect(await collect([{...cue,version:'old'}])).toHaveLength(0)
 s.textEdited='MHC revised'
 expect(await collect()).toHaveLength(0)
})
it('retains draft, wrong cause and review only once across replay and resubmission',async()=>{
 vi.useFakeTimers({toFake:['Date']})
 vi.setSystemTime(new Date('2026-05-02T17:10Z'))
 const x=lessons[0],id=knowledge(x)
 await savePilot('a',x,'test','draft',[1])
 expect(getPilot(await events())[0].picks).toEqual([1])
 const submit=(d:string)=>savePilot(d,x,'test','answer',[1,2,0,3])
 expect((await Promise.all([submit('a'),submit('b')])).filter(Boolean)).toHaveLength(1)
 expect(await savePilot('a',x,'test','draft',[2])).toBe(false)
 await savePilot('a',x,'test','reason',[],'',1)
 await savePilot('b',x,'again','answer',[0,1,2,3])
 const original=await db.srsStates.get(id)
 expect(original?.lastRecallPassed).toBe(false)
 const first=await db.syncEvents.toArray()
 const merged=mergeSyncEventLogs(first,first)
 expect(merged.newlyAppliedIds).toEqual([])
 expect(getPilot(merged.mergedEvents).filter(t=>t.step==='answer')).toHaveLength(2)
 expect(getPilot(merged.mergedEvents).find(t=>t.step==='reason')?.why).toBe(1)
 vi.setSystemTime(new Date('2026-05-03T17:12Z'))
 expect(Date.parse(original!.dueAt)).toBeLessThan(Date.now())
 await savePilot('b',x,'following','answer',[0,1,2,3])
 expect((await db.srsStates.get(id))?.lastRecallPassed).toBe(true)
 expect(await db.attempts.count()).toBe(0)
})
it('does not persist typed material or let another tab record practice during an exam',async()=>{
 await savePilot('a',lessons[4],'id','answer',[],'private test phrase')
 expect(JSON.stringify(await db.syncEvents.toArray())).not.toContain('private test phrase')
 const sheet=begin('test',false,[],[],0,'test')
 await write('a',{sheet})
 await expect(savePilot('b',lessons[0],'sid','answer',[1])).rejects.toThrow('請先結束測驗')
})
