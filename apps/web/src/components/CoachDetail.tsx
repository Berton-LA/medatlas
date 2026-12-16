import {PageEvidence} from './PageEvidence'
import {CoachLinks} from './CoachLinks'
import {useState} from 'react'
import {type Row,type Journal,sources,stat,confidence,uniq} from '../engines/coach'
import {terms} from '../engines/coachQuery'
import {db} from '../db/medatlasDb'
import {searchMaterialKnowledgeIndices,type PassageEvidenceHit} from '../engines/knowledgeIndexEngine'
import {questionLesson} from '../engines/lesson'
import {ConceptReturn} from './ConceptReturn'
import {ExplanationCard} from './ExplanationCard'
import {NoteEditor,type Save} from './CoachNotes'
import {Variant} from './CoachVariant'
import {Picture} from './CoachExam'
import type {Props} from './QuestionBankCenter'
export function Hit({s,text}:{s:string;text:string}){
 const pieces=uniq(terms(text).flat()).slice(0,28).map(t=>t.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&'))
 if(!pieces.length)return <>{s}</>
 return <>{s.split(new RegExp('('+pieces.join('|')+')','gi')).map((v,i)=>i%2?<mark key={i}>{v}</mark>:v)}</>
}
export function Detail({r,text,j,save,props,after=false,more}:{r:Row;text:string;j:Journal;save:Save;props:Props;after?:boolean;more:()=>void}){
 const {q,note,last,history,misses,concepts,paper}=r
 const [reveal,set]=useState(after),[hits,show]=useState<PassageEvidenceHit[]>(),[msg,tell]=useState('')
 const lesson=questionLesson(q,last?.selectedLabels||[],sources[q.sourceCategory])
 const b=props.bookmarks.find(b=>b.id===q.linkedBookmarkId),m=q.linkedInteractiveModule
 return <div className="stack-sm">
 <small>{paper?.title} {q.yearSessionLabel} · 原題 {q.originalNumber} · {sources[q.sourceCategory]} · {concepts.join(' / ')}</small>
 <Picture q={q}/>{q.options.map(o=><div key={o.label}>{o.label}　<Hit s={o.text} text={text}/></div>)}
 <div className="cbar"><button onClick={()=>set(!reveal)}>{reveal?'隱藏答案':'顯示答案與解析'}</button>
 {!r.hold&&<button onClick={more}>練同考點未見題</button>}</div>
 {reveal&&<div className="review-box"><b>有效答案　{lesson.answer}</b>
 <p>{lesson.source} · {q.scoringRule.type}</p><p>本次選擇　{last?.selectedLabels.join('')||'—'}　{last?.creditType==='bonus_all_credit'?'送分':last?.creditType==='earned'?'答對':last?'未得分':''}</p>
 {q.options.map(o=><p key={o.label}>{o.label}　<Hit text={text} s={o.explanation||'詳解待補充'}/></p>)}
 <p>主動回憶　蓋住答案，你會用哪個條件排除最容易混淆的選項？</p>
 {last&&last.creditType==='incorrect'&&<p>可能錯因（推論）　{note.why.length?'已記錄 '+note.why.join('、'):!last.selectedLabels.length?'未作答，無法推斷原因。':confidence(last)===3?'高信心仍失分，建議逐一比對所選項與正解的成立條件。':confidence(last)===1?'自評為猜測，先嘗試不看選項回想考點。':'目前資訊不足，可在下方記錄原因。'}</p>}
 <ExplanationCard concept={<ConceptReturn openMedia={props.openMedia} q={q} bank={props.questions} points={props.knowledgePoints} jump={props.onJumpToMaterial}/>} lesson={lesson} jump={props.onJumpToMaterial}/>
 {!r.hold&&q.sourceCategory==='moex_official'&&<PageEvidence question={q} jump={props.onJumpToMaterial}/>}</div>}
 <div className="cbar">
 {q.sourceMaterialId&&<button onClick={()=>props.onJumpToMaterial(q.sourceMaterialId!,q.sourcePageNum||1)}>講義與手寫筆記 {q.sourcePageNum?'p.'+q.sourcePageNum:'（頁碼待確認）'}</button>}
 {b&&<button onClick={()=>props.onJumpToBookmark(b)}>影片時間點</button>}
 {m&&<button onClick={()=>props.onJumpToLab(m.startsWith('mus')?'mus':m.startsWith('int')?'int':'immuno')}>互動構造</button>}
 <button onClick={async()=>{
  tell('搜尋中…')
  try{const data=searchMaterialKnowledgeIndices({indices:await db.materialKnowledgeIndices.toArray(),query:text||concepts.slice(0,2).join(' ')||q.stem.slice(0,70),maxHits:5})
  show(data);tell(data.length?'來源待核對':'查無可比對的教材頁')}
  catch(e){tell(String(e))}
 }}>搜尋候選教材</button>{msg}
 {note.ref&&<button onClick={()=>props.onJumpToMaterial(note.ref!.id,note.ref!.page)}>已核對 · {note.ref.title} p.{note.ref.page}</button>}
 {hits?.map(h=><span key={h.fileId+'-'+h.pageNum}><button onClick={()=>props.onJumpToMaterial(h.materialId,h.pageNum)}>{h.fileName} p.{h.pageNum}</button>
 <button onClick={()=>void save({ids:[q.id],note:{ref:{id:h.materialId,page:h.pageNum,title:h.fileName}}})}>本人已核對此頁</button></span>)}</div>
 <p>作答 {history.length} 次 · 正確 {stat(history)} · 答錯 {misses.length} 次 · {r.mastered?'延遲通過':note.corrected?'已訂正，待複習':'待鞏固'} · 下次 {r.due?new Date(r.due).toLocaleDateString():'未排程'}</p>
 {misses.length>0&&<small>首次答錯 {new Date(misses[0].createdAt).toLocaleString()} · 最近答錯 {new Date(misses.at(-1)!.createdAt).toLocaleString()}</small>}
 <details><summary>作答紀錄 · 舊版預設值不列入量測</summary>{history.map(a=><p key={a.id}>{new Date(a.createdAt).toLocaleString()}　{a.selectedLabels.join('')||'未答'}　{a.pointsEarned}/{a.pointsPossible}　{['未知','猜測','有印象','非常確定'][confidence(a)||0]}　{a.measured?(a.durationMs/1000).toFixed(1)+' 秒':'舊紀錄，時間與預設信心未驗證'}</p>)}</details>
 {!r.hold&&<CoachLinks key={q.id} props={props} id={q.id} note={note} save={save}/>}
 {reveal&&<Variant r={r} save={save}/>}
 <NoteEditor id={q.id} j={j} save={save}/>
 </div>
}
