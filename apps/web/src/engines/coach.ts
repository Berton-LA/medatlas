import {db} from '../db/medatlasDb'
import type {AttemptRecord as Attempt,ExamPaper,Question,KnowledgePoint,SrsState,SyncEvent} from '../types/models'
import {evaluateAnswer} from './scoringEngine'
import {scheduleKnowledgePointReview} from './srsEngine'
import {classifyAttempt,pickHigherPriorityAttempt} from './attemptRules'

export const subjects=['生物化學','微生物學','免疫學','組織學','大體解剖學','神經解剖學','生理學','病理學','藥理學','寄生蟲學','人體導論','肌肉骨骼系統']
export const presets='不確定 猜對但不熟 重要考點 考前必看 完全不會 容易混淆 高信心答錯 反覆答錯 粗心錯誤 英文題幹看不懂 老師強調 國考高頻 需要詢問老師 已經精熟 收藏'.split(' ')
export const reasons='知識不足 記憶失敗 概念混淆 題幹誤讀 英文理解問題 判斷方向錯誤 粗心 時間不足 圖像辨識錯誤 其他'.split(' ')
export const sources={school_past:'校內考古',school_recall:'回憶重建題',school_variant:'校內考點變化題',note_concept:'共筆觀念題',moex_official:'國考官方原題',moex_extension:'國考延伸',clinical_integrated:'臨床整合題',image_spotter:'圖片與跑台題'}
export const dimensions=['反覆答錯','高信心答錯','猜對但不熟','久未複習','已到期','國考頻率','考期將近','未見題']
export const weights=[3,5,2,2,4,1,2,1]
export const day=86400000
export const uniq=(xs:string[])=>[...new Set(xs.filter(Boolean))]
export const toggle=(xs:string[],x:string)=>xs.includes(x)?xs.filter(v=>v!==x):[...xs,x]
export const pct=(n:number,d:number)=>d?n+'/'+d+'（'+(100*n/d).toFixed(1)+'%）':'—（0/0）'
export const earned=(a:Attempt)=>a.creditType==='earned'
export const wrong=(a:Attempt)=>a.creditType==='incorrect'
export const guess=(a:Attempt)=>earned(a)&&confidence(a)===1
export const high=(a:Attempt)=>wrong(a)&&confidence(a)===3
export const confidence=(a:Attempt)=>a.measured||a.confidence!==2?a.confidence:null
export const date=(t:string|number)=>new Date(t).toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'})
export const stat=(a:Attempt[])=>pct(a.filter(earned).length,a.filter(x=>x.creditType!=='bonus_all_credit').length)
export function median(xs:number[]){const a=xs.slice().sort((x,y)=>x-y);return a.length?(a[a.length>>1]+a[(a.length-1)>>1])/2:0}
export type Tag={id:string;name:string;color:string;merge?:string;removed?:boolean}
export type Note={video?:string;slide?:{id:string;course:string;title:string;hash:string}|null;ref?:{id:string;page:number;title:string};variant?:{question:string;answer:string;model:string};station?:{image:string;point:string;title:string;course:string};manual:string[];text:string;paths:string[];why:string[];corrected?:string;links?:string[];previous?:string[]}
export type Answer={selected:string[];ms:number;confidence:Attempt['confidence'];flag?:boolean;isStarred?:boolean;isGuessed?:boolean;opened?:number}
export type Sheet={id:string;name:string;self:boolean;start:number;end?:number;scope:string;index:number;questions:Question[];answers:Answer[];paused?:boolean;finished?:number;revision:number;paths:string[][]}
export type Prefs={size:number;minutes:number;weights:number[];exam:string;target:number;quotas:string;weighted:boolean}
export const defaults:Prefs={size:10,minutes:0,weights,exam:'',target:80,quotas:'',weighted:false}
export type Change={learning?:import('./today').Learning;ospe?:import('./smartDeck').Saved;pul?:import('./pulStudy').Log;inf?:import('./infPilot').Progress;occlusion?:import('./occlusion').Outcome;unit?:import('./unitEvidence').Anchor;lecture?:import('./lectureStudy').Activity;evidence?:import('./pageEvidence').Link;append?:string;tag?:Tag;ids?:string[];note?:Partial<Note>;toggle?:[string,boolean];sheet?:Sheet;step?:{id:string;index:number;pos:number;answer:Answer;paused:boolean;revision:number};finish?:Sheet;prefs?:Prefs}
export function event(deviceId:string,payload:Change,id=crypto.randomUUID() as string):SyncEvent{
 return {deviceId,entityType:'coach',eventId:id,entityId:payload.step?.id||payload.finish?.id||payload.sheet?.id||id,op:'upsert',payload,createdAt:new Date().toISOString()}
}
export function blank():Note{return {manual:[],text:'',paths:[],why:[]}}
export function replay(rows:SyncEvent[]){
 const tags=new Map<string,Tag>(presets.map((name,i)=>[name,{name,id:name,color:['#2b6675','#9a4919','#564589','#23684b'][i%4]}]))
 const notes=new Map<string,Note>(),runs=new Map<string,Sheet>(),seen=new Set<string>()
 let prefs=defaults
 for(const e of rows.slice().sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.eventId.localeCompare(b.eventId))){
  if(e.entityType!=='coach'||seen.has(e.eventId)||!e.payload)continue
  seen.add(e.eventId)
  const c=e.payload as Change
  if(c.prefs)prefs=c.prefs
  if(c.tag){const t=c.tag;tags.set(t.id,t);if(t.removed)for(const n of notes.values())n.manual=uniq(n.manual.map(id=>id===t.id?t.merge||'':id))}
  for(const id of c.ids||[]){
   const n=notes.get(id)||blank()
   if(c.note?.text!==undefined&&n.text&&c.note.text!==n.text)n.previous=uniq([n.text,...n.previous||[]])
   if(c.note)Object.assign(n,c.note)
   if(c.append)n.paths=uniq([...n.paths,c.append])
   if(c.toggle){const [t,on]=c.toggle;n.manual=on?uniq([...n.manual,t]):n.manual.filter(v=>v!==t)}
   notes.set(id,n)
  }
  if(c.sheet&&!runs.has(c.sheet.id))runs.set(c.sheet.id,structuredClone(c.sheet))
  if(c.finish)runs.set(c.finish.id,c.finish)
 }
 for(const e of rows.slice().sort((a,b)=>((a.payload as Change)?.step?.revision||0)-((b.payload as Change)?.step?.revision||0)||a.eventId.localeCompare(b.eventId))){
  const s=e.entityType==='coach'&&(e.payload as Change)?.step
  if(!s)continue
  const r=runs.get(s.id)
  if(!r||r.finished||s.revision<=r.revision||!r.answers[s.pos])continue
  r.answers[s.pos]=s.answer;if(r.answers[s.index])r.answers[s.index].opened??=s.revision;r.paused=s.paused;r.index=s.index;r.revision=s.revision
 }
 for(const n of notes.values())n.manual=uniq(n.manual.map(id=>{
  const path=new Set<string>()
  while(tags.get(id)?.merge&&!path.has(id)){path.add(id);id=tags.get(id)!.merge!}
  return tags.get(id)?.removed?'':id
 }))
 return {tags:[...tags.values()].filter(t=>!t.removed),notes,runs:[...runs.values()].sort((a,b)=>b.start-a.start),prefs}
}
export type Journal=ReturnType<typeof replay>
export const events=()=>db.syncEvents.where('entityType').equals('coach').toArray()
export async function write(device:string,c:Change){
 const ev=event(device,c)
 await db.syncEvents.add(ev)
 return ev
}
export function begin(name:string,self:boolean,questions:Question[],paths:string[][],minutes:number,scope:string):Sheet{
 const start=Date.now()
 return {id:crypto.randomUUID(),revision:0,start,end:minutes>0?start+minutes*60000:undefined,name,self,questions,paths,index:0,scope,answers:questions.map((_,i)=>({ms:0,selected:[],confidence:null,opened:i?undefined:start}))}
}
export function grade(run:Sheet,i:number,deviceId:string,seen:boolean):Attempt{
 const q=run.questions[i],a=run.answers[i],g=evaluateAnswer(q.scoringRule,a.selected,q.pointsWeight)
 const id='answer-'+run.id+'-'+i
 const isStarred=Boolean(a.isStarred)
 const isGuessed=Boolean(a.isGuessed)||a.confidence===1
 return {id,eventId:id,deviceId,questionId:q.id,knowledgePointIds:q.knowledgePointIds,selectedLabels:a.selected,isCorrect:g.isCorrectForScore,creditType:g.creditType,pointsEarned:g.pointsEarned,pointsPossible:g.pointsPossible,
 confidence:a.confidence,usedHint:false,isStarred,isGuessed,exposureType:seen?'seen_exact':'unseen',errorReasons:[],durationMs:Math.round(a.ms),measured:true,firstOpened:a.opened,questionVersion:'snapshot-'+run.id,mode:run.self?'study':'mock_exam',mockSessionId:run.id,createdAt:new Date(run.finished||Date.now()).toISOString()}
}
export async function submit(run:Sheet,device:string){
 return db.transaction('rw',db.syncEvents,db.attempts,db.srsStates,db.questions,db.examPapers,async()=>{
  const key='finish-'+run.id
  if(await db.syncEvents.get(key))return false
  if(!run.finished)throw Error('尚未交卷')
  const saved=await db.syncEvents.where('entityId').equals(run.id).toArray()
  const latest=replay(saved).runs[0]
  if(run.scope.startsWith('DAILY/')){
   if(!latest||latest.finished||latest.scope!==run.scope||JSON.stringify(latest.questions)!==JSON.stringify(run.questions))throw Error('試卷版本不符')
   for(const q of run.questions){
    const fresh=await db.questions.get(q.id),paper=fresh&&await db.examPapers.get(fresh.examPaperId)
    if(!fresh||fresh.reviewStatus!=='approved'||!paper||paper.isTestFixture||fresh.isTestFixture||JSON.stringify(fresh)!==JSON.stringify(q))throw Error('試題已變更，請放棄舊卷後重新組卷')
   }
  }
  if(/^(BPUL|BINF)\//.test(run.scope)){
   if(!latest||latest.finished||latest.scope!==run.scope||JSON.stringify(latest.questions)!==JSON.stringify(run.questions))throw Error('原題已失效')
   const q=run.questions[0],fresh=await db.questions.get(q.id)
   const paper=fresh&&await db.examPapers.get(fresh.examPaperId)
   if(!fresh||fresh.reviewStatus!=='approved'||!paper||paper.holdoutForMock||paper.isTestFixture||fresh.isTestFixture||
    JSON.stringify({...fresh,knowledgePointIds:fresh.knowledgePointIds.length?fresh.knowledgePointIds:[run.scope.slice(0,4)+'-'+run.scope.slice(5)]})!==JSON.stringify(q))throw Error('題目或給分版本已變更，請放棄後重新核對')
  }
  if(latest&&latest.revision>run.revision)throw Error('另一分頁已有較新進度，請重新載入')
  const attempts:Attempt[]=[],evs:SyncEvent[]=[event(device,{finish:run},key)]
  const review=new Map<string,Attempt>()
  for(const [i,q] of run.questions.entries()){
   const seen=!!await db.attempts.where('questionId').equals(q.id).first()
   const a=grade(run,i,device,seen)
   attempts.push(a);evs.push({...event(device,{},a.id),entityType:'attempt',entityId:a.id,payload:a})
   if(a.creditType!=='bonus_all_credit')for(const id of q.knowledgePointIds){
    review.set(id,pickHigherPriorityAttempt(review.get(id),a))
   }
  }
  for(const [id,a] of review){
   const prev=await db.srsStates.get(id)
   if(prev?.lastReviewedAt&&prev.lastReviewedAt>a.createdAt)continue
   if(/^(BPUL|BINF)\//.test(run.scope)&&prev?.lastReviewedAt&&
    (earned(a)&&Date.parse(prev.dueAt)>Date.parse(a.createdAt)||
     !prev.lastRecallPassed&&Date.parse(a.createdAt)-Date.parse(prev.lastReviewedAt)<600000))continue
   const cls=classifyAttempt(a)
   const next=scheduleKnowledgePointReview(prev,{
    knowledgePointId:id,
    recallPassed:cls.isEarnedCorrect,
    variantQuestionCorrect:cls.isEarnedCorrect,
    usedHint:cls.usedHint,
    isStarred:cls.isStarred,
    isGuessed:cls.isGuessed,
    creditType:a.creditType,
    exposureType:a.exposureType,
    nowIso:a.createdAt,
   }).nextState
   if(run.scope.startsWith('DAILY/')&&earned(a)&&a.confidence!==3){
    const soon=Date.parse(a.createdAt)+day
    if(Date.parse(next.dueAt)>soon)next.dueAt=new Date(soon).toISOString()
   }
   await db.srsStates.put(next)
   evs.push({...event(device,{},'schedule-'+run.id+'-'+id),entityType:'srs_state',entityId:id,payload:next})
  }
  await db.attempts.bulkAdd(attempts);await db.syncEvents.bulkAdd(evs)
  return true
 })
}
export function group<T>(items:T[],fn:(t:T)=>string[]){
 const map=new Map<string,T[]>()
 for(const v of items)for(const k of uniq(fn(v))){if(!map.has(k))map.set(k,[]);map.get(k)!.push(v)}
 return map
}
export const splitPath=(s:string)=>s.split('/').map(x=>x.trim())
export const canonical=(q:Question)=>q.examInstanceId&&q.originalNumber>0&&['moex_official','school_past'].includes(q.sourceCategory)?JSON.stringify([q.sourceCategory,q.examInstanceId,q.originalNumber]):q.id
export function catalogue(questions:Question[],papers:ExamPaper[],points:KnowledgePoint[],attempts:Attempt[],srs:SrsState[],j:Journal,now=Date.now()){
 const pm=new Map(papers.map(p=>[p.id,p])),km=new Map(points.map(p=>[p.id,p])),sm=new Map(srs.map(s=>[s.knowledgePointId,s]))
 const am=group(attempts.filter(a=>a.mode!=='spotter'),a=>[a.questionId])
 const tags=new Map(j.tags.map(t=>[t.id,t.name]))
 const freq=new Map<string,Set<string>>()
 for(const q of questions)if(q.sourceCategory==='moex_official'&&q.reviewStatus==='approved'&&pm.get(q.examPaperId)?.category==='moex'&&!q.isTestFixture&&!pm.get(q.examPaperId)?.isTestFixture&&q.examInstanceId&&q.originalNumber>0){
  for(const id of q.knowledgePointIds){if(!freq.has(id))freq.set(id,new Set());freq.get(id)!.add(canonical(q))}
 }
 return questions.filter(q=>!q.isTestFixture&&!pm.get(q.examPaperId)?.isTestFixture).map(q=>{
  const paper=pm.get(q.examPaperId),note=j.notes.get(q.id)||blank(),kp=q.knowledgePointIds.map(id=>km.get(id)).filter(p=>!!p)
  const paths=uniq([...(q.studyPaths||[]),...note.paths]).filter(v=>splitPath(v).length>=3)
  const subject=({INT:'人體導論',MUS:'肌肉骨骼系統',IMMUNO_MICRO:'微免整合'} as Record<string,string>)[q.subject]||q.subject||'待分類'
  if(!paths.length&&q.sourceCategory==='school_past'&&q.id.startsWith('school-')&&q.studyPaths?.length===2){
   const [sitting,topic]=q.studyPaths
   const course=sitting.match(/^\d{4}\s+([^/]+?)\s+第/)?.[1]||'校內原題'
   paths.push([course,sitting,topic,topic].map(v=>v.replaceAll('/','／')).join('/'))
  }
  if(!paths.length)paths.push(subject+'/待分類/待分類')
  const courses=uniq(paths.map(v=>splitPath(v)[0])),chapters=uniq(paths.map(v=>splitPath(v).slice(0,3).join(' / ')))
  const concepts=uniq([...kp.flatMap(k=>[k.titleZh,k.titleEn]),...q.knowledgePointIds,...paths.map(v=>splitPath(v)[3])])
  const history=(am.get(q.id)||[]).sort((a,b)=>a.createdAt.localeCompare(b.createdAt))
  const misses=history.filter(wrong),last=history.at(-1),lastWrong=misses.at(-1)
  const delayed=history.filter((a,i)=>i&&!a.usedHint&&Date.parse(a.createdAt)-Date.parse(history[i-1].createdAt)>=day)
  const mastered=!!last&&earned(last)&&!last.usedHint&&confidence(last)!==1&&delayed.some(a=>earned(a)&&confidence(a)!==1&&(!lastWrong||a.createdAt>lastWrong.createdAt))
  const due=q.knowledgePointIds.map(k=>sm.get(k)?.dueAt).filter(v=>!!v).sort()[0]
  const frequency=Math.max(0,...q.knowledgePointIds.map(id=>freq.get(id)?.size||0))
  const facts=[misses.length>1?Math.min(4,misses.length):0,+history.some(high),+history.some(guess),last?Math.min(1,(now-Date.parse(last.createdAt))/day/7):0,+(!!due&&Date.parse(due)<=now),Math.min(1,frequency/5),
   j.prefs.exam&&Date.parse(j.prefs.exam)>=now?1/(1+(Date.parse(j.prefs.exam)-now)/day)*(misses.length+1):0,+!last]
  const priority=facts.reduce((a,x,i)=>a+x*j.prefs.weights[i],0)*(mastered?.15:1)
  const auto=[history.some(high)&&'高信心答錯',history.some(guess)&&'猜對但不熟',misses.length>1&&'反覆答錯',mastered&&'已經精熟'].filter((x):x is string=>!!x)
  const manual=uniq(note.manual.map(id=>tags.get(id)||''))
  const words=[q.stem,...q.options.flatMap(o=>[o.text,o.explanation]),paper?.title,paper?.year,paper?.termOrSession,q.yearSessionLabel,q.originalNumber,q.subject,sources[q.sourceCategory],q.scoringRule.sourceRef,q.scoringRule.officialNote,...paths,...concepts,...kp.flatMap(k=>k.keyTermsEn),...manual,...auto,note.text,note.ref?.title,note.ref?.page,note.slide?.title,...note.why,q.sourceMaterialId].join(' ').normalize('NFKC').toLowerCase()
  const usable=q.reviewStatus==='approved'&&q.options.length>1&&(q.scoringRule.type==='all_credit'||q.scoringRule.acceptedOptionLabels.length>0)
  return {q,paper,note,paths,courses,chapters,concepts,history,misses,last,lastWrong,delayed,mastered,due,frequency,priority,auto,manual,words,usable,hold:!!paper?.holdoutForMock,why:dimensions.filter((_,i)=>facts[i]>0&&j.prefs.weights[i]>0)}
 })
}
export type Row=ReturnType<typeof catalogue>[number]
export function sample(rows:Row[],p:Prefs,random=Math.random){
 const used=new Set<string>(),pool=rows.filter(r=>{
  const key=canonical(r.q)
  if(!r.usable||used.has(key))return false
  used.add(key);return true
 }).map(r=>({r,v:-Math.log(Math.max(.000001,random()))/(p.weighted?1+Math.max(0,r.priority):1)})).sort((a,b)=>a.v-b.v).map(x=>x.r)
 if(!p.quotas.trim())return pool.slice(0,p.size)
 const pick:Row[]=[]
 for(const part of p.quotas.split(/[,，]/)){
  const [course,n]=part.trim().split(/[=＝]/)
  if(!course||!Number.isInteger(+n)||+n<1)throw Error('請以 科目=題數 指定配額')
  const list=pool.filter(r=>r.courses.includes(course.trim())&&!pick.includes(r)).slice(0,+n)
  if(list.length<+n)throw Error(course+' 僅餘 '+list.length+' 題，請調低配額或放寬篩選')
  pick.push(...list)
 }
 return pick
}
