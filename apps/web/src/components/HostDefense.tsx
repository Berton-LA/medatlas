import {Library} from './Library'
import {owner} from '../engines/occlusion'
import {MhcBook} from './MhcBook'
import {useState,useEffect,useMemo} from 'react'
import {liveQuery} from 'dexie'
import type {Material,MaterialVersion,VideoAsset,Question,ExamPaper,AttemptRecord,KnowledgePoint,SrsState} from '../types/models'
import {events,write,sources,type Change} from '../engines/coach'
import {inUnit,unitName,checkPage,usable,anchorState,startUnit,type Anchor} from '../engines/unitEvidence'
import {topics,locate,qText,pagesOf,digest,revision,type Page} from '../engines/pageEvidence'
import {type Lecture} from '../engines/media15'
import {kinds,signals,valid} from '../engines/lectureStudy'
import {formatTimestamp} from '../engines/videoBookmarkEngine'
import {searchCues} from '../engines/lectureNavigation'
import {useActivities} from './LectureStudy'
import {UnitShelf} from './UnitShelf'
import {ImportLesson} from './UnitReader'
import {catalogue,officialSlots,exams} from '../engines/m125'
import {ConceptReturn} from './ConceptReturn'
import './unit155.css'

import {InfPilot,ContinueInf,RecordWhy} from './InfPilot'
export type UnitProps=Props
type Props={device:string;questions:Question[];materials:Material[];versions:MaterialVersion[];videos:VideoAsset[]
 papers:ExamPaper[];points:KnowledgePoint[];attempts:AttemptRecord[];srs:SrsState[]
 jump:(id:string,n:number)=>void;play:(id:string,t:number)=>void;refresh:()=>Promise<void>
 concept:string;select:(s:string)=>void;active:string;choose:(id:string)=>void}
const supported=topics.slice(0,9).map(g=>g[0])
const label=(n:number)=>formatTimestamp(n)+'.'+String(Math.round(n*1000)%1000).padStart(3,'0')
const title=(q:Question)=>sources[q.sourceCategory]+' · '+q.yearSessionLabel+' #'+q.originalNumber
const name=(p:Page)=>p.slide?'投影片 '+p.page:'PDF p.'+p.page
export function UnitEntry({open}:{open:()=>void}){
 return <div className="unit-entry"><div><b>{unitName}</b><small>影音、教材、關聯題與錯題複習</small></div><button className="btn" onClick={open}>進入整合學習</button><ContinueInf open={open}/></div>
}
function Guide(){
 const [route,pick]=useState(0),[chosen,answer]=useState(''),[show,reveal]=useState(false)
 const rows=[['MHC I','細胞質來源的胜肽','CD8'],['MHC II','囊泡內處理的胜肽','CD4']]
 const r=rows[route]
 return <article className="card stack-sm">
 <h2>導讀 · 抗原呈現</h2><p>先比較胜肽的來源，再遮住答案，回想辨識這個複合體的 T 細胞。這是跨課示例，與本週授課範圍的關係待核對。</p>
 <div className="chooser">{rows.map(([tag],i)=><button key={tag} aria-pressed={route===i} onClick={()=>{pick(i);answer('');reveal(false)}}>{tag}</button>)}</div>
 <p>{r[1]} → {r[0]} → {show?r[2]+' T 細胞':'？'}</p>
 <div className="chooser">{['CD4','CD8'].map(x=><button key={x} aria-pressed={chosen===x} onClick={()=>{answer(x);reveal(false)}}>{x}</button>)}
 <button disabled={!chosen} onClick={()=>reveal(true)}>示例交卷</button></div>
 {show&&<div className="guide145">{chosen===r[2]?'正確。':'再比較兩條路徑。'}典型路徑中，MHC I 對應 CD8，MHC II 對應 CD4。<a href="https://www.ncbi.nlm.nih.gov/books/NBK10766/" target="_blank" rel="noreferrer">查閱 Immunobiology 原文</a>
 <button onClick={()=>{answer('');reveal(false)}}>遮答重練</button></div>}
 <small>自編觀念示例，不列入校內成績、國考統計或複習排程。</small></article>
}
export function Check({base,proof,list,device,disabled,onReady,verify}:{base:Omit<Anchor,'proof'|'checked'>;proof:()=>Promise<string>;verify?:()=>Promise<unknown>;list:Anchor[];device:string;disabled?:boolean;onReady?:()=>void}){
 const [hash,set]=useState(''),[err,say]=useState('')
 useEffect(()=>{let live=true;void proof().then(x=>{if(live)set(x)}).catch(()=>say('無法校驗'));return ()=>{live=false}},[base.version,base.id,base.at,base.concept])
 const a={...base,proof:hash,checked:true}
 const status=anchorState(a,list)
 async function check(){
  if(disabled||!hash||await proof()!==hash)throw Error('證據已變更')
  if(!confirm(status==='已核對'?'撤回這項關聯？':'我已親自對照此版本的原始內容與知識點，確認關聯。'))return
  if(status!=='已核對')await verify?.()
  await write(device,{unit:{...a,checked:status!=='已核對'}})
 }
 return <div className="chooser"><small>{disabled?'原始版本待核':hash?status:'校驗中'}</small>
 <button disabled={disabled||!hash} onClick={()=>void check().catch(e=>say(String(e)))}>{status==='已核對'?'撤回關聯':'核對關聯'}</button>
 {onReady&&<button disabled={disabled||status!=='已核對'} onClick={onReady}>作答這一題</button>}<output>{err}</output></div>
}
export function Evidence(props:Props&{list:Anchor[];pulKey?:string}){
 const {materials,versions,concept,play,jump,device,list,pulKey}=props
 const term=pulKey||concept
 const labelFor=(block:string,title:string)=>pulKey?'BPUL · 講次關聯待本人核對':inUnit(block,title)?'BINF':block+' · 跨課參考'
 const {rows}=useActivities()
 const [limit,more]=useState(8),[error,say]=useState('')
 const pages=useMemo(()=>materials.flatMap(m=>pagesOf(m,versions.find(v=>v.versionId===m.currentVersionId)))
 .flatMap(p=>{const h=locate(p.text,term);return h?[{p,quote:h.quote}]:[]}),[materials,versions,term])
 const video=props.videos.filter((v):v is Lecture=>!!v.lecture&&v.id.startsWith('lecture-')).flatMap(v=>{
  const hits=searchCues(v,term)
  const tags=hits.length?signals(v):[]
  return hits.map(h=>({v,...h,tags:tags.filter(t=>t.segment===h.s.id)}))
 }).sort((a,b)=>Number(inUnit(b.v.lecture.block))-Number(inUnit(a.v.lecture.block)))
 return <>
 <article className="card stack-sm"><h2>教授影音 · {video.length} 段</h2>
 {!video.length&&<p>缺少有時間碼的對應字幕。只有網址時無法核對內容。</p>}
 <button onClick={()=>play('',0)}>前往影音中心補齊來源</button>
 {video.slice(0,limit).map(({v,s,version,snippet,tags})=>{
  const info=v.lecture
  const hints=rows.filter(x=>x.videoId===v.id&&x.version===info.version).flatMap(x=>x.items||[]).filter(x=>x.segment===s.id&&valid(v,x)&&x.verification!=='rejected')
  return <div className="unit-proof" key={JSON.stringify([v.id,s,info.chapters,info.version])}>
   <b>{v.title} · {label(s.startSec)}–{label(s.endSec)}</b>
   <small>{labelFor(info.block,info.course)} · {version} · 版本 {info.version.slice(0,12)} · {s.needsReview?'字幕待核':'字幕已核'}</small>
   <p>{snippet}</p><button onClick={()=>play(v.id,s.startSec)}>回到這段影音</button>
   {[...new Set(tags.map(t=>kinds[t.category]))].map(t=><small key={t}>原文線索 · {t}（待核）</small>)}
   {hints.map((t,i)=><small key={i}>AI 整理 · {kinds[t.category]} · {t.note}（{t.verification==='verified'?'已核對':'待核'}）</small>)}
   <Check device={device} list={list} disabled={info.changed} base={{kind:'cue',id:v.id,at:s.startSec,version:info.version,concept}} proof={()=>digest([s,info.chapters])}/>
  </div>
 })}
 </article>
 <article className="card stack-sm"><h2>共筆與教授簡報 · {pages.length} 頁</h2>
 <ImportLesson refresh={props.refresh} initialCourse={pulKey?'BPUL':'BINF'}/>
 {pulKey&&<small>私人書架顯示所有課程的字詞線索，未歸入本講。</small>}<UnitShelf concept={term}/>
 {(['共筆','教授簡報','待分類'] as const).map(kind=>{
 const visible=pages.filter(x=>x.p.kind===kind)
 return <div key={kind}>{!visible.length&&kind!=='待分類'&&<small>缺少可驗證的{kind}原頁</small>}
 {visible.slice(0,limit).map(({p,quote})=>{
  const m=materials.find(t=>t.id===p.material)!
  const verify=()=>checkPage(p.material,p.version,p.page)
  return <div className="unit-proof" key={p.version+'-'+p.page}>
  <b>{p.title} · {name(p)}</b><small>{labelFor(m.courseId,m.title)} · 版本 {p.sha.slice(0,12)} · {p.ocr?'OCR 候選':'原文'}</small>
  <p>{quote}</p><button onClick={()=>void verify().then(()=>jump(p.material,p.page)).catch(e=>say(String(e)))}>開啟{name(p)}</button>
  <Check device={device} list={list} base={{concept,id:p.material,at:p.page,kind:'page',version:p.version}} verify={verify} proof={()=>digest([p.sha,p.text])}/>
  </div>
 })}</div>
 })}
 <output>{error}</output>
 </article>
 {(video.length>limit||pages.length>limit)&&<button onClick={()=>more(limit+20)}>顯示更多原始證據</button>}
 </>
}

export function ReturnToCue({concept,videos,list,play}:Props&{list:Anchor[]}){
 const [targets,set]=useState<Anchor[]>([])
 useEffect(()=>{
  let live=true
  set([])
  const found=list.filter(a=>a.kind==='cue'&&a.checked&&a.concept===concept)
  void Promise.all(found.map(async a=>{
   const v=videos.find(x=>x.id===a.id)
   if(!v?.lecture||v.lecture.changed||v.lecture.version!==a.version)return
   const cue=v.segments.find(s=>s.startSec===a.at)
   if(!cue)return
   const current={...a,proof:await digest([cue,v.lecture.chapters])}
   if(anchorState(current,list)==='已核對')return current
  })).then(items=>{if(live)set(items.filter((a):a is Anchor=>!!a))}).catch(()=>{})
  return ()=>{live=false}
 },[concept,videos,list])
 return <>{targets.filter((a,i)=>targets.findIndex(b=>a.id===b.id&&a.at===b.at)===i).map(a=>
  <button key={a.id+a.at} onClick={()=>play(a.id,a.at)}>回已核對影音 · {videos.find(v=>v.id===a.id)?.title} · {label(a.at)}</button>)}</>
}

export function HostDefense(props:Props){
 const {device,concept,questions,papers,attempts,srs,active,choose,points}=props
 const {busy}=useActivities()
 const [list,update]=useState<Anchor[]>([]),[err,say]=useState(''),[limit,more]=useState(8)
 useEffect(()=>{
  const sub=liveQuery(async()=> (await events()).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.eventId.localeCompare(b.eventId))
  .map(e=>(e.payload as Change)?.unit).filter((r):r is Anchor=>!!r&&typeof r.concept==='string')).subscribe(update)
  return ()=>sub.unsubscribe()
 },[])
 const bank=useMemo(()=>{
  const map=new Map(papers.map(p=>[p.id,p]))
  return questions.filter(q=>usable(q,map.get(q.examPaperId))&&locate(qText(q),concept))
 },[questions,papers,concept])
 const selected=bank.find(q=>q.id===active)
 const review=attempts.filter(a=>bank.some(q=>q.id===a.questionId)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
 const last=review.find(a=>a.questionId===active)
 const wrong=new Set(review.filter(a=>a.creditType==='incorrect').map(t=>t.questionId))
 const course=catalogue.find(c=>c.id==='BINF')!
 const classes=officialSlots.filter(s=>s.block===course.id)
 const exam=exams.find(e=>e.block===course.id)
 if(busy)return <p>正式作答期間暫停開啟教材、字幕與筆記。</p>
 return <section className="unit155 stack-md">
 <header><small>M125 · {course.id} / {course.alias} · 課表區段 {classes.length} 個時段，講次待核 · 測驗 {exam?.choices[0]?.date||'日期待核'}</small>
 <h1>{course.title}</h1><p>選知識點比對字幕與教材，再核對題源、作答、查看錯題和複習排程。微免資料保留原課程，未自動歸入本單元。</p></header>
 <a href="#library">私人電子書庫</a><MhcBook ctx={props}/><Library key={owner()} ctx={props}/><InfPilot props={props} anchors={list}/>
 <Guide/>
 <nav className="chooser" aria-label="單元知識點">{supported.map(x=><button key={x} aria-pressed={x===concept} onClick={()=>{props.select(x);choose('');more(8)}}>{x}</button>)}</nav>
 {points.filter(p=>locate(p.titleZh+' '+p.titleEn,concept)).map(p=><details key={p.id}><summary>{p.titleZh} · {p.titleEn}</summary>{p.whyItWorks}</details>)}
 <div className="unit-grid"><Evidence {...props} key={concept} list={list}/></div>
 <article id="mhc-bank" className="card stack-sm inf-bank"><a href="#mhc-book">回電子教科書</a><h2>關聯題與錯題 · {bank.length} 題</h2>
 <small>限有考卷、已核對給分規則的原題。關聯需另外人工核對。交卷時自動更新 FSRS。</small>
 {!bank.length&&<p>尚缺已核對的國考或校內原題。示例與 AI 題不會列入。</p>}
 <div className="chooser">{[...wrong].map(id=><button key={id} onClick={()=>choose(id)}>錯題重練 · {title(bank.find(q=>q.id===id)!)}</button>)}</div>
 {bank.slice(0,limit).map(q=><button key={q.id} aria-pressed={q.id===active} onClick={()=>choose(q.id)}>{title(q)} · {q.stem.slice(0,52)}</button>)}
 {bank.length>limit&&<button onClick={()=>more(limit+20)}>更多關聯題</button>}
 {selected&&<div className="unit-proof" key={selected.id+concept}><h3>{selected.stem}</h3>
 <small>{title(selected)} · {selected.examInstanceId} · 題庫已核對</small>
 <Check list={list} device={device} base={{concept,kind:'question',id:selected.id,at:0,version:selected.examInstanceId}} proof={()=>revision(selected)}
 onReady={()=>void startUnit(selected,concept,device).catch(e=>say(String(e)))}/>
 {last&&<article className="guide145"><b>{last.isCorrect?'前次答對':'前次答錯'} · {last.selectedLabels.join('、')} · 本版答案 {selected.scoringRule.acceptedOptionLabels.join('、')}</b>
 {selected.options.map(o=><p key={o.optionId}>{o.label}　{o.text} {o.explanation}</p>)}
 {last.knowledgePointIds.map(id=><p key={id}>FSRS · {id} · {srs.find(s=>s.knowledgePointId===id)?.dueAt?.slice(0,10)||'尚無排程'}</p>)}
 {!last.isCorrect&&<RecordWhy id={selected.id} device={device}/>}
 <ConceptReturn q={selected} points={points} bank={bank} jump={props.jump} openMedia={props.play}/>
 <ReturnToCue {...props} list={list}/>
 <button onClick={()=>document.querySelector('.unit-grid')?.scrollIntoView()}>回原段落查證</button></article>}
 </div>}
 <output>{err}</output></article>
 <details className="guide145"><summary>歷次核對紀錄 · 保留舊版</summary>
 {list.filter(r=>r.concept===concept).map((r,i)=><p key={i}>{r.kind==='cue'?'字幕 '+label(r.at):r.kind==='page'?'教材頁 '+r.at:'題目'} · {r.version.slice(0,16)} · {r.checked?'當時已核對':'撤回'} · 以現版重新校驗為準</p>)}</details>
 </section>
}
