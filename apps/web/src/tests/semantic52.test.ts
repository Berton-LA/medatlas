import {it,expect} from 'vitest'
import {bilingual,contextModel} from '../engines/conceptLinks'
import {scanStem,terms} from '../engines/stemLinks'
import type {Question,KnowledgePoint} from '../types/models'
it('maps translated names and avoids partial Latin words',()=>{
 const d=terms(bilingual([{id:'a',titleZh:'粒線體DNA'},{id:'b',titleZh:'PCR'}] as KnowledgePoint[]))
 expect(scanStem('mtDNA polymerase chain reaction',d).map(x=>x.id)).toEqual(['a','b'])
 expect(scanStem('notmtDNA',d)).toEqual([])
})
it('requires shared context and ignores options',()=>{
 const infer=contextModel([{sourceCategory:'school_past',knowledgePointIds:['a'],stem:'mtDNA repair',options:[{text:'polymerase chain reaction'}]}] as Question[])
 expect(infer('粒線體DNA repair')[0]?.id).toBe('a')
 expect(infer('polymerase chain reaction')).toEqual([])
})
