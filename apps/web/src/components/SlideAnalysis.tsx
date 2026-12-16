import {allowCloudInference} from '../engines/aiPolicy'
import {useEffect,useRef,useState,type RefObject} from 'react'
import {db} from '../db/medatlasDb'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import type {DriveInventoryReport} from '../engines/driveMaterialLibrary'
import {auditCloudAiEgress} from '../engines/aiTutorEngine'
import {allowedImage} from '../engines/labReview'
import {cropSlide,imagePolicy,requestGemini,model,type Crop,type Guess} from './slideGemini'
import {scopeFor,target} from '../engines/practiceAnswers'
import {inspectVision,type LocalModel} from './labVision'

type Point={u:number;v:number}
type Props={localModel?:LocalModel;s:Spec;point:Point;image:RefObject<HTMLImageElement|null>;inventory?:DriveInventoryReport|null}
const error=(e:unknown)=>e instanceof Error?e.message:'判讀失敗'
const cache=new Map<string,Guess>()
export function SlideAnalysis({localModel,s,image,point,inventory}:Props){
 const [crop,preview]=useState<Crop>()
 const [license,classify]=useState('')
 const [confirmed,confirm]=useState(false),[pin,enter]=useState('')
 const [result,set]=useState<Guess>(),[msg,tell]=useState(''),[busy,wait]=useState(false)
 const job=useRef<AbortController|null>(null)
 const block=allowCloudInference?imagePolicy(s,inventory):'本版本不使用雲端 AI。'
 const key=JSON.stringify([scopeFor(s,inventory),s.sha256,point.u,point.v,s.annotations.filter(a=>a.kind==='answer_mask'),model])
 const prior=block?undefined:cache.get(key)
 useEffect(()=>()=>job.current?.abort(),[])
 if(!allowedImage(s))return null
 const run=async(cloud:boolean)=>{
  if(job.current||!image.current)return
  const c=new AbortController()
  job.current=c;wait(true);tell('');set(undefined)
  const timer=window.setTimeout(()=>c.abort(),cloud?70000:180000)
  try{
   if(!cloud){
    const guess=(await inspectVision(image.current,c.signal,true,localModel,point,s.courseId)).pins[0]
    if(!guess?.clue)throw Error('本機模型沒有可靠候選，請核對原圖。')
    c.signal.throwIfAborted()
    set({model:localModel||'本機',name:guess.name,clue:guess.clue,differential:'',zh:''})
    return
   }
   if(!crop||!confirmed||block)throw Error(block||'請先確認預覽與教材權限')
   if(prior){set(prior);return}
   const settings=await db.settings.get('singleton')
   const classification=s.driveFileId?inventory?.items.find(d=>target(d)===s.driveFileId)?.classification:license
   if(classification!=='open_licensed'&&classification!=='personal_authored')throw Error('請確認圖片授權')
   const audit=auditCloudAiEgress({cloudAiEnabled:settings?.cloudAiEnabled===true,
    material:{id:s.id,accessPolicy:'downloadable',classification,cloudEgressConfirmedByUser:confirmed},
    includesHandwrittenNotes:false,textPayload:''})
   if(!settings?.cloudAiEnabled)throw Error('請先在 AI 家教設定啟用雲端備援。')
   if(!audit.allowed)throw Error(audit.blockedReasons.join(' '))
   c.signal.throwIfAborted()
   const guess=await requestGemini(crop,pin,c.signal)
   c.signal.throwIfAborted()
   cache.set(key,guess);set(guess);preview(undefined);enter('');confirm(false)
  }catch(e){tell(c.signal.aborted?'已中止或逾時，已送出的請求仍可能計費。':error(e))}
  finally{clearTimeout(timer);job.current=null;wait(false)}
 }
 const shown=result||prior
 return <details className="card-subtle stack-xs">
  <summary>針點局部判讀 · 本機</summary>
  <small>僅供練習。AI 獨立判讀，無法取代原始解答，不會寫入正式題庫。</small>
  <div className="row" style={{flexWrap:'wrap',gap:8}}>
   <button type="button" className="btn" disabled={busy} onClick={()=>void run(false)}>只送本機 AI</button>
   {!block&&!prior&&<button type="button" className="btn" disabled={busy} onClick={()=>{
     try{if(image.current){preview(cropSlide(image.current,s,point));confirm(false);tell('')}}
     catch(e){tell(error(e))}
   }}>預覽 Gemini 送出內容</button>}
   {busy&&<button type="button" className="btn" onClick={()=>job.current?.abort()}>取消判讀</button>}
  </div>
  {block&&<small>{block}</small>}
  {!block&&crop&&!prior&&<div className="stack-xs">
    <img src={'data:image/jpeg;base64,'+crop.jpeg} alt="將送往 Gemini 的裁切圖" style={{maxWidth:'100%',width:285}}/>
    <small>只送這張裁切圖與箭尖座標至 Google Gemini。免費服務可能用於產品改善及人工審閱，付費專案可能計費。每日上限依 Windows 啟動設定，結果只留在本分頁。</small>
    <small>在此 Windows 啟動 Start-MedAtlas-Gemini.cmd。金鑰只在啟動視窗輸入。</small>
     {!s.driveFileId&&<label>圖片授權 <select value={license} disabled={busy} onChange={e=>{classify(e.target.value);confirm(false)}}>
     <option value="">未確認，僅限本機</option><option value="personal_authored">個人自製</option><option value="open_licensed">公開授權</option>
    </select></label>}
    <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>confirm(e.target.checked)}/>我確認圖片為自製或公開授權，可交由 Google 處理，且沒有個資、病患資料、筆記或受限內容。</label>
    <label>本機配對碼 <input autoComplete="off" type="password" inputMode="numeric" maxLength={8} value={pin} onChange={e=>enter(e.target.value)}/></label>
    <button type="button" className="btn btn-primary" disabled={busy||(!s.driveFileId&&!license)||!confirmed||!/^\d{8}$/.test(pin)} onClick={()=>void run(true)}>送出單張至 Gemini</button>
  </div>}
  {busy&&<small role="status">正在判讀…</small>}
  {msg&&<small role="alert">{msg}</small>}
  {shown&&<div className="stack-xs"><strong>{shown.model} 推測 · 待核對</strong>
   <div>{shown.name} {shown.zh}</div><div>{shown.clue}</div>
   {shown.differential&&<div>易混淆處 · {shown.differential}</div>}
  </div>}
 </details>
}
