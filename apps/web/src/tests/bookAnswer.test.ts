import 'fake-indexeddb/auto'
import {it,expect} from 'vitest'
import {MedAtlasDatabase} from '../db/medatlasDb'
import type {Question,ExamPaper} from '../types/models'
import {recordBookAnswer} from '../engines/bookAnswer'
it('writes an attempt, error and FSRS once, blocks repeat credit, rolls back stale answers',async()=>{
 const db=new MedAtlasDatabase('exercise-'+crypto.randomUUID())
 const paper={id:'p',examInstanceId:'exam',category:'school',subject:'INT'} as ExamPaper
 const q={id:'a',examInstanceId:'exam',examPaperId:'p',originalNumber:3,knowledgePointIds:['k'],reviewStatus:'approved',sourceCategory:'school_past',stem:'test',options:[{label:'A'},{label:'B'}],scoringRule:{type:'single',acceptedOptionLabels:['A']}} as Question
 try{
  await db.examPapers.put(paper);await db.questions.put(q)
  const run=(id:string,answer:string)=>recordBookAnswer(db,q,'test',[answer],3,'confusion',id,Date.now())
  await Promise.all([run('one','B'),run('one','B')])
  expect(await db.attempts.count()).toBe(1)
  expect((await db.attempts.get('one'))?.creditType).toBe('incorrect')
  expect(await db.syncEvents.count()).toBe(2)
  const prev=await db.srsStates.get('k')
  expect(prev?.fsrsState).toBeDefined()
  await run('two','A')
  expect(await db.srsStates.get('k')).toEqual(prev)
  expect((await db.attempts.get('two'))?.mode).toBe('wrong_review')
  await db.questions.put({...q,reviewStatus:'draft'} as Question)
  await expect(run('three','B')).rejects.toThrow()
  expect(await db.attempts.count()).toBe(2)
 }finally{await db.delete()}
})
it('keeps a standalone review card for unmapped questions',async()=>{
 const db=new MedAtlasDatabase('solo-'+crypto.randomUUID())
 const paper={id:'p',examInstanceId:'exam',category:'school',subject:'INT'} as ExamPaper
 const q={id:'b',examInstanceId:'exam',examPaperId:'p',originalNumber:4,knowledgePointIds:[] as string[],reviewStatus:'approved',sourceCategory:'school_past',stem:'test',options:[{label:'A'},{label:'B'}],scoringRule:{type:'single',acceptedOptionLabels:['A']}} as Question
 try{
  await db.examPapers.put(paper);await db.questions.put(q)
  await recordBookAnswer(db,q,'test',['B'],2,undefined,'one',Date.now())
  expect((await db.attempts.get('one'))?.knowledgePointIds).toEqual([])
  expect((await db.srsStates.get('book-question:b'))?.fsrsState).toBeDefined()
 }finally{await db.delete()}
})
