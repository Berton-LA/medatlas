import {useEffect,useMemo,useState} from 'react'
import {liveQuery} from 'dexie'
import {events,sources,type Change} from '../engines/coach'
import {usable,startUnit,type Anchor} from '../engines/unitEvidence'
import {locate,qText,revision,digest} from '../engines/pageEvidence'
import {lessonId,timetable} from '../engines/infPilot'
import {modules,type Session} from '../engines/pulStudy'
import {Check,Evidence,ReturnToCue,type UnitProps} from './HostDefense'
import {RecordWhy} from './InfPilot'
import {ConceptReturn} from './ConceptReturn'

export type LinkProps=Omit<UnitProps,'concept'|'select'>
export function PulSources({p,s,patch}:{p:LinkProps;s:Session;patch:(changes:Partial<Session>)=>void}){
 const {questions,papers,points,attempts,active,choose,srs,device}=p
 const [list,update]=useState<Anchor[]>([]),[err,say]=useState(''),[limit,more]=useState(8)
 const [term,type]=useState(s.key),[schedule,set]=useState<{key:string;title:string}[]>([])
 const table=useMemo(()=>timetable(true),[])
 useEffect(()=>{
  let live=true
  void Promise.all(table.schedule.map(async x=>({key:await digest(lessonId(x)),title:x.date+' '+x.start+' '+x.title+(x.group?' '+x.group+' 班':'')}))).then(items=>{if(live)set(items)})
  const sub=liveQuery(async()=> (await events()).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.eventId.localeCompare(b.eventId))
  .map(e=>(e.payload as Change)?.unit).filter((r):r is Anchor=>!!r&&typeof r.concept==='string')).subscribe(update)
  return ()=>{live=false;sub.unsubscribe()}
 },[table])
 const concept=JSON.stringify(['BPUL',s.lecture||'practice',modules[s.unit],s.key])
 const props={...p,concept,select:type,list,materials:p.materials.filter(m=>/^(B?PUL)$/i.test(m.courseId)),
 videos:p.videos.filter(v=>v.lecture&&/^(B?PUL)$/i.test(v.lecture.block||v.lecture.course))}
 const bank=useMemo(()=>{
  const map=new Map(papers.map(p=>[p.id,p]))
  return questions.filter(q=>usable(q,map.get(q.examPaperId))&&locate(qText(q),s.key))
 },[questions,papers,s.key])
 const selected=bank.find(q=>q.id===active)
 const review=attempts.filter(a=>bank.some(q=>q.id===a.questionId)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
 const last=review.find(a=>a.questionId===active)
 const wrong=new Set(review.filter(a=>a.creditType==='incorrect').map(t=>t.questionId))
 const title=(q:typeof bank[number])=>sources[q.sourceCategory]+' · '+q.yearSessionLabel+' #'+q.originalNumber
 const apply=()=>{if(term.trim().length>1){patch({key:term.trim()});choose('');more(8)}}
 return <section className="unit155 stack-md" id="pul-links">
 <h2>查回本講 · {modules[s.unit]}</h2><p>{table.label}。依課表班別列出講次。字詞命中只作查找，核對關聯須逐項比對原文。</p>
 <div className="pul-row"><select aria-label="選擇呼吸講次" value={s.lecture} onChange={e=>{patch({lecture:e.target.value});choose('')}}>
 <option value="">自編練習 · 未指定講次</option>{schedule.map(x=><option key={x.key} value={x.key}>{x.title}</option>)}</select>
 <input type="search" aria-label="查找呼吸知識點" maxLength={60} value={term} onChange={e=>type(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')apply()}}/>
 <button onClick={apply}>比對教材與題庫</button></div>
 {s.lecture&&!schedule.some(x=>x.key===s.lecture)?<p>課表或班別已變更，請重新選講。</p>:<>
 <h3>目前知識點 · {s.key}</h3>
 {points.filter(x=>locate(x.titleZh+' '+x.titleEn,s.key)).map(x=><details key={x.id}><summary>{x.titleZh} · {x.titleEn}</summary>{x.whyItWorks}</details>)}
 <div className="unit-grid"><Evidence {...props} key={concept} pulKey={s.key}/></div>
 <article className="card stack-sm inf-bank"><h2>校內與國考原題 · {bank.length} 題</h2>
 <p>只列出核定原題。關聯需先由本人確認。題目不併入示例，每次練習一題。</p>
 {!bank.length&&<p>這個字詞尚無相符且已核對的原題。</p>}
 {['school_past','moex_official'].map(k=><small key={k}>{k==='school_past'?'校內':'國考'} · {bank.filter(q=>q.sourceCategory===k).length}</small>)}
 <div className="chooser">{[...wrong].map(id=><button key={id} onClick={()=>choose(id)}>錯題重練 · {title(bank.find(q=>q.id===id)!)}</button>)}</div>
 {bank.slice(0,limit).map(q=><button key={q.id} aria-pressed={q.id===active} onClick={()=>choose(q.id)}>{title(q)} · {q.stem.slice(0,52)}</button>)}
 {bank.length>limit&&<button onClick={()=>more(limit+20)}>更多關聯題</button>}
 {selected&&<div className="unit-proof" key={selected.id+concept}><h3>{selected.stem}</h3><small>{title(selected)} · 題庫已核對</small>
 <Check list={list} device={device} base={{concept,kind:'question',id:selected.id,at:0,version:selected.examInstanceId}} proof={()=>revision(selected)}
 onReady={()=>void startUnit(selected,concept,device,'BPUL').catch(e=>say(String(e)))}/>
 {last&&<article className="guide145"><b>{last.isCorrect?'前次答對':'前次答錯'} · {last.selectedLabels.join('、')} · 本版答案 {selected.scoringRule.acceptedOptionLabels.join('、')}</b>
 {selected.options.map(o=><p key={o.optionId}>{o.label}　{o.text} {o.explanation}</p>)}
 {last.knowledgePointIds.map(id=><p key={id}>FSRS · {id} · {srs.find(z=>z.knowledgePointId===id)?.dueAt?.slice(0,10)||'尚無排程'}</p>)}
 {!last.isCorrect&&<RecordWhy id={selected.id} device={device}/>}
 <ConceptReturn q={selected} points={points} bank={bank} jump={p.jump} openMedia={p.play}/>
 <ReturnToCue {...props}/></article>}
 </div>}
 <output>{err}</output></article>
 <details><summary>本講關聯紀錄</summary>{list.filter(r=>r.concept===concept).map((r,i)=><p key={i}>{r.kind} · {r.at} · {r.version.slice(0,12)} · {r.checked?'當時已核對':'撤回'} · 以現版校驗為準</p>)}</details>
 </>}</section>
}
