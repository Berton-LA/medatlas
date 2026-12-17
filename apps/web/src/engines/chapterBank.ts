import type {Question,ExamPaper} from '../types/models'
import {usable} from './unitEvidence'
export function chapterBank(questions:Question[],papers:ExamPaper[]){
 const index=new Map(papers.map(p=>[p.id,p]))
 const unique=new Map<string,Question>()
 for(const q of questions){
  const p=index.get(q.examPaperId)
  if(!p||!p.examInstanceId.trim()||q.examInstanceId!==p.examInstanceId||!usable(q,p))continue
  const key=JSON.stringify([p.category,p.examInstanceId,p.subject,q.originalNumber])
  if(!unique.has(key))unique.set(key,q)
 }
 return [...unique.values()]
}
