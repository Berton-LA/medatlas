import {expect,it} from 'vitest'
import {shift,delta,forGroup,studyTasks,type Lesson} from '../engines/studyPlan'
import {studyIndex} from '../engines/studyIndex'
import {sprint} from '../engines/bookSprint'
import type {Question,SrsState} from '../types/models'

it('shift and delta invert each other across leap days and year boundaries',()=>{
  for(const day of ['2028-02-28','2027-12-31','2028-03-01']){
    for(const offset of [-366,-7,-1,0,1,7,366]){
      const end=shift(day,offset)
      expect(delta(day,end)).toBe(offset)
      expect(shift(end,-offset)).toBe(day)
    }
  }
  expect(shift('2028-02-28',1)).toBe('2028-02-29')
})
it('group filtering preserves common and unselected classes and excludes other groups',()=>{
  const rows=['','A','B'].map(group=>({title:'體育',group} as Lesson))
  expect(forGroup(rows,{})).toEqual(rows)
  expect(forGroup(rows,{體育:'B'})).toEqual([rows[0],rows[2]])
})
it('task ranking deduplicates repeats while keeping exams before class and excluding info',()=>{
  const day='2028-02-28'
  const rows=['class','exam','info','class'].map(kind=>({kind,title:kind,date:day,group:''} as Lesson))
  expect(studyTasks(rows,day).map(t=>t.e.kind)).toEqual(['exam','class'])
  expect(studyTasks(rows,shift(day,-14)).map(t=>t.e.kind)).toEqual(['exam'])
  expect(studyTasks(rows,shift(day,1)).map(t=>t.e.kind)).toEqual(['class'])
})
it('index counts distinct passages, ranks frequent terms and ignores one-off terms',()=>{
  const rows=['RNA RNA DNA ABC','DNA RNA','DNA'].map((original,i)=>({id:String(i),original,refs:[],note:'',verified:false}))
  expect(studyIndex(rows).cards).toEqual([{word:'DNA',indices:[0,1,2]},{word:'RNA',indices:[0,1]}])
})
it('sprint ranks due items at the exact deadline ahead of future items',()=>{
  const bank=['later','now'].map(id=>({id,knowledgePointIds:[id]} as unknown as Question))
  const states=bank.map((q,i)=>({knowledgePointId:q.id,dueAt:new Date(1001-i).toISOString()} as SrsState))
  expect(sprint(bank,[],states,1000).map(x=>[x.q.id,x.overdue])).toEqual([['now',true],['later',false]])
})
