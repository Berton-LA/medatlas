import {useState,useMemo} from 'react'
import {date,day,group,pct,stat,confidence,earned,wrong,guess,high,uniq,type Row,type Journal} from '../engines/coach'
import type {AttemptRecord as A,RealExamRecord} from '../types/models'
import type {Save} from './CoachNotes'

export const ratios=(n:number,d:number)=>d?n/d:0
export function Stats({rows,j,real,save,view}:{rows:Row[];j:Journal;real:RealExamRecord[];save:Save;view:(r:Row[])=>void}){
 const [mode,set]=useState('一般練習'),[span,choose]=useState(30)
 const id=useMemo(()=>new Map(rows.map(r=>[r.q.id,r])),[rows])
 const pick=(a:A[])=>view(uniq(a.map(x=>x.questionId)).map(x=>id.get(x)!).filter(Boolean))
 const data=useMemo(()=>rows.flatMap(r=>r.history.filter((a,i)=>mode==='正式模考'?a.mode==='mock_exam':mode==='重做'?i>0&&a.mode!=='mock_exam':mode==='錯題複習'?a.mode==='wrong_review':a.mode==='study'||a.mode==='recall')),[mode,rows])
 const graded=data.filter(a=>a.creditType!=='bonus_all_credit')
 const setA=new Set(data),first=rows.flatMap(r=>r.history.slice(0,1)).filter(a=>setA.has(a)),delayed=rows.flatMap(r=>r.delayed).filter(a=>setA.has(a))
 const firstSet=new Set(first)
 const matrix=group(graded,a=>[confidence(a)===3?wrong(a)?'高信心答錯':'高信心答對':confidence(a)===1?wrong(a)?'低信心答錯':'低信心答對':confidence(a)===2?'中等信心':'未提供信心'])
 const daily=group(data,a=>[date(a.createdAt)]),days=Array.from({length:span},(_,i)=>date(Date.now()-(span-i-1)*day))
 const runs=j.runs.filter(r=>r.finished&&!r.self).reverse()
 const exams=runs.map(r=>{const attempts=r.questions.map(q=>id.get(q.id)?.history.find(a=>a.mockSessionId===r.id)).filter(a=>!!a)
 return {name:r.name,a:attempts,n:attempts.reduce((v,a)=>v+a.pointsEarned,0),d:attempts.reduce((v,a)=>v+a.pointsPossible,0)}}).filter(x=>x.d)
 const target=j.prefs.target
 const rate=(label:string,list:A[])=> <button key={label} onClick={()=>pick(list)}>{label} · {stat(list)}</button>
 function bars(title:string,keys:(row:Row)=>string[],weak=false){
  const groups=[...group(graded,a=>keys(id.get(a.questionId)!))].sort((a,b)=>weak?b[1].filter(wrong).length-a[1].filter(wrong).length:b[1].length-a[1].length)
  return <article><h4>{title}</h4>{groups.slice(0,60).map(([k,v])=><button className="bar" key={k} onClick={()=>pick(v)}>{k}<meter min={0} max={v.length} value={v.filter(earned).length}/>{stat(v)}</button>)}{!groups.length&&'尚無有效作答'}</article>
 }
 return <>
 <article><h3>歷次模考與實考</h3>
 <div className="cbar">個人目標（每百分）{[60,70,80,90].map(n=><button key={n} aria-pressed={n===target} onClick={()=>void save({prefs:{...j.prefs,target:n}})}>{n}</button>)}<input aria-label="自訂目標" type="number" min="0" max="100" defaultValue={target} onBlur={e=>void save({prefs:{...j.prefs,target:Math.min(100,Math.max(0,+e.target.value))}})}/></div>
 {exams.length>0&&<svg viewBox="0 0 600 130" aria-label="模考得分趨勢" style={{width:'100%',maxHeight:200}}>
 <line x1={10} x2={590} y1={116-target} y2={116-target} stroke="#b57522" strokeDasharray="6 4"/>
 <polyline fill="none" stroke="#186f7f" strokeWidth="3" points={exams.map((e,i)=>[12+570*i/Math.max(1,exams.length-1),116-100*e.n/e.d].join(',')).join(' ')}/>
 {exams.map((e,i)=><circle key={i} cx={12+570*i/Math.max(1,exams.length-1)} cy={116-100*e.n/e.d} r={6} fill="#186f7f" onClick={()=>pick(e.a)}/>)}</svg>}
 <div className="cbar">{exams.map((e,i)=><button key={i} onClick={()=>pick(e.a)}>{i+1} · {e.name} {pct(e.n,e.d)}</button>)}
 {real.map(r=><span key={r.id}>實考 · {r.title} {pct(r.actualScore,r.maxScore)}</span>)}</div>
 <small>目標為個人設定。實考採本人登錄。保留卷不在一般題庫展開，請從歷次考試查閱。</small></article>
 <div className="cbar">{['一般練習','正式模考','錯題複習','重做'].map(x=><button key={x} aria-pressed={mode===x} onClick={()=>set(x)}>{x}</button>)}</div>
 <small>目前範圍共 {data.length} 次，測試題、跑台另計。延遲作答須間隔至少 24 小時且未使用提示，正確率排除送分。</small>
 <div className="cbar">{rate('首次',first)}{rate('重做',data.filter(a=>!firstSet.has(a)))}{rate('延遲',delayed)}</div>
 <h4>信心分布 · 高信心錯題優先訂正</h4>
 <div className="cbar">{['高信心答對','高信心答錯','低信心答對','低信心答錯','中等信心','未提供信心'].map(k=>{
 const list=matrix.get(k)||[]
 return <button key={k} onClick={()=>pick(list)}>{k} {pct(list.length,graded.length)}</button>
 })}</div>
 <article><div className="cbar">每日作答 {([7,30] as const).map(n=><button key={n} onClick={()=>choose(n)}>{n} 天</button>)}</div>
 <div className="calendar">{days.map(d=>{const list=daily.get(d)||[];return <button key={d} style={{background:'rgba(41,155,140,'+Math.min(.55,list.length*.025)+')'}} onClick={()=>pick(list)}>{d.slice(5)}<br/><b>{list.length}</b></button>})}</div>
 <div className="cbar">{Array.from({length:Math.ceil(span/7)},(_,i)=>{const ds=days.slice().reverse().slice(i*7,i*7+7),a=ds.flatMap(d=>daily.get(d)||[]);return <button key={i} onClick={()=>pick(a)}>{ds.at(-1)?.slice(5)} 起 · {a.length} 次 {stat(a)}</button>})}</div></article>
 <div className="cgrid">{bars('科目',r=>r.courses)}{bars('章節',r=>r.chapters)}{bars('知識點 · 錯次優先',r=>r.concepts,true)}
 <article><h4>錯因 · 多選題次</h4>{[...group(graded.filter(wrong),a=>id.get(a.questionId)!.note.why)].map(([k,l])=><button className="bar" key={k} onClick={()=>pick(l)}>{k}<meter max={Math.max(1,graded.filter(wrong).length)} value={l.length}/>{l.length}</button>)}
 <p>高信心錯題 {graded.filter(high).length} · 猜對 {graded.filter(guess).length}</p></article></div>
 </>
}
