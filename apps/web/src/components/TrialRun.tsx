import {useState,useEffect,useRef} from 'react'
import {TraceBack} from './PracticalCoach'
import {Lens} from './AtlasLens'
import {ensureFresh,renderCard,results,probeStation,record,type Card,type Trial} from '../engines/studio'
import {names,type Spec,type XY} from '../engines/atlasTargets'
import {validPin} from '../engines/ospeScope'
import {owner} from '../engines/occlusion'

export type Round={deck:Card[];mode:string;account:string;seconds:number;check:boolean}
export const pinLink=(c:Card)=>'?audit=gallery&quick=1&group='+encodeURIComponent(c.group)
export function TrialRun({run,close}:{run:Round;close:()=>void}){
 const {deck,mode,account,seconds,check}=run
 const [rows,save]=useState<Trial[]>([]),[value,answer]=useState(''),[point,tap]=useState<XY>(),[msg,report]=useState(''),[busy,lock]=useState(false)
 const [frame,paint]=useState<Spec>(),[start,begin]=useState(0),[left,tick]=useState(seconds),[seen,see]=useState(0)
 const [done,finish]=useState(false),[errors,hide]=useState<string[]>([])
 const current=deck[rows.length],total=rows.filter(x=>x.ok).length
 const frames=useRef(new Map<string,Promise<Spec>>()),stats=useRef<number[]>([]),gate=useRef(false)
 const reverse=mode==='reverse'||mode==='mixed'&&rows.length%2===1&&!!current?.zones.length
 const next=useRef<(timeout?:boolean)=>void>(()=>{})
 useEffect(()=>{
  let active=true
  const start=performance.now()
  if(!current)return
  const load=(c:Card)=>{
   const key=JSON.stringify([c.s.id,c.s.sha256,c.view?.plate,c.view?.masks,c.view?.crop])
   const pending=frames.current.get(key)||renderCard(c)
   frames.current.set(key,pending)
   return pending
  }
  load(current).then(s=>{
   if(active&&owner()===account){
    paint(s);see(start)
    if(deck[rows.length+1])void load(deck[rows.length+1]).catch(()=>{})
   }
  }).catch(()=>{if(active)report('無法安全顯示圖版，請返回重算')})
  return()=>{active=false}
 },[current,deck,rows,account])
 useEffect(()=>{
  if(!seconds||!start||!current||done||busy)return
  const timer=setInterval(()=>{
   const rest=seconds-(performance.now()-start)/1000
   tick(Math.max(0,Math.ceil(rest)))
   if(rest<=0)next.current(true)
  },100)
  return()=>clearInterval(timer)
 },[start,current,done,busy,seconds])
 async function submit(timeout=false){
  if(!current||!start||gate.current||busy||owner()!==account)return
  gate.current=true
  const attempt=results(current,reverse,value,point,Math.round(performance.now()-start)/1000,timeout)
  if(check)attempt.checks=probeStation(current,reverse)
  const list=[...rows,attempt]
  if(list.length===deck.length){
   lock(true)
   try{
    await ensureFresh(deck,account)
    await record(check?'驗收':'練習',{mode,list,loads:stats.current,seconds},account)
    finish(true)
   }catch{report('版本變動或無法儲存，未登記結果，請返回重算');begin(0);lock(false);return}
   lock(false)
  }
  begin(0);paint(undefined);tap(undefined);answer('');tick(seconds);save(list);gate.current=false
 }
 next.current=t=>void submit(t)
 async function flag(i:number){
  await record('回報',{id:deck[i].p.id},account)
  hide(old=>[...old,deck[i].p.id])
 }
 if(owner()!==account)return <p>帳號已切換，請重新整理</p>
 return <main className="field atl study">
 <nav><strong>{check?'流程驗收 · 自動空白作答':'AI 輔助練習'} · 未經人工核准</strong>　獨立紀錄，不計入正式成績
 <button onClick={close}>{done?'返回題庫':'離開本輪'}</button></nav>
 {msg&&<p role="alert">{msg}</p>}
 {!done&&current&&<section className="card stack-sm">
 <h2>第 {rows.length+1} / {deck.length} 站　{seconds?left+' 秒':'不限時'}</h2>
 <p>{reverse?'在圖上點選 '+names(current.p).join(' / ')+' 的一處候選位置。僅比對有依據的局部區域，其他位置仍待核對。':'箭尖指向什麼？請填中文或英文名稱。'}</p>
 {frame?<Lens key={current.p.id} s={frame} raw clip={current.view?.crop} onReady={()=>{
   if(start||!seen)return
   stats.current.push(Math.round(performance.now()-seen));begin(performance.now())
 }} targets={reverse?[]:[current.p]} forceMany cursor={point?[point]:[]} onDraw={!check&&reverse?(_,t)=>{if(validPin(t))tap(t)}:undefined}/>:<p>準備遮字圖…</p>}
 {!check&&!reverse&&<input aria-label="構造名稱" placeholder="輸入名稱" autoComplete="off" value={value} onChange={e=>answer(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)void submit()}}/>}
 {!check&&<button className="study-cta" disabled={!start||busy} onClick={()=>void submit()}>{rows.length===deck.length-1?'交卷看解析':'下一站'}</button>}
 {check&&<p>依序載入遮字實圖，每站自動計時，驗收紀錄獨立保存。</p>}
 </section>}
 {done&&<>
 <h2>{check?'驗收完成 · 判分自檢通過 '+rows.filter(r=>r.checks&&Object.values(r.checks).every(Boolean)).length:'練習結果 · 命中候選 '+total} / {rows.length}</h2>
 {!check&&['B','C'].map(t=>{const list=rows.filter(r=>r.tier===t);return list.length?<p key={t}>{t==='B'?'B 教材練習分數':'C 候選命中'} {list.filter(r=>r.ok).length} / {list.length} · 尚未核准，不計正式成績</p>:null})}
 {check&&<p>每站以已載入的題目測試相符、不符及空白三種輸入。下方逾時為刻意留白。結果僅供檢查程式，不能證明醫學答案正確。</p>}
 <p>候選可能有誤。反向定位只檢查建議區域，未命中可回報。下方可對照實際圖面與來源。</p>
 {rows.map((r,i)=>{
 const c=deck[i]
 return <details key={r.id} className="card" open={i===0}>
 <summary>{i+1} · {r.reason} · {r.label} · {r.seconds} 秒</summary>
 {r.checks&&<p>相符 {r.checks.positive?'✓':'×'}　不符 {r.checks.negative?'✓':'×'}　空白 {r.checks.blank?'✓':'×'}</p>}
 <p>作答　{r.value||(r.point?'已點選':'空白')}　{c.evidence} · {c.s.sourceMaterialTitle} p.{c.s.sourcePageOrSlideNum}</p>
 <p>{c.p.identificationClues} {c.p.differentialPoints}</p>
 <p>{c.view?.note}</p><TraceBack s={c.s} p={c.p}/>
 <button disabled={errors.includes(r.id)} onClick={()=>void flag(i)}>{errors.includes(r.id)?'已隔離':'回報疑義並暫停此題'}</button> <a href={pinLink(c)}>核對與修正</a>
 <View c={c} point={r.point}/>
 </details>
 })}
 </>}
 </main>
}
// Keys are the checked, immutable cards from a single inventory pass.
export function View({c,point,initial=false,cache}:{initial?:boolean;c:Card;point?:XY;cache?:Map<Card,Promise<Spec>>}){
 const [open,show]=useState(initial),[s,image]=useState<Spec>()
 useEffect(()=>{
  if(!open)return
  let ok=true
  const pending=cache?.get(c)??renderCard(c)
  if(cache){
   cache.delete(c);cache.set(c,pending)
   if(cache.size>8)cache.delete(cache.keys().next().value!)
  }
  pending.then(b=>{if(ok)image(b)}).catch(()=>{cache?.delete(c);if(ok)image(undefined)})
  return()=>{ok=false}
 },[c,open,cache])
 return <div><button onClick={()=>show(!open)}>{open?'收合':'比較原圖及考圖'}</button>
 {open&&<div className="study-pair">
 <Lens s={c.s} raw targets={[c.p]} forceMany/>
 {s&&<Lens s={s} raw clip={c.view?.crop} forceMany targets={[c.p]} cursor={point?[point]:[]} suggestions={c.zones}/>}
 </div>}</div>
}
