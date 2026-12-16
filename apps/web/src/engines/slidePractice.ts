import type {LabSlideSpecimen as Spec,LabOspeQuestion} from '../types/labModels'
import {isStructure,hasEvidence,type SlideArrow} from './slideMarks'
import {keyFor,mergeCandidates,maskBlocks,type Pack} from './labReview'
import {practiceImage} from './ospeCourses'
import Dexie from 'dexie'
const local=new Dexie('MedAtlasHistologyDrafts9')
local.version(1).stores({drafts:'key'})
export const drafts=local.table<Pack,string>('drafts')

export type SessionKey={liveScan?:string;scope?:string;docId?:string;driveVersion?:string;modifiedTime?:string;duplicates?:number[];folder:string;name:string;version:string;answers:Map<number,string>}
export const folderId=(s='')=>s.split('/').map(x=>x.trim()).filter(Boolean).join('/')
export function answerKey(folder:string,name:string,version:string,rows:{questionNumber:number;rawAnswerText:string}[],lines:string[]):SessionKey{
 const answers=new Map<number,string>(),seen=new Set<number>(),duplicate=new Set<number>()
 for(const line of lines){
  const m=line.match(/^(?:第\s*)?(\d{1,3})\s*(?:題)?\s*[.、:：)\]|]\s*(.+)$/)
  if(m){const n=Number(m[1]);if(seen.has(n))duplicate.add(n);seen.add(n)}
 }
 for(const {questionNumber:n,rawAnswerText:t} of rows){
  if(answers.has(n))duplicate.add(n)
  if(n>0&&t.trim())answers.set(n,t.trim())
 }
 for(const n of duplicate)answers.delete(n)
 return {folder:folderId(folder),name,version,answers,duplicates:[...duplicate]}
}
export function canPractice(s:Spec){
 return practiceImage(s)
}
export function usableDraft(s:Spec,p?:Pack){
 if(!canPractice(s)||s.isReferenceOnly||!s.sha256||!p?.screened||p.key!==keyFor(s)||p.sha!==s.sha256)return []
 return mergeCandidates(s,[],undefined,p).pins.filter(h=>h.status!=='來源衝突'&&h.status!=='資料不足'&&h.pin&&isStructure(h.name)&&hasEvidence(h.clue)&&!maskBlocks(s,{u:h.pin[0],v:h.pin[1]}))
}
export function references(s:Spec,n:number|undefined,questions:LabOspeQuestion[],key?:SessionKey,pointers?:{u:number;v:number}[]){
 if(!n||s.isReferenceOnly||s.spotterSafety?.safe===false)return []
 const entries=questions.filter(q=>q.specimenId===s.id&&q.courseId===s.courseId&&(!q.imageVersionHash||q.imageVersionHash===s.sha256))
  .flatMap(q=>q.subQuestions.filter(sub=>sub.sourceQuestionNumber===n&&sub.verifiedByUser&&sub.acceptedAnswers.some(Boolean))
  .flatMap(sub=>{
    const doc=sub.answerDocId||q.answerDocId,version=sub.answerDocVersion||q.answerDocVersion
    if(doc&&key?.docId&&doc!==key.docId||version&&key&&version!==key.version)return []
    if(pointers&&sub.locationSpots?.length&&!pointers.some(p=>sub.locationSpots?.some(t=>Math.hypot(t.u-p.u,t.v-p.v)<.018)))return []
    const aligned=q.imageVersionHash&&sub.locationSpots?.length&&pointers?.length&&!!sub.id&&(!doc||version)
    return [{answer:sub.acceptedAnswers.join(' / '),source:aligned?'本圖已核對答案':'原題紀錄 · 圖版或指向待核對'}]
  }))
 if(key&&(key.folder||key.scope)&&key.folder===folderId(s.sourceFolderPath)&&key.answers.has(n)){
  const candidate=key.answers.get(n)!
  const conflict=entries.some(x=>!x.answer.split(' / ').includes(candidate))
  entries.push({answer:candidate,source:key.name+' · '+key.version+(conflict?'（來源衝突，禁止判分）':'（僅原題題號試配，圖片與指向待核對）')})
 }
 return entries
}
export function groupNumbers(text:string){
 if(!/^\s*[1-9]\d{0,2}(?:\s*[,，、|]\s*[1-9]\d{0,2})*\s*$/.test(text))return []
 return [...new Set(text.split(/[,，、|]/).map(Number))]
}
export function arrowNumbers(a:SlideArrow|undefined){
 return a?.number?String(a.number):''
}
