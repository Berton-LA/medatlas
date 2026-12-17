import {day,canonical,high,wrong,earned,median,group,type Row,type Change,event} from './coach'
import {stratify,type Course} from './smartDeck'
import {mergeM125} from './m125'
import {planKey,parsePlan,studyTasks,forGroup,delta,isExam,taipeiDay,type Group,type Lesson} from './studyPlan'
import {scheduleKnowledgePointReview} from './srsEngine'
import {db} from '../db/medatlasDb'
import type {AttemptRecord as Attempt,SyncEvent} from '../types/models'
import type {LabPracticeAttempt} from '../types/labModels'

export const lengths=[5,10,15,25,50,90]
export const causes=['知識不足','概念混淆','空間定位錯誤','影像特徵辨認錯誤','英文名稱錯誤','粗心','時間不足']
export const themes={
 BINF:/binf|宿主防禦|免疫|抗原|\bmhc\b|immun/i,
 BPUL:/bpul|呼吸|肺|pulmon|spirom|\babg\b/i,
 組織學:/組織學|histo/i,病理學:/病理|patholog/i,大體解剖:/大體|gross.?anat/i,神經解剖:/神經解剖|neuro.?anat/i
}
export const routes:Record<string,Course>={BINF:'immuno_micro',BPUL:'physiology',組織學:'histology',病理學:'pathology',大體解剖:'gross_anatomy',神經解剖:'neuro_anatomy'}
export const total=(minutes:number)=>Math.min(10,Math.ceil(minutes/2))
export function calendar(group:Group='',day=taipeiDay()){
 const read=(suffix:string)=>{try{return JSON.parse(localStorage.getItem(planKey+suffix)||'{}')||{}}catch{return {}}}
 const m=read('.M125'),p=read('.progress')
 let personal:Lesson[]=[],invalid=false
 try{const raw=localStorage.getItem(planKey);if(raw)personal=parsePlan(raw).entries}catch{invalid=true}
 const {rows,pending}=mergeM125(personal,m.adopt||{})
 const groups={...(p.groups||{}),...(m.enabled?m.groups:{})}
 if(group)for(const k of ['生理','體育','微免'])groups[k]=group
 const preview=!m.enabled&&!personal.length
 const list=forGroup(m.enabled||preview?rows:personal,groups)
 const tasks=studyTasks(list,day),done=Array.isArray(p.done)?p.done:[]
 const next=list.filter(e=>isExam(e)&&e.date>=day).sort((a,b)=>a.date.localeCompare(b.date))[0]
 return {day,next,invalid,preview,pending:m.enabled||preview?pending.length:0,tasks:tasks.filter(t=>!done.includes(t.id)),finished:tasks.filter(t=>done.includes(t.id)).length}
}
export type Filter={subject:string;block:string;topic:string;source:string;level:string;past:string;percent:number;date:string;weighted:boolean}
export const initial:Filter={subject:'',block:'',topic:'',source:'',level:'',past:'',percent:40,date:'',weighted:true}
export function compose(rows:Row[],f:Filter,n:number,recalls:Log[]=[],today=taipeiDay()){
 const term=f.topic.normalize('NFKC').trim().toLowerCase()
 const test=themes[f.block as keyof typeof themes]
 const seen=new Set([...rows.filter(r=>r.last).map(r=>canonical(r.q)),...recalls.map(r=>r.question)])
 const shown=new Set(recalls.map(x=>x.question))
 for(const row of rows)if(shown.has(row.q.id))seen.add(canonical(row.q))
 const fresh=(r:Row)=>!seen.has(canonical(r.q))&&!seen.has(r.q.id)
 const available=rows.filter(r=>r.usable&&r.paper&&!r.q.officialEvidence?.missing&&
  (!f.subject||r.courses.includes(f.subject))&&(!f.source||f.source===r.q.sourceCategory)&&(!f.level||Number(f.level)===r.q.difficulty)&&
  (!test||test.test(r.words))&&(!term||r.words.includes(term))&&
  (!f.past||f.past==='new'&&fresh(r)||f.past==='wrong'&&!!r.misses.length||f.past==='high'&&r.misses.some(high)||
    f.past==='weak'&&!r.mastered&&!!r.history.length||f.past==='due'&&r.due&&Date.parse(r.due)<=Date.now()))
 const days=f.date?delta(today,f.date):Infinity
 const score=(r:Row)=>f.weighted?r.priority+(days>=0&&days<=7?((r.misses.length+Number(r.history.some(high)))*2+Math.min(3,r.frequency))/(1+days):0):0
 const byId=new Map<string,Row>()
 for(const r of available.sort((a,b)=>score(b)-score(a)))if(!byId.has(canonical(r.q)))byId.set(canonical(r.q),r)
 const pool=[...byId.values()],size=Math.max(0,Math.min(10,n,pool.length)),quota=Math.round(size*f.percent/100)
 const first=pool.filter(fresh).slice(0,quota),old=pool.filter(r=>!fresh(r)).slice(0,size-first.length)
 const deck=[...first,...old,...pool.filter(r=>fresh(r)&&!first.includes(r)).slice(0,size-first.length-old.length)].sort((a,b)=>score(b)-score(a))
 return {pool,deck,unseen:deck.filter(fresh).length}
}
export type Log={id:string;question:string;time:string;hints:number;confidence:1|2|3;reason:string;passed:boolean;oral:boolean;ms:number;next:string}
export type Route={minutes:number;group:Group;f:Filter;drill:string;course:Course;count:number}
export type Learning={log?:Log;route?:Route;reason?:{attempt:string;why:string};read?:{key:string;done:boolean}}
export function diary(rows:SyncEvent[]){
 const logs:Log[]=[],reasons=new Map<string,string>(),seen=new Set<string>(),pages=new Set<string>()
 let route:Route|undefined
 for(const e of rows.slice().sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.eventId.localeCompare(b.eventId))){
  const l=(e.payload as Change)?.learning
  if(!l||e.entityType!=='coach'||seen.has(e.eventId))continue
  seen.add(e.eventId)
  if(l.log)logs.unshift(l.log)
  if(l.reason)reasons.set(l.reason.attempt,l.reason.why)
  if(l.route)route=l.route
  if(l.read){if(l.read.done)pages.add(l.read.key);else pages.delete(l.read.key)}
 }
 return {logs,reasons,route,pages}
}
export const recallKey=(id:string)=>'retrieval/'+id
export async function schedule(device:string,r:Row,entry:Omit<Log,'next'>){
 const id=recallKey(r.q.id),key='recall-'+entry.id
 return db.transaction('rw',db.srsStates,db.syncEvents,db.questions,async()=>{
  if(await db.syncEvents.get(key))throw Error('本次回想已儲存')
  const fresh=await db.questions.get(r.q.id)
  if(!fresh||fresh.reviewStatus!=='approved'||JSON.stringify(fresh)!==JSON.stringify(r.q))throw Error('題目版本變更，請重新載入')
  const prev=await db.srsStates.get(id)
  const sure=entry.confidence===3&&entry.passed&&!entry.hints
  const {nextState}=scheduleKnowledgePointReview(prev,{knowledgePointId:id,recallPassed:sure,variantQuestionCorrect:false,usedHint:!!entry.hints,creditType:entry.passed?'earned':'incorrect',exposureType:'seen_similar',nowIso:entry.time})
  // Self assessment is separate from question and structure mastery.
  if(!sure)nextState.dueAt=new Date(Date.parse(entry.time)+day).toISOString()
  const log={...entry,next:nextState.dueAt}
  await db.srsStates.put(nextState)
  await db.syncEvents.bulkAdd([event(device,{learning:{log}},key),{...event(device,{},key+'-srs'),entityType:'srs_state',entityId:id,payload:nextState}])
  return log
 })
}
export type Hit={id:string;date:number;skill:string;name:string;unit:string;ms:number;ok:boolean;high:boolean;confused:string;hint:boolean;key:string}
export function history(written:Attempt[],images:LabPracticeAttempt[],rows:Row[]):Hit[]{
 const byId=new Map(rows.map(r=>[r.q.id,r]))
 const data:Hit[]=[]
 for(const a of written){
  const r=byId.get(a.questionId)
  if(!r||a.mode==='spotter'||!wrong(a)&&!earned(a))continue
  data.push({id:a.id,key:canonical(r.q),date:Date.parse(a.createdAt),skill:'筆試',unit:r.chapters[0],ms:a.durationMs,ok:earned(a),high:high(a),hint:a.usedHint,name:r.concepts[0]||r.q.stem.slice(0,44),confused:''})
 }
 for(const a of images){
  if(a.needsManualReview)continue
  data.push({id:a.id,key:a.structureKey,date:Date.parse(a.createdAt),skill:stratify(a),unit:a.unitName||a.courseId,ms:a.durationMs,ok:a.outcome==='correct',high:a.outcome!=='correct'&&a.confidence===3,hint:a.usedHintsCount>0,name:a.expectedAnswer||a.structureKey,confused:a.outcome==='incorrect'?a.confusedWithLabel||a.userAnswer:''})
 }
 return [...new Map(data.map(a=>[a.id,a])).values()].sort((a,b)=>a.date-b.date)
}
export function retention(rows:Hit[],gap:number){
 const pairs:Hit[]=[]
 for(const list of group(rows,a=>[JSON.stringify([a.skill,a.key])]).values()){
  const first=list.find(a=>a.ok&&!a.hint)
  if(!first)continue
  const next=list.find(a=>a.date-first.date>=gap*day)
  if(next&&next.date-first.date<(gap+1)*day&&!next.hint)pairs.push(next)
 }
 return [pairs.filter(a=>a.ok).length,pairs.length] as const
}
export function analyse(data:Hit[]){
 const lines=[...group(data,a=>[a.unit+' · '+a.skill])].map(([unit,rows])=>{
  const n=rows.length,k=n>>1
  const acc=(x:Hit[])=>x.filter(a=>a.ok).length
  return {unit,n,ok:acc(rows),ms:median(rows.map(a=>a.ms)),high:rows.filter(a=>a.high).length,d1:retention(rows,1),d7:retention(rows,7),
   trend:k>=2?Math.round(100*(acc(rows.slice(-k))-acc(rows.slice(0,k)))/k):null}
 })
 const sorted=(fn:(a:Hit)=>string)=>[...group(data.filter(a=>!a.ok),a=>[fn(a)])].sort((a,b)=>b[1].length-a[1].length)
 return {lines,errors:sorted(a=>a.skill+' · '+a.name),matrix:sorted(a=>a.confused?a.name+' → '+a.confused:'').filter(([k])=>!!k),high:data.filter(a=>a.high).reverse()}
}
