import {it,expect} from 'vitest'
import {sprint} from '../engines/bookSprint'
import type {Question,AttemptRecord} from '../types/models'
it('deduplicates event replays and ranks confidence errors independently of frequency',()=>{
 const bank=['a','b'].map(id=>({id,knowledgePointIds:[]} as unknown as Question))
 const miss={eventId:'event',questionId:'b',creditType:'incorrect',confidence:3} as AttemptRecord
 const result=sprint(bank,[miss,miss,{...miss,eventId:'bonus',creditType:'bonus_all_credit'}],[],0)
 expect(result[0]).toMatchObject({q:{id:'b'},misses:1,confident:1,n:1})
 expect(result[1].n).toBe(0)
})
