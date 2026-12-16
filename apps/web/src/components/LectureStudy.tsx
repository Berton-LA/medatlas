import {useEffect,useRef,useState} from 'react'
import {liveQuery} from 'dexie'
import {events,replay,write,type Change} from '../engines/coach'
import {type Activity,type Card,type Insight,sections,styles,drills,signals,valid,summarize,kinds} from '../engines/lectureStudy'
import {type Lecture,clean} from '../engines/media15'
import {formatTimestamp as time} from '../engines/videoBookmarkEngine'
import {db} from '../db/medatlasDb'
import {scheduleKnowledgePointReview} from '../engines/srsEngine'
import type {SrsState} from '../types/models'
export function useActivities(){
 const [state,set]=useState<{busy:boolean;rows:Activity[]}>({busy:true,rows:[]})
 useEffect(()=>{
  const sub=liveQuery(async()=>{
   const log=await events()
   const ids=Array.from(new Set(log.map(e=>(e.payload as Change)?.lecture?.link?.videoId).filter((v):v is string=>!!v)))
   const files=await db.videoAssets.bulkGet(ids)
   const safe=log.filter(e=>{
    const link=(e.payload as Change)?.lecture?.link
    if(!link)return true
    const v=files[ids.indexOf(link.videoId)]
    return !!v?.lecture&&!v.lecture.changed&&valid(v as Lecture,link)
   })
   return safe
  }).subscribe({next:events=>{
   const busy=replay(events).runs.some(s=>!s.finished)
   const rows=events.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).map(e=>(e.payload as Change)?.lecture).filter((a):a is Activity=>!!a)
   set({busy,rows:busy?[]:rows})
  },error:()=>set({busy:true,rows:[]})})
  return ()=>sub.unsubscribe()
 },[])
 return state
}
export function activity(device:string,v:Lecture,payload:Partial<Activity>){
 return write(device,{lecture:{id:crypto.randomUUID(),videoId:v.id,version:v.lecture.version,...payload}})
}
export function Study({v,device,rows,seek,update}:{v:Lecture;device:string;rows:Activity[];seek:(n:number)=>void;update:(s:SrsState)=>Promise<void>}){
 const history=rows.filter(r=>r.videoId===v.id&&r.version===v.lecture.version)
 const ai=history.findLast(x=>x.items)
 const queued=history.findLast(x=>x.queued!==undefined)?.queued
 const [due,showDue]=useState<SrsState[]>([])
 const keyFor=(card:Card)=>'recall-'+v.id+'-'+card.segment+'-'+card.style
 useEffect(()=>{
  const sub=liveQuery(()=>db.srsStates.where('knowledgePointId').startsWith('recall-'+v.id+'-').toArray()).subscribe(showDue)
  return ()=>sub.unsubscribe()
 },[v.id])
 const items=(ai?.items||signals(v)).filter(x=>valid(v,x))
 const cards=(history.findLast(x=>x.cards)?.cards||[]).filter(x=>valid(v,x))
 const [msg,tell]=useState(''),[working,lock]=useState(false)
 const controller=useRef<AbortController|null>(null)
 useEffect(()=>()=>controller.current?.abort(),[])
 const save=(data:Partial<Activity>)=>activity(device,v,data).catch(()=>tell('寫入失敗，請確認儲存空間'))
 async function run(){
  if(!v.segments.length)return
  const ctl=controller.current=new AbortController()
  lock(true)
  try{
   await save({queued:true})
   const result=await summarize(v,ctl.signal,tell)
   const manually=items.filter(x=>x.verification!=='pending')
   const selected=[...manually,...result.filter(r=>!manually.some(a=>a.segment===r.segment&&a.section===r.section&&a.concept===r.concept))]
   await save({items:selected,queued:false})
   tell(result.some(r=>r.note)?'已完成本機分析，請逐項比對原文。':'模型沒有可核對的新增內容，保留原文線索。')
  }catch{tell('未完成，已保留待分析工作。開啟 11434 的 qwen3:4b，核准本機網路後重試。')}
  finally{lock(false)}
 }
 async function schedule(card:Card,pass:boolean){
  const key=keyFor(card)
  const prev=await db.srsStates.get(key)
  if(prev&&Date.parse(prev.dueAt)>Date.now()){tell('這張卡已在複習排程內');return}
  const next=scheduleKnowledgePointReview(prev,{knowledgePointId:key,recallPassed:pass,variantQuestionCorrect:pass,usedHint:false,
   creditType:pass?'earned':'incorrect',exposureType:'seen_exact',nowIso:new Date().toISOString()}).nextState
  await update(next)
  if(!pass)await write(device,{ids:[key],note:{text:card.prompt+' · '+card.answer,why:['影音回想未通過']}})
  tell('已加入複習 · '+next.dueAt.slice(0,10))
 }
 function review(x:Insight,verification:Insight['verification']){
  let note=x.note
  if(verification==='verified'){
   const change=prompt('人工核對與訂正（原稿另外保留）',x.note||x.concept)
   if(!change)return
   try{note=clean(change,350)}catch{tell('請移除私有網址與路徑');return}
  }
  void save({items:items.map(r=>x===r?{...x,verification,note}:r)})
 }
 const generate=()=>{
  const list=drills(v,items)
  const kept=cards.filter(c=>c.approved)
  void save({cards:[...kept,...list.filter(c=>!kept.some(x=>x.style===c.style&&x.segment===c.segment))]})
  tell('有依據 '+list.length+'/9 類。缺少原文的題型暫不生成。')
 }
 return <section className="guide145">
 <b>授課整理與主動回憶</b>
 <div className="chooser"><button disabled={working||!v.segments.length} onClick={()=>void run()}>{queued?'待分析 · 重試':'本機 AI 分析'}</button>
 {working&&<button onClick={()=>controller.current?.abort()}>停止分析</button>}
 <button disabled={!v.segments.length} onClick={generate}>一鍵生成練習</button></div>
 <output>{msg}</output>
 <small>判定依據保留原文。AI 整理與口述線索分開，核對前不計分。{v.lecture.frames?'已分析授權畫面，圖表待核。':'無畫面分析。'}</small>
 {sections.map(name=>{
 const group=items.filter(r=>r.section===name)
 return <details key={name} open={name==='考試提示'}><summary>{name} · {group.length}</summary>
 {!group.length&&<small>目前沒有可核對的依據。</small>}
 {group.map((x,i)=><article key={i} className="media-item">
 <b>{x.note&&x.verification==='pending'?'AI 整理 · ':''}{name==='考試提示'?kinds[x.category]:x.concept}</b>
 <p>{x.concept}　{x.note}</p><blockquote>原稿 · {x.transcriptSnippet}</blockquote>
 <small>{x.course} · {x.reason} · {x.confidence} · {x.verification} · {x.basis} {x.page?'p.'+x.page:''}</small>
 <div className="chooser"><button onClick={()=>seek(x.startSec)}>{time(x.startSec)}–{time(x.endSec)}</button>
 <button onClick={()=>review(x,'verified')}>核對與訂正</button><button onClick={()=>review(x,'rejected')}>駁回</button></div>
 </article>)}</details>
 })}
 <strong>練習待審區 · {cards.length} 題</strong><small>{styles.join('、')}</small>
 {cards.map((c,i)=><article key={i} className="media-item">
 {due.filter(d=>d.knowledgePointId===keyFor(c)).map(d=><div key={d.knowledgePointId}>{!d.lastRecallPassed&&'錯題 · '}{Date.parse(d.dueAt)<=Date.now()?'今日到期':'下次複習 '+d.dueAt.slice(0,10)}</div>)}
 <b>生成練習 · {c.style} · {c.approved?'已核對':'待核對'}</b>
 <p>{c.prompt}</p>{c.choices.map(t=><label key={t}><input type={c.style==='多選'?'checkbox':'radio'} name={c.style}/>{t}</label>)}
 <details><summary>答案與解析</summary><p>{c.answer}</p><p>{c.explanation}</p>{c.why.map((t,j)=><p key={j}>{c.choices[j]} · {t}</p>)}
 <button onClick={()=>seek(c.startSec)}>回看 {time(c.startSec)} · {c.basis} {c.page||''}</button>
 {!c.approved?<button disabled={!!v.lecture.changed} onClick={()=>void save({cards:cards.map(x=>x===c?{...c,approved:true}:x)})}>我已核對來源與答案</button>:
 <div className="chooser">{[false,true].map(pass=><button key={String(pass)} onClick={()=>void schedule(c,pass).catch(()=>tell('排程未完成'))}>{pass?'記得 · 加入複習':'忘記 · 記入錯題與複習'}</button>)}</div>}</details></article>)}
 </section>
}
