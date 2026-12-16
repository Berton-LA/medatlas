import {useState} from 'react'
import type {Question,KnowledgePoint} from '../types/models'
import {PageEvidence} from './PageEvidence'
export function ConceptReturn({q,bank,points,jump}:{q:Question;bank:Question[];points:KnowledgePoint[];jump:(id:string,page:number)=>void}){
 const [open,set]=useState(false)
 const related=bank.filter(item=>item.id!==q.id&&item.reviewStatus==='approved'&&item.knowledgePointIds.some(id=>q.knowledgePointIds.includes(id)))
 const found=points.filter(x=>q.knowledgePointIds.includes(x.id))
 return <div>
 <button className="btn btn-sm" aria-expanded={open} onClick={()=>set(!open)}>{open?'回原題':'開啟對應知識點'}</button>
 {open&&<article className="guide145">
 <b>{q.yearSessionLabel} 第 {q.originalNumber} 題 · {found.length?'已關聯知識點':'尚未指定知識點，可輸入關鍵詞核對'}</b>
 {found.map(p=><div key={p.id}><strong>{p.titleZh} · {p.titleEn}</strong><p>{p.whyItWorks}</p><small>{p.confusablePoints.join('、')}</small></div>)}
 <strong>同概念題目 · {related.length}</strong>
 {related.map(x=><details key={x.id}><summary>{x.sourceCategory} · {x.yearSessionLabel} 第 {x.originalNumber} 題</summary>{x.stem}</details>)}
 {q.sourceMaterialId&&q.sourcePageNum&&<button className="btn" onClick={()=>jump(q.sourceMaterialId!,q.sourcePageNum!)}>原教材 p.{q.sourcePageNum}</button>}
 <PageEvidence expanded question={q.sourceCategory==='moex_official'?q:undefined} initial={found[0]?.titleZh} jump={jump}/>
 </article>}
 </div>
}
