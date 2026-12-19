import {it,expect} from 'vitest'
import {distributional} from '../engines/conceptLinks'
import type {Question} from '../types/models'
it('links stems via shared context, excludes distractors and honours cancellation',async()=>{
 const stems=['alpha','bravo','alpha north south eastern western','alpha north south eastern western','bravo north south eastern western','bravo north south eastern western',...Array(40).fill('unrelated')]
 const bank=stems.map((stem,i)=>({id:String(i),stem,sourceCategory:i?'moex_official':'school_past',knowledgePointIds:i?[]:['topic'],options:[{text:'alpha'}]})) as Question[]
 const ctrl=new AbortController()
 const match=await distributional(bank,ctrl.signal)
 expect(match('1')[0]?.id).toBe('topic')
 expect(match('9')).toEqual([])
 ctrl.abort()
 await expect(distributional(bank,ctrl.signal)).rejects.toThrow()
})
