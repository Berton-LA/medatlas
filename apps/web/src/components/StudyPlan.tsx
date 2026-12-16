import {useEffect,useState} from 'react'
import {dayName,delta,forGroup,groupKey,isExam,labFor,parsePlan,planKey,shift,studyTasks,taipeiDay,type Group,type Lesson,type Plan} from '../engines/studyPlan'
import type {LabCourseId} from '../types/labModels'
import './studyPlan.css'

export type GoStudy = (query:string,lab?:LabCourseId)=>void
type Preferences={groups:Record<string,Group>;done:string[]}
const blank=():Preferences=>({groups:{},done:[]})
function load(){
  try{
    const plan=parsePlan(localStorage.getItem(planKey)||'')
    const saved=JSON.parse(localStorage.getItem(planKey+'.progress')||'null')
    const prefs:Preferences=saved?.groups&&Array.isArray(saved.done)?saved:blank()
    return {plan,prefs}
  }catch{return {plan:undefined,prefs:blank()}}
}
function actionFor(e:Lesson,go?:GoStudy){
  if(!go||e.kind==='info')return null
  const lab=labFor(e)
  const q=e.title.replace(/^(\S+學(?:實驗)?|[A-Z]{3})\s+/,'').replace(/區段考.*$/,'').trim()
  return <button className="btn btn-sm" onClick={()=>go(e.kind==='pbl'?e.block:q||e.title,lab)}>{lab?'切片練習':'搜尋教材'}</button>
}
const labels={lab:'實驗',exam:'考試',class:'課程',other:'其他測驗',info:'行程',pbl:'PBL'}
export function StudyPlan({go,minutes}:{go?:GoStudy;minutes:number}){
  const [{plan,prefs},update]=useState(load)
  const [today,refresh]=useState(taipeiDay)
  const [picked,pick]=useState('')
  const [view,show]=useState<'week'|'exams'|'tasks'>('week')
  const [error,warn]=useState('')
  const [search,filter]=useState('')
  useEffect(()=>{
    const tick=window.setInterval(()=>refresh(taipeiDay()),30000)
    return ()=>clearInterval(tick)
  },[])

  function save(next:Plan,p:Preferences){
    try{
      if(next!==plan)localStorage.setItem(planKey,JSON.stringify(next))
      localStorage.setItem(planKey+'.progress',JSON.stringify(p))
      update({plan:next,prefs:p})
      warn('')
    }catch{warn('本機儲存失敗，請檢查瀏覽器空間與權限。')}
  }
  const importer=<label className="btn btn-sm">{plan?'更新課表':'匯入課表 JSON'}
    <input aria-label="匯入課表 JSON" type="file" accept=".json,application/json" style={{maxWidth:170}} onChange={async ev=>{
      const f=ev.currentTarget.files?.[0]
      ev.currentTarget.value=''
      if(!f)return
      try{
        if(f.size>3000000)throw Error()
        const next=parsePlan(await f.text())
        if(plan&&!window.confirm('用新課表取代這個瀏覽器的課表？名稱相同時會保留複習勾選。'))return
        save(next,next.name===plan?.name?prefs:blank())
        pick('');show('week');filter('')
      }catch{warn('無法讀取，請選擇 MedAtlas 課表 JSON 檔。原有資料未變更。')}
    }}/>
  </label>
  if(!plan)return <section className="card stack-sm">
    <div className="row-between" style={{flexWrap:'wrap'}}><strong>我的課表與複習</strong>{importer}</div>
    <small>在此瀏覽器匯入一次，就能依課表安排預習、複習、實驗跑台與考前練習。</small>
    {error&&<span role="alert">{error}</span>}
  </section>
  const list=forGroup(plan.entries,prefs.groups)
  const upcoming=list.find(e=>e.date>=today)
  const first=list[0]?.date||today
  const day=picked||(today<first?first:today)
  const monday=shift(day,-((new Date(day+'T00:00:00Z').getUTCDay()+6)%7))
  const next=list.find(e=>isExam(e)&&e.date>=today)
  const tasks=studyTasks(list,day)
  const done=new Set(prefs.done)
  const limit=Math.max(1,Math.floor(minutes/5))
  const groups=[...new Set(plan.entries.filter(e=>e.group).map(groupKey))]
  const match=(e:Lesson)=>(e.block+' '+e.title+' '+e.date).toLowerCase().includes(search.trim().toLowerCase())
  const rows=list.filter(e=>view==='exams'?isExam(e)&&match(e):search.trim()?match(e):e.date>=monday&&e.date<shift(monday,7))
  const jump=(d:string)=>{pick(d);filter('');show('week')}
  return <section className="card stack-sm agenda" aria-label="我的課表與複習">
    <div className="row-between"><div><small>我的課表 · 台北時間</small><h2 className="section-title">{plan.name}</h2></div>
    <details><summary>管理課表</summary>{importer}
      <button className="btn btn-sm" onClick={()=>{
        if(!window.confirm('移除此瀏覽器的課表和任務勾選？不影響教材或作答紀錄。'))return
        localStorage.removeItem(planKey);localStorage.removeItem(planKey+'.progress');update({plan:undefined,prefs:blank()})
      }}>移除</button></details></div>
    {error&&<span role="alert">{error}</span>}
    <div className="agenda-head">
      <div><small>{today} · {today<first?'開課前預覽':'今天'}</small>
        <div>{upcoming?(upcoming.date===today?'今日有 '+list.filter(e=>e.date===today).length+' 項安排':'下次行程 '+dayName(upcoming.date)):'目前沒有後續行程'}</div></div>
      {next&&<button onClick={()=>jump(next.date)}><small>距下一場測驗 {delta(today,next.date)} 天</small>
        <div>{dayName(next.date)} {next.title} {next.note?'· 待確認':''}</div></button>}
    </div>
    <div className="row">{groups.map(g=><label key={g}>{g} <select value={prefs.groups[g]||''} onChange={ev=>save(plan,{...prefs,groups:{...prefs.groups,[g]:ev.target.value as Group}})}>
      <option value="">兩班</option><option value="A">A 班</option><option value="B">B 班</option>
    </select></label>)}</div>
    <div className="row">
      <button className="btn btn-sm" aria-pressed={view==='week'} onClick={()=>{show('week');filter('')}}>週課表</button>
      <button className="btn btn-sm" aria-pressed={view==='tasks'} onClick={()=>{show('tasks');filter('')}}>讀書任務 · {tasks.filter(t=>!done.has(t.id)).length}</button>
      <button className="btn btn-sm" aria-pressed={view==='exams'} onClick={()=>{show('exams');filter('')}}>全部測驗</button>
      {view!=='tasks'&&<input aria-label="搜尋全部學期" placeholder="查全部學期、考科或日期" type="search" value={search} onChange={ev=>filter(ev.target.value)}/>}
    </div>
    {view!=='exams'&&!search.trim()&&<div className="row">
      <button className="btn btn-sm" onClick={()=>pick(shift(day,-7))}>上週</button>
      <input aria-label="課表日期" type="date" value={day} min="1900-01-01" max="2099-12-31" onChange={ev=>{if(ev.target.validity.valid)pick(ev.target.value)}}/>
      <button className="btn btn-sm" onClick={()=>pick(shift(day,7))}>下週</button>
      <button className="btn btn-sm" onClick={()=>pick(today)}>今天</button>
      {upcoming&&<button className="btn btn-sm" onClick={()=>pick(upcoming.date)}>最近行程</button>}
      <select aria-label="跳至區段" value="" onChange={ev=>pick(ev.target.value)}>
        <option value="" disabled>跳至區段</option>
        {[...new Set(list.map(e=>e.block))].map(b=><option key={b} value={list.find(e=>e.block===b)!.date}>{b}</option>)}
      </select>
    </div>}
    {view==='tasks'?<>
      <small>建議依每日 {minutes} 分鐘優先做前 {limit} 項，每項約 5 分鐘。課前一天導讀，課後當天及第 1、3、7 天回想。測驗前 14、7、3、1 天加強。勾選只記錄本機進度。</small>
      <div className="agenda-list" key={day}>
        {!tasks.length&&<p>這天沒有課表衍生任務，可接續原本的複習。</p>}
        {tasks.map(t=><div className="agenda-line" key={t.id}>
          <label><input type="checkbox" checked={done.has(t.id)} onChange={()=>{
            if(done.has(t.id))done.delete(t.id);else done.add(t.id)
            save(plan,{...prefs,done:[...done]})
          }}/> <b>{t.action}</b> · {dayName(t.e.date)} {t.e.title}
            {t.e.note&&<small>{t.e.note}</small>}</label>{actionFor(t.e,go)}
        </div>)}
      </div>
    </>:<>
      <div className="agenda-list" key={view+day+search}>
        {!rows.length&&<p>這個範圍沒有行程。</p>}
        {rows.map((e,i)=><div key={i}>
          {rows[i-1]?.date!==e.date&&<div className="agenda-date" ref={el=>{
            if(el?.parentElement&&!search&&view==='week'&&e.date===day&&el.parentElement.scrollTop===0)
              el.parentElement.scrollTop=el.offsetTop
          }}>
            <strong>{dayName(e.date)} {e.date===today?'· 今天':''}</strong>
            <button onClick={()=>{pick(e.date);show('tasks');filter('')}}>看當日任務 →</button></div>}
          <div className="agenda-line" data-exam={isExam(e)}>
            <div><b>{e.start?e.start+'–'+e.end:'全天'}</b> · {labels[e.kind]} · {e.block}
            <div>{e.title}</div><small>{e.source}</small>
            {e.note&&<small className="agenda-note">{e.note}</small>}</div>{actionFor(e,go)}
          </div>
        </div>)}
      </div>
      {view==='exams'&&<small>有衝突的日期分列，請以教務公告為準。模擬考及其他測驗另列。</small>}
    </>}
  </section>
}
