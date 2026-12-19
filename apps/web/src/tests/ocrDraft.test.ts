import {it,expect} from 'vitest'
import {compose,extract,hash} from '../engines/privateBook'
const text='A passage with a traceable quote.'
async function read(quote:string){
 const page={page:1,text,status:'ocr',digest:await hash(text),draft:{guide:'guide',body:'body',term:'passage',recall:'why?',quote,stage:'external'}}
 const data={format:'medatlas-ocr-v1',title:'chapter',version:'a'.repeat(64),pages:[page]}
 return extract({name:'chapter.maocr',arrayBuffer:async()=>new TextEncoder().encode(JSON.stringify(data)).buffer} as File)
}
it('imports only source-bound draft fields as unverified and retains local edits',async()=>{
 const rows=await read('a traceable quote')
 const [part]=await compose(rows)
 expect(part.lesson?.draft.body).toBe('body')
 expect(part.lesson?.draft).not.toHaveProperty('stage')
 expect(part.verified).toBe(false)
 part.lesson!.draft.body='edited'
 expect((await compose(rows,[part]))[0].lesson?.draft.body).toBe('edited')
})
it('rejects unsupported quotes',async()=>{
 await expect(read('not a traceable quote')).rejects.toThrow(/引文/)
})
