import {useState} from 'react'
import {type Journal,type Row,type Sheet,grade,wrong,high,guess,pct,stat,date,group,blank,catalogue} from '../engines/coach'
import {time} from './CoachExam'
import {Detail} from './CoachDetail'
import {Exporter,type Save} from './CoachNotes'
import {card} from '../engines/coachExport'
import type {Props} from './QuestionBankCenter'
export function History({j,props,active,open,save,start,similar}:{j:Journal;props:Props;active?:Sheet;open:(r?:Sheet)=>void;save:Save;start:(r:Row[],self:boolean)=>void;similar:(r:Row)=>void}){
 const [filter,pick]=useState(0),[limit,more]=useState(20)
 const ids=new Set(j.runs.map(r=>r.id))
 const old=group(props.attempts.filter(a=>a.mode==='mock_exam'&&!ids.has(a.mockSessionId||'')),a=>[a.mockSessionId||'未分組'])
 if(!active)return <>
 <h3>歷次考試與練習</h3>
 {j.runs.filter(r=>r.finished).map(r=><button key={r.id} onClick={()=>open(r)}>{date(r.start)} · {r.name} · {r.questions.length} 題 · {time(r.finished!-r.start)}</button>)}
 {old.size>0&&<details><summary>舊模考 · 缺少原卷快照，無法還原當時計分版本與逐題時間</summary>
 {[...old].map(([id,a])=><details key={id}><summary>{date(a[0].createdAt)} · {id} · {a.length} 題 · 作答正確 {stat(a)}</summary>{a.map(x=><p key={x.id}>{x.questionId} · {x.selectedLabels.join('')||'未答'} · {x.pointsEarned}/{x.pointsPossible}</p>)}</details>)}</details>}
 {!j.runs.length&&!old.size&&'還沒有已完成的考試。'}</>
 const r=active
 const attempts=r.questions.map((_,i)=>grade(r,i,props.deviceId,false))
 const snapshot={...j,notes:new Map(r.questions.map((q,i)=>[q.id,{...(j.notes.get(q.id)||blank()),paths:r.paths[i]}]))}
 const rows=catalogue(r.questions.map(q=>({...q,studyPaths:[]})),props.examPapers,props.knowledgePoints,attempts,props.srsStates,snapshot)
 const errors=rows.filter(x=>x.last&&wrong(x.last))
 const shown=rows.filter((x,i)=>[true,wrong(x.last!),guess(x.last!),high(x.last!),r.answers[i]?.flag,!r.answers[i]?.selected.length][filter])
 const total=attempts.reduce((s,a)=>s+a.pointsPossible,0),earned=attempts.reduce((s,a)=>s+a.pointsEarned,0)
 return <>
 <div className="cbar"><button onClick={()=>open()}>回歷次清單</button><h3>{r.name} · {pct(earned,total)} 得分</h3></div>
 <small>{new Date(r.start).toLocaleString()} · {r.scope} · 快照 {r.id.slice(0,8)}</small>
 <p>共 {attempts.length} 題　未答 {r.answers.filter(a=>!a.selected.length).length}　正確 {stat(attempts)}　經過 {time(r.finished!-r.start)}　有效作答 {time(r.answers.reduce((n,a)=>n+a.ms,0))}</p>
 <div className="cbar">{[...group(rows,x=>x.chapters)].map(([k,l])=><small key={k}>{k} {stat(l.map(x=>x.last!))}</small>)}</div>
 <div className="cbar"><button disabled={!errors.length} onClick={()=>start(errors,false)}>錯題重新組卷</button><button onClick={()=>start(rows,false)}>原卷範圍重考</button></div>
 <div className="cbar">{['全部題目','錯題','猜對題','高信心錯題','標記題','未作答'].map((v,i)=><button key={v} aria-pressed={filter===i} onClick={()=>pick(i)}>{v}</button>)}共 {shown.length} 題</div>
 <Exporter cards={()=>shown.map(card)}/>
 {shown.slice(0,limit).map(x=><article key={x.q.id}><h4>{x.q.stem}</h4><Detail r={x} text="" props={props} j={j} save={save} after more={()=>similar(x)}/></article>)}
 {shown.length>limit&&<button onClick={()=>more(limit+20)}>再載入 20 題</button>}</>
}
