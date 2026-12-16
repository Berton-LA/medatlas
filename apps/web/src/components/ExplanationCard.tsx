import {useEffect,useRef,useState} from 'react'
import type {LabExtendedSpotterPoint as Point,LabSlideSpecimen as Spec,LabOspeQuestion as Question,OspeSubQuestion,OspeReviewSnapshot} from '../types/labModels'
import {getExpectedMaterialAccountKey} from '../engines/driveAction'
import {ospeCourses} from '../engines/ospeCourses'
import {maskVersion} from '../engines/labReview'
import {explain,materialFor,type Lesson,type Explanation,type Reading} from '../engines/lesson'
import {localModels,type LocalModel} from './labVision'
import {syncLesson} from '../engines/lessonSync'
import './explanation.css'

export function stationLesson(s:Spec,q:Question,sub:OspeSubQuestion,p:Point|undefined,r:OspeReviewSnapshot,selection:string):Lesson{
 const pin=r.pins[0]||p?.points[0]
 return {id:[s.courseId,s.sha256,s.id,s.updatedAt,maskVersion(s),s.spotterSafety,q.id,q.questionType,q.updatedAt,q.answerDocVersion,sub,p],
  prompt:r.prompt,answer:sub.acceptedAnswers.join(' / ')||'待核對',source:p?.sourceRef||q.sourceRef||s.sourceMaterialTitle,
  principle:sub.explanation||p?.identificationClues||'尚無已核對的判讀線索。',contrast:p?.differentialPoints?[p.differentialPoints]:[],
  pin,spec:s,accepted:sub.acceptedAnswers,selection,material:s.sourceMaterialId,terms:sub.acceptedAnswers.join(' '),guide:ospeCourses[s.courseId].guide}
}
type Props={concept?:import('react').ReactNode;lesson:Lesson;jump?:(id:string,page:number)=>void;initialModel?:LocalModel}
export function ExplanationCard(props:Props){
 const l=props.lesson
 return <Panel key={JSON.stringify([getExpectedMaterialAccountKey(),l.id,l.selection,l.prompt,l.answer,l.practiceObservation,props.initialModel])} {...props}/>
}
function Panel({lesson:l,jump,initialModel,concept}:Props){
 const [model,choose]=useState<LocalModel>(initialModel||'qwen3-vl:2b')
 const [open,show]=useState(false),[row,set]=useState<Explanation>()
 const [reading,read]=useState<Reading>({pages:[]})
 const [ask,type]=useState(''),[chat,append]=useState<string[]>([])
 const [message,tell]=useState(''),[busy,wait]=useState(false)
 const job=useRef<AbortController|null>(null)
 const account=getExpectedMaterialAccountKey()
 const stop=()=>{job.current?.abort();job.current=null}
 useEffect(()=>{
  const changed=()=>{if(account!==getExpectedMaterialAccountKey()){stop();show(false);set(undefined);append([]);wait(false)}}
  window.addEventListener('storage',changed)
  return ()=>{stop();window.removeEventListener('storage',changed)}
 },[account])
 async function sync(upload?:Explanation){
  if(job.current)return
  if(upload&&!window.confirm('只同步這份通用解析及針點座標到本人 Drive。請確認不含受限資料、病人資訊、個資或私人筆記。'))return
  const c=new AbortController()
  job.current=c;wait(true);tell('正在核對私人同步帳號…')
  try{
   const sources=await materialFor(l)
   const synced=await syncLesson(l,model,sources,c.signal,upload)
   if(job.current===c){read(sources);set(synced);append([]);tell(synced.evidenceOnly?'遠端判讀未通過，已隱藏草稿。':'已同步，本機可離線讀取。')}
  }catch(e){if(job.current===c)tell(c.signal.aborted?'已取消':e instanceof Error?e.message:'同步失敗')}
  finally{if(job.current===c){wait(false);job.current=null}}
 }
 async function run(question='',retry=false){
  if(job.current||account!==getExpectedMaterialAccountKey())return
  const c=new AbortController()
  job.current=c;wait(true);tell('正在查詢教材與本機快取…');show(true)
  const active=()=>job.current===c&&account===getExpectedMaterialAccountKey()
  try{
   const sources=await materialFor(l)
   if(!active())return
   read(sources);tell(l.practiceObservation?'正在根據目前選定的內容產生中文說明…':'正在等待本機模型…')
   const result=await explain(l,model,sources,c.signal,n=>{if(active())tell('本機生成中 · '+n+' 字，完整後顯示')},
    question?{ask:question,history:[row?.text,...chat].join('\n'),observation:row?.observation||''}:undefined,retry)
   if(!active())return
   if(question){
    const comparison=question==='為什麼我選的不同？'&&l.comparison?l.comparison+'\n':''
    append(prev=>[...prev,question,comparison+result.text]);type('')
   }
   else {set(result);append([])}
   tell('')
  }catch(e){
   if(active())tell(c.signal.aborted?'已取消。':'待處理 · '+(e instanceof Error?e.message:'本機暫時無法使用')+'。可在 Windows 開啟本機服務後重試。')
  }finally{if(job.current===c){job.current=null;wait(false)}}
 }
 return <section className="lesson">{concept}
  <div className="lesson-controls">
   <button className="btn btn-sm" aria-expanded={open} onClick={()=>{if(open){show(false);stop();wait(false);tell('')}else if(row)show(true);else void run()}}>
    {open?'收合解析':'AI 解題解析'}</button>
   {open&&<select aria-label="解析模型" disabled={busy} value={model} onChange={e=>{choose(e.target.value as LocalModel);set(undefined);append([]);tell('已切換模型，請重新產生。')}}>
    {localModels.map(m=><option key={m}>{m}</option>)}</select>}
   {busy&&<button className="btn btn-sm" onClick={()=>job.current?.abort()}>取消</button>}
  </div>
  {open&&<div className="lesson-body">
   <strong>答案與來源</strong>
   <div>{l.answer}</div><small>{l.source} · 你的作答　{l.selection||'空白'}</small>
   {l.comparison&&<div>{l.comparison}</div>}
   <strong>題目在問什麼</strong><div>{l.prompt}</div>
   <strong>{l.spec?'判讀線索':'解題原理'}</strong><div>{l.principle}</div>
   {l.spec&&!l.pin&&<small>缺少已核對座標，僅做文字解析。</small>}
   {(row?.observation||l.practiceObservation)&&<div>{row?.observation||l.practiceObservation}</div>}
   {row&&<div className="lesson-ai"><b>{row.evidenceOnly?'已停止生成 · 請核對原圖':'本機 AI 草稿 · 待核對'}</b><div>{row.text}</div></div>}
   <div role="status">{message}</div>
   {!busy&&(!row||row.evidenceOnly)&&<button className="btn btn-sm" onClick={()=>void run('',true)}>重試解析</button>}
   <strong>{l.spec?'易混構造':'逐項對照'}</strong>
   {l.contrast.length?l.contrast.map((item,i)=><div key={i}>{item}</div>):<small>尚無已核對的鑑別說明。</small>}
   <strong>回到教材</strong>
   {reading.pages.length?reading.pages.map(p=><div key={p.num}>
    {jump&&l.material?<button className="btn btn-sm" onClick={()=>jump(l.material!,p.num)}>{p.title} · p.{p.num}</button>:<b>{p.title} · p.{p.num}</b>}
    <div>{p.excerpt}</div></div>):<small>未找到可驗證的教材頁碼。</small>}
   {account&&<div className="lesson-controls">
    <button className="btn btn-sm" disabled={busy} onClick={()=>void sync()}>讀取私人同步解析</button>
    {row&&!row.evidenceOnly&&reading.shareable&&<button className="btn btn-sm" disabled={busy} onClick={()=>void sync(row)}>同步這份解析至 Drive</button>}
   </div>}
   {row?.evidenceOnly||l.spec&&l.pin&&!row&&!l.practiceObservation?<small>影像通過核對後才開放延伸追問。</small>:<>
   <strong>延伸追問</strong>
   <small>只用本機 Ollama · API NT$0 · 追問留在本次畫面，AI 不會變更成績。</small>
   {chat.map((line,i)=><div className={i%2?'lesson-ai':''} key={i}>{i%2?'AI 草稿 · ':'你 · '}{line}</div>)}
   <div className="lesson-controls">{['為什麼我選的不同？','容易混淆的地方在哪裡？'].map(q=><button key={q} className="btn btn-sm" disabled={busy} onClick={()=>void run(q)}>{q}</button>)}</div>
   <form className="lesson-controls" onSubmit={e=>{e.preventDefault();if(ask.trim())void run(ask.trim())}}>
    <input className="input" placeholder="接著問這一題…" aria-label="延伸追問" maxLength={500} value={ask} onChange={e=>type(e.target.value)}/>
    <button className="btn btn-primary" disabled={busy||!ask.trim()}>送出追問</button>
   </form></>}
  </div>}
 </section>
}
