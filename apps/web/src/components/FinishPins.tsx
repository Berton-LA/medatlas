import {useEffect,useRef,useState} from 'react'
import {owner} from '../engines/occlusion'
import {findFinish,openFinish,finishVerified,type Strategy} from '../engines/finishPins'
import {Crops,useUrl,recheck} from './PinReviewQueue'
import './pinReview.css'

type Page=Awaited<ReturnType<typeof openFinish>>
const message=(e:unknown)=>e instanceof Error?e.message:'請重新整理'
export function FinishPins(){
 const [scope]=useState(owner)
 const [saved,freeze]=useState(false)
 const [strategy,select]=useState<Strategy>(()=>new URLSearchParams(location.search).get('preview')==='guarded'?'guarded':'standard')
 const [items,set]=useState<Awaited<ReturnType<typeof findFinish>>>()
 const [index,go]=useState(0),[page,load]=useState<Page>(),[error,say]=useState('')
 const [busy,lock]=useState(false)
 useEffect(()=>{
  let live=true
  void findFinish(scope).then(a=>{if(live){go(Math.max(0,a.findIndex(x=>x.name===new URLSearchParams(location.search).get('group'))));set(a)}}).catch(e=>{if(live)say(message(e))})
  return()=>{live=false}
 },[scope])
 const current=items?.[index]
 useEffect(()=>{
  let live=true
  if(current)void openFinish(scope,current,strategy).then(v=>{if(live)load(v)}).catch(e=>{if(live)say(message(e))})
  return()=>{live=false}
 },[scope,current,strategy])
 return <main className="main-content"><section className="card stack-md pin-desk">
 <div className="chooser"><h2>已核答案 · 最後圖面核對</h2>
 <a href="?audit=studio">構造練習與核對</a><a href="?audit=vault">含原圖備份</a><a href="?audit=gallery&quick=1">完整編輯與修框</a><a href="?audit=packet">教材候選</a><a href="?audit=library">圖庫清冊</a></div>
 {items?.map((r,i)=><button key={r.name} disabled={busy||i===index} onClick={()=>{load(undefined);say('');freeze(false);select('standard');go(i)}}>{r.name}</button>)}
 {current&&<div className="stack-sm">
 <div className="chooser">{(['standard','split','layered','guarded'] as const).map((key,i)=><button key={key} disabled={saved||busy||strategy===key} aria-pressed={strategy===key} onClick={()=>{load(undefined);say('');select(key)}}>{['原始檢查','試算針尖分框','疊加私人遮字並分框','修復手繪衝突'][i]}</button>)}
 <a href={'?audit=gallery&quick=1&group='+encodeURIComponent(current.name)}>手動修正此圖</a></div>
 <small>分框保留所有手繪遮罩，沿針尖拆開自動框。請比對缺口是否露字。針尖附近辨識不足時可逐點暫緩。切換預覽會清除勾選，送出後才套用。</small>
 </div>}
 {error?<p role="alert">{error}</p>:page&&current?<Sheet key={current.key+strategy} name={current.name} page={page} saved={()=>freeze(true)} busy={busy} lock={lock}/>:items&&!items.length?
 <p>沒有僅待舊標字與箭頭核對的圖版。<a href="?unit=OSPE">開啟智慧跑台</a>，或到完整編輯檢查其餘阻擋。</p>:<p>正在檢查已核答圖版…</p>}
 </section></main>
}
function Sheet({page,name,busy,lock,saved}:{page:Page;saved:()=>void;name:string;busy:boolean;lock:(v:boolean)=>void}){
 const {group,view,ready}=page
 const {s,numbers,points}=group
 const raw=useUrl(s.imageBlob),masked=useUrl(view.blob)
 const [a,left]=useState(false),[b,right]=useState(false),[start,mark]=useState(0)
 const [agree,sign]=useState(false),[empty,none]=useState(false),[wide,zoom]=useState(false),[plain,hide]=useState(false)
 const [topic,unit]=useState([s.unitName,...ready.map(p=>p.topic)].find(t=>t&&t!=='未分類／待核對')||'')
 const [result,done]=useState<{n:number;ms:number;start:number;held:number}>(),[error,say]=useState('')
 const once=useRef(false)
 const manual=page.draft.masks.length>0||s.annotations.some(m=>m.kind==='answer_mask')
 const [skipped,hold]=useState<string[]>([])
 const included=ready.filter(p=>!skipped.includes(p.id))
 const can=!!start&&!!included.length&&(manual||empty&&!s.hasEmbeddedAnswerText)&&topic.trim()!==''&&topic.trim()!=='未分類／待核對'
 const label=included.map(p=>numbers[points.indexOf(p)]).join('、')
 useEffect(()=>{if(a&&b&&!start)mark(Math.max(1,Math.round(performance.now())))},[a,b,start])
 async function submit(){
  if(!agree||!can||once.current||owner()!==group.scope)return
  once.current=true;lock(true)
  try{
   const r=await finishVerified(page,topic,empty,agree,skipped)
   await recheck({s:r.updated,points:r.ready},group.scope)
   saved();done({n:r.ready.length,ms:Math.round(performance.now()-start),start,held:r.held.length})
  }catch(e){say(message(e)+'。請重讀實際題池再繼續。');sign(false)}
  finally{lock(false)}
 }
 if(result){
  const csv=['圖號,開頁至雙圖載入ms,雙圖載入至存後重驗ms,原正式,實際重驗正式,隔離,標記', [name,result.start,result.ms,0,result.n,result.held,label].join(',')].join('\r\n')
  return <div className="pin-help stack-md" role="status"><strong>{name} · 實際重驗通過 {result.n} 站 · 隔離 {result.held} 筆</strong>
  <p>{label} · 雙圖載入到存後重驗 {(result.ms/1000).toFixed(2)} 秒，含停留時間。</p>
  <div className="chooser"><a className="btn btn-primary" href="?unit=OSPE">開始正式跑台</a>
  <a download="MedAtlas-finish.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+csv)}>下載核對時間 CSV</a></div></div>
 }
 return <fieldset className="stack-md" disabled={busy||!!error}>
 <div className="chooser"><strong>{name} · {ready.length} 筆待本人核圖 · 本圖目前 0 站</strong>
 <label>單元 <input value={topic} onChange={e=>{unit(e.target.value);sign(false)}}/></label>
 <button onClick={()=>zoom(!wide)}>{wide?'並排':'放大'}</button><button onClick={()=>hide(!plain)}>{plain?'顯示針尖':'暫隱針尖'}</button></div>
 <small>{s.sourceMaterialTitle} · 第 {s.sourcePageOrSlideNum||'—'} 頁 · {s.sha256.slice(0,12)} · {start?'雙圖就緒 '+start+' ms':'載入中'}</small>
 <div className={'pin-compare'+(wide?' wide':'')}>
 <div><b>原圖 · 檢查舊文字與箭頭</b><div className="pin-figure">
 {raw&&<img src={raw} alt="核對原圖" onLoad={()=>left(true)}/>}
 {!plain&&ready.flatMap(p=>p.points.map(t=><span className="pin-tip" key={p.id+t.id} style={{left:t.u*100+'%',top:t.v*100+'%'}}>{numbers[points.indexOf(p)]}</span>))}</div></div>
 <div><b>出題底圖 · 不應殘留答案或指示</b>{masked?<img src={masked} alt="核對遮字圖" onLoad={()=>right(true)}/>:<p>{view.problem||'無可用預覽'}</p>}</div></div>
 <div className="finish-grid">{ready.map(p=><section key={p.id}><strong>{numbers[points.indexOf(p)]} · {p.nameZh} {p.nameEn}</strong>
 {ready.length>1&&<label><input type="checkbox" checked={skipped.includes(p.id)} onChange={e=>{hold(e.target.checked?[...skipped,p.id]:skipped.filter(id=>id!==p.id));sign(false)}}/>暫緩此點，保留原答案</label>}
 <p style={{overflowWrap:'anywhere'}}>{p.sourceRef||s.sourceMaterialTitle||'待補來源'} · 第 {p.sourcePageNum||s.sourcePageOrSlideNum||'？'} 頁</p>
 {p.points.map(t=><div key={t.id}><Crops src={raw} t={t}/><Crops src={masked} t={t}/><details><summary>放大此點 2.5 倍</summary><Crops src={raw} t={t} zoom={2.5}/><Crops src={masked} t={t} zoom={2.5}/></details></div>)}</section>)}</div>
 {page.draft.replacement&&<p role="alert">原手繪 {s.annotations.filter(m=>m.kind==='answer_mask').length} 框 → 新版 {page.draft.replacement.length} 框。切口可能露字，請逐處比較，送出時封存原框。</p>}
 {page.strategy!=='standard'&&<p>待核對的分框預覽 · 新增私人遮罩 {page.draft.masks.length} 框 · 未移動任何針尖</p>}
 {points.map((p,i)=>!ready.includes(p)&&<small key={p.id}>{numbers[i]} · 不轉題 · {view.errors.get(p.id)||view.problem||'尚有其他阻擋，請進完整編輯'}</small>)}
 {!manual&&(s.hasEmbeddedAnswerText?<p>請至完整編輯補遮罩</p>:<label><input type="checkbox" checked={empty} onChange={e=>{none(e.target.checked);sign(false)}}/>原圖確無答案文字</label>)}
 {ready.length>0&&<><label><input type="checkbox" checked={agree} disabled={!can} onChange={e=>sign(e.target.checked)}/>{page.draft.replacement&&"我同意保存手繪新版。"}本人已逐點核對 {label||'（尚未選擇）'} 的單元、答案與針尖，確認全圖無漏字、舊箭頭提示及目標遮擋</label>
 <button className="btn btn-primary" disabled={!agree||!can} onClick={()=>void submit()}>只轉上列 {included.length} 筆並重驗題池</button></>}
 {error&&<p role="alert">{error}</p>}
 </fieldset>
}
