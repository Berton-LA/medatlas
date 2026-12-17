import {it,expect,vi} from 'vitest'
import {batch,type Card,type Stats} from '../components/qwenPractice'
import {ServiceError} from '../components/VisionConnection'
import {chooseRound} from '../engines/unitPractice'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
const cards:Card[]=Array.from({length:22},(_,i)=>({s:{id:String(i)} as Spec}))
const scope={questions:[],points:[]}
it('selects a full round after filtering out held slides, not before',()=>{
 const ready=cards.filter((_,i)=>i%2===0).map(c=>c.s)
 const round=chooseRound(ready,10,false)
 expect(round).toHaveLength(10)
 expect(round.at(-1)?.id).toBe('18')
 expect(round.every(s=>Number(s.id)%2===0)).toBe(true)
})
it('keeps the specific failure even when later images succeed',async()=>{
 let last:Stats|undefined
 await batch(cards.slice(0,3),scope,'qwen3-vl:4b',new AbortController().signal,s=>{last=s},async card=>{
   if(card===cards[1])throw Error('incomplete')
   return 'cached'
 })
 expect(last?.lastFailure).toBe(cards[1])
 expect(last?.done).toBe(3)
 expect(last?.failed).toBe(1)
})
it('reports the interrupted image before stopping the batch',async()=>{
 const notify=vi.fn()
 await expect(batch(cards,scope,'qwen3-vl:4b',new AbortController().signal,notify,async card=>{
   if(card===cards[1])throw new ServiceError('interrupted')
   return 'cached'
 })).rejects.toThrow('interrupted')
 expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({done:2,failed:1,lastFailure:cards[1]}))
})
