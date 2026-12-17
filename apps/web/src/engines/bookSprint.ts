import type {Question,AttemptRecord,SrsState} from '../types/models'
import {high,guess,wrong} from './coach'
export function sprint(bank:Question[],attempts:AttemptRecord[],states:SrsState[],now:number){
 const due=new Set(states.filter(s=>Date.parse(s.dueAt)<=now).map(s=>s.knowledgePointId))
 const seen=new Set<string>(),history=new Map<string,AttemptRecord[]>()
 for(const a of attempts){
  const key=a.eventId||a.id
  if(seen.has(key)||a.creditType==='bonus_all_credit')continue
  seen.add(key)
  const group=history.get(a.questionId)||[]
  group.push(a);history.set(a.questionId,group)
 }
 return bank.map(q=>{
  const rows=history.get(q.id)||[]
  const misses=rows.filter(wrong).length,confident=rows.filter(high).length,guesses=rows.filter(guess).length
  const overdue=q.knowledgePointIds.length?q.knowledgePointIds.some(k=>due.has(k)):due.has('book-question:'+q.id)
  return {q,misses,confident,guesses,overdue,n:rows.length}
 }).sort((a,b)=>b.confident-a.confident||Number(b.overdue)-Number(a.overdue)||b.misses-a.misses||b.guesses-a.guesses)
}
