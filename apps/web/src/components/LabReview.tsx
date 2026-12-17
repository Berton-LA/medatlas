import {eligiblePoints,checkedMasks,legacyPracticePoints} from '../engines/labReview'
import {VisionHelp} from './VisionHelp'
import {discover,markedView,relocated} from './spotterCheck'
import {getExpectedMaterialAccountKey} from '../engines/driveAction'
import {ospeCourses} from '../engines/ospeCourses'
import {SlideAnalysis} from './SlideAnalysis'
import {PracticeAnswers} from './PracticeAnswers'
import {findArrows,slideFrame,type SlideArrow} from '../engines/slideMarks'
import {cachedKey,sheetApplies} from '../engines/practiceAnswers'
import {drafts,groupNumbers,arrowNumbers,type SessionKey} from '../engines/slidePractice'
import type {LabOspeQuestion} from '../types/labModels'
import {useEffect,useRef,useState} from 'react'
import type { LabSlideSpecimen as Spec, LabExtendedSpotterPoint as Point } from '../types/labModels'
import { db } from '../db/medatlasDb'
import { readHints,inspectVision,localModels,type LocalModel,type Sheet } from './labVision'
import { HISTO_TOPICS } from '../engines/ospeScope'
import { allowedImage,safeForNewTarget,keyFor,mergeCandidates,proposeMasks,reviewPlan,type Pack,type Review,type Candidate } from '../engines/labReview'

const note=(e:unknown)=>e instanceof Error?e.message:String(e)
const toggle=<T,>(a:T[],v:T)=>a.includes(v)?a.filter(x=>x!==v):[...a,v]
type Props={attempts?:import('../types/labModels').LabPracticeAttempt[];inventory?:import('../engines/driveMaterialLibrary').DriveInventoryReport|null;questions?:LabOspeQuestion[];practiceKey?:SessionKey;specimen:Spec;extendedPoints:Point[];queue:Spec[];onRefresh:()=>Promise<void>;onSelect:(id:string)=>void}

export async function confirmReview(r:Review,store=db){
 await store.transaction('rw',[store.labSpecimens,store.labExtendedSpotterPoints,store.labOspeQuestions],async()=>{
  const id=r.snapshot.id
  const s=await store.labSpecimens.get(id)
  if(!s)throw Error('找不到原圖')
  const points=await store.labExtendedSpotterPoints.where('specimenId').equals(id).toArray()
  const questions=await store.labOspeQuestions.where('specimenId').equals(id).toArray()
  const {updated,changed}=reviewPlan(r,s,points,questions,new Date().toISOString())
  if(changed.length)await store.labExtendedSpotterPoints.bulkPut(changed)
  await store.labSpecimens.put(updated)
 })
}

export function LabReview(props:Props){
 const {specimen:s,queue}=props
 const [sheets,load]=useState<Sheet[]>([])
 const [version,bump]=useState(0)
 const [msg,report]=useState('')
 const [model,chooseModel]=useState<LocalModel>(localModels[0])
 const [focusing,setFocusing]=useState(false)
 const [busy,setBusy]=useState(false)
 const [paused,pause]=useState(false)
 const [progress,updateProgress]=useState([0,0])
 const [errors,fail]=useState<string[]>([])
 const [storedAnswer,setStoredAnswer]=useState<SessionKey>()
 const [pack,setPack]=useState<Pack>()
 const [saved,status]=useState('')
 const gate=useRef(false),ctrl=useRef<AbortController|null>(null)
 const key=keyFor(s)
 useEffect(()=>()=>{ctrl.current?.abort()},[])
 useEffect(()=>{
  let live=true
  void drafts.get(key).then(p=>{if(live)setPack(p)}).catch(()=>{if(live)report('無法載入本機草稿，可改用標籤檔')})
  return ()=>{live=false}
 },[key,version])
 useEffect(()=>{
  let live=true
  void cachedKey(s,props.inventory).then(sheet=>{if(live)setStoredAnswer(sheet)}).catch(()=>{})
  return ()=>{live=false}
 },[s,props.inventory,props.practiceKey])
 const effectiveSheet=[storedAnswer,props.practiceKey].find(k=>sheetApplies(k,s,props.inventory))
 const [scope,selectScope]=useState('')
 const misses=new Map<string,number>()
 for(const a of props.attempts||[])if(a.outcome!=='correct')misses.set(a.specimenId,(misses.get(a.specimenId)||0)+1)
 const range=queue.filter(item=>!scope||item.examScopeId===scope||item.examNumberTag===scope).sort((a,b)=>(misses.get(b.id)||0)-(misses.get(a.id)||0))
 const run=async(list:Spec[],resume=true)=>{
  const account=getExpectedMaterialAccountKey()
  if(ctrl.current||focusing||!list.length)return
  const batch=new AbortController()
  ctrl.current=batch
  updateProgress([0,list.length]);gate.current=false;pause(false);setBusy(true);fail([]);status('')
  let ok=0,empty=0,rejected=0,skips=0,reason=''
  const failed:string[]=[]
  try{
   for(const [index,item] of list.entries()){
    updateProgress([index,list.length])
    while(gate.current&&!batch.signal.aborted)await new Promise(resolve=>setTimeout(resolve,250))
    if(batch.signal.aborted)break
    if(!allowedImage(item)){skips++;continue}
    if(account!==getExpectedMaterialAccountKey()){reason='帳號已變更';break}
    const draftKey=keyFor(item)
    if(resume&&(await drafts.get(draftKey))?.model===model){skips++;continue}
    const request=new AbortController()
    const cancel=()=>request.abort()
    batch.signal.addEventListener('abort',cancel)
    const timer=window.setTimeout(cancel,600000)
    const url=URL.createObjectURL(item.imageBlob!)
    try{
     report('本機分析 '+(ok+empty+skips+failed.length+1)+' / '+list.length+' · '+item.sourceMaterialTitle)
     const image=new Image()
     image.src=url
     await image.decode()
     request.signal.throwIfAborted()
     const result=await discover(item,image,model,request.signal,props.extendedPoints)
     request.signal.throwIfAborted()
     if(account!==getExpectedMaterialAccountKey()){reason='帳號已變更';break}
     await drafts.put({...result,model,screened:true,key:draftKey,sha:item.sha256})
     rejected+=result.rejected||0
     if(result.pins.length)ok++
     else empty++
    }catch(e){
     if(batch.signal.aborted)break
     failed.push(item.id)
     reason=request.signal.aborted?'單張逾時':note(e)
     if(reason==='未確認本機看圖能力'||reason.startsWith('尚未安裝')||failed.length>=3&&ok+empty===0)break
    }finally{
     URL.revokeObjectURL(url)
     clearTimeout(timer)
     batch.signal.removeEventListener('abort',cancel)
    }
   }
  }catch(e){reason=note(e)}finally{
   ctrl.current=null;setBusy(false);pause(false);fail(failed);bump(n=>n+1)
   report((batch.signal.aborted||list.length>ok+empty+skips+failed.length?'已停止':'完成')+' · 有待核對針點 '+ok+' 張，無可用針點 '+empty+' 張，排除 '+rejected+' 個候選，略過 '+skips+'，失敗 '+failed.length+'，未處理 '+(list.length-ok-empty-skips-failed.length)+' '+reason)
  }
 }
 const sheet=sheets.find(h=>h.sha===s.sha256)
 const points=props.extendedPoints.filter(p=>p.specimenId===s.id)
 const prior=pack?.key===key&&pack.sha===s.sha256?pack:undefined
 const current=prior?.screened&&prior.model===model?prior:undefined
 const {pins,labels}=mergeCandidates(s,points,sheet,current)
 const pending=points.filter(p=>p.verificationStatus==='pending')
 const retry=range.filter(a=>errors.includes(a.id))
  const verifiedPts = points.filter((p) => p.verificationStatus === 'verified' && p.imageVersionHash === s.sha256);
  const blockers: string[] = [];
  const usable = eligiblePoints(s,points)
  const legacy = legacyPracticePoints(s,points)
  if (!checkedMasks(s)) blockers.push('請確認遮罩有效，無字圖片也需確認')
  if (verifiedPts.length && !usable.length && !legacy.length) blockers.push('請核對圖片版本、針尖位置、倍率與遮罩，確認後重新儲存')
  if (!allowedImage(s)) blockers.push('此圖為參考圖／答案表或缺少版本雜湊，不可進入正式出題');
  if (verifiedPts.length === 0) blockers.push('尚未有已核對的針點（請勾選既有待核或新增候選針點）');
  if(!safeForNewTarget(s)) {
    blockers.push('請核對原圖標字、舊箭頭與遮罩；無法安全遮蓋時請勿通過');
  }
  const examReady = usable.length > 0;

  return <details className="card-subtle stack-sm" open>
  <summary style={{cursor:'pointer',minHeight:44,display:'flex',alignItems:'center',flexWrap:'wrap',gap:8}}>
    <strong>一站式核對 · 自動遮罩與延伸針點</strong>
    <span className={`badge ${examReady ? 'badge-ok' : 'badge-warn'}`}>
      {examReady ? `已核 ${usable.length} 點，待開卷檢查` : '待核對 · 可先試用圖庫練習'}
    </span>
    <span className="small muted">原有待核對 {pending.length} · 新候選 {pins.length} · 已選 {queue.length} 張</span>
  </summary>
  {!!points.length&&<p><a href="?audit=gallery" target="_blank" rel="noreferrer">逐圖核對與轉題</a> · 可檢查正式遮字圖、隔離被遮住的針點，再接續下一張。</p>}
  <div
    className="small"
    style={{
      padding: '0.6rem 0.75rem',
      borderRadius: 8,
      background: examReady ? 'rgba(16,185,129,0.08)' : 'rgba(245,158,11,0.1)',
      border: `1px solid ${examReady ? 'var(--med-ok)' : 'var(--med-warn)'}`,
    }}
  >
    <div>
      <strong>{examReady ? '出題狀態：已通過本人核對' : '正式計分前需核對：'}</strong>
      {examReady ? '請到正式跑台選「已核對針點」，單一構造即可出題。' : blockers.join('；')}
    </div>
          {!!legacy.length && <p>這張有 {legacy.length} 個舊版核對針點。只需比對原圖與遮罩預覽，確認無誤後勾選「本人已核對」並儲存，不必重建針點。</p>}
      {!examReady && !legacy.length && (
      <div className="muted" style={{ marginTop: 4 }}>
        <strong>下一步：</strong>1. 檢視或點圖調整針尖與橘框遮罩 → 2. 勾選欲通過的針點 → 3. 手動勾選「本人已核對」後點儲存（系統絕不代勾）。
      </div>
    )}
  </div>
  <details><summary>本機模型連線與啟動</summary><VisionHelp key={model} model={model}/></details>
  <p className="small muted" style={{ margin: 0 }}>可只載入本機標籤檔。若要找未標示構造，在下方勾選圖片後啟動分析。僅送至本機 11435，結果留在此瀏覽器。重做分析或換圖會重設未儲存的勾選。</p>
  <div className="row" style={{flexWrap:'wrap',gap:8}}>
   <label style={{minHeight:40,display:'inline-flex',alignItems:'center',gap:6}}>載入標籤 JSON <input type="file" accept=".json" disabled={busy} onChange={async e=>{
    const f=e.currentTarget.files?.[0]
    if(!f)return
    try{load(readHints(await f.text()));report('已載入本機標籤')}
    catch(err){load([]);report(note(err))}
   }}/></label>
   <label>本機模型 <select disabled={busy||focusing} value={model} onChange={e=>chooseModel(e.target.value as LocalModel)}>
     {localModels.map(m=><option key={m} value={m}>{m}</option>)}
   </select>（需已安裝）</label>
   <label>考試範圍 <select disabled={busy} value={scope} onChange={e=>selectScope(e.target.value)}><option value="">全部已選</option>
    {[...new Set(queue.flatMap(t=>[t.examScopeId,t.examNumberTag]))].filter(Boolean).map(t=><option key={t}>{t}</option>)}</select></label>
   <small>{ospeCourses[s.courseId].task} · 優先處理範圍內常錯題。每個候選另以遮罩全圖及局部圖複核，可能需數分鐘。保持此分頁開啟。</small>
   {!range.length&&<small role="status">{queue.length?'勾選圖片不在此考試範圍，請調整範圍。':'目前未勾選。可直接重新判讀本張，或在上方全選後批次分析。'}</small>}
   <button className="btn btn-primary" disabled={busy||focusing||!range.length} onClick={()=>void run(range)}>批次尋找可考構造／續跑 · {range.length} 張</button>
   <button className="btn" disabled={busy||focusing} onClick={()=>void run([s],false)}>重新判讀這張圖</button>
   {busy&&<><progress aria-label="尋找構造進度" value={progress[0]} max={progress[1]}/><button className="btn" onClick={()=>{gate.current=!gate.current;pause(gate.current)}}>{paused?'繼續':'本張完成後暫停'}</button>
    <button className="btn" onClick={()=>ctrl.current?.abort()}>取消分析</button></>}
   {!busy&&!!retry.length&&<button className="btn" onClick={()=>void run(retry)}>重試已選失敗項目 ({retry.length})</button>}
  </div>
  {(msg || saved) && (
    <div
      role="status"
      className={`notice-banner small ${saved ? 'notice-ok' : 'notice-info'}`}
      style={{ padding: '0.45rem 0.7rem' }}
    >
      {saved || msg}
    </div>
  )}
  {!!queue.length&&<div style={{maxHeight:110,overflow:'auto',display:'flex',flexWrap:'wrap',gap:6}}>{queue.map(q=><button key={q.id} className="btn btn-sm" onClick={()=>props.onSelect(q.id)}>{errors.includes(q.id)?'失敗 · ':''}{q.sourceMaterialTitle} {q.sourcePageOrSlideNum}</button>)}</div>}
  <div className="small">{s.sourceMaterialTitle} {s.sourcePageOrSlideNum} ｜ {sheet?'已配對標籤':sheets.length?'本圖無相符索引':'未載入標籤 JSON（仍可用本機 AI）'} ｜ {current?'模型草稿 · 待核對 '+current.pins.length+' 點 · 排除 '+(current.rejected||0)+' 點':prior?'舊草稿已保留但未通過新版篩選，請重新分析':'此版本尚無單張草稿，多尺度結果請見複核中心'}</div>
  {current&&!current.maskScanned&&<small>本次模型只回傳針點，未檢查文字遮罩。請對照原圖或載入標籤。</small>}
  {current&&!pins.length&&<small>沒有可新增的候選。可直接前往 OSPE 自由練習，或依原圖箭頭自行核對。</small>}
  {allowedImage(s)?<Check key={JSON.stringify([model,key,s.updatedAt,points.map(p=>[p.id,p.updatedAt]),labels,pins])}
   inventory={props.inventory} model={model} setFocusing={setFocusing} questions={props.questions} sheet={effectiveSheet} s={s} points={points} pins={pins} masks={proposeMasks(s,labels)} busy={busy}
   save={async r=>{status('');await confirmReview(r);status('✓ 已儲存核對結果：'+s.sourceMaterialTitle+' '+(s.sourcePageOrSlideNum||'')+'（請重新盤點，確認正式遮字圖與可計分站數）');await props.onRefresh()}}/>:<p>參考圖、答案表、缺檔或無版本資訊的圖不可核對。</p>}
 </details>
}

function Check({inventory,s,points,pins,masks,busy,save,questions,sheet,model,setFocusing}:{inventory?:Props["inventory"];model:LocalModel;setFocusing:(busy:boolean)=>void;questions?:LabOspeQuestion[];sheet?:SessionKey;s:Spec;points:Point[];pins:Candidate[];masks:Review['masks'];busy:boolean;save:(r:Review)=>Promise<void>}){
 const image=useRef<HTMLImageElement>(null)
 const request=useRef<AbortController|null>(null)
 const [focusIndex,focus]=useState(-1)
 const [focusNote,notify]=useState('')
 useEffect(()=>()=>{request.current?.abort();setFocusing(false)},[setFocusing])
 const [arrows,found]=useState<SlideArrow[]>([])
 const [numbers,setNumbers]=useState<string[]>([])
 const [url,setUrl]=useState('')
 const [loaded,ready]=useState(false)
 const [topic,setTopic]=useState(s.unitName)
 const [picked,pick]=useState<string[]>([])
 const [added,add]=useState<number[]>([])
 const [options,edit]=useState(pins)
 const [moving,move]=useState(-1)
 const [rejected,reject]=useState<number[]>([])
 const [detail,detailAt]=useState(-1)
 const [hidden,hide]=useState<number[]>([])
 const [preview,show]=useState(true)
 const [zoom,scale]=useState(false)
 const [inspected,confirm]=useState(false)
 const [noText,none]=useState(false)
 const [error,report]=useState('')
 const [saving,setSaving]=useState(false)
 useEffect(()=>{
  if(!s.imageBlob)return
  const u=URL.createObjectURL(s.imageBlob);setUrl(u)
  return ()=>URL.revokeObjectURL(u)
 },[s.id,s.sha256,s.imageBlob])
 const allNums=[...new Set(numbers.flatMap(groupNumbers))]
 const selected=masks.filter((_,i)=>!hidden.includes(i))
 const all=[...s.annotations.filter(a=>a.kind==='answer_mask'),...selected]
 const markers=[
  ...arrows.map((a,i)=>({u:a.u,v:a.v,k:'A'+(i+1)})),
  ...points.filter(p=>p.verificationStatus!=='revoked').flatMap((p,i)=>p.points.map(v=>({...v,k:'P'+(i+1)}))),
  ...options.map((h,i)=>({u:h.pin![0],v:h.pin![1],k:'N'+(i+1)}))
 ]
 const reset=()=>{confirm(false);report('')}
 const inspectTip=async(a:SlideArrow,i:number)=>{
  if(!image.current||request.current||busy)return
  const c=new AbortController()
  request.current=c
  const timer=window.setTimeout(()=>c.abort(),180000)
  setFocusing(true);focus(i);notify('');reset()
  try{
   const result=await inspectVision(image.current,c.signal,true,model,a,s.courseId)
   c.signal.throwIfAborted()
   const fresh=result.pins.filter(h=>!options.some(o=>o.name===h.name&&o.pin&&h.pin&&Math.hypot(o.pin[0]-h.pin[0],o.pin[1]-h.pin[1])<.012))
   edit([...options,...fresh.map(h=>({...h,status:'資料不足',clue:'僅局部判讀，需依教材訂正名稱 · '+h.clue}))])
   notify('A'+(i+1)+(fresh.length?' 新增 '+fresh.length+' 個待核對的局部候選，尚未儲存。':' 附近沒有新的可靠候選，請查看原圖。'))
  }catch(e){notify(c.signal.aborted?'局部分析已取消或逾時':note(e))}
  finally{clearTimeout(timer);request.current=null;setFocusing(false);focus(-1)}
 }
 return <>
 {focusIndex>=0&&<button className="btn" onClick={()=>request.current?.abort()}>取消 A{focusIndex+1} 局部分析</button>}
 <fieldset disabled={busy||saving||focusIndex>=0} style={{minWidth:0,border:0,padding:0}} onChangeCapture={reset}>
  <div className="row" style={{flexWrap:'wrap',gap:8}}>
   <button className="btn" onClick={()=>{reset();show(!preview)}}>{preview?'對照原圖':'遮罩預覽'}</button>
   <button className="btn" onClick={()=>scale(!zoom)}>{zoom?'適合視窗':'放大兩倍'}</button>
   <label>新考點單元 <input list="lab9-units" value={topic} onChange={e=>setTopic(e.target.value)}/></label>
   <datalist id="lab9-units">{(s.courseId==='histology'?HISTO_TOPICS:[]).map(t=><option key={t}>{t}</option>)}</datalist>
  </div>
  <p>自動遮罩 {selected.length} / {masks.length} 個，另保留原有 {all.length-selected.length} 個。點橘框可排除或復原。零個遮罩不保證圖上沒有答案，請檢查舊標記，缺漏請在原編輯器補畫。{moving>=0?' 點圖移動 N'+(moving+1):''}</p>
  <div style={{overflow:'auto',maxHeight:'58vh'}}>
   <div style={{position:'relative',width:zoom?'200%':'100%'}}>
    {url&&<img ref={image} src={url} alt="原圖核對" style={{display:'block',width:'100%',height:'auto'}} onLoad={e=>{
     ready(true)
     try{
      const detected=ospeCourses[s.courseId].arrows?findArrows(slideFrame(e.currentTarget)):[]
      found(detected);setNumbers(detected.map(arrowNumbers))
     }catch{found([])}
    }} onError={()=>{ready(false);report('原圖讀取失敗')}}
     onClick={e=>{
      if(moving<0)return
      const b=e.currentTarget.getBoundingClientRect()
      edit(options.map((h,i)=>i!==moving?h:relocated(h,(e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height)))
      add(added.filter(n=>n!==moving));detailAt(moving)
      reset();move(-1)
     }}/>}
    {preview&&[...s.annotations.filter(a=>a.kind==='answer_mask'),...masks].map(a=>{
     const i=masks.indexOf(a)
     return <button type="button" aria-label={i<0?'既有遮罩':'切換候選遮罩 '+(i+1)} key={a.id} disabled={i<0} onClick={()=>{reset();hide(toggle(hidden,i))}}
      style={{position:'absolute',left:a.u*100+'%',top:a.v*100+'%',width:(a.w||0)*100+'%',height:(a.h||0)*100+'%',opacity:1,border:0,padding:0,borderRadius:0,background:hidden.includes(i)?'transparent':'#0f172a',outline:i<0?'none':'2px solid orange'}}/>
    })}
    {markers.map((p,i)=><span key={i} style={{pointerEvents:'none',position:'absolute',left:p.u*100+'%',top:p.v*100+'%',transform:'translate(-50%,-50%)',borderRadius:'100%',border:'2px solid white',width:12,height:12,background:p.k.startsWith('P')?'teal':p.k.startsWith('A')?'#215baf':'crimson'}}><b style={{position:'absolute',left:12,background:'#101828',color:'white'}}>{p.k}</b></span>)}
   </div>
  </div>
  {!!arrows.length&&<section className="card-subtle stack-xs">
   <strong>原圖箭頭 · {arrows.length} 處（藍色，位置和題號待核對）</strong>
   <small>可更正題號，共用一支箭頭時用逗號分隔。只有手動加入、核對並儲存的構造才會進入正式題庫。</small>
   <small role="status">{focusIndex>=0?'正在分析箭尖附近的原始解析度影像…':focusNote}</small>
   {arrows.map((a,i)=>{
    const nums=groupNumbers(numbers[i]||'')
    return <div key={i} className="stack-xs">
     <label>A{i+1} 題號 <input style={{width:'7em'}} placeholder="待辨識" value={numbers[i]||''} onChange={e=>setNumbers(numbers.map((n,j)=>j===i?e.target.value:n))}/></label>
     {!nums.length&&<small>輸入題號後可查找解答。</small>}
     <SlideAnalysis key={model} localModel={model} s={s} point={a} image={image} inventory={inventory}/>
     <button className="btn btn-sm" onClick={()=>{
      reset();edit([...options,{name:'',pin:[a.u,a.v],from:'原圖箭頭'}])
     }}>以 A{i+1} 位置新增待填構造</button>
     <button className="btn btn-sm" onClick={()=>void inspectTip(a,i)}>只送本機 AI 分析 A{i+1} 局部</button>
    </div>
   })}
   {!!allNums.length&&<PracticeAnswers pointers={Object.fromEntries(allNums.map(n=>[n,arrows.filter((_,j)=>groupNumbers(numbers[j]||'').includes(n))]))} s={s} inventory={inventory} manual={false} sheet={sheet} questions={questions||[]} nums={allNums}/>}
  </section>}
  {points.filter(p=>p.verificationStatus!=='revoked').map((p,i)=><label key={p.id} style={{display:'block'}}>
   <input type="checkbox" disabled={p.verificationStatus!=='pending'||p.imageVersionHash!==s.sha256}
    checked={p.verificationStatus==='verified'||picked.includes(p.id)} onChange={()=>pick(toggle(picked,p.id))}/>
   P{i+1} · {p.nameZh} {p.nameEn} ｜ {p.topic||topic} ｜ {p.imageVersionHash!==s.sha256?'版本變更':p.verificationStatus==='verified'?'已核對':'待核對'}
  </label>)}
  {detail>=0&&options[detail]?.pin&&loaded&&image.current&&<div className="row">
   <img alt="候選局部放大" width={220} style={{maxWidth:'100%'}} src={markedView(image.current,{u:options[detail].pin![0],v:options[detail].pin![1]},true,[])}/>
   <small>N{detail+1} · {s.sourceMaterialTitle} · {options[detail].from}</small>
  </div>}
  <button className="btn" onClick={()=>{reset();move(options.length);edit([...options,{name:'',pin:[.5,.5],from:'本人標示'}])}}>新增針點後點圖定位</button>
  {options.map((h,i)=><div key={i} className="row" style={{flexWrap:'wrap',gap:6}}>
   <button className="btn btn-sm" onClick={()=>detailAt(i)}>局部放大</button>
   <button className="btn btn-sm" onClick={()=>{reset();reject(toggle(rejected,i));add(added.filter(n=>n!==i))}}>{rejected.includes(i)?'撤銷拒絕':'拒絕'}</button>
   <label><input type="checkbox" disabled={rejected.includes(i)||h.status==='資料不足'||h.status==='來源衝突'} checked={added.includes(i)} onChange={()=>add(toggle(added,i))}/> N{i+1} · {h.extra?'可能未標示':'位置候選'}</label>
   <input aria-label={'候選名稱 '+(i+1)} placeholder="請填入構造名稱" value={h.name} onChange={e=>edit(options.map((a,n)=>n===i?{...a,name:e.target.value,status:'本人訂正',zh:undefined,clue:undefined,differential:undefined,structureId:undefined}:a))}/>
   <button className="btn btn-sm" onClick={()=>{reset();move(moving===i?-1:i)}}>{moving===i?'取消移動':'移動針點'}</button>
   <input aria-label="中文名稱" placeholder="中文名稱" value={h.zh||''} onChange={e=>edit(options.map((a,n)=>n===i?{...a,zh:e.target.value}:a))}/>
   <input aria-label="構造 ID" placeholder="構造 ID（同構造請用同一 ID）" value={h.structureId??h.name} onChange={e=>edit(options.map((a,n)=>n===i?{...a,structureId:e.target.value}:a))}/>
   <small>{h.status||'待核對'} · {h.from} · {h.clue||'請對照原圖'} {h.differential}</small>
   <input aria-label="可見線索" placeholder="可見線索" value={h.clue||''} onChange={e=>edit(options.map((a,n)=>n===i?{...a,clue:e.target.value}:a))}/>
   <input aria-label="易混構造" placeholder="易混構造與區別" value={h.differential||''} onChange={e=>edit(options.map((a,n)=>n===i?{...a,differential:e.target.value}:a))}/>
  </div>)}
  {!all.length&&!s.hasEmbeddedAnswerText&&<label><input type="checkbox" checked={noText} onChange={e=>none(e.target.checked)}/>原圖確無答案文字</label>}
  <p>遮罩與延伸構造皆為候選。只勾選自己已辨認的構造，儲存會同時核對本張原圖。</p>
  <label><input type="checkbox" disabled={!preview||!loaded||moving>=0} checked={inspected} onChange={e=>confirm(e.target.checked)}/>本人已核對所選答案、單元、針尖與全部遮罩，確認沒有洩題文字、舊箭頭或遮擋目標</label>
  <button className="btn btn-primary" disabled={!inspected||!preview||!loaded||moving>=0||saving} onClick={async()=>{
   setSaving(true)
   try{await save({snapshot:s,points,picked,added:added.map(i=>options[i]),masks:selected,topic,inspected,noText})}
   catch(e){report(note(e))}
   finally{setSaving(false);confirm(false)}
  }}>{!picked.length&&!added.length&&legacyPracticePoints(s,points).length?'儲存既有針點的遮罩與原圖核對':<>儲存核對（新增或通過 {picked.length+added.length} 點）</>}</button>
  <div role="alert">{error}</div>
 </fieldset></>
}
