import {useEffect,useState,useRef} from 'react'
import {type Sheet,type Answer,submit,write,toggle} from '../engines/coach'
import {db} from '../db/medatlasDb'
import type {Question} from '../types/models'

export const time=(ms:number)=>[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>('0'+n).slice(-2)).join(':')
export function Picture({q}:{q:Question}){
 return q.imageDataUrl&&/^data:image\/(?:jpeg|png|webp);base64,/i.test(q.imageDataUrl)?<img style={{maxWidth:'100%',maxHeight:'50vh'}} loading="lazy" src={q.imageDataUrl} alt="題圖"/>:null
}
export function CoachExam({sheet,device,done}:{sheet:Sheet;device:string;done:(r:Sheet)=>Promise<void>}){
 const current=useRef(structuredClone(sheet)),busy=useRef(false),persist=useRef(Promise.resolve()),last=useRef(Date.now())
 const [now,tick]=useState(Date.now()),[confirm,ask]=useState(false),[message,say]=useState(''),[locked,lock]=useState(false)
 const r=current.current,i=r.index,q=r.questions[i],a=r.answers[i],left=r.answers.filter(x=>!x.selected.length).length
 const retry=useRef(false)
 const storage='coach-time-'+device+'-'+r.id
 function count(){
  const now=Date.now(),a=r.answers[r.index]
  const dt=Math.max(0,Math.min(now,r.end||now)-last.current)
  if(last.current&&!busy.current&&!r.paused&&dt<5000)a.ms+=dt
  last.current=document.hidden?0:now
  try{localStorage.setItem(storage,JSON.stringify([r.index,a.ms,r.revision,a.opened]))}catch{/* Dexie checkpoints remain active */}
 }
 function update(patch:Partial<Answer>,index=r.index,pause=!!r.paused){
  if(busy.current||r.end&&Date.now()>=r.end)return
  count()
  const pos=r.index
  Object.assign(r.answers[pos],patch)
  r.index=index;r.paused=pause;r.revision=Math.max(r.revision+1,Date.now())
  r.answers[index].opened??=Date.now()
  const step={pos,index,answer:{...r.answers[pos]},paused:pause,revision:r.revision,id:r.id}
  persist.current=persist.current.then(async()=>{await write(device,{step})}).catch(e=>say('自動儲存失敗 · '+e))
  tick(Date.now());ask(false)
 }
 async function finish(){
  if(busy.current)return
  count();busy.current=true;lock(true)
  try{
   await persist.current
   const row={...r,finished:Math.min(Date.now(),r.end||Infinity)}
   await submit(row,device)
   const result=await db.syncEvents.get('finish-'+row.id)
   const stored=(result?.payload as {finish?:Sheet})?.finish
   if(!stored)throw Error('無法讀回交卷結果')
   try{localStorage.removeItem(storage)}catch{/* private mode */}
   await done(stored)
   }catch(e){retry.current=true;say('交卷儲存失敗，請確認可用空間並重試 · '+e);lock(false);busy.current=false}
 }
 useEffect(()=>{
  try{
   const [index,ms,rev,opened]=JSON.parse(localStorage.getItem(storage)||'[]')
   if(index===r.index&&rev===r.revision){r.answers[index].ms=Math.max(ms,r.answers[index].ms);r.answers[index].opened??=opened}
  }catch{/* use last IDB checkpoint */}
  if(document.hidden)last.current=0
  r.answers[r.index].opened??=Date.now()
  const ping=()=>{count();tick(Date.now());if(r.end&&Date.now()>=r.end&&!busy.current&&!retry.current)void finish()}
  const hide=()=>{ping();last.current=0}
  const timer=setInterval(ping,500)
  document.addEventListener('visibilitychange',ping);window.addEventListener('pagehide',hide);window.addEventListener('pageshow',ping)
  ping()
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',ping);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',ping);if(!busy.current)count()}
 },[])
 const expired=!!r.end&&now>=r.end
 return <section className="coach card stack-sm" aria-label="作答區">
 <div className="cbar"><b>{r.name} · {i+1} / {r.questions.length}</b><strong>{r.end?'剩餘 '+time(Math.max(0,r.end-now)):'已經過 '+time(now-r.start)}</strong>未答 {left}
 <button disabled={locked||expired} onClick={()=>update({},i,!r.paused)}>{r.paused?'恢復作答':'暫停作答'}</button></div>
 <small>本題有效時間 {time(a.ms)} · 自動儲存作答，請使用同一裝置續答。{r.end?'暫停及離開期間仍依截止時間交卷。':''}</small>
 {message&&<p role="alert">{message}</p>}
 {!r.paused&&!expired&&!locked&&<>
 <div className="cbar numbers">{r.answers.map((v,k)=><button key={k} aria-current={k===i} aria-label={'第 '+(k+1)+' 題'} onClick={()=>update({},k)}>{k+1}{v.flag?' ★':v.selected.length?' ✓':''}</button>)}</div>
 <h3>{q.stem}</h3><Picture q={q}/>
 {q.options.map(o=><button className="opt" key={o.label} aria-pressed={a.selected.includes(o.label)} onClick={()=>update({selected:q.scoringRule.type==='any_or_combo'?toggle(a.selected,o.label):a.selected.includes(o.label)?[]:[o.label]})}>{o.label}　{o.text}</button>)}
 <div className="cbar">信心{['猜測','有印象','非常確定'].map((v,k)=>{const lv=(k+1) as 1|2|3;const active=a.confidence===lv;return <button key={v} aria-pressed={active} onClick={()=>update({confidence:active?null:lv,isGuessed:active?false:lv===1})}>{v}</button>})}
 <button aria-pressed={!!(a.isStarred??a.flag)} onClick={()=>{const next=!(a.isStarred??a.flag);update({flag:next,isStarred:next})}}>{(a.isStarred??a.flag)?'★ 已標星（交卷後排入確認複習）':'☆ 稍後檢查（交卷時仍標星將排入複習）'}</button>
 <button disabled={!i} onClick={()=>update({},i-1)}>上一題</button><button disabled={i===r.questions.length-1} onClick={()=>update({},i+1)}>下一題</button></div>
 </>}
 {confirm?<div className="cbar"><strong>還有 {left} 題未答，{r.answers.filter(v=>v.flag).length} 題待檢查。</strong><button className="btn-primary" disabled={locked} onClick={()=>void finish()}>確認交卷</button><button onClick={()=>ask(false)}>返回</button></div>:<button disabled={locked} onClick={()=>ask(true)}>{locked?'正在儲存…':'交卷看解析'}</button>}
 </section>
}
