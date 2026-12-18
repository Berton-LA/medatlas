import {CourseCard,PrimaryButton,SecondaryButton} from './Design'
import {useState,useEffect,useMemo,useRef} from 'react'
import {liveQuery} from 'dexie'
import {owner} from '../engines/occlusion'
import {events,write,replay,reasons} from '../engines/coach'
import {getPilot,lessons,pilotVersion,refs,savePilot,knowledge,collectProofs,timetable,lessonId,cloze,type Proof,type Progress} from '../engines/infPilot'
import {m125Code} from '../engines/m125'
import {db} from '../db/medatlasDb'
import {taipeiDay} from '../engines/studyPlan'
import {checkPage,type Anchor} from '../engines/unitEvidence'
import {openStudio} from './OcclusionStudio'
import type {UnitProps} from './HostDefense'
import './infPilot.css'

const namespace=()=> 'ma-inf-pilot-'+owner()+'-'
const panes=['課前導讀','本講來源','機轉練習','遮字回想','歷屆題目','錯題與到期']
const groups=['影音','教授簡報','共筆','校內','國考']
const movement='ma-inf-move'
export function openPath(step:number){
 sessionStorage.setItem(namespace()+'pane',String(step))
 window.dispatchEvent(new CustomEvent(movement,{detail:step}))
}
const heading=()=>document.querySelector('.inf-pilot')?.scrollIntoView({block:'start'})
export function usePilot(){
 const [rows,set]=useState<Progress[]>([])
 const [states,update]=useState<Map<string,string>>(new Map())
 useEffect(()=>{
  const load=liveQuery(async()=>({rows:getPilot(await events()),due:(await db.srsStates.bulkGet(lessons.map(knowledge))).flatMap(v=>v?[[v.knowledgePointId,v.dueAt] as const]:[])}))
  const s=load.subscribe(x=>{set(x.rows);update(new Map(x.due))})
  return()=>s.unsubscribe()
 },[])
 return {rows,states,due:[...states.keys()].filter(k=>Date.parse(states.get(k)!)<=Date.now())}
}
export function ContinueInf({open}:{open:()=>void}){
 const {rows,due}=usePilot()
 const prev=rows.findLast(x=>x.step!=='reason')
 const resume=prev?.step==='answer'&&prev.ok?lessons.find(t=>!rows.some(r=>r.id===t.id&&r.step==='answer')):prev
 const count=lessons.filter(item=>rows.findLast(r=>r.id===item.id&&r.step==='answer')?.ok===false).length
 function review(mode:string){
  sessionStorage.setItem(namespace()+'review',mode);openPath(5);open()
 }
 const recent=lessons.find(x=>x.id===prev?.id)
 return <CourseCard code="BINF" title="宿主防禦 I" beta info="影音、教材、關聯題與錯題複習" done={lessons.filter(x=>rows.some(r=>r.step==='answer'&&r.id===x.id)).length} total={lessons.length} recent={recent?'最近 · '+recent.concept:'尚未開始'}>
 <PrimaryButton onClick={open}>進入整合學習</PrimaryButton>
 <SecondaryButton disabled={!prev} onClick={()=>{if(resume)localStorage.setItem(namespace()+'topic',resume.id);openPath(resume?(lessons.findIndex(a=>a.id===resume.id)<4?2:3):prev?5:0);open()}}>繼續學習</SecondaryButton>
 <SecondaryButton onClick={()=>review('due')}>到期複習 · {due.length}</SecondaryButton>
 <SecondaryButton onClick={()=>review('wrong')}>錯題練習 · {count}</SecondaryButton>
 </CourseCard>
}
export function Exercise({start,rows,device,next,at}:{start:string;rows:Progress[];device:string;next:()=>void;at:(key:string)=>void}){
 const item=lessons.find(x=>x.id===start)!
 const [initial]=useState(()=>crypto.randomUUID())
 const run=rows.findLast(r=>r.id===start)?.run||initial
 const mine=rows.filter(r=>r.id===start&&r.run===run)
 const done=mine.find(x=>x.step==='answer')
 const [picks,choose]=useState<number[]>(mine.at(-1)?.picks||[])
 const [text,set]=useState(''),[busy,lock]=useState(false),[message,say]=useState('')
 const draft=useRef(Promise.resolve())
 useEffect(()=>{choose(mine.at(-1)?.picks||[]);set('');say('')},[run])
 const sequence=item.steps?[2,0,3,1]:item.options?.map((_,i)=>i)||[]
 function pick(value:number[]){
  choose(value)
  draft.current=draft.current.then(async()=>{await savePilot(device,item,run,'draft',value)}).catch(()=>say('進度暫存失敗，請重試'))
 }
 async function send(){
  lock(true)
  try{await draft.current;await savePilot(device,item,run,'answer',picks,text)}
  catch(e){say(String(e))}
  finally{lock(false)}
 }
 const can=item.steps?picks.length===item.steps.length:item.options?picks.length===1:!!text.trim()
 const options=item.steps||item.options
 return <article className="inf-ex">
 <small>跨課自編 · {item.kind}　{lessons.indexOf(item)+1} / {lessons.length}　{pilotVersion}</small>
 <h3>{item.question}</h3>
 {!done?<fieldset disabled={busy}>
 {item.steps&&<><small>按先後順序點選。再點一次可取消該步。</small><ol>{picks.map(i=><li key={i}>{item.steps![i]}</li>)}</ol></>}
 {options?sequence.map(i=><button key={i} aria-pressed={picks.includes(i)} onClick={()=>pick(item.steps?(picks.includes(i)?picks.filter(j=>j!==i):[...picks,i]):[i])}>{picks.includes(i)&&item.steps?(picks.indexOf(i)+1)+' · ':''}{options[i]}</button>):
 <input aria-label="主動回想答案" autoComplete="off" value={text} onChange={e=>set(e.target.value)} placeholder="英文縮寫，輸入內容不保存"/>}
 <div><button className="inf-next" disabled={!can} onClick={()=>void send()}>核對這一題</button></div>
 </fieldset>:<>
 <div className="inf-result"><b>{done.ok?'答對了':'再想想這一步'}</b>
 {item.steps?<ol>{item.steps.map(x=><li key={x}>{x}</li>)}</ol>:<p>參考答案　{item.options?.[+item.answer[0]]||item.answer.join('、')}</p>}
 <p>{item.explain}</p>
 {options&&<small>當時選擇　{done.picks?.map(x=>options[x]).join(' → ')}</small>}
 {!done.ok&&<label>記下錯因 <select aria-label="練習錯因" value={mine.findLast(x=>x.step==='reason')?.why??''} onChange={e=>{void savePilot(device,item,run,'reason',picks,'',+e.target.value).catch(()=>say('錯因未存檔'))}}>
 <option value="" disabled>尚未分類</option>{reasons.map((r,i)=><option key={r} value={i}>{r}</option>)}</select></label>}
 <div className="chooser"><button onClick={()=>at(item.concept)}>查本題的教材與影音</button>
 <button onClick={()=>{void savePilot(device,item,crypto.randomUUID(),'draft',[]).catch(()=>say('未建立新回合'))}}>遮答重做</button>
 <button className="inf-next" onClick={next}>下一步</button></div>
 </div>
 {refs.map(([title,url])=><small key={url}><a href={url} target="_blank" rel="noreferrer">{title}</a></small>)}
 </>}
 <output>{message}</output>
 </article>
}
function HideQuote({proof}:{proof:Proof}){
 const [shown,show]=useState(false)
 const q=cloze(proof.excerpt,proof.a.concept)
 if(!q)return null
 return <div className="inf-result"><p>{shown?q.quote:q.masked}</p>
 <button onClick={()=>show(!shown)}>{shown?'重新遮住':'回想後對照本講原文'}</button> <small>已核關聯的短摘 · 自核不計分</small></div>
}
export function RecordWhy({id,device}:{id:string;device:string}){
 const [why,update]=useState<string[]>([]),[error,tell]=useState('')
 useEffect(()=>{
  const s=liveQuery(async()=>replay(await events()).notes.get(id)?.why||[]).subscribe(update)
  return()=>s.unsubscribe()
 },[id])
 return <div className="chooser"><b>錯因</b>{why.map(v=><span key={v}>{v}</span>)}
 <select aria-label="補充原題錯因" value="" onChange={e=>{const term=e.target.value
 void (async()=>{const before=replay(await events()).notes.get(id)?.why||[]
 await write(device,{ids:[id],note:{why:[...new Set([...before,term])]}})})().catch(()=>tell('無法儲存'))}}>
 <option value="" disabled>補記錯因</option>{reasons.map(r=><option key={r}>{r}</option>)}</select>{error}</div>
}
export function InfPilot({props,anchors}:{props:UnitProps;anchors:Anchor[]}){
 const {select,choose,device,materials,versions,videos,questions,papers,attempts,srs}=props
 const {rows,due,states}=usePilot()
 const local=namespace(),{schedule,label}=useMemo(timetable,[])
 const [links,bind]=useState<Record<string,string[]>>(()=>{try{return JSON.parse(localStorage.getItem(local+'sources')||'{}')||{}}catch{return {}}})
 const [lesson,focus]=useState(()=>localStorage.getItem(local+'slot')||'')
 const [mode,chooseMode]=useState(()=>sessionStorage.getItem(local+'review')||'all')
 useEffect(()=>{sessionStorage.removeItem(local+'review')},[local])
 const [step,go]=useState(()=>Number(sessionStorage.getItem(local+'pane')||0))
 const [index,pick]=useState(()=>lessons.findIndex(x=>x.id===localStorage.getItem(local+'topic')))
 const [verified,set]=useState<Proof[]>([]),[error,tell]=useState('')
 const slot=schedule.find(s=>lessonId(s)===lesson)
 const log=rows.filter(r=>r.step==='answer')
 const late=lessons.filter(a=>due.includes(knowledge(a)))
 const wrong=lessons.filter(a=>log.findLast(r=>r.id===a.id)?.ok===false)
 const items=verified.filter(x=>slot&&links[lesson]?.includes(x.key))
 const matches=(id:string)=>verified.filter(x=>links[id]?.includes(x.key))
 const dueFor=(p:Proof)=>p.kp.some(k=>srs.some(x=>x.knowledgePointId===k&&Date.parse(x.dueAt)<=Date.now()))
 const questionsOnly=verified.filter(x=>x.a.kind==='question')
 const bank=[...new Map(questionsOnly.map(x=>[x.a.id,x])).values()]
 const ordered=attempts.slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
 const errors=bank.filter(x=>ordered.find(a=>a.questionId===x.a.id)?.creditType==='incorrect')
 const relevant=slot?items:verified
 const deck=[...new Map(relevant.filter(x=>x.a.kind==='question').map(x=>[x.a.id,x])).values()].sort((a,b)=>Number(dueFor(b))-Number(dueFor(a))).slice(0,10)
 const current=step===2?(index>=0&&index<4?index:0):index>=4?index:4
 const active=lessons[current]
 useEffect(()=>{
  let live=true
  set([])
  void collectProofs(anchors,materials,versions,videos,questions,papers).then(a=>{if(live)set(a)}).catch(()=>tell('來源無法校驗，請回到原件'))
  return()=>{live=false}
 },[anchors,materials,versions,videos,questions,papers])
 useEffect(()=>{
  const listen=(e:Event)=>go((e as CustomEvent).detail)
  window.addEventListener(movement,listen)
  return()=>window.removeEventListener(movement,listen)
 },[])
 function move(n:number){
  sessionStorage.setItem(local+'pane',String(n))
  go(n);requestAnimationFrame(heading)
 }
 function exercise(i:number,retry=false){
  localStorage.setItem(local+'topic',lessons[i].id)
  pick(i);move(i<4?2:3)
  if(retry)void savePilot(device,lessons[i],crypto.randomUUID(),'draft',[]).catch(()=>tell('未建立新回合'))
 }
 function open(concept:string,id=''){
  select(concept);choose(id)
  requestAnimationFrame(()=>document.querySelector(id?'.inf-bank':'.unit-grid')?.scrollIntoView({block:'start'}))
 }
 function assign(x:Proof){
  if(!slot)return
  const prev=links[lesson]||[]
  const next={...links,[lesson]:prev.includes(x.key)?prev.filter(k=>k!==x.key):[...prev,x.key]}
  try{localStorage.setItem(local+'sources',JSON.stringify(next));bind(next)}catch{tell('本機空間不足')}
 }
 const show=(x:Proof)=>{
  const a=x.a
  select(a.concept)
  if(a.kind==='question')open(a.concept,a.id)
  else if(a.kind==='cue')props.play(a.id,a.at)
  else void checkPage(a.id,a.version,a.at).then(()=>props.jump(a.id,a.at)).catch(()=>tell('教材原檔已變更'))
 }
 const back=(x:Proof)=><button key={x.key} onClick={()=>show(x)}>{x.kind} · {x.title} · {x.a.concept}</button>
 return <section className="inf-pilot" aria-label="宿主防禦學習路徑">
 <header><div><small>Beta · 抗原呈現</small><h2>{panes[step]}</h2></div>
 <div><b>{new Set(log.map(x=>x.id)).size} / {lessons.length}</b><small>已練習的示例</small></div></header>
 <nav>{panes.map((p,i)=><button key={p} aria-pressed={step===i} onClick={()=>move(i)}>{i+1}　{p}</button>)}</nav>
 <div className="inf-body">
 {step===0&&<>
 <h3>同樣是呈現胜肽，走的是哪一條路？</h3>
 <p>先找胜肽從哪裡來、在哪裡裝載，再比較辨識它的 T 細胞。以下六題為公開教材改寫的跨課示範，未代表 BINF 教授的授課內容或考試範圍。</p>
 <p>先讀一段自己的共筆或投影片，再聽對應片段。手邊沒有教材時，可直接練習兩條典型路徑。</p>
 <div className="chooser"><button onClick={()=>move(1)}>查閱本講來源</button><button className="inf-next" onClick={()=>exercise(0)}>開始六題示例</button></div></>}
 {(step===0||step===1)&&<>
 <div className="inf-slot"><label>{label}　<select aria-label="選擇講次" value={slot?lesson:''} onChange={e=>{focus(e.target.value);localStorage.setItem(local+'slot',e.target.value)}}>
 <option value="">跨課示範 · 尚未指定講次</option>
 {schedule.map(s=>{const key=lessonId(s),v=matches(key),missing=groups.filter(g=>!v.some(x=>x.kind===g))
 return <option key={key} value={key}>{s.date} {s.start} {s.title} {s.group&&s.group+' 班'} · {m125Code(s.block,s.title)==='MICRO'?'微免跨課':'BINF'} · 已核 {v.length} · 可練 {new Set(v.flatMap(x=>x.kp.length?[x.a.id]:[])).size} · 到期 {new Set(v.filter(dueFor).map(x=>x.a.id)).size} · 缺 {missing.length} 類</option>})}
 </select></label>
 {slot&&<strong>{slot.date}　{slot.start}–{slot.end}　{slot.title} {slot.group&&slot.group+' 班'}</strong>}
 <div className="chooser">{groups.map(g=><span key={g}>{g}　{items.filter(a=>a.kind===g).length||'缺件'}</span>)}</div>
 <small>講次指定只存本機。依已核對的來源版本統計，請勿將微免參考當作教授講次。{slot&&links[lesson]?.length>items.length?'有舊版、撤回或缺失的來源，請重新核對。':''}</small></div>
 </>}
 {step===1&&<>
 <p>先在下方核對知識點與原件，再指定講次。逐頁與逐秒保留原文。教授明說、教師強調、AI 推測和已核歷屆題分開顯示。</p>
 <div className="chooser"><button onClick={()=>open(props.concept)}>核對教材與字幕</button><button onClick={()=>props.play('',0)}>補入課程影音</button><button onClick={()=>move(2)}>練習機轉</button></div>
 {verified.map(x=><div className="inf-proof" key={x.key}>{back(x)}<small>{x.a.kind==='question'?'歷屆原題':x.native?'BINF 課程':'跨課參考'} · 版本 {x.a.version.slice(0,14)}</small>
 <p>{x.excerpt}</p><button disabled={!slot} aria-pressed={items.includes(x)} onClick={()=>assign(x)}>{items.includes(x)?'從本講移除':'指定給本講'}</button></div>)}
 {!verified.length&&<p>尚無已核來源。請先匯入有權使用的版本，或先練跨課示例。</p>}</>}
 {(step===2||step===3)&&<>
 <div className="chooser">{lessons.map((x,i)=>(step===2)===(i<4)&&<button key={x.id} aria-pressed={i===current} onClick={()=>exercise(i)}>第 {i+1} 題 · {x.kind}{log.some(l=>l.id===x.id)?' ✓':''}</button>)}</div>
 <Exercise key={active.id} start={active.id} rows={rows} device={device} at={c=>open(c)} next={()=>current<5?exercise(current+1):move(4)}/>
 {step===3&&<><h3>用自己的教材回想</h3>
 <small>沒有指定講次時列出跨課教材。只顯示已核對的版本，先在遮字卡上回想，再對照原文。</small>
 {relevant.filter(x=>x.a.kind==='page').slice(0,10).map(x=><HideQuote key={x.key} proof={x}/>)}
 <button onClick={()=>openStudio([])}>製作與複習智慧遮蔽卡</button></>}
 </>}
 {step===4&&<>
 <h3>本回合 {deck.length} / 10 題</h3>
 <p>校內 {deck.filter(x=>x.kind==='校內').length} 題 · 國考 {deck.filter(x=>x.kind==='國考').length} 題。{deck.length<10?'目前題量不足十題，不以示例補足。':''}</p>
 <small>只列已核題源與已核關聯。選題後按「作答這一題」，交卷前鎖定教材與提示。</small>
 <div className="chooser">{deck.map(back)}<button onClick={()=>document.querySelector('.inf-bank')?.scrollIntoView()}>查核更多題目</button><button onClick={()=>move(5)}>檢視複習</button></div></>}
 {step===5&&<>
 <div className="chooser">{[['all','全部'],['due','到期複習'],['wrong','錯題練習']].map(([v,t])=><button key={v} aria-pressed={mode===v} onClick={()=>chooseMode(v)}>{t}</button>)}</div>
 <h3>歷屆原題 · 待訂正 {errors.length}　到期 {bank.filter(dueFor).length}</h3>
 <div className="chooser">{[...new Set(mode==='due'?bank.filter(dueFor):mode==='wrong'?errors:[...errors,...bank.filter(dueFor)])].slice(0,10).map(back)}</div>
 <h3>跨課示例 · 待訂正 {wrong.length}　到期 {late.length}</h3>
 <p>示例練習採用獨立複習排程。同一知識點當天只排一次，重練保留歷程。回到本頁可繼續已同步的紀錄。</p>
 {[...new Set(mode==='due'?late:mode==='wrong'?wrong:[...late,...wrong])].map(x=><button key={x.id} onClick={()=>exercise(lessons.indexOf(x),true)}>重練 · {x.kind} {x.concept}</button>)}
 {log.length===0&&<button onClick={()=>exercise(0)}>第一次練習</button>}
 {log.slice(-10).reverse().map(x=>{
 const item=lessons.find(v=>v.id===x.id)!,next=states.get(knowledge(item))
 const why=rows.findLast(t=>t.run===x.run&&t.step==='reason')?.why
 return <div className="inf-history" key={x.run}><b>{item.concept} · {x.ok?'答對':'答錯'}</b><span>{new Date(x.at).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei'})} {why!==undefined?reasons[why]:''}</span>
 <small>{pilotVersion} · {next?'排程 '+new Date(next).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei'}):'請回到單元更新排程'}</small><button onClick={()=>open(item.concept)}>原頁與時間碼</button></div>})}
 <small>台北日期 {taipeiDay()} · 本人帳號同步與隔日複習仍需真機確認。</small></>}
 <output>{error}</output>
 </div></section>
}

