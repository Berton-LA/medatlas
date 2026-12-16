import {useMemo,useState,useRef,useDeferredValue,lazy,Suspense,useEffect} from 'react'
import {type Props} from './QuestionBankCenter'
import {type Row,type Journal,type Sheet,type Tag,type Prefs,write,catalogue,begin,sample,uniq,group,sources,dimensions,median,toggle,canonical} from '../engines/coach'
import {type Query,empty,filters,select,order} from '../engines/coachQuery'
import {card} from '../engines/coachExport'
import {type Save,useJournal,BatchNotes,Exporter} from './CoachNotes'
import {CoachExam} from './CoachExam'
import {PageEvidence} from './PageEvidence'
import {Detail,Hit} from './CoachDetail'
import {History} from './CoachHistory'
import {TaggedStations} from './CoachStation'
import {Chapter} from './CoachChapter'

const Stats=lazy(()=>import('./CoachStats').then(m=>({default:m.Stats})))
const tabs=['智慧組卷','章節複習','題庫搜尋','模擬考','我的錯題本','我的標籤','學習分析','歷次考試','題庫管理與匯出']
function Multi({title,list,values,change}:{title:string;list:string[];values:string[];change:(v:string[])=>void}){
 return <details><summary>{title} · {values.length||'全部'}</summary>
 <div className="cbar choices">{list.map(k=><button key={k} aria-pressed={values.includes(k)} onClick={()=>change(toggle(values,k))}>{k}</button>)}</div></details>
}
function Manage({tag,tags,save}:{tag:Tag;tags:Tag[];save:Save}){
 const [name,set]=useState(tag.name),[color,tint]=useState(tag.color),[merge,pick]=useState('')
 return <div className="cbar"><input value={name} aria-label={'名稱 '+tag.name} onChange={e=>set(e.target.value)}/><input type="color" value={color} onChange={e=>tint(e.target.value)}/>
 <button disabled={!name.trim()||tags.some(t=>t.id!==tag.id&&t.name===name.trim())} onClick={()=>void save({tag:{...tag,name:name.trim(),color}})}>更新</button>
 <select value={merge} onChange={e=>pick(e.target.value)}><option value="">移除標籤</option>{tags.filter(t=>t.id!==tag.id).map(t=><option value={t.id} key={t.id}>併入 {t.name}</option>)}</select>
 <button onClick={()=>void save({tag:{...tag,removed:true,merge}})}>{merge?'合併':'移除'}</button></div>
}
function Config({p,change,save}:{p:Prefs;change:(v:Partial<Prefs>)=>void;save:Save}){
 return <details open><summary>組卷設定</summary>
 <div className="cbar">題數{[5,10,20,40,60,80,100].map(n=><button key={n} aria-pressed={p.size===n} onClick={()=>change({size:n})}>{n}</button>)}<input aria-label="自訂題數" type="number" min="1" value={p.size||''} onChange={e=>change({size:+e.target.value})}/></div>
 <div className="cbar">分鐘{[0,5,10,15,30,60,90,120].map(n=><button key={n} aria-pressed={p.minutes===n} onClick={()=>change({minutes:n})}>{n||'不限時'}</button>)}<input aria-label="自訂分鐘" type="number" min="0" step="any" value={p.minutes} onChange={e=>change({minutes:+e.target.value})}/></div>
 <div className="cbar"><input placeholder="配額如 生物化學=3,免疫學=2" value={p.quotas} onChange={e=>change({quotas:e.target.value})}/>
 <label><input type="checkbox" checked={p.weighted} onChange={e=>change({weighted:e.target.checked})}/>弱點加權隨機</label><button onClick={()=>void save({prefs:p})}>儲存組卷設定</button></div>
 <details><summary>優先權與個人考期</summary><div className="cbar"><input type="date" value={p.exam} onChange={e=>change({exam:e.target.value})}/>{dimensions.map((label,i)=><label key={i}>{label}<input type="number" value={p.weights[i]} min="0" onChange={e=>change({weights:p.weights.map((n,k)=>k===i?Math.max(0,+e.target.value):n)})}/></label>)}</div></details>
 </details>
}
export function CoachHub({props,classic}:{props:Props;classic:()=>void}){
 const {j,error}=useJournal()
 return j?<Hub props={props} j={j} classic={classic}/>:<p>{error||'正在載入題庫…'}</p>
}
function Hub({props,j,classic}:{props:Props;j:Journal;classic:()=>void}){
 const route=props.route
 const [tab,tabTo]=useState(route?.page??(props.initialMode==='mock_exam'?3:0)),[query,set]=useState<Query>({...empty,status:route?.status||'全部'})
 const [options,configure]=useState(j.prefs),[checked,mark]=useState<string[]>([]),[expanded,expand]=useState(route?.cardQuestion||''),[hold,reserve]=useState(false)
 const [msg,tell]=useState(''),[page,turn]=useState(0),[name,title]=useState(''),[active,review]=useState<Sheet>()
 const [subset,narrow]=useState<Set<string>|undefined>(route?.cardQuestion?new Set([route.cardQuestion]):undefined),busy=useRef(false)
 const pending=j.runs.find(r=>!r.finished)
 const {questions,examPapers,knowledgePoints,attempts,srsStates,deviceId}=props
 const save:Save=async c=>{try{await write(deviceId,c);tell('已儲存')}catch(e){tell('儲存失敗 · '+e);throw e}}
 const rows=useMemo(()=>pending?[]:catalogue(questions,examPapers,knowledgePoints,attempts,srsStates,j),[questions,examPapers,knowledgePoints,attempts,srsStates,j,pending])
 const [media,filterMedia]=useState(route?.video||route?.slide)
 const [linked,link]=useState(route?.material)
 const regular=useMemo(()=>rows.filter(r=>!r.hold&&(!media||(route?.video?r.q.linkedBookmarkId===media||r.note.video===media:r.note.slide?.id===media&&r.note.slide.hash===route?.digest))&&(!linked||r.q.sourceMaterialId===linked&&(!r.q.sourcePageNum||r.q.sourcePageNum===route?.at)||r.note.ref?.id===linked&&r.note.ref.page===route?.at)),[rows,linked,route?.at,media,route?.video,route?.digest])
 const courses=useMemo(()=>uniq(regular.flatMap(r=>r.courses)),[regular]),chapters=useMemo(()=>uniq(regular.flatMap(r=>r.chapters)),[regular])
 const q=useDeferredValue(query)
 const filtered=useMemo(()=>select(regular.filter(r=>!subset||subset.has(r.q.id)),q),[q,regular,subset])
 const chosen=useMemo(()=>{const ids=new Set(checked);return checked.length?filtered.filter(r=>ids.has(r.q.id)):filtered},[filtered,checked])
 const pool=useMemo(()=>hold&&tab===3?rows.filter(r=>r.hold&&r.usable&&(!query.from||Number(r.paper?.year)>=+query.from)&&(!query.to||Number(r.paper?.year)<=+query.to)&&(!query.sitting||r.paper?.termOrSession.includes(query.sitting))):chosen.filter(r=>r.usable),[hold,tab,rows,query,chosen])
 const count=useMemo(()=>new Set(pool.map(r=>canonical(r.q))).size,[pool])
 const concepts=useMemo(()=>uniq(regular.flatMap(r=>r.concepts)),[regular])
 const change=(v:Partial<Query>)=>{turn(0);mark([]);set({...query,...v})}
 const config=(v:Partial<Prefs>)=>configure({...options,...v})
 function go(i:number){tabTo(i);turn(0);expand('');reserve(false);review(undefined);tell('');narrow(undefined);mark([]);set({...empty,status:i===4?'所有錯題':'全部',sort:i===4?order[1]:order[0]})}
 const start=async(list:Row[],self=true,all=false)=>{
  if(busy.current||pending)return
  try{
   busy.current=true
   const pref=all?{...options,size:list.length,quotas:''}:options
   if(!Number.isInteger(pref.size)||pref.size<1||pref.minutes<0||!Number.isFinite(pref.minutes))throw Error('請檢查題數與時間')
   const items=sample(list.filter(r=>!self||!r.hold),pref)
   if(!items.length||!pref.quotas&&items.length<pref.size)throw Error('去重後有 '+items.length+' 題可用，請調低題數或放寬條件')
   const scope=uniq(items.flatMap(r=>r.chapters)).join('、')
   const sheet=begin(name.trim()||(self?'自主練習':'自訂模考'),self,items.map(r=>r.q),items.map(r=>r.paths),self?0:pref.minutes,scope)
   await save({sheet,prefs:options});window.scrollTo(0,0)
  }catch(e){tell(String(e))}finally{busy.current=false}
 }
 const similar=(r:Row)=>{
  const item=regular.find(x=>x.usable&&!x.last&&canonical(x.q)!==canonical(r.q)&&x.concepts.some(c=>r.concepts.includes(c)))
  if(item)void start([item],true,true);else tell('沒有相同考點的未見題。請先補充題庫或分類。')
 }
 const [reviewSet,setReview]=useState<Sheet>()
 const finish=async(r:Sheet)=>{setReview(r);await props.onRefreshFromDb?.();window.scrollTo(0,0)}
 useEffect(()=>{if(reviewSet&&!pending){go(7);review(reviewSet);setReview(undefined)}},[reviewSet,pending])
 const focus=(list:Row[])=>{go(2);narrow(new Set(list.map(r=>r.q.id)))}
 if(pending)return <CoachExam key={pending.id} sheet={pending} device={deviceId} done={finish}/>
 const limit=20
 return <section className="coach card stack-sm">
 <div className="cbar cnav">{tabs.map((v,i)=><button key={i} aria-pressed={tab===i} onClick={()=>go(i)}>{v}</button>)}<button onClick={classic}>原題庫與國考匯入</button></div>
 {tab===2&&!hold&&<PageEvidence jump={props.onJumpToMaterial}/>}
 {route?.cardQuestion&&subset&&<div>遮蔽卡關聯題 · {filtered.length} 題 <button onClick={()=>narrow(undefined)}>解除範圍</button></div>}
 {media&&<div>{route?.video?'影片書籤':'指定切片'}相關題庫 · {regular.length} 題 <button onClick={()=>filterMedia(undefined)}>解除連結範圍</button></div>}
 {linked&&<div>教材 p.{route?.at} · 含同教材尚無頁碼的候選 <button onClick={()=>link(undefined)}>解除教材範圍</button></div>}
 {msg&&<div role="status">{msg}</div>}
 {tab===7?<History j={j} props={props} active={active} open={review} save={save} start={r=>void start(r,false,true)} similar={similar}/>:tab===6?
 <Suspense fallback="正在計算…"><Stats rows={regular} real={props.realExamRecords} j={j} save={save} view={focus}/></Suspense>:<>
 {tab===5&&<details><summary>管理標籤、顏色與合併</summary>{j.tags.map(t=><Manage key={t.id} tag={t} tags={j.tags} save={save}/>)}</details>}
 {tab===3&&<label><input type="checkbox" checked={hold} onChange={e=>reserve(e.target.checked)}/>僅使用保留模考卷 · 只按年度及考次組卷，交卷前隱藏試題清單</label>}
 {!hold&&<>
 <div className="cbar"><input className="search" value={query.text} aria-label="全文搜尋" placeholder="搜尋題目、選項、考次、筆記或知識點" onChange={e=>change({text:e.target.value})}/>
 <select value={query.any?'OR':'AND'} onChange={e=>change({any:e.target.value==='OR'})}><option value="AND">全部符合</option><option value="OR">任一符合</option></select>
 <select aria-label="作答狀態" value={query.status} onChange={e=>change({status:e.target.value})}>{filters.map(v=><option key={v}>{v}</option>)}</select>
 <select aria-label="排序" value={query.sort} onChange={e=>change({sort:e.target.value})}>{order.map(v=><option key={v}>{v}</option>)}</select>
 <button onClick={()=>go(tab)}>重設條件</button></div>
 <div className="cgrid"><Multi title="多科目" list={courses} values={query.courses} change={courses=>change({courses})}/>
 <Multi title="多章節" list={chapters} values={query.chapters} change={chapters=>change({chapters})}/></div>
 <details open={tab===5}><summary>個人與系統標籤 · {query.tags.length} 個條件</summary>
 <div className="cbar"><button onClick={()=>change({either:!query.either})}>{query.either?'OR 任一':'AND 全部'}</button>
 {uniq([...j.tags.map(t=>t.name),'高信心答錯','猜對但不熟','反覆答錯','已經精熟']).map(t=><button key={t} aria-pressed={query.tags.includes(t)} onClick={()=>change({tags:toggle(query.tags,t)})}>{t}</button>)}</div>
 <Multi title="NOT 排除" list={uniq([...j.tags.map(t=>t.name),...regular.flatMap(r=>r.auto)])} values={query.exclude} change={exclude=>change({exclude})}/></details></>}
 <details open={tab===3}><summary>年度、考次、來源與考點</summary><div className="cbar">
 <input type="number" placeholder="起年" value={query.from} onChange={e=>change({from:e.target.value})}/><input type="number" placeholder="迄年" value={query.to} onChange={e=>change({to:e.target.value})}/>
 <input placeholder="考次" value={query.sitting} onChange={e=>change({sitting:e.target.value})}/>
 {!hold&&<><select aria-label="題目來源" value={query.source} onChange={e=>change({source:e.target.value})}><option value="">所有來源</option>{Object.entries(sources).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
 <input list="ckp" placeholder="指定知識點" value={query.concept} onChange={e=>change({concept:e.target.value})}/><datalist id="ckp">{concepts.slice(0,500).map(k=><option value={k} key={k}/>)}</datalist></>}</div></details>
 {tab===5&&props.stationCourse&&<TaggedStations j={j} tags={query.tags} exclude={query.exclude} either={query.either} open={props.stationCourse}/>}
 {tab===1&&<div className="cgrid">{[...group(filtered,r=>r.chapters)].map(([title,l])=><Chapter key={title} rows={l} title={title} start={l=>void start(l,true,true)}/>)}</div>}
 {tab===0&&<div className="cbar">依實測時間補強{[5,10,15,25,45].map(n=><button key={n} onClick={()=>{
 const ms=median(attempts.filter(a=>a.measured&&a.durationMs>0).map(a=>a.durationMs))
 if(!ms){tell('尚無有效作答時間，先練一題即可估計');if(pool.length)void start(pool.slice(0,1),true,true);return}
 void start(pool.slice(0,Math.max(1,Math.floor(n*60000/ms))),true,true)
 }}>{n} 分鐘</button>)}</div>}
 <details open={tab===3||tab===0}><summary>抽題、限時與配額</summary>
 <input placeholder="考試名稱" value={name} onChange={e=>title(e.target.value)}/><Config p={options} change={config} save={save}/></details>
 <div className="cbar"><b data-testid="pool">可用 {count} 題</b>
 {!hold&&<><button disabled={!count} onClick={()=>void start(pool,true)}>依設定練習</button><button disabled={!count} onClick={()=>void start(pool,true,true)}>練習目前題組</button></>}
 <button className="btn-primary" disabled={!count} onClick={()=>void start(pool,false)}>開始自訂模考</button>
 {!hold&&<><button onClick={()=>mark(filtered.map(r=>r.q.id))}>全選結果</button><button onClick={()=>mark([])}>取消選取 · {checked.length}</button></>}</div>
 {!hold&&<>
 {!!checked.length&&<BatchNotes ids={checked} j={j} save={save}/>}
 <Exporter cards={()=>pool.map(card)}/>
 <small>符合 {filtered.length} 題。未核准、無有效答案、保留卷及測試資料不納入一般組卷。未勾選時使用所有篩選結果。</small>
 <div className="cbar"><button disabled={!page} onClick={()=>turn(page-1)}>上一頁</button>{page+1} / {Math.max(1,Math.ceil(filtered.length/limit))}<button disabled={(page+1)*limit>=filtered.length} onClick={()=>turn(page+1)}>下一頁</button></div>
 {filtered.slice(page*limit,page*limit+limit).map(r=><article className="bankrow" key={r.q.id}>
 <small>{r.chapters.join(' · ')}　{r.q.yearSessionLabel}　{r.usable?'':'待核准'}　系統 · {r.auto.join('、')||'—'}　手動 · {r.manual.join('、')||'—'}</small>
 <div className="cbar"><input type="checkbox" aria-label={'選取 '+r.q.id} checked={checked.includes(r.q.id)} onChange={()=>mark(toggle(checked,r.q.id))}/>
 <button className="stem" disabled={!r.usable} onClick={()=>expand(expanded===r.q.id?'':r.q.id)}><Hit s={r.q.stem} text={q.text}/></button></div>
 <small>推薦依據　{r.why.join('、')||'符合篩選'} · 國考考點最多 {r.frequency} 題</small>
 {expanded===r.q.id&&<Detail text={q.text} r={r} j={j} props={props} save={save} more={()=>similar(r)}/>}</article>)}
 </>}
 </>}
 </section>
}
export function DashboardLaunch({props,open}:{props:Pick<Props,'questions'|'examPapers'|'knowledgePoints'|'attempts'|'srsStates'>;open:(page:number,status:string)=>void}){
 const {j}=useJournal()
 const {questions,examPapers,knowledgePoints,attempts,srsStates}=props
 const list=useMemo(()=>j?catalogue(questions,examPapers,knowledgePoints,attempts,srsStates,j).filter(r=>!r.hold&&r.usable):[],[questions,examPapers,knowledgePoints,attempts,srsStates,j])
 const unfinished=j?.runs.find(r=>!r.finished)
 const first=list.reduce<Row|undefined>((a,b)=>!a||a.priority<b.priority?b:a,undefined)
 return <section className="coach card stack-sm"><div className="cbar"><strong>今天先讀什麼</strong>
 <button className="btn-primary" onClick={()=>open(0,'全部')}>{unfinished?'繼續未完成考試':'個人化練習'}</button></div>
 {first&&!unfinished&&<small>{first.chapters[0]} · {first.why.join('、')||'依目前範圍'}</small>}
 {!unfinished&&<div className="cbar">{['今日到期','昨天錯題','反覆答錯','猜對但不熟','即將遺忘'].map(status=><button key={status} onClick={()=>open(0,status)}>{status} · {select(list,{...empty,status}).length}</button>)}</div>}</section>
}
