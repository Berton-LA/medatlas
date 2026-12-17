import {useEffect,useState,useRef} from 'react'
import {owner} from '../engines/occlusion'
import {canonicalUnit} from '../engines/ospeScope'
import {names} from '../engines/atlasTargets'
import {importPlates} from '../engines/plates'
import {renderCard,tier,trace,withdraw,buildCards,ensureFresh,importViews,journal,parseLayout,record,statusLog,studyDeck,type Card,type Log,type Trial} from '../engines/studio'
import {missingSignOff} from '../engines/finishPins'
import {Lens} from './AtlasLens'
import {PhotoStudy} from './PhotoStudy'
import {SmearReview} from './SmearReview'
import {VisionHealth} from './VisionHealth'
import {courses,courseIds,download,getScope} from './fieldRows'
import {TrialRun,View,pinLink,type Round} from './TrialRun'
import {ospeCourses} from '../engines/ospeCourses'
import {indexFields,type Indexed} from './fieldIndex'
import {distinctUnits,unitChoices} from '../engines/unitExam'
import {AnalysisDesk} from './AnalysisDesk'
import './atlasDesk.css'
import './field.css'
import './studio.css'

const modes={single:'正向辨識',swap:'同圖換構造',reverse:'反向定位',mixed:'雙向交替',transfer:'同名構造換圖',new:'未練過的圖片',weak:'考前弱點',wrong:'練習錯題'}
const notice=(e:unknown)=>e instanceof Error?e.message:'請重試'
const params=new URLSearchParams(location.search)
export function Studio(){
 const [account]=useState(owner),[version,refresh]=useState(0)
 const [course,setCourse]=useState(courseIds.find(c=>c===params.get('course'))||'histology')
 const [unit,focus]=useState(new URLSearchParams(location.hash.slice(1)).get('topic')||(params.get('scope')==='bone'?'軟骨與骨':''))
 const [mode,type]=useState(Object.hasOwn(modes,params.get('drill')||'')?params.get('drill')!:'single')
 const [count,take]=useState(10),[time,seconds]=useState(30)
 const [cards,set]=useState<Card[]>(),[logs,update]=useState<Log[]>([]),[msg,say]=useState(''),[rows,collect]=useState<Indexed[]>([])
 const [round,open]=useState<Round>(),[busy,lock]=useState(false),[view,tab]=useState(params.get('desk')||'practice')
 const [index,go]=useState(0),[filter,choose]=useState('全部'),[total,all]=useState(0)
 const cache=useRef(new Map<Card,Promise<Card['s']>>())
 const scanning=!round&&['practice','unit','free'].includes(view)
 const again=()=>{refresh(x=>x+1);go(0)}
 useEffect(()=>{
  const c=new AbortController()
  cache.current.clear()
  void (async()=>{
   const l=await journal(account)
   const list=await buildCards(account,l,c.signal)
   if(c.signal.aborted)return
   update(l);set(list)
   const state=list.map(x=>[x.p.id,x.formal?'正式':x.issue||'練習'])
   if(!l.some(e=>e.kind==='分級')||l.filter(e=>e.kind==='分級').at(-1)?.data!==JSON.stringify(state))await record('分級',state,account)
  })().catch(e=>{if(!c.signal.aborted)say(notice(e))})
  return()=>c.abort()
 },[account,version])
 useEffect(()=>{
  if(!scanning)return
  const c=new AbortController()
  void (async()=>{
   const data=await getScope()
   if(c.signal.aborted)return
   all(data.specs.length)
   await indexFields(data.specs,data,c.signal,r=>{if(!c.signal.aborted)collect(r)})
  })().catch(e=>{if(!c.signal.aborted)say(notice(e))})
  return()=>c.abort()
 },[account,version,scanning])
 const inScope=(s:Card['s'])=>s.courseId===course&&(!unit||canonicalUnit(s.unitName)===unit)
 const units=[...new Set([...rows.map(r=>r.s),...(cards||[]).map(x=>x.s)].filter(s=>s.courseId===course).map(s=>canonicalUnit(s.unitName)).filter(Boolean).concat(unit?[unit]:[]))]
 const selected=(cards||[]).filter(c=>inScope(c.s))
 const [skips,skip]=useState<string[][]>([])
 const [warm,prepared]=useState('')
 useEffect(()=>{
  if(!cards||round||view!=='practice'||busy)return
  let live=true
  const queue=cards.filter(c=>c.s.courseId===course&&(!unit||canonicalUnit(c.s.unitName)===unit)&&!c.issue&&!c.formal)
  prepared('')
  const timer=setTimeout(async()=>{
   let done=0,failed=0
   for(const c of queue){
    if(!live||account!==owner())break
    try{await renderCard(c);done++}catch{failed++}
    if(live)prepared('已準備遮字底圖 '+done+' / '+queue.length+' 筆'+(failed?' · 待重試 '+failed:''))
    await new Promise(r=>setTimeout(r,75))
   }
  },1100)
  return()=>{live=false;clearTimeout(timer)}
 },[cards,course,unit,round,busy,view,account])
 const pics=rows.filter(r=>inScope(r.s)),free=pics.filter(r=>r.a.ready).length
 const unitPool=distinctUnits(pics.filter(r=>r.a.grade).map(r=>r.s))
 const unitN=unitChoices(unitPool).length>=2?unitPool.length:0
 const {hidden,views}=statusLog(logs)
 const attempts=logs.filter(l=>l.kind==='練習').flatMap(l=>(JSON.parse(l.data).list as Trial[]).map(t=>({...t,date:l.date})))
  .filter(t=>selected.some(c=>t.id===c.p.id&&t.updated===c.p.updatedAt&&t.sha===c.s.sha256))
 const wrong=new Set<string>(),due=new Set<string>()
 for(const a of attempts){
  if(a.ok)wrong.delete(a.id);else wrong.add(a.id)
  if(Date.now()-a.date>86400000*(a.ok?3:1))due.add(a.id);else due.delete(a.id)
 }
 const formal=selected.filter(c=>c.formal).length,held=selected.filter(c=>c.issue).length
 const seen=new Set(logs.filter(l=>l.kind==='練習').flatMap(l=>(JSON.parse(l.data).list as Trial[]).map(t=>t.sha)))
 const seenGroups=new Set(cards?.filter(c=>seen.has(c.s.sha256)).map(c=>c.s.originImageGroupId||c.s.sha256))
 const build=(m:string,n:number,band='')=>studyDeck(selected.filter(c=>(!band||tier(c)===band)&&(m!=='new'||!seenGroups.has(c.s.originImageGroupId||c.s.sha256))),m,n,m==='weak'?new Set([...wrong,...due]):wrong)
 const available=(m:string)=>build(m,selected.length).length
 const filtered=selected.filter(c=>filter==='全部'||(filter==='待核'?c.issue:filter==='練習'?!c.issue&&!c.formal:c.formal))
  .sort((a,b)=>Number(!!a.issue)-Number(!!b.issue)||Number(a.p.verificationStatus!=='verified')-Number(b.p.verificationStatus!=='verified')||a.no.localeCompare(b.no))
 const current=filtered[index]
 const awaiting=selected.filter(c=>missingSignOff(c.s,c.p))
 const groups=Array.from(new Set(awaiting.map(c=>c.group))).sort((a,b)=>awaiting.filter(c=>c.group===b).length-awaiting.filter(c=>c.group===a).length)
 async function launch(check=false,n=count,m=mode,band=''){
  lock(true);say('')
  try{
   const deck=build(m,n,band)
   if(!deck.length)throw Error('此模式無可用題目，請查看逐題原因')
   await ensureFresh(deck,account)
   open({deck,account,seconds:check?1:time,mode:m,check})
   window.scrollTo(0,0)
  }catch(e){say(notice(e))}finally{lock(false)}
 }
 async function revoke(c:Card){
  if(!confirm('撤銷 '+c.no+' '+names(c.p).join(' / ')+' 的正式核對？將退出題池。保留原標記、作答和歷史成績。'))return
  lock(true)
  try{
   await withdraw(c,account)
   await record('核對',{id:c.p.id,action:'撤銷正式',prior:c.p.updatedAt},account).catch(()=>{})
   say('已撤銷正式核對，保留歷史成績。');choose('全部');again()
  }catch(e){say(notice(e))}finally{lock(false)}
 }
 async function load(file:File){
  if(busy)return
  lock(true);skip([]);say('核對中，僅在此裝置比對資料…')
  try{
   if(file.size>64000000)throw Error('檔案太大')
   const data=await file.text()
   if(JSON.parse(data)?.schema==='local-plates/1'){
    say(await importPlates(data,account,say,skip));again();return
   }
   const a=parseLayout(data)
   await importViews(a,account)
   say('已比對 '+a.plans.length+' 筆圖版與針尖。相同草稿不重複加入，未變更正式題庫。');again()
  }catch(e){say(notice(e))}finally{lock(false)}
 }
 async function flag(c:Card){
  await record(hidden.has(c.p.id)?'復原':'拒絕',{id:c.p.id},account)
  again()
 }
 function exportLog(){
  download([['ID','編號','原圖','頁','SHA','答案來源','課程','單元','正式','練習','反向','原因','正式阻擋','建議區域','線索','等級','影像雜湊','圖版','針點版本','練習方案','教材','標記頁','答案別名','座標','核答狀態','遮罩','組卷','修復方式'],...(cards||[]).map(c=>[c.p.id,c.no,c.s.id,c.s.sourcePageOrSlideNum||'',c.s.sha256,c.evidence,c.s.courseId,c.s.unitName,+c.formal,+(!c.formal&&!c.issue),+!!c.zones.length,c.issue,c.block,JSON.stringify(c.zones),c.view?.note||'',...trace(c)])],'stations-'+Date.now())
 }
 async function downloadQA(){
  try{
  const qa=(await journal(account)).filter(l=>l.kind==='驗收')
  if(owner()!==account)throw Error('帳號已切換')
  download([['回合','模式','站','ID','題型','判定','秒','載入ms','相符通過','不符通過','空白通過','交卷時間UTC'],...qa.flatMap((l,i)=>{
   const r=JSON.parse(l.data)
   return (r.list as Trial[]).map((t,j)=>[i+1,r.mode,j+1,t.id,t.reverse?'反向':'正向',t.reason,t.seconds,r.loads[j],...t.checks?[+t.checks.positive,+t.checks.negative,+t.checks.blank]:['','',''],new Date(l.date).toISOString()])
  })],'QA-'+Date.now())
  }catch(e){say(notice(e))}
 }
 function change(step:number){go(Math.max(0,Math.min(filtered.length-1,index+step)))}
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{
   if(view!=='review'||round||e.altKey||e.ctrlKey||e.metaKey||/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName))return
   if(e.key==='ArrowRight'||e.key==='j')change(1)
   if(e.key==='ArrowLeft'||e.key==='k')change(-1)
  }
  window.addEventListener('keydown',key)
  return()=>window.removeEventListener('keydown',key)
 })
 if(owner()!==account)return <p>帳號已切換，請重新開啟</p>
 if(round)return <TrialRun run={round} close={()=>{open(undefined);again()}}/>
 const chooseTab=(v:string)=>{tab(v);go(0)}
 const scope='&course='+course+(unit==='軟骨與骨'?'&scope=bone':unit?'#topic='+encodeURIComponent(unit):'')
 return <main className="field atl study">
 <header><div><small>MEDATLAS　/　OSPE</small><h1>實驗跑台</h1></div>
 <nav><a href="?">首頁</a><a href="?audit=vault">含原圖備份</a><a href="?audit=library">圖庫清冊</a><a href="?unit=OSPE">正式模擬考</a></nav></header>
 <div className="study-tools">
 <label>實驗課<select value={course} onChange={e=>{setCourse(courseIds.find(c=>c===e.target.value)!);focus('');go(0)}}>
 {courseIds.map(id=><option key={id} value={id}>{courses[id]}</option>)}</select></label>
 <label>教材單元<select value={unit} onChange={e=>{focus(e.target.value);go(0)}}><option value="">所有單元</option>{units.map(u=><option key={u}>{u}</option>)}</select></label>
 <span>{ospeCourses[course].task}</span>
 </div>
 <nav>{Object.entries({practice:'練習',review:'待核與轉題',weak:'錯題與複習',scan:'分析進度',health:'模型健康度'}).map(([k,v])=><button key={k} aria-pressed={view===k} onClick={()=>chooseTab(k)}>{v}</button>)}</nav>
 <p role="status">{msg||(!cards?'正在核對圖版與來源…':'')}</p>
 <small>{cards&&scanning&&(!total&&!rows.length?'本機尚無圖版或正在盤點':'已讀取 '+rows.length+' / '+total+' 張 · 本機資料')}</small>
 <section className="study-stats">{[['正式構造',formal],['輔助練習',available('single')],['可反向',available('reverse')],['需複核',held]].map(([k,n])=><div key={k}><span>{k}</span><strong>{cards?n:'…'}</strong></div>)}</section>
 {view==='practice'&&<section className="card stack-sm">
 {awaiting.length>0&&<div className="study-drop">
 <strong>已核答案 {awaiting.length} 筆，還需本人核對圖面</strong>
 <p>先比對原圖、出題底圖與針尖。遮罩衝突可試算分框，儲存後才依實際重驗結果計入正式題。</p>
 <div className="study-tools">{groups.map(g=><a key={g} href={'?audit=finish&group='+encodeURIComponent(g)}>{g} · {awaiting.filter(c=>c.group===g).map(c=>c.no).join('、')}</a>)}</div>
 </div>}
 <h2>AI 輔助練習</h2><small>{warm}　同圖同名或座標重複者，組卷只取一次。可直接開始，毋須等待模型。</small>
 <aside className="study-tools"><strong>A 正式 {formal}</strong>
 {(['B','C'] as const).map(t=>{const n=build(mode,selected.length,t).length
 return <button key={t} disabled={busy||!n||['swap','transfer'].includes(mode)&&count<2} onClick={()=>void launch(false,count,mode,t)}>{t==='B'?'B 教材定位練習':'C 候選自測'} · {n}</button>})}
 <span>D 待核 {held}</span><p>僅 A 計入正式成績。B 有同版教材頁、局部區域及圖像線索，答案仍待本人核准。C 顯示多項證據支持的候選，供自行訂正。</p></aside>
 <details><summary>教材原頁定位包 · 匯入多構造候選</summary>
 <p>只在本機核對同版課程、頁碼、雜湊、箭頭和移除文字圖層的照片。僅使用已檢查無內嵌標字的私人定位包。新增為待核，重複匯入不覆蓋訂正。同圖配對不計 AI 準確率。</p>
 <label>選擇定位包 <input id="plate-file" disabled={busy} type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);e.target.value=''}}/></label>
 {!!skips.length&&<button onClick={()=>download([['包內序號','略過原因'],...skips],'plate-check-'+Date.now())}>下載略過原因 · {skips.length} 筆</button>}</details>
 {selected.length>0&&!available('single')&&!formal&&<div className="study-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)void load(f)}}>
 <b>有 {selected.length} 筆標記待檢查</b>
 <p>若已有私人定位草稿，可拖入 JSON 或選取檔案。符合圖版與安全檢查的題目將開放練習。只需在此帳號匯入一次。</p>
 <button disabled={busy} onClick={()=>document.getElementById('study-file')?.click()}>選取私人草稿</button> <button onClick={()=>chooseTab('review')}>檢查阻擋原因</button>
 </div>}
 <p>未經人工核准。以教材或本機模型候選比對，獨立記錄，不影響正式成績及錯題。</p>
 <div className="study-tools">
 <label>模式<select value={mode} onChange={e=>type(e.target.value)}>{Object.entries(modes).map(([m,v])=><option key={m} value={m}>{v} · {available(m)}</option>)}</select></label>
 <label>站數<select value={count} onChange={e=>take(+e.target.value)}>{Array.from({length:100},(_,i)=>i+1).map(x=><option key={x}>{x}</option>)}</select></label>
 <label>每站秒數<select value={time} onChange={e=>seconds(+e.target.value)}>{[0,5,10,15,20,30,45,60,90,120].map(x=><option value={x} key={x}>{x||'不限'}</option>)}</select></label>
 </div>
 <button className="study-cta" disabled={!available(mode)||busy||['swap','transfer'].includes(mode)&&count<2} onClick={()=>void launch()}>開始 AI 輔助練習 · 最多 {build(mode,count).length} 站</button>
 {cards&&!available(mode)&&<p>{!selected.length?'此範圍尚無定位候選，請先匯入或分析圖片。':mode==='wrong'?'未有本機練習錯題。':mode==='reverse'?'須有安全且不碰遮罩的定位範圍。':mode==='transfer'?'需同科、英文名稱相同且視野不同的兩張圖片。':mode==='new'?'此範圍暫無未練習的圖組。':mode==='swap'?'同圖須有兩個不同位置與名稱。':selected.find(c=>c.issue)?.issue||'請切換至正式模擬考。'}</p>}
 <div className="study-tools">
 <a href={'?unit=OSPE'+scope}>正式模擬考 · {formal}</a>
 <a href="?audit=finish">核對後加入正式題庫</a>
 <button onClick={()=>chooseTab('review')}>逐筆檢查 · {selected.length}</button>
 </div>
 <p>正式轉題須由本人確認答案、定位、舊箭頭與遮字。未核實的單點不推算反向範圍。</p>
 <div className="study-tools">
 <button disabled={busy||!free} onClick={()=>chooseTab('free')}>開始遮字自測 · {free}</button>
 <button disabled={busy||!unitN} onClick={()=>chooseTab('unit')}>開始單元辨識 · {unitN}</button>
 </div>
 </section>}
 {view==='review'&&<section className="card stack-sm">
 <div className="study-tools">
 <select aria-label="分級" value={filter} onChange={e=>{choose(e.target.value);go(0)}}>{['全部','待核','練習','正式'].map(x=><option key={x}>{x}</option>)}</select>
 <button disabled={!index} onClick={()=>change(-1)}>← 上一筆</button>
 <select aria-label="標記" value={index} onChange={e=>go(+e.target.value)}>{filtered.map((c,i)=><option value={i} key={c.p.id}>{c.no}　{c.p.nameZh||c.p.nameEn}</option>)}</select>
 <button disabled={index>=filtered.length-1} onClick={()=>change(1)}>跳過 →</button>
 <button onClick={again}>重新分析</button>
 </div>
 {current?<div key={current.p.id}>
 <h2>{current.no}　{names(current.p).join(' / ')}</h2>
 <p>{tier(current)} · {trace(current).at(-1)}</p><p>{current.evidence} · {current.p.sourceRef}　p.{current.p.sourcePageNum} · {current.issue||'練習遮字通過'} · {current.zones.length} 個定位區域</p>
 <p>{current.p.identificationClues} {current.view?.note} {current.p.atlas?.note}</p>
 <strong>{current.formal?'已入正式題庫':current.block||'請重新檢查圖版'}</strong>
 <div className="study-tools">
 {current.formal?<button disabled={busy} onClick={()=>void revoke(current)}>撤銷此筆正式核對</button>:current.p.verificationStatus!=='revoked'&&<a href={pinLink(current)}>修改答案、定位與遮罩 · 核對轉題</a>}
 {!current.formal&&current.p.verificationStatus!=='revoked'&&<button onClick={()=>void flag(current)}>{hidden.has(current.p.id)?'撤銷隔離':'拒絕練習候選'}</button>}
 </div>
 {!current.issue&&!current.formal?<View c={current} initial cache={cache.current}/>:<Lens s={current.s} raw targets={[current.p]} forceMany/>}
 </div>:<p>目前範圍沒有這一類的標記。</p>}
 <small>← / → 或 K / J 切換。核對頁可補畫、拖曳或修改建議。隔離可撤銷，不變更既有核准。</small>
 </section>}
 {view==='weak'&&<section className="card">
 <h2>練習弱點 · 獨立紀錄</h2>
 <p>{attempts.length} 次練習 · {wrong.size} 個未修正 · {due.size} 個到期。未命中隔日再練，命中三日後再練。</p>
 <div className="study-tools">
 <button disabled={!wrong.size||busy} onClick={()=>void launch(false,10,'wrong')}>練習錯題重測</button>
 <button disabled={!due.size||busy} onClick={()=>void launch(false,10,'weak')}>優先複習到期構造</button>
 <a href={'?unit=OSPE&drill=weak'+scope}>正式弱點</a><a href={'?unit=OSPE&drill=transfer'+scope}>同構造換圖</a><a href={'?unit=OSPE&drill=contrast'+scope}>相似組織鑑別</a>
 </div>
 <p>未練習單元　{units.filter(u=>!attempts.some(t=>canonicalUnit(t.unit)===u)).join('、')||'無'}</p>
 {Array.from(new Set(attempts.map(t=>t.label))).map(label=>{
 const group=attempts.filter(t=>t.label===label)
 return <p key={label}>{label} · 未命中 {group.filter(t=>!t.ok).length} / {group.length} · 平均 {(group.reduce((s,t)=>s+t.seconds,0)/group.length).toFixed(1)} 秒 · 曾填 {group.filter(t=>!t.ok&&t.value).map(t=>t.value).slice(-3).join('、')||'—'}</p>
 })}
 </section>}
 {(view==='unit'||view==='free')&&<PhotoStudy key={view+course+unit} items={pics} unit={view==='unit'} back={()=>tab('practice')}/>}
 {view==='health'&&<><VisionHealth/>{course==='histology'&&<SmearReview/>}</>}
 {view==='scan'&&<AnalysisDesk key={course} course={course} refresh={again}/>}
 <section className="card">
 <h3>私人練習資料</h3>
 <label>匯入定位與遮字草稿 <input id="study-file" type="file" disabled={busy} accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);e.target.value=''}}/></label>
 <p>已載入 {views.size} 個方案 · 僅限本人來源，原圖與正式資料不變。</p>
 <div className="study-tools"><button onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({schema:'ospe-local-views/1',plans:[...views.values()]})],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='MedAtlas-private-views.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000)}} disabled={!views.size}>匯出本機遮字草稿</button>
 <button onClick={exportLog}>下載逐題資格</button><a href="?audit=packet">匯入教材定位</a><a href="?audit=gallery&quick=1">批次核對</a></div>
 <details><summary>本機流程驗收與轉換紀錄</summary>
 <p>使用現有合格圖片，每站設定 1 秒，以空白作答測試交卷。請保持此頁在前景，背景分頁可能延後換站。另測試相符、不符與空白判分。只記錄驗收，不計入學習。</p>
 <div className="study-tools">
 {(['swap','mixed'] as const).map((m,i)=><button disabled={busy||!available(m)} key={m} onClick={()=>void launch(true,(i+1)*10,m)}>驗收 {modes[m]} · 最多 {(i+1)*10} 站</button>)}
 {(['single','reverse'] as const).map(m=><button disabled={busy||!available(m)} key={m} onClick={()=>void launch(true,selected.length,m)}>驗收全數{modes[m]} · {available(m)} 站</button>)}
 <button onClick={downloadQA}>匯出流程 CSV</button></div>
 {logs.slice().reverse().slice(0,30).map(l=><div key={l.id}>{new Date(l.date).toLocaleString()}　{l.kind} {['練習','驗收'].includes(l.kind)?JSON.parse(l.data).list.length+' 站':''}</div>)}
 </details>
 </section>
 </main>
}
