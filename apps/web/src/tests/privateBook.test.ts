import {it,expect} from 'vitest'
import {compose} from '../engines/privateBook'
const ref={title:'test',material:'m',version:'1',at:'Line 1'}
it('retains citations, invalidates review when sources change and preserves separate notes',async()=>{
 const a=await compose([{ref,text:'abc'}])
 a[0].verified=true;a[0].note='memo'
 const b=await compose([{ref,text:'abc'},{ref:{...ref,version:'2'},text:'abc'}],a)
 expect(b).toHaveLength(1)
 expect(b[0].refs).toHaveLength(2)
 expect(b[0].verified).toBe(false)
 expect(b[0].note).toBe('memo')
 expect(a[0].refs).toHaveLength(1)
 expect((await compose([{ref,text:'xyz'}],a))[0].note).toBe('')
})
it('rejects empty or cancelled drafts',async()=>{
 await expect(compose([])).rejects.toThrow()
 await expect(compose([{ref,text:'abc'}],[],AbortSignal.abort())).rejects.toThrow()
})
import {unpackBook} from '../engines/bookDrive'
import {hash} from '../engines/privateBook'
it('validates private chapter integrity, owner, notes and sources',async()=>{
 const parts=await compose([{ref,text:'sample'}])
 parts[0].note='remember'
 const raw=JSON.stringify({id:'chapter',account:'one',title:'x',time:1,parts})
 const sha=await hash(raw)
 expect((await unpackBook(raw,'one',sha)).parts[0].note).toBe('remember')
 await expect(unpackBook(raw,'two',sha)).rejects.toThrow()
 await expect(unpackBook(raw+' ','one',sha)).rejects.toThrow()
 const broken=raw.replace('"refs":','"missing":')
 await expect(unpackBook(broken,'one',await hash(broken))).rejects.toThrow()
})
import {studyIndex} from '../engines/studyIndex'
it('counts distinct passages, keeps negation and avoids inferring exam frequency',async()=>{
 const data=await compose([{text:'RNA RNA processing',ref:{...ref,at:'頁 1'}},{text:'RNA synthesis',ref:{...ref,at:'頁 2'}},{text:'不會考',ref:{...ref,at:'字幕 1 · 否定（待核對）',seconds:0}}])
 const study=studyIndex(data)
 expect(study.guide).toHaveLength(2)
 expect(study.cards).toEqual([{word:'RNA',indices:[0,1]}])
 expect(study.highlights[0].context).toEqual(['不會考'])
})
