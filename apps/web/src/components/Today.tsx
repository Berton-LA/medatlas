import {StatCard,EmptyState} from './Design'
import {BookMarked,Microscope,Clock3,ListChecks} from 'lucide-react'
import {useEffect,useMemo,useState} from 'react'
import {catalogue,replay,events,begin,write,uniq,sources,pct,grade,earned,day,type Row} from '../engines/coach'
import {delta,type Group} from '../engines/studyPlan'
import {imgKey,names} from '../engines/atlasTargets'
import {modes,type Course,openRuns} from '../engines/smartDeck'
import {compose,diary,history,analyse,initial,calendar,total,lengths,routes,themes,causes,type Route,type Learning} from '../engines/today'
import {db} from '../db/medatlasDb'
import {questionLesson} from '../engines/lesson'
import {launchPage} from '../engines/returnPage'
import {courses,courseIds} from './fieldRows'
import {ExplanationCard} from './ExplanationCard'
import {Recall,Connections,Detail,open,type Props,type Data} from './Recall'
import './today.css'

async function state(){
 const [ev,attempts,visual,slides,pins]=await Promise.all([events(),db.labPracticeAttempts.toArray(),db.labVisualSrs.toArray(),db.labSpecimens.toArray(),db.labExtendedSpotterPoints.toArray()])
 const images=slides.map(({imageBlob:_,...s})=>s)
 const seen=new Set(attempts.flatMap(a=>[a.specimenId,a.originImageGroupId]).filter(Boolean))
 const now=Date.now()
 return {images,pins,attempts,visual:visual.filter(a=>Date.parse(a.dueAt)<=now&&a.id.startsWith('ospe:')),newImages:images.filter(s=>!seen.has(imgKey(s))&&!seen.has(s.id)),
  j:replay(ev),log:diary(ev),unfinished:openRuns(ev).length}
}
type State=Awaited<ReturnType<typeof state>>
function useState19(p:Props){
 const [snap,set]=useState<State>(),[issue,report]=useState(''),[counter,refresh]=useState(0)
 useEffect(()=>{
  let live=true
  void state().then(x=>{if(live){set(x);report('')}}).catch(()=>{if(live)report('無法載入本機索引，請確認儲存空間及登入狀態。')})
  return()=>{live=false}
 },[counter])
 const rows=useMemo(()=>snap?catalogue(p.questions,p.papers,p.points,p.attempts,p.srs,snap.j):[],[p.questions,p.papers,p.points,p.attempts,p.srs,snap])
 const stats=useMemo(()=>analyse(history(p.attempts,snap?.attempts||[],rows)),[snap,rows,p.attempts])
 return {snap,rows,stats,issue,reload:()=>refresh(x=>x+1)}
}
type Store=ReturnType<typeof useState19>
function Overview({store,group,practice}:{store:Store;group:Group;practice?:(status:string)=>void}){
 const {snap,stats,rows}=store
 if(!snap)return <EmptyState>{store.issue||'正在查詢今日進度…'}{store.issue&&<button className="btn" onClick={store.reload}>重試</button>}</EmptyState>
 const plan=calendar(group),next=plan.next,task=plan.tasks[0]
 const pool=rows.filter(r=>r.usable&&!r.hold).sort((a,b)=>b.priority-a.priority)
 const due=pool.filter(r=>r.due&&Date.parse(r.due)<=Date.now()+day)
 const first=due[0]||pool[0],label=(r?:Row)=>r?.concepts[0]||r?.chapters[0]
 const repeat=stats.errors.find(([k,a])=>!k.startsWith('筆試')&&a.length>1)
 const dueNow=due.filter(r=>Date.parse(r.due!)<=Date.now())
 const atRisk=uniq(dueNow.flatMap(x=>x.q.knowledgePointIds)).length
 const upcoming=uniq(due.flatMap(x=>x.q.knowledgePointIds)).length-atRisk
 const focus=task?task.action+' · '+task.e.title:label(first)||'整理學習教材'
 return <section className="ma-stats" aria-label="學習狀態">
 <StatCard icon={BookMarked} title="今日優先學習" value={focus} action="今日計畫" href="?unit=TODAY">
 {plan.preview?'M125 預覽 · ':''}{next?(focus.includes(next.title)?'':next.title+' · ')+'還有 '+delta(plan.day,next.date)+' 天':'尚無近期考期'}
 {plan.pending?' · '+plan.pending+' 項考程待選':''}{plan.invalid&&' · 請核對個人課表'}</StatCard>
 <StatCard icon={Microscope} title="實驗跑台進度" value={<>{snap.newImages.length} / {snap.images.length} <small>張未見</small></>} action="開始跑台" href="?unit=OSPE">
 {snap.images.length?<>含未核圖 · {snap.visual.length} 項到期 · {snap.unfinished} 份可接續{snap.visual[0]?.structureLabel?' · '+snap.visual[0].structureLabel:''}</>:'尚未匯入圖像，可先查看跑台題型。'}</StatCard>
 <StatCard icon={Clock3} title="到期複習" value={<>{atRisk} <small>個考點</small></>} action="查看到期題" run={practice?()=>practice('今日到期'):undefined} href={practice?undefined:'?unit=BINF#library'}>
 {dueNow.length?dueNow.length+' 題待複習':'目前沒有到期題目'}{upcoming>0?' · 未來 24 小時另有 '+upcoming+' 個考點':''}</StatCard>
 <StatCard icon={ListChecks} title="優先訂正" value={<>{stats.high.length} <small>次錯答</small></>} action={practice?'檢視錯題':'查看錯因'} run={practice?()=>practice('高信心答錯'):undefined} href={practice?undefined:'#review-errors'}>
 高信心作答 · {repeat?repeat[0]+' · '+repeat[1].length+' 次':stats.high[0]?.name||'尚無反覆錯誤'}</StatCard>
 </section>
}
export function TodayEntry({practice,...p}:Props&{practice:(status:string)=>void}){
 const store=useState19(p)
 return <Overview store={store} group={store.snap?.log.route?.group||''} practice={practice}/>
}
const defaultRoute:Route={minutes:10,group:'',f:initial,course:'histology',drill:'single',count:2}
function Review({d,store,save}:{d:Data;store:Store;save:(l:Learning)=>Promise<void>}){
 const {stats,snap}=store
 const mistakes=stats.errors.flatMap(([,rows])=>rows).sort((a,b)=>b.date-a.date)
 return <section className="card">
 <h2 id="review-errors">錯因與保留率</h2>
 <p>同科目小節與能力分列。趨勢為後半段與前半段的正確率差，至少四次才顯示。保留率按首次無提示答對後 24–48、168–192 小時的第一筆重測計算，排除有提示的重測。</p>
 <div className="d19scroll"><table><thead><tr>{['單元與能力','正確','耗時中位','高信心錯','趨勢','隔日','七日'].map(x=><th key={x}>{x}</th>)}</tr></thead>
 <tbody>{stats.lines.map(x=><tr key={x.unit}><th>{x.unit}</th><td>{pct(x.ok,x.n)}</td><td>{(x.ms/1000).toFixed(1)} 秒</td><td>{x.high}</td><td>{x.trend===null?'資料不足':x.trend+' 百分點'}</td><td>{pct(...x.d1)}</td><td>{pct(...x.d7)}</td></tr>)}</tbody></table></div>
 {!stats.lines.length&&<p>尚無可計分紀錄。</p>}
 <details><summary>構造混淆 · 目標 → 作答</summary>{stats.matrix.slice(0,60).map(([k,a])=><p key={k}>{k}　{a.length} 次</p>)}{!stats.matrix.length&&'沒有可比較的錯答'}</details>
 <details><summary>訂正最近錯題 · {mistakes.length} 筆</summary>
 {causes.map(c=><small key={c}>{c} {mistakes.filter(a=>snap?.log.reasons.get(a.id)===c).length}　</small>)}
 {mistakes.slice(0,40).map(a=>{
  const q=d.attempts.find(x=>x.id===a.id),s=d.images.find(x=>x.id===snap?.attempts.find(y=>y.id===a.id)?.specimenId)
  return <div key={a.id}><button disabled={!q&&!s} onClick={()=>q?open({kind:'question',id:q.questionId,at:0}):s&&open({kind:'slide',id:s.id,at:0,course:s.courseId})}>{a.high?'高信心 · ':''}{a.skill} · {a.name}</button>
   <select aria-label="錯因" value={snap?.log.reasons.get(a.id)||''} onChange={e=>void save({reason:{attempt:a.id,why:e.target.value}})}><option value="">未分類</option>{causes.map(c=><option key={c}>{c}</option>)}</select></div>
 })}</details>
 </section>
}
function Results({d,store}:{d:Data;store:Store}){
 const r=store.snap?.j.runs.find(s=>s.finished&&s.scope.startsWith('DAILY/'))
 if(!r)return null
 const a=r.questions.map((_,i)=>grade(r,i,d.device,false))
 return <section className="card"><h2>最近一次筆試 · {a.filter(earned).length} 題答對</h2>
 <p>{r.name} · {a.reduce((n,x)=>n+x.pointsEarned,0)} / {a.reduce((n,x)=>n+x.pointsPossible,0)} 分</p>
 {r.questions.map((q,i)=>{
  const row=d.rows.find(x=>x.q.id===q.id),l=questionLesson(q,r.answers[i].selected,sources[q.sourceCategory])
  return <details key={q.id}><summary>第 {i+1} 題 · {l.selection}</summary><h3>{q.stem}</h3><p>交卷版本 · {l.answer}</p>
   {row&&<Connections d={d} r={row}/>}<ExplanationCard lesson={l} jump={launchPage}/></details>
 })}</section>
}
function Shelf({d,store,save}:{d:Data;store:Store;save:(l:Learning)=>Promise<void>}){
 const [term,search]=useState('')
 const needle=term.trim().normalize('NFKC').toLowerCase(),matches=(v:string)=>v.normalize('NFKC').toLowerCase().includes(needle)
 const mats=d.materials.filter(m=>!m.isTestFixture),key=(id:string,rev:string)=>JSON.stringify([id,rev])
 const result=d.rows.filter(r=>!r.hold&&r.usable&&(matches(r.words)||mats.some(m=>matches(m.title)&&(r.q.sourceMaterialId===m.id||r.note.ref?.id===m.id))))
 return <details className="card"><summary>教材與考點 · 已讀 {mats.filter(m=>store.snap?.log.pages.has(key(m.id,m.currentVersionId))).length} / {mats.length} 份</summary>
 <input placeholder="搜尋講義、字幕、考點、切片或題目" value={term} onChange={e=>search(e.target.value)}/>
 {mats.filter(m=>matches(m.title)).slice(0,12).map(m=>{
  const k=key(m.id,m.currentVersionId)
  return <div key={k}><label><input type="checkbox" checked={store.snap?.log.pages.has(k)||false} onChange={e=>void save({read:{key:k,done:e.target.checked}})}/>本版讀完</label>
  <button onClick={()=>open({kind:'page',id:m.id,at:1})}>{m.title}</button><button onClick={()=>search(m.title)}>找相關題</button></div>
 })}
 {needle&&<>
 {d.versions.filter(v=>mats.some(m=>m.currentVersionId===v.versionId)).flatMap(v=>Object.entries(v.pageTextIndex||{}).filter(([,x])=>x.text&&matches(x.text)).slice(0,4).map(([n])=><button key={v.versionId+n} onClick={()=>open({kind:'page',id:v.materialId,at:+n})}>{v.fileName} · p.{n}</button>)).slice(0,20)}
 {d.videos.filter(v=>!v.isTestFixture).flatMap(v=>v.segments.filter(s=>!s.needsReview&&s.source!=='candidate_inferred'&&matches(s.textEdited||s.textOriginal)).slice(0,4).map(s=><button key={v.id+s.id} onClick={()=>open({kind:'video',id:v.id,at:s.startSec})}>{v.title} · {s.startSec}s</button>)).slice(0,14)}
 {d.pins.filter(p=>p.verificationStatus==='verified'&&matches(names(p).join(' '))).slice(0,10).map(p=>{
  const s=d.images.find(x=>x.id===p.specimenId&&x.sha256===p.imageVersionHash)
  return s?<Detail key={p.id} s={s} p={p}/>:null
 })}
 </>}
 {result.slice(0,10).map(r=><details key={r.q.id}><summary>{r.q.stem.slice(0,72)}</summary><button onClick={()=>open({kind:'question',id:r.q.id,at:0})}>開啟題目</button><Connections d={d} r={r}/></details>)}
 </details>
}
export function Today(p:Props){
 const store=useState19(p)
 const {snap,rows}=store
 const [custom,update]=useState<Route>(),[notice,say]=useState(''),[active,start]=useState<Row>(),[busy,wait]=useState(false),[timed,time]=useState(true)
 const route=custom||snap?.log.route||defaultRoute
 const {minutes,f,group,course,drill}=route
 const plan=calendar(group),date=f.date||plan.next?.date||''
 const apply=(v:Partial<Route>)=>update({...route,...v}),filter=(v:Partial<typeof f>)=>apply({f:{...f,...v}})
 const size=total(minutes),count=Math.min(route.count,size)
 const {deck,pool,unseen}=useMemo(()=>compose(rows,{...f,date},size-count,snap?.log.logs),[rows,f,date,size,count,snap])
 const url='?unit=OSPE&course='+course+'&drill='+drill+'&take='+(count||size)+'&novel='+f.percent
 const first=pool.filter(x=>!x.hold&&x.q.scoringRule.type!=='all_credit')
 const recent=new Map(snap?.log.logs.slice().reverse().map(x=>[x.question,x]))
 const due=first.filter(x=>Date.parse(recent.get(x.q.id)?.next||'')<=Date.now())
 const next=due[0]||first.find(x=>!recent.has(x.q.id))||first.toSorted((a,b)=>(recent.get(a.q.id)?.next||'').localeCompare(recent.get(b.q.id)?.next||''))[0]
 const last=snap?.log.logs[0]
 const d:Data={...p,images:snap?.images||[],pins:snap?.pins||[],rows}
 async function save(learning:Learning){
  try{await write(p.device,{learning});store.reload();say('已儲存在本機，可透過既有私人同步接續。')}catch{say('儲存失敗，請檢查剩餘空間。')}
 }
 async function exam(){
  if(!deck.length||busy)return
  wait(true)
  try{
   const sheet=begin('今日模擬 · '+minutes+' 分鐘 · 筆試 '+deck.length+' 題 / 跑台目標 '+count+' 站',false,deck.map(r=>r.q),deck.map(r=>r.paths),timed?Math.max(1,minutes-count):0,'DAILY/'+crypto.randomUUID())
   await db.transaction('rw',db.syncEvents,async()=>{
    if(replay(await events()).runs.some(r=>!r.self&&!r.finished))throw Error('另有未完成試卷，請先交卷。')
    await write(p.device,{sheet,learning:{route}})
   })
   window.scrollTo(0,0)
  }catch(e){say(String(e));wait(false)}
 }
 if(active)return <main className="d19"><Recall d={d} r={active} cancel={()=>start(undefined)} finish={log=>{start(undefined);store.reload();say('已排定下次回想 · '+new Date(log.next).toLocaleString('zh-TW'))}}/></main>
 return <main className="d19">
 <header><a href="?">首頁</a><a href="?unit=OSPE">智慧跑台</a><a href="?unit=HISTO-BONE">軟骨與骨</a><a href="?unit=BPUL">BPUL</a><a href="?unit=BINF">BINF</a><a href="?unit=PATH">正常與病理</a></header>
 <section className="card">
 <small>{plan.day}　·　今日學習</small><h1>{minutes} 分鐘，先從一題開始</h1>
 <div>{lengths.map(m=><button key={m} aria-pressed={minutes===m} onClick={()=>apply({minutes:m})}>{m} 分</button>)}
 <select aria-label="班別" value={group} onChange={e=>apply({group:e.target.value as Group})}><option value="">沿用課表班別</option><option value="A">A 班</option><option value="B">B 班</option></select></div>
 <Overview store={store} group={group}/>
 <details><summary>課表任務 · 已完成 {plan.finished} 項</summary>{plan.tasks.slice(0,18).map(t=><p key={t.id}>{t.e.date}　{t.e.title}　{t.action}</p>)}{!plan.tasks.length&&'近期沒有未完成的課表任務'}</details>
 </section>
 <section className="card"><h2>閉卷回想與兩段式模考</h2>
 <p>預算 {size} 題以內 · 回想到期 {due.length} 題 · 正式筆試可組 {deck.length} 題，其中未見 {unseen} 題 · 跑台目標 {count} 站，進入後依圖版與核對狀態顯示實數。</p>
 <div className="d19flex">
 <button className="primary" disabled={!next} onClick={()=>{start(next);window.scrollTo(0,0)}}>閉卷回想一題</button>
 <button disabled={!deck.length||busy} onClick={()=>void exam()}>開始筆試 · {deck.length} 題</button>
 {!!count&&<a className="next19" href={url}>接續跑台 · {modes[drill as keyof typeof modes]}</a>}
 <a href="?unit=HISTO-ALL">自由遮字或單元分類</a>
 </div>
 {!first.length&&<p>目前篩選下沒有可練習的已核題。請放寬範圍或回題庫核對，保留模考題不供回想。</p>}
 {last&&<p>最近回想 · {last.passed?'自評已能解釋':'待補強'} · {last.reason||'未記錯因'} · 下次 {new Date(last.next).toLocaleString('zh-TW')}</p>}
 <div>{Object.keys(themes).map(b=><button key={b} aria-pressed={f.block===b} onClick={()=>apply({f:{...f,block:f.block===b?'':b},course:routes[b]})}>{b}</button>)}</div>
 <details><summary>組卷設定 · {pool.length} 題可選 · {courses[course]}</summary>
 <div className="d19grid">
 <label>科目<select value={f.subject} onChange={e=>filter({subject:e.target.value})}><option value="">所有科目</option>{uniq(rows.flatMap(x=>x.courses)).map(x=><option key={x}>{x}</option>)}</select></label>
 <label>單元或區段<input value={f.topic} onChange={e=>filter({topic:e.target.value})}/></label>
 <label>目標考期<input type="date" value={date} onChange={e=>filter({date:e.target.value})}/></label>
 <label>題型與來源<select value={f.source} onChange={e=>filter({source:e.target.value})}><option value="">全部題型</option>{Object.entries(sources).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>筆試難度<select value={f.level} onChange={e=>filter({level:e.target.value})}><option value="">全部</option>{[1,2,3].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>歷史表現<select value={f.past} onChange={e=>filter({past:e.target.value})}>{Object.entries({'':'全部',wrong:'曾錯',new:'未見',high:'高信心錯答',due:'到期',weak:'尚未精熟'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>跑台目標<select value={count} onChange={e=>apply({count:+e.target.value})}>{Array.from({length:size+1},(_,i)=><option key={i}>{i}</option>)}</select></label>
 <label>實驗課<select value={course} onChange={e=>apply({course:e.target.value as Course})}>{courseIds.map(x=><option key={x} value={x}>{courses[x]}</option>)}</select></label>
 <label>跑台題型<select value={drill} onChange={e=>apply({drill:e.target.value})}>{Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>未見目標 {f.percent}%<input type="range" step="10" value={f.percent} onChange={e=>filter({percent:+e.target.value})}/></label>
 <label><input type="checkbox" checked={timed} onChange={e=>time(e.target.checked)}/>筆試限時 {Math.max(1,minutes-count)} 分</label>
 <label><input type="checkbox" checked={f.weighted} onChange={e=>filter({weighted:e.target.checked})}/>弱點與考前加權</label></div>
 <button onClick={()=>void save({route})}>儲存學習設定</button><button onClick={()=>update(defaultRoute)}>清除篩選</button>
 <p>每站預留一分鐘。筆試和跑台分段交卷，獨立計分。筆試範圍不會改動圖庫單元。日期影響考前七天排序，保留模考題只進正式筆試。</p>
 </details>
 <output>{notice||store.issue}</output></section>
 <Results d={d} store={store}/><Shelf d={d} store={store} save={save}/><Review d={d} store={store} save={save}/>
 </main>
}
