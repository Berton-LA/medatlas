import {useActivities} from './LectureStudy'
import {formatTimestamp} from '../engines/videoBookmarkEngine'
import {useState} from 'react'
import type {Question,KnowledgePoint} from '../types/models'
import {PageEvidence} from './PageEvidence'
export function ConceptReturn({q,bank,points,jump,openMedia}:{openMedia?:(id:string,at:number)=>void;q:Question;bank:Question[];points:KnowledgePoint[];jump:(id:string,page:number)=>void}){
 const {rows,busy}=useActivities()
 const links=rows.filter(r=>r.link&&(r.link.relation==='question'?r.link.target===q.id:q.knowledgePointIds.includes(r.link.target)))
 const [open,set]=useState(false)
 const related=bank.filter(item=>item.id!==q.id&&item.reviewStatus==='approved'&&item.knowledgePointIds.some(id=>q.knowledgePointIds.includes(id)))
 const found=points.filter(x=>q.knowledgePointIds.includes(x.id))
 return <div>
 <button className="btn btn-sm" aria-expanded={open} onClick={()=>set(!open)}>{open?'回原題':'開啟對應知識點'}</button>
 {open&&<article className="guide145">
 <b>{q.yearSessionLabel} 第 {q.originalNumber} 題 · {found.length?'已關聯知識點':'尚未指定知識點，可輸入關鍵詞核對'}</b>
 {found.map(p=><div key={p.id}><strong>{p.titleZh} · {p.titleEn}</strong><p>{p.whyItWorks}</p><small>{p.confusablePoints.join('、')}</small></div>)}
 {!busy&&openMedia&&links.filter((r,i)=>r.link?.verificationStatus==='verified'&&!links.slice(i+1).some(t=>t.link?.target===r.link?.target&&t.link?.videoId===r.link?.videoId&&t.link?.segment===r.link?.segment)).map(r=><button className="btn" key={r.id} onClick={()=>openMedia(r.videoId,r.link!.startSec)}>跳轉影片 {formatTimestamp(r.link!.startSec)} · {r.link!.transcriptSnippet}</button>)}
 <strong>同概念題目 · {related.length}</strong>
 {related.map(x=><details key={x.id}><summary>{x.sourceCategory} · {x.yearSessionLabel} 第 {x.originalNumber} 題</summary>{x.stem}</details>)}
 {q.sourceMaterialId&&q.sourcePageNum&&<button className="btn" onClick={()=>jump(q.sourceMaterialId!,q.sourcePageNum!)}>原教材 p.{q.sourcePageNum}</button>}
 <PageEvidence expanded question={q.sourceCategory==='moex_official'?q:undefined} initial={found[0]?.titleZh} jump={jump}/>
 </article>}
 </div>
}
