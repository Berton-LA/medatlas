import {CourseCard,PrimaryButton,SecondaryButton} from './Design'
import {useEffect,useState,useRef} from 'react'
import {liveQuery} from 'dexie'
import {events} from '../engines/coach'
import {db} from '../db/medatlasDb'
import {modules,stems,choices,correct,mechanism,why,history,persist,fresh,fact,type Session,type Result} from '../engines/pulStudy'
import {spirometry,vq,gases,mechanics} from '../engines/pulmonary'
import {Lab,Curve,dataOf,steps,result} from './PulLab'
import {PulSources,type LinkProps} from './PulSources'
import './pul.css'

type Start='recent'|'due'|'wrong'|'first'
type Entry={open:(mode:Start)=>void}
function useLog(){
 const [log,set]=useState<ReturnType<typeof history>&{due:number[];dates:string[]}>()
 useEffect(()=>{
  const sub=liveQuery(async()=>{
   const rows=await db.srsStates.bulkGet(modules.map((_,i)=>fact(i)))
   const dates=rows.map(r=>r?.dueAt||'')
   return {...history(await events()),dates,due:dates.flatMap((d,i)=>Date.parse(d)<=Date.now()?[i]:[])}
  }).subscribe(set)
  return ()=>sub.unsubscribe()
 },[])
 return log
}
export function PulEntry({open}:Entry){
 const log=useLog()
 return <CourseCard code="BPUL" title="呼吸系統 I" info="六個互動單元，每輪一題" done={new Set(log?.done.map(r=>r.unit)).size} total={modules.length} recent={!log?'載入進度中…':log.recent?'最近 · '+modules[log.recent.unit]:'尚未開始'}>
 <PrimaryButton onClick={()=>open('first')}>開始呼吸實驗</PrimaryButton>
 <SecondaryButton disabled={!log?.recent} onClick={()=>open('recent')}>繼續學習</SecondaryButton>
 <SecondaryButton disabled={!log?.due.length} onClick={()=>open('due')}>到期複習 · {log?.due.length||0}</SecondaryButton>
 <SecondaryButton disabled={!log?.errors.length} onClick={()=>open('wrong')}>錯題練習 · {log?.errors.length||0}</SecondaryButton>
 </CourseCard>
}
function task(s:Session){
 const [a,b,c,d,e,f]=dataOf(s)
 const q=(stem:string,answer:string,options:string[]=[],reason='觀念',numeric=false)=>({stem,answer,options,reason,numeric})
 switch(s.unit){
  case 0:return q('從近端到遠端，依序點選四站。第 3 站沒有軟骨，第 4 站薄壁緊貼微血管。','氣管 → 主支氣管 → 細支氣管 → 肺泡',['細支氣管','肺泡','氣管','主支氣管'],'定位')
  case 1:return q('VT '+a+' mL，VD '+b+' mL，每分鐘 '+c+' 次。請填肺泡通氣量（L/min，保留兩位小數）。',String(+mechanics(a,b,c,d,e).alveolar.toFixed(2)),[],'公式',true)
  case 2:{
   const pattern=spirometry(a,b,c,d,s.values[4]??undefined,s.values[5]??undefined).pattern
   const answer=pattern.includes('需補')?'需補 TLC 才能判定限制成分':pattern
   return q('FEV₁ '+a+' L，FVC '+b+' L，比值 LLN '+c+'，FVC LLN '+d+' L，TLC '+(s.values[4]??'缺')+' L，下限 '+(s.values[5]??'缺')+' L。最符合哪一型態？',answer,
    ['比值及 FVC 均未低','阻塞型通氣障礙','限制型通氣障礙','混合型通氣障礙','低 FVC 但 TLC 未低，非特異型態','需補 TLC 才能判定限制成分'],'圖形')
  }
  case 3:return q('A 區通氣 '+a+'、灌流 '+b+' L/min，與 0.8 參考比較，判讀圖中 A 區。',vq(a,b).label,['參考 V/Q','低 V/Q','高 V/Q','分流極限','死腔極限','未定義'],'圖形')
  case 4:return q('FiO₂ '+a+(s.mode?'（小數）':'%')+'，PB '+b+'，PH₂O '+c+'，PaCO₂ '+d+'，R '+e+'。填入 PAO₂（mmHg，保留兩位小數）。',String(+gases(a,s.mode?'fraction':'%',b,c,d,e,f).alveolar.toFixed(2)),[],'單位',true)
  default:{
   const t=steps(s)[2]
   return q('pH '+a+'，PaCO₂ '+b+' mmHg，HCO₃⁻ '+c+' mmol/L。'+t.title,t.answer,t.options,'代償')
  }
 }
}
export const references=[
 ['氣道組織','https://www.ncbi.nlm.nih.gov/sites/books/NBK534789/'],['支氣管','https://www.ncbi.nlm.nih.gov/sites/books/NBK537353/'],
 ['通氣量','https://www.ncbi.nlm.nih.gov/sites/books/NBK482501/'],['呼吸力學','https://pmc.ncbi.nlm.nih.gov/articles/PMC8360707/'],
 ['MSD 流量容積環','https://www.msdmanuals.com/professional/pulmonary-disorders/tests-of-pulmonary-function-pft/airflow%2C-lung-volumes%2C-and-flow-volume-loop'],['ERS / ATS 2022','https://pubmed.ncbi.nlm.nih.gov/34949706/'],['V/Q 與肺泡氣體','https://www.ncbi.nlm.nih.gov/sites/books/NBK526127/'],
 ['低血氧機轉','https://pmc.ncbi.nlm.nih.gov/articles/PMC5234199/'],['酸鹼與 AG','https://pmc.ncbi.nlm.nih.gov/articles/PMC12067511/'],
 ['MSD 代償表','https://www.msdmanuals.com/professional/multimedia/table/primary-changes-and-compensations-in-simple-acid-base-disorders']
]
type Course=LinkProps&{mode:Start;station:()=>void;resume?:Session;remember:(s:Session)=>void}
export function PulCourse(p:Course){
 const log=useLog()
 const [s,set]=useState<Session>(),[given,answer]=useState(''),[err,say]=useState(''),[busy,wait]=useState(false)
 const pending=useRef<Session|null>(null)
 const save=(draft:Session)=>void persist(p.device,{draft}).catch(e=>say(String(e)))
 const flush=()=>{if(pending.current)save(pending.current);pending.current=null}
 useEffect(()=>()=>flush(),[])
 useEffect(()=>{
  if(!log||s)return
  const next=p.resume||((p.mode==='recent'&&log.recent)||fresh(p.mode==='wrong'?log.errors[0]||0:p.mode==='due'?log.due[0]||0:0))
  set(next);p.remember(next)
 },[log])
 useEffect(()=>{const t=setTimeout(flush,400);return ()=>clearTimeout(t)},[s])
 if(!s||!log)return <p>讀取本機練習…</p>
 const u=s.unit,done=log.done.find(r=>r.id===s.id)
 const patch=(x:Partial<Session>)=>{
  const next={...s,...x}
  if(!done)pending.current=next
  set(next);p.remember(next);answer('');say('')
 }
 const select=(next:Session)=>{
  flush();set(next);p.remember(next);answer('');say('');p.choose('')
  requestAnimationFrame(()=>document.querySelector('.pul-title')?.scrollIntoView({block:'start'}))
 }
 const restart=(i=u)=>select({...fresh(i),lecture:s.lecture,...(i===u?{key:s.key}:{})})
 let t:ReturnType<typeof task>|undefined
 try{if(u)result(s);t=task(s)}catch{/* lab reports missing values */}
 async function finish(){
  if(!t||!s||!given.trim()||busy||done)return
  wait(true);pending.current=null
  const ok=t.numeric?Number.isFinite(+given)&&Math.abs(+given-Number(t.answer))<.005:given===t.answer
  const item:Result={...s,ok,at:new Date().toISOString(),answer:t.answer,given,reason:ok?'':t.reason,explain:mechanism[s.unit]}
  try{if(!await persist(p.device,{result:item}))say('此輪已有紀錄，已保留第一次交卷。')}
  catch(e){say(String(e))}finally{wait(false)}
 }
 const due=log.dates[u]
 return <main className="pul">
 <header className="pul-title"><small>M125　/　BPUL　/　PUL</small><h1>呼吸系統 I</h1>
 <p>自編教學 · 每輪一題。示例只更新獨立複習排程，不計入正式題庫。模型用於理解生理，不能用於個別診療。</p></header>
 <nav className="pul-row" aria-label="呼吸實驗">{modules.map((x,i)=><button key={x} aria-pressed={u===i} onClick={()=>select(log.drafts.findLast(z=>z.unit===i&&z.lecture===s.lecture)||{...fresh(i),lecture:s.lecture})}>0{i+1}　{x}</button>)}</nav>
 <article className="pul-card"><div className="pul-row"><h2>{modules[u]}</h2><button onClick={()=>restart()}>重設情境</button>{!u&&<button onClick={p.station}>前往組織切片圖庫</button>}</div>
 {s.predict<0?<><h3>先預測 · {stems[u]}</h3><div className="pul-row">{choices[u].map((x,i)=><button key={x} onClick={()=>patch({predict:i})}>{x}</button>)}</div></>:<>
 {(!s.open||done)&&<>
 <div className="pul-note"><b>{s.predict===correct[u]?'預測命中':'再想一想'} · {stems[u]}</b><p>你選了「{choices[u][s.predict]}」。{mechanism[u]}</p></div>
 <h3>{done?'交卷時的設定與解析':'試著改變條件'}</h3>
 <Lab key={s.id+String(!!done)} s={s} patch={done?()=>{}:patch} review={!!done}/>
 {!done&&<button className="pul-main" disabled={!t} onClick={()=>patch({open:true})}>遮答回想</button>}</>}
 {s.open&&t&&!done&&<><h3>遮答練習 · {t.stem}</h3>
 {u===3&&<Curve pts={[[0,0],[1,s.values[0]!],[2,s.values[1]!]]} x="1 通氣　2 灌流" y="A 區 L/min"/>}
 {t.numeric?<label>填入數值<input type="number" step="any" value={given} onChange={e=>answer(e.target.value)}/></label>:<div className="pul-row">{t.options.map(x=><button key={x} disabled={!u&&given.includes(x)} aria-pressed={given===x} onClick={()=>answer(u?x:given?given+' → '+x:x)}>{x}</button>)}</div>}
 {!u&&<p>{given} <button onClick={()=>answer('')}>清空順序</button></p>}
 <div className="pul-row"><button onClick={()=>patch({open:false})}>返回操作</button>
 <button className="pul-main" onClick={()=>void finish()} disabled={!given||busy||!u&&given.split(' → ').length!==4}>示例交卷</button></div></>}
 {done&&<section className="pul-note"><h3>{done.ok?'答對了':'待複習'} · 已交卷</h3><p>{t?.stem}</p>
 <p>你的答案　{done.given}　正解　{done.answer}</p><p>{done.explain}</p>
 {!done.ok&&<div className="pul-row">我的錯因{why.map(x=><button key={x} aria-pressed={done.reason===x} onClick={()=>void persist(p.device,{reason:{id:done.id,name:x}}).catch(e=>say(String(e)))}>{x}</button>)}</div>}
 <p>FSRS · {due?new Date(due).toLocaleString():'尚無排程'}。同一單元每日最多排程一次，到期前重練保留紀錄。</p>
 <button onClick={()=>restart()}>再練一次</button> <button className="pul-main" onClick={()=>restart((u+1)%modules.length)}>下一單元</button></section>}
 </>}<output>{err}</output></article>
 {(!s.open||done)&&<><details className="pul-card"><summary>公式依據與適用限制</summary><p>本組使用教學預設值。0.8 只作比較點。代償採 MSD 表的近似區間，呼吸性變化由 40 mmHg、24 mmol/L 起算，不能據此單獨確定病程。各實驗室下限與替代公式可能不同。</p>
 <div className="pul-row">{references.map(([name,url])=><a target="_blank" rel="noreferrer" key={name} href={url}>{name} ↗</a>)}</div></details>
 <details className="pul-card"><summary>練習紀錄 · {log.done.length} 輪 · {log.errors.length} 個單元待複習</summary>
 {log.done.map(r=><p key={r.id}><button onClick={()=>select(r)}>{modules[r.unit]} · {new Date(r.at).toLocaleString()} · {r.ok?'答對':r.reason}</button></p>)}</details>
 <PulSources key={s.id} p={p} s={s} patch={patch}/></>}
 </main>
}
