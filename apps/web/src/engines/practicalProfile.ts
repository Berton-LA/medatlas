import {stratify} from './smartDeck'
import type {Attempt} from './atlasTargets'
import {planKey,parsePlan,studyTasks,forGroup,isExam,labFor,taipeiDay,delta} from './studyPlan'
import {mergeM125} from './m125'

const day=(utc:string)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date(utc))
const pct=(n:number,d:number)=>d?Math.round(n*100/d)+'% ('+n+'/'+d+')':'待累積'
export const accuracy=(a:Attempt[])=>pct(a.filter(x=>x.outcome==='correct').length,a.length)
const spell=(x:Attempt)=>{
 const a=x.userAnswer?.trim().toLowerCase(),b=x.expectedAnswer?.trim().toLowerCase()
 if(!a||!b||a===b||x.outcome==='correct'||!(/^[a-z -]{4,}$/.test(a)&&/^[a-z -]{4,}$/.test(b)))return false
 let p=0
 while(a[p]===b[p])p++
 return a.slice(p+1)===b.slice(p)||a.slice(p)===b.slice(p+1)||a.slice(p+1)===b.slice(p+1)
}
export function profile(rows:Attempt[]){
 const raw=[...new Map(rows.filter(r=>(r.mode==='ospe_exam'||r.mode==='ospe_practice')&&r.structureKey&&stratify(r)!=='單元分類'&&r.expectedAnswer&&Number.isFinite(Date.parse(r.createdAt))).map(r=>[r.id,r])).values()]
 const valid=raw.filter(r=>!r.needsManualReview&&r.outcome!=='partial').sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt))
 const skills=new Map<string,Attempt[]>(),pairs=new Map<string,number>(),seen=new Set<string>(),offsets:number[]=[]
 const retention:Record<number,Attempt[]>={1:[],7:[]}
 for(const x of valid){
  const channel=stratify(x)
  const id=JSON.stringify([x.courseId,x.structureKey,channel])
  const list=skills.get(id)||[]
  if(x.outcome==='incorrect'&&x.userAnswer?.trim()&&channel!=='反向定位'){
   const pair=x.expectedAnswer+' → '+x.userAnswer.slice(0,80)
   pairs.set(pair,(pairs.get(pair)||0)+1)
  }
  const snap=x.reviewSnapshot,c=snap?.click
  if(channel==='反向定位'&&c&&snap.pins?.length){
   const distance=Math.min(...snap.pins.map(t=>Math.hypot(c.u-t.u,c.v-t.v)))
   if(Number.isFinite(distance))offsets.push(distance)
  }
  const date=day(x.createdAt)
  if(!seen.has(id+date)){
   for(const days of [1,7])if(list.some(v=>delta(day(v.createdAt),date)===days&&v.outcome==='correct'))retention[days].push(x)
   seen.add(id+date)
  }
  list.push(x);skills.set(id,list)
 }
 const rank=[...skills.entries()].map(([id,a])=>({id,name:a.at(-1)!.expectedAnswer,channel:stratify(a[0]),n:a.length,score:accuracy(a),
   wrong:a.filter(x=>x.outcome!=='correct').length,high:a.filter(x=>x.confidence===3&&x.outcome==='incorrect').length}))
   .sort((a,b)=>b.high-a.high||b.wrong-a.wrong||a.n-b.n)
 return {n:valid.length,total:accuracy(valid),newImage:accuracy(valid.filter(x=>x.isUnseenImage)),known:accuracy(valid.filter(x=>!x.isUnseenImage)),
  days:[accuracy(retention[1]),accuracy(retention[7])],rank,matrix:[...pairs].sort((a,b)=>b[1]-a[1]),
  slips:raw.filter(spell).length,uncertain:valid.filter(x=>x.confidence===1).length,high:rank.reduce((n,r)=>n+r.high,0),
  seconds:valid.length?(valid.reduce((s,x)=>s+x.durationMs,0)/1000/valid.length).toFixed(1):'—',
  offset:offsets.length?(offsets.reduce((a,b)=>a+b,0)/offsets.length*100).toFixed(1)+'% · '+offsets.length+' 次':'—'}
}
export function agendaFor(course:string){
 const today=taipeiDay()
 try{
  const saved=localStorage.getItem(planKey)
  const personal=saved?parsePlan(saved).entries:[]
  const p=JSON.parse(localStorage.getItem(planKey+'.M125')||'{}')
  const progress=JSON.parse(localStorage.getItem(planKey+'.progress')||'{}')
  const rows=p.enabled?mergeM125(personal,p.adopt||{}).rows:personal
  const lessons=forGroup(rows,p.enabled?p.groups||{}:progress.groups||{})
  const exam=lessons.filter(e=>isExam(e)&&(!labFor(e)||labFor(e)===course)&&e.date>=today).sort((a,b)=>a.date.localeCompare(b.date))[0]
  const tasks=studyTasks(lessons,today).filter(t=>!progress.done?.includes(t.id)&&(!labFor(t.e)||labFor(t.e)===course))
  return {exam,tasks,days:exam?delta(today,exam.date):Infinity}
 }catch{return {tasks:[],days:Infinity,exam:undefined}}
}
