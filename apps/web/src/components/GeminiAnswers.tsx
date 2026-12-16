import {allowCloudInference} from '../engines/aiPolicy'
import {useEffect,useEffectEvent,useRef,useState,type ReactNode,type RefObject} from 'react'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import type {DriveInventoryReport as Inventory} from '../engines/driveMaterialLibrary'
import type {Target} from '../engines/practiceTargets'
import type {PracticeMask} from '../engines/practiceMasks'
import {roundPolicy} from './geminiRound'
import {analyzeSlide,eligible,pairRound,type License,type Round} from './geminiRound'

const message=(e:unknown)=>e instanceof Error?e.message:'無法完成判讀。'
type Setup={single?:boolean;children?:ReactNode;batchBusy?:boolean;pool:Spec[];inventory?:Inventory|null;begin:(round?:Round)=>void;disabled:boolean;title:string}
export function StartPractice({single=false,children,batchBusy,pool,inventory,begin,disabled,title}:Setup){
 const [remember,keep]=useState(false)
 const [auto,enable]=useState(single),[license,choose]=useState<License>('')
 const [approved,confirm]=useState(''),[code,enter]=useState('')
 const [busy,wait]=useState(false),[error,tell]=useState('')
 const job=useRef<AbortController|null>(null)
 useEffect(()=>()=>job.current?.abort(),[])
 const local=auto&&pool.some(s=>!s.driveFileId&&!roundPolicy(s,inventory))
 const selected=auto?pool.filter(s=>eligible(s,inventory,license)):[]
 const count=selected.length
 const snapshot=JSON.stringify(selected.map(s=>[s.id,s.sha256,s.driveFileId,s.driveVersion]))
 const confirmed=!!count&&approved===snapshot
 async function start(){
  if(!auto){begin();return}
  if(job.current)return
  const c=new AbortController()
  job.current=c;wait(true);tell('')
  const timer=window.setTimeout(()=>c.abort(),10000)
  try{
   const round=await pairRound(pool,inventory,license,confirmed,code,c.signal)
   c.signal.throwIfAborted()
   begin({...round,remember})
  }catch(e){tell(c.signal.aborted?'配對逾時，請確認 Windows 服務。':message(e))}
  finally{window.clearTimeout(timer);job.current=null;wait(false)}
 }
 return <>
  {!auto&&children}
  <div className="card-subtle stack-xs" style={{display:'grid',gap:8}}>
   {allowCloudInference&&!single&&<label><input type="checkbox" disabled={busy||batchBusy} checked={auto} onChange={e=>{enable(e.target.checked);confirm('');enter('');tell('')}}/> <strong>每張圖自動用 Gemini 判讀（取代本機模式）</strong></label>}
   {auto&&<>
    {single?<small>僅送本張遮字縮圖與所有針點至 Google。不上傳本機模型的答案。</small>:<small>本輪只配對一次。按「查看對照」時才會把當張遮字縮圖與針點座標送到 Google。多支箭頭一次判讀，無針點時辨識整張組織。跳題不送出。</small>}
    {local&&<label>{single?'本張圖片':'本輪本機圖片（含 PDF、簡報及文件擷取圖）'} <select value={license} disabled={busy} onChange={e=>{choose(e.target.value as License);confirm('')}}>
     <option value="">不送出本機上傳圖片</option><option value="personal_authored">{single?'個人自製':'全部為個人自製'}</option>
     <option value="open_licensed">{single?'公開授權':'全部為公開授權'}</option>
    </select></label>}
    <strong>符合外送條件 {count} / {pool.length} 張</strong>
    <small>未授權、受限、遮罩異常或無法讀取的圖不會送出。免費服務可能用於產品改善及人工審閱，付費專案可能計費。每日上限在 Windows 啟動時設定，預設 10 次。</small>
    <div><a href="./MedAtlas-Gemini-Windows.zip" download>下載 Windows 啟動程式</a> · <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">取得 Gemini API 金鑰</a></div>
    <small>請先在「AI 家教」啟用雲端備援。同一台 Windows 需有 Node.js 22 以上，解壓縮後執行 Start-MedAtlas-Gemini.cmd。金鑰只輸入啟動視窗，練習中保持視窗開啟。</small>
    <label>本機配對碼 <input type="password" autoComplete="off" inputMode="numeric" placeholder="8 位數字" maxLength={8} disabled={busy} value={code} onChange={e=>enter(e.target.value)}/></label>
    <label><input type="checkbox" disabled={busy||!count} checked={confirmed} onChange={e=>confirm(e.target.checked?snapshot:'')}/> 我確認本輪送出的圖均為自製或公開授權，不含病患、個資、筆記或受限內容，同意由 Google 處理。</label>
    <label><input type="checkbox" disabled={busy} checked={remember} onChange={e=>keep(e.target.checked)}/> 在此瀏覽器保存 Gemini 答案，下次優先讀取</label>
    {error&&<small role="alert">{error}</small>}
   </>}
  </div>
  <button className="btn btn-primary" disabled={batchBusy||disabled||busy||(auto&&(!confirmed||!count||!/^\d{8}$/.test(code)))} onClick={()=>void start()}>
   {busy?'正在連線…':single?title:auto?'配對並'+title:title}
  </button>
 </>
}

type Props={s:Spec;inventory?:Inventory|null;round:Round;image:RefObject<HTMLImageElement|null>;targets:Target[];masks:PracticeMask[]}
export function GeminiAnswers({s,inventory,round,image,targets,masks}:Props){
 const [result,set]=useState<Awaited<ReturnType<typeof analyzeSlide>>>()
 const [notice,tell]=useState('')
 const [attempt,retry]=useState(0)
 const job=useRef<AbortController|null>(null)
 const reason=roundPolicy(s,inventory)
 // A parent re-render or a refreshed Drive inventory must not trigger another paid request.
 const submit=useEffectEvent((signal:AbortSignal)=>{
  if(!image.current||reason)throw Error(reason||'圖片尚未載入。')
  return analyzeSlide(round,{s,inventory,targets,masks},image.current,signal)
 })
 useEffect(()=>{
  const c=new AbortController()
  job.current=c
  let live=true
  const timer=window.setTimeout(()=>c.abort(),70000)
  void Promise.resolve().then(()=>{c.signal.throwIfAborted();return submit(c.signal)})
   .then(data=>{if(live)set(data)})
   .catch(e=>{if(live)tell(c.signal.aborted?'已取消或逾時，送出的請求仍可能計費。':message(e))})
   .finally(()=>{window.clearTimeout(timer);if(live)job.current=null})
  return ()=>{live=false;window.clearTimeout(timer);c.abort()}
 },[attempt])
 return <section className="stack-xs" aria-label="Gemini 判讀">
  <strong>Gemini 參考答案 · 待核對</strong>
  {reason?<span>{reason}</span>:notice?<div role="alert">{notice} <button className="btn btn-sm" onClick={()=>{tell('');retry(n=>n+1)}}>重新判讀</button></div>:
   !result?<div>正在判讀這張圖… <button className="btn btn-sm" onClick={()=>job.current?.abort()}>取消判讀</button></div>:
   result.map(a=><div key={a.label} className="stack-xs">
    <strong>{result.length>1?a.label+' · ':''}{a.name?[a.zh,a.name].filter(Boolean).join(' / '):'形態證據不足，請核對教材。'}</strong>
    {a.clue&&<span>{a.clue}</span>}
    {a.differential&&<small>易混淆處 · {a.differential}</small>}
   </div>)}
  <small>AI 可能判錯，請以已核對的教材為準。{round.remember?'已選擇將可用答案保存在此瀏覽器。':'結果只留在本輪。'}</small>
 </section>
}
