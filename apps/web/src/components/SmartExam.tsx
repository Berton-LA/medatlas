import {useEffect,useMemo,useState} from 'react'
import {DailyPractice} from './PracticalCoach'
import type {LabVisualSrsState} from '../types/labModels'
import {AtlasRun} from './AtlasRun'
import {VisionHealth} from './VisionHealth'
import {db} from '../db/medatlasDb'
import {owner} from '../engines/occlusion'
import {seal,decoded} from '../engines/examPixels'
import {canonicalUnit} from '../engines/ospeScope'
import {unitKey,distinctUnits} from '../engines/unitExam'
import {numberPoints,pinIssues} from '../engines/pinAudit'
import {missingSignOff} from '../engines/finishPins'
import {reverseDeck,level,levels,checked,validCandidate,names,type Station,type Attempt,type Item} from '../engines/atlasTargets'
import {modes,smartPool,selectDeck,checkedPool,checkpoint,pendingRounds,recordSkill,plan,resume,unitOf,anatomy,type Mode,type Saved,type Course} from '../engines/smartDeck'
import {getScope,courses,courseIds} from './fieldRows'
import {indexFields,type Indexed} from './fieldIndex'
import './atlasDesk.css'
import './field.css'

type Round={run:Saved;deck:Station[];formal:boolean;ai:boolean}
type Bank=Awaited<ReturnType<typeof getScope>>&{due:LabVisualSrsState[];pool:Item[];held:Item[];attempts:Attempt[];runs:Saved[];drafts:Item[];account:string}
export function SmartExam({device,go}:{device:string;go:(id:string,page:number)=>void}){
 const url=new URLSearchParams(location.search)
 const [course,choose]=useState<Course>(courseIds.find(c=>c===url.get('course'))||'histology')
 const [unit,focus]=useState(new URLSearchParams(location.hash.slice(1)).get('topic')||(url.get('scope')==='bone'?'軟骨與骨':''))
 const [mode,type]=useState<Mode>((Object.keys(modes) as Mode[]).find(k=>k===url.get('drill'))||'single')
 const [bank,set]=useState<Bank>(),[revision,load]=useState(0)
 const [round,open]=useState<Round>(),[limit,count]=useState(Math.max(1,Math.min(100,parseInt(url.get('take')||'')||10))),[seconds,timer]=useState(30)
 const [msg,say]=useState(''),[busy,wait]=useState(false),[needle,find]=useState('')
 const [rows,collect]=useState<Indexed[]>([]),[difficulty,rate]=useState(''),[ratio,percent]=useState(Math.min(100,Math.max(0,parseInt(url.get('novel')||'')||0)))
 useEffect(()=>{
  const c=new AbortController()
  async function read(){
   const account=owner()
   const [scope,attempts,runs,due]=await Promise.all([getScope(),db.labPracticeAttempts.toArray(),pendingRounds(),db.labVisualSrs.toArray()])
   const {specs,points,questions}=scope
   const {items:pool,held}=await checkedPool(specs,points,questions,c.signal)
   const drafts=points.flatMap(p=>{
    const s=specs.find(x=>x.id===p.specimenId)
    return s&&validCandidate(s,p)?[{s,p,rank:3}]:[]
   })
   c.signal.throwIfAborted()
   if(owner()!==account)throw Error('帳號已切換')
   set({...scope,due,pool,held,attempts,runs,drafts,account})
   await indexFields(specs,scope,c.signal,collect)
  }
  set(undefined);collect([])
  void read().catch(()=>{if(!c.signal.aborted)say('無法重讀圖庫，請確認帳號、原圖及本機空間後重試')})
  return()=>c.abort()
 },[revision])
 const all=mode==='all',pair=mode==='pair'
 const inCourse=(id:Course)=>all||pair&&(id==='histology'||id==='pathology')||!pair&&course===id
 const units=[...new Set([...(bank?.pool||[]).filter(x=>inCourse(x.s.courseId)).map(unitOf),...(bank?.specs||[]).filter(x=>inCourse(x.courseId)).map(unitKey),unit].filter(Boolean))].sort()
 const chosen=(x:Item)=>inCourse(x.s.courseId)&&(!unit||unitOf(x)===unit)
 const pool=bank?.pool.filter(chosen)||[],drafts=bank?.drafts.filter(chosen)||[]
 const available=useMemo(()=>bank?smartPool(bank.pool,course,unit,mode,bank.attempts,difficulty,false,new Set(bank.due.filter(r=>Date.parse(r.dueAt)<=Date.now()).map(r=>r.id))):[],[bank,mode,course,unit,difficulty])
 const deck=useMemo(()=>bank?selectDeck(available,mode,limit,bank.attempts,ratio):[],[bank,mode,limit,available,ratio])
 const pics=rows.filter(({s})=>inCourse(s.courseId)&&(!unit||canonicalUnit(s.unitName)===unit))
 const graded=courseIds.flatMap(c=>distinctUnits(rows.filter(r=>r.s.courseId===c&&r.a.grade).map(r=>r.s)))
 const agenda=bank?.points.filter(p=>inCourse(p.courseId)&&p.verificationStatus!=='revoked'&&(!unit||canonicalUnit(p.topic||bank.specs.find(x=>x.id===p.specimenId)?.unitName||p.unitName)===unit)&&!pool.some(x=>x.p.id===p.id))||[]
 const reverseRows=useMemo(()=>reverseDeck(pool),[pool])
 const queue=useMemo(()=>{
  const pending=new Set(agenda.map(x=>x.id))
  const byImage=new Map<string,{ids:string[];fast:number;issues:Set<string>}>()
  for(const {p,no,group} of numberPoints(bank?.points||[])){
   if(!pending.has(p.id))continue
   const s=bank?.specs.find(x=>x.id===p.specimenId)
   const row=byImage.get(group)||{ids:[] as string[],fast:0,issues:new Set<string>()}
   row.ids.push(no)
   if(s&&missingSignOff(s,p))row.fast++
   const issues=pinIssues(p,s)
   for(const issue of issues.length?issues:['檢查圖面、題目版本或重複考點'])row.issues.add(issue)
   byImage.set(group,row)
  }
  return [...byImage].sort((a,b)=>b[1].fast-a[1].fast||b[1].ids.length-a[1].ids.length)
 },[bank,course,unit,mode])
 async function start(formal:boolean,saved?:Saved,ai=false){
  if(!bank||busy||owner()!==bank.account)return
  wait(true);say('正在逐點核對圖版與遮字…')
  try{
   const test:Station[]=saved?resume(saved,bank.pool):ai?drafts.slice(0,limit).map(a=>({kind:'single' as const,items:[a]})):deck
   if(!test.length)throw Error('試卷版本已變更或尚缺原圖，請同步資料或重新組卷')
   const seen=new Set<string>()
   for(const st of test)for(const a of st.choices||st.items){
    const s=await db.labSpecimens.get(a.s.id)
    if(!s||s.sha256!==a.s.sha256||s.updatedAt!==a.s.updatedAt||s.courseId!==a.s.courseId)throw Error('圖版已變更，請重新整理')
    if(!ai){
     const [pts,qs]=await Promise.all([db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray(),db.labOspeQuestions.where('specimenId').equals(s.id).toArray()])
     if(!checked(s,pts,qs).some(b=>b.p.id===a.p.id&&JSON.stringify(b.p)===JSON.stringify(a.p)))throw Error('答案已改版，請重新整理')
    }
    const b=await seal(a.s,a.p.points)
    if(!seen.has(s.id)){await decoded(b,async()=>true);seen.add(s.id)}
   }
   if(owner()!==bank.account)throw Error('帳號已切換')
   const run=saved||{id:crypto.randomUUID(),rows:[],step:0,rev:Date.now(),seconds,elapsed:0,list:plan(test)}
   open({run,formal,deck:test,ai});say('');window.scrollTo(0,0)
  }catch(e){say(e instanceof Error?e.message:'無法開卷，請檢查遮罩與圖版')}
  finally{wait(false)}
 }
 if(round&&bank)return <main className="field atl"><AtlasRun deck={round.deck} mode={round.formal?'正式模擬':round.ai?'AI 延伸練習':'自測'}
  seconds={round.run.seconds} attempts={bank.attempts} all={bank.pool.map(x=>x.p)} journal={round.run}
  sync={round.ai?undefined:r=>checkpoint(device,r)} go={go}
  record={(a,s)=>recordSkill(bank.account,a,s)} onExit={()=>{open(undefined);load(x=>x+1)}}/></main>
 const ready=bank&&rows.length===bank.specs.length
 return <main className="field stack-sm">
  <nav><a href="?">首頁</a><a href="?audit=studio">構造練習與核對</a><a href="?unit=TODAY">學習中心</a><a href="?audit=finish">已核答案快轉</a><a href="?audit=packet">教材定位候選</a><a href="?audit=gallery&quick=1">逐點核對</a><a href="?audit=library">修復圖庫</a><a href="?audit=blind">獨立盲測</a><a href="?unit=PATH">雙視野教材</a></nav>
  <h2>智慧跑台</h2>
  {bank&&<DailyPractice course={course} unit={unit} pool={pool.filter(a=>a.s.courseId===course)} attempts={bank.attempts} due={bank.due} apply={(m,n,s,r)=>{type(m);count(n);timer(s);percent(r);say('已套用 '+n+' 站，每站 '+s+' 秒。請確認範圍後開卷。')}}/>}
  <section className="card stack-sm">
   <div><select aria-label="科目" disabled={all||pair} value={course} onChange={e=>{choose(e.target.value as Course);focus('');rate('')}}>{courseIds.map(id=><option key={id} value={id}>{courses[id]}</option>)}</select>
   <select aria-label="單元" value={unit} onChange={e=>focus(e.target.value)}><option value="">全部單元</option>{units.map(u=><option key={u}>{u}</option>)}</select>
   <select aria-label="出題方式" value={mode} onChange={e=>type(e.target.value as Mode)}>{Object.entries(modes).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></div>
   <strong>{bank?'正式辨識 '+pool.length+' 個考點 · 反向 '+reverseRows.length+' 題 · 待核 '+agenda.length+' 項':'讀取已核考點…'}</strong>
   {!!reverseRows.length&&<div><button onClick={()=>type('reverse')}>反向定位 · 看名稱找位置</button> 選針點 {reverseRows.filter(x=>x.choices).length} 題 · 自由定位 {reverseRows.filter(x=>!x.choices).length} 題。與正向共用考點，分開記錄。</div>}
   {!!queue.length&&<details><summary>待核 {agenda.length} 筆 · 合併為 {queue.length} 張圖，優先處理已核答案</summary>
    {queue.map(([group,r])=><article key={group} className="card"><b>{group} · {r.ids.join('、')}</b>
     <p>{[...r.issues].join('、')}</p>
     {r.fast>0&&<a href={'?audit=finish&preview=guarded&group='+encodeURIComponent(group)}>一次核圖 · {r.fast} 筆已核答案　</a>}
     <a href={'?audit=gallery&quick=1&group='+encodeURIComponent(group)}>比對原圖與修正</a></article>)}
   </details>}
   <div>{ready?'自由遮字 '+pics.filter(r=>r.a.ready).length+' 張 · 已指定單元可計分 '+pics.filter(r=>graded.includes(r.s)).length+' 張 · 圖面暫停 '+pics.filter(r=>!r.a.ready).length+' 張':'逐張核對索引中'} · AI 練習 {drafts.length} 題</div>
   <div><button className="primary" disabled={busy||!deck.length} onClick={()=>void start(true)}>開始正式考 · {deck.length} 站</button>
    <button disabled={busy||!deck.length} onClick={()=>void start(false)}>練習與接續</button>
    {!!drafts.length&&<button disabled={busy} onClick={()=>void start(false,undefined,true)}>AI 候選自測 · 不計分</button>}</div>
   {bank&&!deck.length&&<div role="status">{agenda.length?'針點須完成圖版、答案與遮罩核對。':'範圍內缺符合此題型的已核考點。'}{mode==='injury'?'須有已核准並註明教材頁碼的神經損傷與功能缺損答案。':mode==='pair'?'需有共用器官或知識點的正常及病理標記。':mode==='transfer'||mode==='swap'?'請至少選兩站，並核對相應配對。':'不會混入其他單元。'} <a href={'?audit=studio&course='+course+(unit==='軟骨與骨'?'&scope=bone':unit?'#topic='+encodeURIComponent(unit):'')}>開始 AI 輔助練習、遮字自測或單元辨識</a> <a href="?audit=gallery&quick=1">開啟核對中心</a></div>}
   {(all||pair)&&<small>{pair?'正常與病理依已註明條件配對，分別寫出考點與鑑別依據。':'只抽有已核考點的科目。'}本輪涵蓋 {[...new Set(deck.flatMap(st=>st.items.map(a=>courses[a.s.courseId])))].join('、')||'無'}</small>}
   <details><summary>每站 {seconds||'不限'} 秒 · 最多 {limit} 站 · 難度及未見比例</summary>
    <label>每站秒數<select aria-label="每站秒數" value={seconds} onChange={e=>timer(+e.target.value)}>{[0,15,20,30,45,60,90].map(n=><option value={n} key={n}>{n||'不限'}</option>)}</select></label>
    <label>站數<select aria-label="站數" value={limit} onChange={e=>count(+e.target.value)}>{Array.from({length:100},(_,i)=><option key={i}>{i+1}</option>)}</select></label>
    <label>難度<select value={difficulty} onChange={e=>rate(e.target.value)}><option value="">不限</option>{[...new Set(pool.map(x=>x.p.atlas?.difficulty).filter(Boolean))].map(x=><option key={x}>{x}</option>)}</select></label>
    <label>優先未見 {ratio}%<input type="range" value={ratio} step={10} onChange={e=>percent(+e.target.value)}/></label>
    <div className="chooser">{[10,20,30,50].map(n=><button key={n} onClick={()=>count(n)}>{n} 站</button>)}</div>
    <small>正式考單向換站，交卷後計分。限時到自動換站。只有練習可暫停儲存，配對及六科平衡優先於未見比例。</small>
   </details>
   {course==='histology'&&!all&&!pair&&(!unit||unit==='軟骨與骨')&&<a href={unit?'?unit=HISTO-BONE':'?unit=HISTO-ALL'}>單獨遮字自測或另選跨單元分類</a>}
  </section>
  <div role="status">{msg}</div>
  {bank?.runs.map(r=><div className="card" key={r.id}>未完練習 · 第 {r.step+1} / {r.list.length} 站 <button disabled={busy} onClick={()=>void start(false,r)}>恢復已存練習</button></div>)}
  <details className="card"><summary>考點索引與答案版本 · {pool.length} 筆</summary><input placeholder="中英文、別名、器官或鑑別" value={needle} onChange={e=>find(e.target.value)}/>
   {pool.filter(x=>anatomy(x).normalize('NFKC').toLowerCase().includes(needle.normalize('NFKC').toLowerCase())).slice(0,60).map(({p,s},i)=><section className="card" key={i}><b>{levels[level(p)]} · {names(p).join(' / ')}</b><div>{anatomy({p,s,rank:2})}</div><small>{p.sourceRef} · {p.sourcePageNum||'未記頁碼'} · {p.updatedAt} · 已核 · 針點 {p.points.length}</small>
   {s.sourceMaterialId&&s.sourcePageOrSlideNum&&<button onClick={()=>go(s.sourceMaterialId!,s.sourcePageOrSlideNum!)}>回原頁</button>}</section>)}
  </details><VisionHealth/>
  <button disabled={busy} onClick={()=>load(n=>n+1)}>重讀圖庫與進度</button>
 </main>
}
