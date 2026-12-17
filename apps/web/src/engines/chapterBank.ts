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

export function schoolAudit(questions:Question[],papers:ExamPaper[]){
 const map=new Map(papers.map(p=>[p.id,p]))
 const counts=new Map<string,number>(),seen=new Set<string>()
 for(const q of questions){
  const p=map.get(q.examPaperId)
  if(p?.category!=='school'&&!q.sourceCategory.startsWith('school_'))continue
  const key=JSON.stringify([p?.examInstanceId,p?.subject,q.originalNumber])
  const label=q.isTestFixture||p?.isTestFixture?'測試資料':
   q.sourceCategory==='school_recall'?'回憶重建':q.sourceCategory!=='school_past'||q.parentQuestionId?'其他題型或變化題':
   !p||p.category!=='school'||!p.examInstanceId?.trim()||p.examInstanceId!==q.examInstanceId?'缺卷或考次不一致':
   p.holdoutForMock?'保留模考':q.reviewStatus!=='approved'?'待核對':
   q.scoringRule.type==='all_credit'?'送分題':!usable(q,p)?'缺圖、題文或計分資料':
   seen.has(key)?'同考次重複':'可練習'
  if(label==='可練習')seen.add(key)
  counts.set(label,(counts.get(label)||0)+1)
 }
 return [...counts].map(([label,count])=>label+' '+count).join(' · ')||'目前沒有校內來源紀錄'
}
export function questionMatch(text:string,keyword:string){
 const q=keyword.normalize('NFKC').trim().toLowerCase(),t=text.normalize('NFKC').toLowerCase()
 if(q==='rna'||q==='dna'){
  // Allow mRNA, rRNA, miRNA, etc. but not ordinary words like internal or journal.
  return (t.match(/[a-z]+/g)||[]).some(w=>w===q||['m','t','r','sn','sno','si','mi','pre','lnc','nc','pi','ds','ss','g','c','mt','hn','sr','sh','cr','sg','circ','mir','tr','pr'].includes(w.slice(0,-3))&&w.endsWith(q))
 }
 return q.length>=2&&t.includes(q)
}
