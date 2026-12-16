import 'fake-indexeddb/auto'
import {it,expect} from 'vitest'
import {begin,grade,submit,replay,event,catalogue,sample,defaults,day,events,stat} from './coach'
import {empty,select} from './coachQuery'
import {generateSampleMedicalPdfBytes} from './inkCoords'
import {PDFDocument} from 'pdf-lib'
import {wrap} from './coachExport'
import {mergeSyncEventLogs} from './syncEngine'
import {db} from '../db/medatlasDb'
import type {Question} from '../types/models'

it('renders the Chinese exam label in the offline reader fixture without WinAnsi failure',async()=>{
 const pdf=await PDFDocument.load(await generateSampleMedicalPdfBytes('醫學','範例',['Exam: 醫學（一）','β → α']))
 expect(pdf.getPageCount()).toBe(2)
 expect(pdf.getTitle()).toBe('醫學')
})
const q={id:'isolate',subject:'INT',stem:'urea cycle and MHC class II',reviewStatus:'approved',sourceCategory:'school_past',knowledgePointIds:['test-only'],options:[{label:'A',text:'TAP1'},{label:'B',text:'x'}],scoringRule:{type:'single',acceptedOptionLabels:['A']}} as Question
const run=begin('test',false,[q],[[]],1,'range')
run.finished=Date.now()
const a=grade(run,0,'d',false)
const changes=[event('a',{ids:[q.id],toggle:['收藏',true]}),event('b',{ids:[q.id],note:{paths:['生物化學/甲/乙','免疫學/丙/丁'],text:'notes'}})]
it('restores answers from unordered journal events and detects divergent submissions',()=>{
 const answer={selected:['D'],ms:3412,confidence:3 as const}
 const start=event('a',{sheet:{...run,finished:undefined}})
 const step=event('a',{step:{id:run.id,pos:0,index:0,paused:true,revision:1,answer}})
 const journal=replay([step,start,step])
 expect(journal.runs[0].answers[0]).toEqual(answer)
 const one=event('a',{finish:run},'finish-'+run.id),two=event('b',{finish:{...run,answers:[answer]}},one.eventId)
 const result=mergeSyncEventLogs([one],[two])
 expect(result.conflicts).toHaveLength(1);expect(result.mergedEvents).toHaveLength(1)
})
it('merges named tags, preserves old notes and resets manual tags independently',()=>{
 const ordered=[...changes,event('b',{tag:{id:'收藏',name:'收藏',removed:true,merge:'重要考點',color:'#123456'}}),event('a',{ids:[q.id],note:{text:'updated'}})]
 const j=replay(ordered.map((e,i)=>({...e,createdAt:String(i)})))
 expect(j.notes.get(q.id)?.manual).toEqual(['重要考點'])
 expect(j.notes.get(q.id)?.previous).toContain('notes')
})
it('wraps long multilingual cards without dropping any characters',()=>{
 const para='複習 β→α Ca²⁺'.repeat(500),lines=wrap(para,26)
 expect(lines.length).toBeGreaterThan(100)
 expect(lines.join('')).toEqual(para)
 expect(Math.max(...lines.map(x=>x.length))).toBeLessThan(43)
})
const rows=catalogue([q],[],[],[a],[],replay(changes))
it('combines fields, detects synonyms and separates MHC I and II',()=>{
 for(const text of ['尿素循環 tap1','mhc ii','notes','tap-1','收藏'])expect(select(rows,{...empty,text})).toHaveLength(1)
 for(const text of ['mhc class i','urea unknown'])expect(select(rows,{...empty,text})).toHaveLength(0)
 expect(select(rows,{...empty,text:'urea unknown',any:true})).toHaveLength(1)
})
it('keeps paths correlated and samples a unique identity',()=>{
 expect(select(rows,{...empty,courses:['生物化學'],chapters:['免疫學 / 丙 / 丁']})).toHaveLength(0)
 expect(sample([...rows,...rows],defaults)).toHaveLength(1)
 expect(()=>sample(rows,{...defaults,quotas:'免疫學=2'})).toThrow()
})
it('retains independent edits during event replay and respects tombstones',()=>{
 const remote=mergeSyncEventLogs(changes,[changes[0]]);expect(remote.mergedEvents).toHaveLength(2)
 const c=event('a',{ids:[q.id],toggle:['收藏',false]});c.createdAt='2099'
 const j=replay([c,...changes]);expect(j.notes.get(q.id)?.manual).toEqual([]);expect(j.notes.get(q.id)?.text).toBe('notes')
})
it('requires unassisted delayed success after an error',()=>{
 const b={...a,creditType:'earned' as const,isCorrect:true,confidence:1 as const,createdAt:new Date(Date.now()+1000).toISOString()}
 const r=catalogue([q],[],[],[{...a,confidence:3},b],[],replay([]))[0]
 expect(r.auto).toEqual(['高信心答錯','猜對但不熟']);expect(r.mastered).toBe(false)
 const c={...b,confidence:2 as const,createdAt:new Date(Date.now()+day*2).toISOString()}
 expect(catalogue([q],[],[],[a,b,c],[],replay([]))[0].mastered).toBe(true)
 expect(stat([a,b,c])).toContain('2/3')
})
it('submits once with unknown confidence and preserves the grading snapshot',async()=>{
 expect(a.confidence).toBeNull()
 expect((await Promise.all([submit(run,'a'),submit(run,'b')])).filter(Boolean)).toHaveLength(1)
 expect(await db.attempts.count()).toBe(1)
 expect(replay(await events()).runs[0].questions[0].scoringRule).toEqual(q.scoringRule)
})
