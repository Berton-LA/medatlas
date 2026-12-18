import 'fake-indexeddb/auto'
import {it,expect} from 'vitest'
import {readExamPack} from '../engines/privateExam'
import {hash} from '../engines/privateBook'
import {decodePack} from '../components/ExamTransfer'
import {linkBatch} from '../engines/stemLinks'
import type {Question,KnowledgePoint} from '../types/models'
const row={stem:'test',options:['a','b'],concept:'topic',figure:false}
const paper={title:'sample',sitting:'test',year:2025,file:'test-file-1234',kind:'original',review:'checked-key',holdout:false,withheldFigures:1,key:'AB',rows:[{...row,number:1,figure:true},{...row,number:2}]}
const raw=JSON.stringify({format:'school-key-v1',papers:[paper]})
it('preserves original numbers and answers excluding declared image holds',async()=>{
 const pack=await readExamPack(raw)
 expect(pack.questions).toHaveLength(1)
 expect(pack.questions[0].originalNumber).toBe(2)
 expect(pack.questions[0].originalAnswerLabels).toEqual(['B'])
 await expect(readExamPack(raw.replace('"withheldFigures":1','"withheldFigures":2'))).rejects.toThrow()
})
it('checks digest and connected owner before importing Drive data',async()=>{
 const sha=await hash(raw)
 await expect(decodePack(raw,'local',sha)).rejects.toThrow()
 await expect(decodePack(raw+' ','acct_a',sha)).rejects.toThrow()
 expect((await decodePack(raw,'acct_a',sha)).pack.questions).toHaveLength(1)
})
it('does not promote distractors, substrings or ambiguous terms',async()=>{
 const points=[{id:'a',titleZh:'端粒酶',titleEn:'telomerase',keyTermsEn:['shared']},{id:'b',titleZh:'染色質',titleEn:'chromatin',keyTermsEn:['shared']}] as KnowledgePoint[]
 const qs=['shared','telomerases','染色質與Telomerase'].map((stem,i)=>({stem,id:String(i),options:[{text:'chromatin'}]})) as Question[]
 const results=await linkBatch(qs,points,new AbortController().signal,()=>{})
 expect(results.map(r=>r.qid)).toEqual(['2'])
 expect(results[0].matches).toHaveLength(2)
})
