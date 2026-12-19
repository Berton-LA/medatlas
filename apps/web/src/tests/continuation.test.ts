import 'fake-indexeddb/auto'
import {expect,it} from 'vitest'
import {candidates,contextModel} from '../engines/conceptLinks'
import {extract} from '../engines/privateBook'
import type {Question,KnowledgePoint} from '../types/models'
const points=[{id:'a',titleZh:'端粒酶',titleEn:'',keyTermsEn:[]}] as unknown as KnowledgePoint[]
const rows=[{id:'q',stem:'Telomerase',knowledgePointIds:[],sourceCategory:'moex_official'},
 {id:'d',stem:'test',options:[{text:'telomerase'}],knowledgePointIds:[],sourceCategory:'moex_official'}] as unknown as Question[]
it('reuses only unchanged, same-owner bilingual candidates',async()=>{
 const scan=(owner:string,q=rows)=>candidates(q,points,owner,new AbortController().signal,()=>{})
 expect((await scan('a')).output.map(r=>r.qid)).toEqual(['q'])
 expect((await scan('a')).reused).toEqual(2)
 expect((await scan('b')).reused).toEqual(0)
 expect((await scan('a',rows.map(r=>({...r,stem:'changed'})))).output).toEqual([])
})
it('uses shared contexts only from linked school stems',()=>{
 const score=contextModel([{stem:'alpha beta gamma delta',sourceCategory:'school_past',knowledgePointIds:['a']}] as unknown as Question[])
 expect(score('alpha beta gamma')).toHaveLength(1)
 expect(score('alpha')).toHaveLength(0)
})
it('preserves low confidence OCR pages and rejects missing page numbers',async()=>{
 const read=(n:number)=>extract({name:'test.maocr',arrayBuffer:async()=>new TextEncoder().encode(JSON.stringify({
  format:'medatlas-ocr-v1',title:'example',version:'a'.repeat(64),pages:[{page:n,status:'review',text:''}]})).buffer} as File)
 expect((await read(1))[0].text).toContain('待判讀')
 await expect(read(2)).rejects.toThrow()
})
