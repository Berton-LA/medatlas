import {useEffect} from 'react'
import {liveQuery} from 'dexie'
import {events,replay,submit} from '../engines/coach'

// When the bank is open CoachExam owns the live clock. Elsewhere only a
// persisted deadline can trigger submission. Reopening the PWA catches up.
export function ExamDeadline({device,refresh}:{device:string;refresh:()=>Promise<void>}){
 useEffect(()=>{
  let timer=0,alive=true
  const sub=liveQuery(events).subscribe(rows=>{
   clearTimeout(timer)
   const run=replay(rows).runs.filter(r=>!r.finished&&r.end).sort((a,b)=>a.end!-b.end!)[0]
   if(!run)return
   const check=async()=>{
    if(!alive)return
    const left=run.end!-Date.now()
    if(left>0){timer=window.setTimeout(check,Math.min(left,60000));return}
    const key='coach-time-'+device+'-'+run.id
    try{
     const [i,ms,rev]=JSON.parse(localStorage.getItem(key)||'[]')
     if(i===run.index&&rev===run.revision)run.answers[i].ms=Math.max(ms,run.answers[i].ms)
    }catch{/* persisted checkpoint */}
    try{
     if(await submit({...run,finished:run.end},device)&&alive)await refresh()
    }catch{if(alive)timer=window.setTimeout(check,30000)}
   }
   void check()
  })
  return()=>{alive=false;clearTimeout(timer);sub.unsubscribe()}
 },[device,refresh])
 return null
}
