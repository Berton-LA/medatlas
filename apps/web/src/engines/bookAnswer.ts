import {fsrs,createEmptyCard,State,Rating} from 'ts-fsrs'
import type {MedAtlasDatabase} from '../db/medatlasDb'
import type {Question,AttemptRecord,ErrorReason,SrsState} from '../types/models'
import {evaluateAnswer} from './scoringEngine'
import {chapterBank} from './chapterBank'
import {scheduleKnowledgePointReview} from './srsEngine'

const scheduler=fsrs({enable_fuzz:false})
export async function recordBookAnswer(database:MedAtlasDatabase,q:Question,device:string,selected:string[],
 confidence:1|2|3|null,reason:ErrorReason|undefined,id:string,opened:number){
 return database.transaction('rw',[database.questions,database.examPapers,database.attempts,database.srsStates,database.syncEvents],async()=>{
  if(await database.attempts.get(id))return '已記錄，未重複寫入'
  const current=await database.questions.get(q.id),paper=await database.examPapers.get(q.examPaperId)
  if(!current||!paper||!chapterBank([current],[paper]).length||JSON.stringify(current)!==JSON.stringify(q))throw Error('原題版本或資格已變更，請重新載入')
  if(!selected.length||new Set(selected).size!==selected.length||selected.some(s=>!q.options.some(o=>o.label===s)))throw Error('選項無效')
  const previous=await database.attempts.where('questionId').equals(q.id).toArray()
  const grade=evaluateAnswer(q.scoringRule,selected,q.pointsWeight??1.25)
  const now=new Date(),createdAt=now.toISOString(),eventId='evt_'+id
  const attempt:AttemptRecord={id,eventId,deviceId:device,questionId:q.id,knowledgePointIds:q.knowledgePointIds,
   selectedLabels:selected,isCorrect:grade.isCorrectForScore,creditType:grade.creditType,pointsEarned:grade.pointsEarned,
   pointsPossible:grade.pointsPossible,confidence,usedHint:false,exposureType:previous.length?'seen_exact':'unseen',
   errorReasons:!grade.isCorrectForScore&&reason?[reason]:[],durationMs:Math.max(0,now.getTime()-opened),firstOpened:opened,measured:false,
   questionVersion:'v1',mode:previous.some(a=>a.creditType==='incorrect')?'wrong_review':'study',createdAt}
  await database.attempts.add(attempt)
  await database.syncEvents.add({eventId,deviceId:device,entityType:'attempt',entityId:id,op:'upsert',payload:attempt,createdAt})
  const mapped=q.knowledgePointIds[0]
  const key=mapped||'book-question:'+q.id
  const prev=await database.srsStates.get(key)
  if(previous.length&&grade.isCorrectForScore&&(mapped||prev&&Date.parse(prev.dueAt)>now.getTime()))return '已存作答，重刷原題不提升精熟度'
  const card=createEmptyCard(now)
  if(prev?.lastReviewedAt){
   Object.assign(card,{state:prev.fsrsState??State.Review,learning_steps:prev.fsrsSteps??0,last_review:new Date(prev.lastReviewedAt),
    due:new Date(prev.dueAt),scheduled_days:Math.max(0,Math.round((Date.parse(prev.dueAt)-Date.parse(prev.lastReviewedAt))/86400000)),
    stability:prev.stabilityDays,difficulty:prev.difficulty,reps:prev.reps,lapses:prev.lapses})
  }
  const rating=!grade.isCorrectForScore?Rating.Again:confidence===1?Rating.Hard:Rating.Good
  const result=scheduler.next(card,now,rating).card
  const {nextState}=scheduleKnowledgePointReview(prev?{...prev}:undefined,{knowledgePointId:key,recallPassed:grade.isCorrectForScore,
   variantQuestionCorrect:grade.isCorrectForScore,usedHint:false,exposureType:attempt.exposureType,creditType:grade.creditType,nowIso:createdAt})
  const state:SrsState={...nextState,dueAt:result.due.toISOString(),stabilityDays:result.stability,difficulty:result.difficulty,
   reps:result.reps,lapses:result.lapses,lastReviewedAt:createdAt,lastRecallPassed:grade.isCorrectForScore,fsrsSteps:result.learning_steps,fsrsState:result.state}
  await database.srsStates.put(state)
  await database.syncEvents.add({eventId:'srs_'+id,deviceId:device,entityType:'srs_state',entityId:key,op:'upsert',payload:state,createdAt})
  return (mapped?'已記錄 · ':'已記錄 · 獨立題卡，不計知識點精熟度 · ')+'FSRS 下次複習 '+result.due.toLocaleString()
 })
}
