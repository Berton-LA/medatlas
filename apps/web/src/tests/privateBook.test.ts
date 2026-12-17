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
