import {it,expect} from 'vitest'
import {distributional} from '../engines/conceptLinks'
import type {Question} from '../types/models'
it('links stems via shared context, excludes distractors and honours cancellation',async()=>{
 const stems=['alpha marker context','bravo marker context','alpha marker context north south eastern western','alpha marker context north south eastern western','bravo marker context north south eastern western','bravo marker context north south eastern western',...Array(64).fill('unrelated')]
 const bank=stems.map((stem,i)=>({id:String(i),stem,sourceCategory:i?'moex_official':'school_past',knowledgePointIds:i?[]:['topic'],options:[{text:'alpha'}]})) as Question[]
 const ctrl=new AbortController()
 const match=await distributional(bank,ctrl.signal)
 expect(match('1')[0]?.id).toBe('topic')
 expect(match('9')).toEqual([])
 ctrl.abort()
 await expect(distributional(bank,ctrl.signal)).rejects.toThrow()
})

it('rejects an ambiguous shared word even when its neighbour vector is identical',async()=>{
 const stems=['plasma cholesterol','plasma cell',...Array(4).fill('plasma lipids factor transport pathway'),...Array(60).fill('other')]
 const bank=stems.map((stem,i)=>({id:String(i),stem,sourceCategory:i?'moex_official':'school_past',knowledgePointIds:i?[]:['topic']})) as Question[]
 expect((await distributional(bank,new AbortController().signal))('1')).toEqual([])
})
