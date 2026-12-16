import {useCallback,useEffect,useRef,useState} from 'react'
import {loadManualReviews,RealAnatomy3DAtlas} from './RealAnatomy3DAtlas'
import {chapters,plan,matchVideo,label,verified,type Mode,type Region,type Station} from '../engines/stage13'
import {GRANTS_OFFICIAL_PORTAL_URL,loadOrSeedGrantsVideos} from '../engines/grantsVideoEngine'
import type {GrantsDissectionVideoRecord as Video} from '../types/anatomyVideoModels'
import './stage13.css'

type Result={q:Station;choice:string;skip:boolean}
const regions=['upper_limb','lower_limb','thorax','abdomen','head_neck','neuroanatomy','pelvis_perineum','back_spine']
const modes: [Mode,string,string][]=[
 ['explore','八區自由練習','含待核對模型，僅供自測'],
 ['verified','已核對跑台','只收錄可出題構造，記錄成績'],
 ['nerve','神經損傷模擬','從動作與感覺定位周邊神經']
]
function VideoReview({q}:{q:Station}){
 const [matches,set]=useState<Video[]>([])
 useEffect(()=>{
  let live=true
  void loadOrSeedGrantsVideos().then(rows=>{if(live)set(rows.filter(v=>matchVideo(v,q)))}).catch(()=>{})
  return ()=>{live=false}
 },[q])
 return <div className="stack-xs small">
  <strong>Grant’s 影片複習 · {chapters[q.region]||'依構造搜尋'}</strong>
  {matches.map(v=><div key={v.videoId}>
   <a href={v.officialUrl} target="_blank" rel="noreferrer">{v.titleZh||v.officialTitle}</a>
   {v.timestamps.filter(t=>t.verifiedByUser&&t.linkedStructureIds.some(id=>[q.target.structure_id,q.target.group_id].includes(id))).map(t=>
    <div key={t.id}>定位至 {t.timeLabel} · {t.labelZh}</div>)}
  </div>)}
  {!matches.length&&<span>尚無已核對的單片連結。可在「實驗與跑台 → 大體解剖影片」配對。</span>}
  <a href={GRANTS_OFFICIAL_PORTAL_URL} target="_blank" rel="noreferrer">開啟校方授權入口，搜尋 {q.target.name_en.replace(/^(left|right) /i,'')}</a>
 </div>
}
function record(id:string,ok:boolean){
 const key='medatlas_3d_spotter_stats_v1'
 try{
  const all=JSON.parse(localStorage.getItem(key)||'{}')
  const prev=all[id]||{attempts:0,wrong:0}
  all[id]={attempts:prev.attempts+1,wrong:prev.wrong+Number(!ok),nextDueIso:new Date(Date.now()+(ok?3:1)*86400000).toISOString()}
  localStorage.setItem(key,JSON.stringify(all))
  return true
 }catch{return false}
}

function Question({q,mode,seconds,next}:{q:Station;mode:Mode;seconds:number;next:(r:Result)=>void}){
 const [ready,mark]=useState(!!q.lesion)
 const [failed,fail]=useState(false)
 const [test,reveal]=useState(false)
 const [left,tick]=useState(seconds)
 const [result,show]=useState<Result>()
 const [storageError,warn]=useState(false)
 const lock=useRef(false)
 const end=useRef(0)
 const loaded=useCallback(()=>mark(true),[])
 const unavailable=useCallback(()=>fail(true),[])
 const submit=useCallback((choice:string,skip=false)=>{
  if(lock.current||(!skip&&(!ready||failed)))return
  lock.current=true
  if(!skip&&end.current&&Date.now()>=end.current)choice='時間到'
  if(!skip&&mode==='verified'){
   const stillEligible=verified({region_id:q.region,name_zh:q.area,structures:[q.target]},q.target,loadManualReviews())
   if(!stillEligible){skip=true;choice='核對狀態變更'}
   else if(!record(q.target.structure_id,choice===q.answer))warn(true)
  }
  show({q,choice,skip})
 },[q,mode,ready,failed])
 useEffect(()=>{
  if(!ready||failed||result||!seconds)return
  end.current=Date.now()+seconds*1000
  const timer=setInterval(()=>{
   const value=Math.max(0,Math.ceil((end.current-Date.now())/1000))
   tick(value)
   if(!value)submit('時間到')
  },200)
  return ()=>clearInterval(timer)
 },[ready,failed,result,seconds,submit])
 useEffect(()=>{
  if(ready||failed||result)return
  const timer=setTimeout(()=>fail(true),45000)
  return ()=>clearTimeout(timer)
 },[ready,failed,result])
 return <div className="s13grid">
  <div className="stack-sm">
   {q.lesion&&<div className="card stack-sm">
    <strong>周邊神經定位 · 教學情境</strong>
    <p>{q.lesion.story}</p>
    <button className="btn" aria-expanded={test||!!result} disabled={!!result} onClick={()=>reveal(!test)}>檢查肌力與反射</button>
    {(test||result)&&<div>{q.lesion.test}</div>}
   </div>}
   {(!q.lesion||result)&&<RealAnatomy3DAtlas station={{target:q.target.structure_id,region:q.region,onReady:loaded,onUnavailable:unavailable}}/>}
   {q.lesion&&result&&<small>示範受影響的肌肉 · {label(q.target)}。模型僅供定位參考。</small>}
  </div>
  <div className="card stack-sm">
   <div className="row-between"><strong>{q.lesion?'哪條神經最可能受損？':'藍色構造的名稱是什麼？'}</strong>
    {!result&&!!seconds&&<span className="badge">{ready&&!failed?left+' 秒':'暫停'}</span>}
   </div>
   {!q.lesion&&<small>{q.area} · 前面觀起始，左右以模型本身為準</small>}
   {q.options.map((o,i)=><button key={o} className="btn s13opt" disabled={!ready||!!result||failed}
     data-result={result?(o===q.answer?'yes':o===result.choice?'no':''):''} onClick={()=>submit(o)}>
     {String.fromCharCode(65+i)}　{o}{result&&o===q.answer?' ✓':result?.choice===o?' ×':''}
   </button>)}
   {failed&&!result&&<><p role="alert">無法載入考站，不列入成績。</p><button className="btn" onClick={()=>submit('未載入',true)}>略過此站</button></>}
   {result&&<>
    <div role="status" className="s13note">
     <strong>{result.skip?'本題略過':result.choice===q.answer?'答對了':'正解為 '+q.answer}</strong>
     {result.choice==='時間到'&&<div>時間到，這題尚未作答。</div>}
     {q.lesion?<p>{q.lesion.why} <a href={q.lesion.url} target="_blank" rel="noreferrer">查閱資料</a></p>:
      <p>{q.target.education?.clinical_correlation||q.target.education?.action||q.target.system} · {q.target.fma_ids.join(' / ')}</p>}
     {storageError&&<small>本機儲存失敗，僅顯示本輪成績。</small>}
    </div>
    <button className="btn btn-primary" onClick={()=>next(result)}>下一站／查看總結 →</button>
    <VideoReview q={q}/>
   </>}
  </div>
 </div>
}

export function Stage13(){
 const [all,setAll]=useState<Region[]>([])
 const [chosen,select]=useState<string[]>(regions)
 const [loading,wait]=useState(true)
 const [revision,reload]=useState(0)
 const [mode,choose]=useState<Mode>('explore')
 const [seconds,setSeconds]=useState(30)
 const [limit,setLimit]=useState(10)
 const [deck,deal]=useState<Station[]>([])
 const [done,setDone]=useState<Result[]>([])
 const [note,tell]=useState('')
 const [round,bump]=useState(0)
 const top=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  const ctrl=new AbortController()
  wait(true)
  void Promise.allSettled(regions.map(async id=>{
   const res=await fetch('./anatomy/regions/'+id+'.json',{signal:ctrl.signal})
   if(!res.ok)throw Error()
   const r:Region=await res.json()
   if(r.region_id!==id||!Array.isArray(r.structures))throw Error()
   return r
  })).then(results=>{
   if(ctrl.signal.aborted)return
   setAll(results.flatMap(r=>r.status==='fulfilled'?[r.value]:[]))
   wait(false)
  })
  return ()=>ctrl.abort()
 },[revision])
 const active=deck[done.length]
 const scored=done.filter(a=>!a.skip)
 const wrong=scored.filter(a=>a.choice!==a.q.answer)
 const flags=loadManualReviews()
 const start=(cards:Station[])=>{
  if(!cards.length){tell('目前沒有符合條件的考站。請多選分區，或先在 3D 圖譜核對至少兩種不同構造。');return}
  tell('');setDone([]);deal(cards);bump(v=>v+1)
 }
 useEffect(()=>{if(deck.length)top.current?.scrollIntoView({block:'start'})},[round,deck.length,done.length])
 return <div ref={top} className="stage13 stack-md">
  <div className="row-between" style={{flexWrap:'wrap',gap:8}}>
   <h2 className="section-title">全身跑台與神經損傷</h2>
   {deck.length>0&&<button className="btn btn-sm" onClick={()=>{deal([]);setDone([])}}>返回選站</button>}
  </div>
  {!deck.length?<section className="card stack-md">
   <div className="s13modes">{modes.map(([key,title,desc])=><button key={key} aria-pressed={mode===key} onClick={()=>{choose(key);tell('')}}>
    <strong>{title}</strong><small>{desc}</small>
   </button>)}</div>
   {mode!=='nerve'?<>
    <div className="row-between"><strong>選擇分區</strong><button className="btn btn-sm" onClick={()=>select(all.every(r=>chosen.includes(r.region_id))?[]:regions)}>全選／清除</button></div>
    <div className="s13regions">{all.map(r=>{
     const id=r.region_id
     return <label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={()=>select(v=>v.includes(id)?v.filter(i=>i!==id):[...v,id])}/>
      {r.name_zh}<small> 可出題 {r.structures.filter(s=>verified(r,s,flags)).length} / {r.structures.length}</small></label>
    })}</div>
    <small>跨區共用構造只抽一次。計分模式會略過無法組出不同選項的分區。模型就緒才開始計時。</small>
   </>:<p>上肢與下肢共七種情境。可先做動作檢查，選答後再對照肌肉模型。僅供學習，不列入 3D 跑台成績。</p>}
   {loading?<small>讀取分區清單中…</small>:all.length<regions.length&&<div role="alert">只載入 {all.length} 個分區，缺少的分區將略過。<button className="btn btn-sm" onClick={()=>reload(v=>v+1)}>重新載入</button></div>}
   <div className="row" style={{gap:14,flexWrap:'wrap'}}>
    <label>每站 <select value={seconds} onChange={e=>setSeconds(Number(e.target.value))}>{[0,15,30,45,60,90].map(n=><option key={n} value={n}>{n?n+' 秒':'不限時'}</option>)}</select></label>
    <label>最多 <select value={limit} onChange={e=>setLimit(Number(e.target.value))}>{[5,10,20,30].map(n=><option key={n} value={n}>{n} 站</option>)}</select></label>
    <button className="btn btn-primary" disabled={loading||!all.length} onClick={()=>start(plan(all.filter(r=>mode==='nerve'||chosen.includes(r.region_id)),flags,mode,limit))}>開始跑台 →</button>
   </div>
   {note&&<div role="alert">{note}</div>}
  </section>:active?<>
   <div className="row-between"><strong>第 {done.length+1} / {deck.length} 站</strong><span>{modes.find(m=>m[0]===mode)?.[1]} · {mode==='verified'?'本機計分':'不計入正式成績'}</span></div>
   <progress value={done.length} max={deck.length} style={{width:'100%'}}/>
   <Question key={round+'-'+done.length} mode={mode} seconds={seconds} q={active} next={r=>setDone(prev=>prev.length===done.length?[...prev,r]:prev)}/>
  </>:<section className="card stack-sm">
   <h3>{mode==='verified'?'本輪成績':'自測結果'} · {scored.length?'答對 '+(scored.length-wrong.length)+' / '+scored.length:'無有效作答'} · 略過 {done.length-scored.length}</h3>
   {!!wrong.length&&<button className="btn btn-primary" onClick={()=>start(wrong.map(r=>r.q))}>只重練錯題（{wrong.length}）</button>}
   {done.map(r=><details key={r.q.target.structure_id}><summary>{r.skip?'略過':r.choice===r.q.answer?'✓':'×'}　{r.q.area} · {r.q.answer}</summary>
    <p>你的答案 · {r.choice}</p>{r.q.lesion?.why}<VideoReview q={r.q}/></details>)}
  </section>}
 </div>
}
