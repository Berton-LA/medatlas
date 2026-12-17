import {it,expect} from 'vitest'
import {chapterBank} from '../engines/chapterBank'
import type {Question,ExamPaper} from '../types/models'
const paper={id:'p',examInstanceId:'exam',category:'school',subject:'INT'} as ExamPaper
const q={id:'a',examInstanceId:'exam',examPaperId:'p',originalNumber:3,reviewStatus:'approved',sourceCategory:'school_past',stem:'test',options:[{label:'A'},{label:'B'}],scoringRule:{acceptedOptionLabels:['A']}} as Question
it('counts one approved original per sitting, subject and number',()=>{
 expect(chapterBank([q,{...q,id:'b',examPaperId:'copy'},{...q,originalNumber:4}],[paper,{...paper,id:'copy'}])).toHaveLength(2)
})
it('excludes untrusted, variant, mismatched and reserved items',()=>{
 expect(chapterBank([{...q,isTestFixture:true},{...q,parentQuestionId:'b'},{...q,examInstanceId:'other'},{...q,sourceCategory:'note_concept'}],[paper])).toEqual([])
 expect(chapterBank([q],[{...paper,holdoutForMock:true}])).toEqual([])
})
import {schoolAudit,questionMatch} from '../engines/chapterBank'
it('separates reserved school material and excludes substring noise',()=>{
 expect(schoolAudit([q],[{...paper,holdoutForMock:true}])).toContain('保留模考 1')
 expect(questionMatch('internal journal','RNA')).toBe(false)
 expect(questionMatch('mRNA and tRNA','RNA')).toBe(true)
})
