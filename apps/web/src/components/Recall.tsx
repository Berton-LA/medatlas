import {useEffect,useRef,useState} from 'react'
import type {AttemptRecord,KnowledgePoint,Question,ExamPaper,Material,MaterialVersion,SrsState,VideoAsset,VideoBookmark} from '../types/models'
import type {Spec,Target} from '../engines/atlasTargets'
import {names} from '../engines/atlasTargets'
import {launchSource,launchPage} from '../engines/returnPage'
import {questionLesson} from '../engines/lesson'
import {sources,type Row,toggle} from '../engines/coach'
import {schedule,causes,type Log} from '../engines/today'
import {ExplanationCard} from './ExplanationCard'
import {Picture} from './CoachExam'
import {db} from '../db/medatlasDb'

export type Props={device:string;questions:Question[];papers:ExamPaper[];points:KnowledgePoint[];attempts:AttemptRecord[];srs:SrsState[];materials:Material[];versions:MaterialVersion[];videos:VideoAsset[];bookmarks:VideoBookmark[]}
export type Data=Props&{rows:Row[];images:Spec[];pins:Target[]}
export function open(j:Parameters<typeof launchSource>[0]){
 try{launchSource(j)}catch{alert('無法開啟回查頁，請允許此網站開啟分頁。')}
}
export function Detail({s,p}:{s:Spec;p:Target}){
 const [src,url]=useState(''),[which,pick]=useState(0)
 const pos=p.points[which]
 useEffect(()=>{
  let u='',live=true
  void db.labSpecimens.get(s.id).then(x=>{
   if(live&&x?.imageBlob&&x.sha256===p.imageVersionHash)url(u=URL.createObjectURL(x.imageBlob))
  }).catch(()=>{})
  return ()=>{live=false;if(u)URL.revokeObjectURL(u)}
 },[s.id,p.imageVersionHash])
 return <section>
 <b>{names(p).join(' / ')}</b> · {p.sourceRef||'未註明出處'}
 <div>{p.identificationClues} {p.differentialPoints}</div>
 {src&&pos&&<><div className="zoom19"><img src={src} alt="原切片局部" style={{left:50-pos.u*280+'%',top:'50%',transform:'translateY('+(-pos.v*100)+'%)'}}/><i/></div>
 {p.points.map((_,i)=><button key={i} onClick={()=>pick(i)}>位置 {i+1}</button>)}</>}
 <button onClick={()=>open({kind:'slide',course:s.courseId,id:s.id,at:0})}>開啟原圖</button>
 {s.sourceMaterialId&&s.sourcePageOrSlideNum&&<button onClick={()=>open({kind:'page',id:s.sourceMaterialId!,at:s.sourcePageOrSlideNum!})}>教材第 {s.sourcePageOrSlideNum} 頁</button>}
 <a href={'?unit=OSPE&drill=reverse&course='+s.courseId}>同科反向定位</a></section>
}
export function Connections({d,r}:{d:Data;r:Row}){
 const {q,note}=r,keys=q.knowledgePointIds
 const points=d.points.filter(p=>keys.includes(p.id))
 const related=(ids:string[]=[])=>ids.some(k=>keys.includes(k))
 const marks=d.bookmarks.filter(b=>b.id===q.linkedBookmarkId||related(b.knowledgePointIds)||b.id===note.video)
 const pages=[{id:q.sourceMaterialId,page:q.sourcePageNum},note.ref,...marks.map(b=>({id:b.materialId,page:b.pageNum}))]
 const pics=d.images.filter(s=>related(s.knowledgePointIds)||s.id===note.station?.image||s.id===note.slide?.id&&s.sha256===note.slide.hash||
  pages.some(b=>b?.id&&b.id===s.sourceMaterialId&&b.page&&b.page===s.sourcePageOrSlideNum))
 const other=d.rows.filter(a=>a.usable&&!a.hold&&a.q.id!==q.id&&(related(a.q.knowledgePointIds)||note.links?.includes(a.q.id)))
 const terms=points.flatMap(p=>[p.titleZh,p.titleEn]).filter(t=>t?.trim().length>=3)
 const match=(text:string)=>terms.some(t=>text.toLowerCase().includes(t.toLowerCase()))
 const clips=d.videos.filter(v=>!v.isTestFixture).flatMap(v=>v.segments.filter(c=>!c.needsReview&&c.source!=='candidate_inferred'&&match(c.textEdited||c.textOriginal)).slice(0,2).map(c=>({v,c}))).slice(0,5)
 const found=d.versions.flatMap(v=>{
  const m=d.materials.find(m=>!m.isTestFixture&&m.currentVersionId===v.versionId)
  return !m||!terms.length?[]:Object.entries(v.pageTextIndex||{}).filter(([,p])=>p.text&&match(p.text)).slice(0,2).map(([n])=>({m,n:+n}))
 }).slice(0,8)
 return <section><h4>核對依據與延伸閱讀</h4>
 <p>{r.paper?.title} · {sources[q.sourceCategory]} · 第 {q.originalNumber} 題</p>
 {pages.map((b,i)=>b?.id&&b.page?<button key={i} onClick={()=>open({kind:'page',id:b.id!,at:b.page!})}>{d.materials.find(m=>m.id===b.id)?.title||'教材'} · p.{b.page}</button>:null)}
 {marks.map(b=><button key={b.id} onClick={()=>open({kind:'video',id:b.videoId,at:b.timestampSec})}>影音書籤 · {b.timestampSec}s</button>)}
 {!pages.some(b=>b?.id&&b.page)&&!marks.length&&<p>尚無直接連結的教材原頁或影音，無法確認授課說法。</p>}
 {points.map(p=><details key={p.id}><summary>知識點 · {p.titleZh} {p.titleEn}</summary>{p.whyItWorks}<p>比較 {p.confusablePoints.join('、')||'尚無記載'}</p></details>)}
 {pics.slice(0,6).map(s=><details key={s.id}><summary>切片 · {s.unitName||'未分類'}</summary>
 <button onClick={()=>open({kind:'slide',id:s.id,at:0,course:s.courseId})}>回原圖</button>
 {d.pins.filter(p=>p.specimenId===s.id&&p.imageVersionHash===s.sha256&&p.verificationStatus==='verified').map(p=><Detail key={p.id} s={s} p={p}/>)}</details>)}
 {!!(clips.length+found.length)&&<details><summary>依知識點名稱搜尋 · 引用前請核對</summary>
 {found.map(({m,n})=><button key={m.id+'/'+n} onClick={()=>open({kind:'page',id:m.id,at:n})}>{m.title} · p.{n}</button>)}
 {clips.map(({v,c})=><button key={v.id+c.id} onClick={()=>open({kind:'video',id:v.id,at:c.startSec})}>{v.title} · {c.startSec}s · {(c.textEdited||c.textOriginal).slice(0,80)}</button>)}</details>}
 {other.slice(0,6).map(a=><button key={a.q.id} onClick={()=>open({kind:'question',id:a.q.id,at:0})}>{sources[a.q.sourceCategory]} · {a.last?'複習':'陌生題'} · {a.q.originalNumber}</button>)}
 </section>
}
function Voice({ready}:{ready:(ok:boolean)=>void}){
 const [audio,set]=useState(''),[live,mark]=useState(false),[msg,say]=useState('')
 const recorder=useRef<MediaRecorder|null>(null),mounted=useRef(false)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;recorder.current?.stream.getTracks().forEach(t=>t.stop())}},[])
 useEffect(()=>()=>{if(audio)URL.revokeObjectURL(audio)},[audio])
 async function record(){
  if(live){recorder.current?.stop();return}
  let input:MediaStream|undefined
  try{
   say('');mark(true);ready(false);set('')
   input=await navigator.mediaDevices.getUserMedia({audio:true})
   if(!mounted.current){input.getTracks().forEach(t=>t.stop());return}
   const rec=new MediaRecorder(input),parts:Blob[]=[]
   recorder.current=rec
   rec.ondataavailable=e=>{if(e.data.size)parts.push(e.data)}
   rec.onstop=()=>{
    rec.stream.getTracks().forEach(t=>t.stop())
    if(!mounted.current)return
    mark(false)
    if(parts.length){set(URL.createObjectURL(new Blob(parts,{type:rec.mimeType})));ready(true)}
   }
   rec.start()
   setTimeout(()=>{if(rec.state==='recording')rec.stop()},120000)
  }catch{input?.getTracks().forEach(t=>t.stop());mark(false);say('未取得錄音權限或裝置不支援，請用文字回答。')}
 }
 return <div><button onClick={()=>void record()}>{live?'結束錄音':'口述錄音'}</button> 最長兩分鐘，離開本題即丟棄。{msg}{audio&&<audio controls src={audio}/>}</div>
}
export function Recall({d,r,finish,cancel}:{d:Data;r:Row;finish:(log:Log)=>void;cancel:()=>void}){
 const [value,type]=useState(''),[oral,speak]=useState(false),[hints,help]=useState(0),[answer,reveal]=useState(false),[choice,pick]=useState<string[]>([])
 const [confidence,rate]=useState<1|2|3>(2),[reason,why]=useState(''),[busy,wait]=useState(false),[msg,say]=useState('')
 const [start]=useState(Date.now),[id]=useState(()=>crypto.randomUUID())
 const {q}=r,lesson=questionLesson(q,choice,sources[q.sourceCategory])
 async function save(passed:boolean){
  wait(true)
  try{finish(await schedule(d.device,r,{id,question:q.id,time:new Date().toISOString(),ms:Date.now()-start,confidence,reason,hints,oral,passed}))}
  catch(e){say(String(e));wait(false)}
 }
 return <section className="card"><small>{r.courses[0]} · 閉卷回想</small>
 <h2>{q.stem}</h2><Picture q={q}/>
 <p>先說出判斷依據，再試著排除最像的另一個選項。</p>
 <textarea disabled={answer} aria-label="閉卷回答" value={value} onChange={e=>type(e.target.value)} placeholder="我認為…，因為…"/>
 {!answer&&<Voice ready={speak}/>}
 {!answer&&hints<2&&<button onClick={()=>help(hints+1)}>提示 {hints+1} / 2</button>}
 {hints>=1&&<p>先圈出題目要求，留意否定語與範圍，再回想 {r.chapters[0]} 的關鍵差異。</p>}
 {(answer||hints>=2)&&q.options.map(o=><button disabled={answer} key={o.label} aria-pressed={choice.includes(o.label)} onClick={()=>pick(toggle(choice,o.label))}>{o.label}　{o.text}</button>)}
 {!answer?<><div>{(['猜測','不確定','有把握'] as const).map((v,i)=><button key={v} aria-pressed={confidence===i+1} onClick={()=>rate(i+1 as 1|2|3)}>{v}</button>)}</div>
 <button className="primary" disabled={!value.trim()&&!oral&&!choice.length} onClick={()=>reveal(true)}>已回答，核對答案</button></>:<>
 <h3>題庫答案 · {lesson.answer}</h3>
 <details><summary>其他選項為何不選？</summary>{lesson.contrast.map(x=><p key={x}>{x}</p>)}<small>缺少選項說明時，僅依給分規則顯示是否接受。</small></details>
 <Connections d={d} r={r}/><ExplanationCard lesson={lesson} jump={launchPage}/>
 <label>主要錯因<select value={reason} onChange={e=>why(e.target.value)}><option value="">無或待釐清</option>{causes.map(c=><option key={c}>{c}</option>)}</select></label>
 <p>回想採自評，與正式成績分開。有提示或信心不足，隔日再練。</p>
 <button disabled={busy} onClick={()=>void save(false)}>尚未掌握</button><button disabled={busy} onClick={()=>void save(true)}>已能解釋</button></>}
 <button disabled={busy} onClick={cancel}>離開本題</button><p role="status">{msg}</p></section>
}
