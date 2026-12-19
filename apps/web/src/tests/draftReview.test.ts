import {expect,it} from 'vitest'
import {reviewDraft} from '../engines/draftReview'
import type {Passage} from '../engines/privateBook'
it('flags unsupported figures, term and altered quotes without approving',()=>{
 const p={original:'Original term at 12.5%',verified:false,lesson:{draft:{guide:'overview',term:'TERM',body:'12.5%',quote:'Original term',recall:'why?'}}} as Passage
 expect(reviewDraft(p)).toEqual([])
 Object.assign(p.lesson!.draft,{term:'absent',body:'2.5% and 12.5',quote:'changed'})
 expect(reviewDraft(p)).toHaveLength(3)
 expect(p.verified).toBe(false)
})
