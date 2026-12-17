import {useEffect,useRef,useState} from 'react'
import {readEvidence} from './photoEvidence'
import {addPending,proposals,pendingMark} from '../engines/draftActions'
import {owner} from '../engines/occlusion'
import {digest} from '../engines/pageEvidence'
import {HISTO_TOPICS,canonicalUnit,validBox} from '../engines/ospeScope'
import {decoded,raster,toBlob} from '../engines/examPixels'
import {changeUnits,undoUnits,views} from './fieldIndex'
import {inventory,ledger,download,courses,courseIds,speedTrial,type Catalog,type Entry} from './fieldRows'
import './field.css'

function Preview({row:r}:{row:Entry}){
 const {a,s}=r
 const [pos,select]=useState(0),[raw,show]=useState(false),[src,set]=useState(''),[saved,load]=useState(''),[message,say]=useState('')
 const [rect,setRect]=useState(a.crops[0]||{u:0,v:0,w:1,h:1})
 const [checked,mark]=useState(false)
 const [zoom,enlarge]=useState(false)
 const parent=a.key
 const [name,write]=useState(''),[source,reference]=useState(s.sourceMaterialTitle||''),[which,aim]=useState(0),[user]=useState(owner)
 const tips=proposals(r),choice=tips[which]
 const [notice,report]=useState('')
 async function add(){
  try{await addPending(s,pendingMark(s,choice.tip,name.trim(),source),user);report('已新增待核標記，請到逐點核對檢查位置、答案與反向區域。');write('')}
  catch(e){report(e instanceof Error?e.message:'請重試')}
 }
 useEffect(()=>{
  let current=true,url='',crop=''
  set('');load('')
  if(s.imageBlob)void decoded(s.imageBlob,async im=>raw?s.imageBlob!:raster(im,a.masks)).then(blob=>{
    if(current)set(url=URL.createObjectURL(blob))
  }).catch(()=>say('無法預覽'))
  void views.where('parent').equals(parent).sortBy('when').then(all=>{
   if(current&&all.length){load(crop=URL.createObjectURL(all[all.length-1].blob));say('本版已有 '+all.length+' 個私人子視野')}
  })
  return ()=>{current=false;URL.revokeObjectURL(url);URL.revokeObjectURL(crop)}
 },[s,raw,parent,a,pos])
 async function save(){
  if(!checked||!s.imageBlob||!validBox(rect))return
  const blob=await decoded(await decoded(s.imageBlob,im=>raster(im,a.masks)),async im=>{
   const c=document.createElement('canvas')
   c.width=Math.round(im.naturalWidth*rect.w);c.height=Math.round(im.naturalHeight*rect.h)
   if(Math.min(c.width,c.height)<64)throw Error()
   c.getContext('2d')!.drawImage(im,im.naturalWidth*rect.u,im.naturalHeight*rect.v,im.naturalWidth*rect.w,im.naturalHeight*rect.h,0,0,c.width,c.height)
   return toBlob(c)
  })
  const when=new Date().toISOString()
  await views.put({parent,key:await digest([parent,rect,when]),when,source:[s.id,a.hash,s.sourceMaterialTitle,s.sourcePageOrSlideNum].join('|'),blob,rect})
  show(false);mark(false);select(x=>x+1)
 }
 return <section className="stack-sm">
  <strong>{s.sourceMaterialTitle} · {s.sourcePageOrSlideNum||'無頁碼'} · {a.width} × {a.height} · {r.kind}</strong>
  <small>{r.source||'未找到同圖索引'}　{a.oldCount} → {a.masks.length} 框 · {a.area.toFixed(1)}% · 仍與 {a.hits} 個偵測箭尖重疊 · {r.advice}</small>
  <div><button onClick={()=>{show(!raw);mark(false)}}>{raw?'返回遮字圖':'核對原圖'}</button> <button onClick={()=>enlarge(!zoom)}>切換兩倍</button></div>
  <div style={{overflow:'auto',maxHeight:'55vh'}}>
   <div style={{width:zoom?'200%':'100%',position:'relative'}}>
    {src&&<img alt={raw?'核對用原圖':'遮字預覽，待核'} src={src} style={{width:'100%',display:'block'}}/>}
    {choice&&<svg style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}} viewBox="0 0 1000 1000" preserveAspectRatio="none">
     <polygon points={choice.polygon.map(t=>t.u*1000+','+t.v*1000).join(' ')} stroke="#ffce00" fill="none" strokeWidth="3"/>
     <circle cx={choice.tip.u*1000} cy={choice.tip.v*1000} r="3" fill="#fff"/></svg>}
    <span style={{position:'absolute',boxShadow:'0 0 0 2px #16b2d0',left:rect.u*100+'%',top:rect.v*100+'%',width:rect.w*100+'%',height:rect.h*100+'%'}}/>
   </div>
  </div>
  {choice&&<details><summary>新增待核考點 · 可檢視 {tips.length} 個箭尖</summary>
  <small>黃色多邊形是位置建議，不作計分。反向區域另需本人畫框核對。</small>
  <select aria-label="箭尖" value={which} onChange={e=>{aim(+e.target.value);write('');report('')}}>{tips.map((t,j)=><option key={j} value={j}>箭尖 {t.i+1}</option>)}</select>
  <input value={name} onChange={e=>write(e.target.value)} placeholder="依教材填入構造"/>
  <input value={source} onChange={e=>reference(e.target.value)} placeholder="來源與頁碼"/>
  <button disabled={!name.trim()||!source.trim()} onClick={()=>void add()}>建立待核草稿</button>
  <p role="status">{notice}</p></details>}
  <details><summary>拆出私人子視野 · 原圖保持不變</summary>
  {a.crops.map((c,i)=><button key={i} onClick={()=>{setRect(c);mark(false)}}>區域 {i+1}</button>)}
  {(['u','v','w','h'] as const).map((k,i)=><label key={k}>{['橫向','縱向','寬','高'][i]} %
   <input type="number" min="0" max="100" value={+(rect[k]*100).toFixed(2)} onChange={e=>{setRect({...rect,[k]:+e.target.value/100});mark(false)}}/></label>)}
  <label><input type="checkbox" checked={checked} disabled={raw||!validBox(rect)||!src} onChange={e=>mark(e.target.checked)}/>本人核對此視野可供遮字自測</label>
  <button disabled={!checked||raw||!validBox(rect)} onClick={()=>void save().catch(()=>say('無法裁切，請確認範圍至少 64 × 64 及可用空間'))}>保留本版座標與裁圖</button>
  <p>{message}</p>{saved&&<details><summary>開啟最新子圖自測 · 不計分</summary><img style={{width:'100%'}} src={saved} alt="私人自測"/></details>}
  </details>
 </section>
}
export function FieldDesk(){
 const [data,set]=useState<Catalog>(),[run,start]=useState({n:0,force:''}),[busy,wait]=useState(true)
 const [progress,change]=useState('讀取中'),[msg,say]=useState(''),[filter,pick]=useState('全部')
 const [selection,select]=useState<string[]>([]),[topic,write]=useState(''),[focus,open]=useState('')
 const [keyword,search]=useState(''),[page,go]=useState(0),[checked,mark]=useState(false)
 const reader=useRef<AbortController|null>(null)
 const [reading,scan]=useState(false)
 useEffect(()=>()=>reader.current?.abort(),[])
 const cancel=useRef<AbortController|null>(null),im=useRef<HTMLImageElement>(null)
 useEffect(()=>{
  const c=cancel.current=new AbortController()
  set(undefined);wait(true);select([]);mark(false)
  void inventory(c.signal,(n,t,h)=>change('已檢查 '+n+' / '+t+' 張 · 快取 '+h+' 張'),run.force)
   .then(d=>{if(!c.signal.aborted){set(d);wait(false)}})
   .catch(()=>{if(!c.signal.aborted){say('讀取失敗，請確認本機空間與帳號後重試');wait(false)}})
  return ()=>c.abort()
 },[run])
 const active=data?.user===owner()?data:undefined
 const items=active?.items||[]
 const matches=items.filter(x=>(filter==='全部'||filter==='待分類'&&!x.unit&&x.a.ready||filter==='暫停'&&!x.a.ready||filter==='有標記'&&x.marks.length||filter==='原過量'&&x.a.before==='遮罩過多'||filter==='原空白'&&x.a.before==='疑似大綱或空白頁'||filter==='有建議'&&!!x.hint.unit&&!x.unit)&&[x.s.unitName,x.s.sourceMaterialTitle,x.hint.unit,courses[x.s.courseId],x.s.id].join('|').toLowerCase().includes(keyword.toLowerCase()))
 const visible=matches.slice(page*8,page*8+8),selected=items.filter(r=>selection.includes(r.s.id)),current=items.find(r=>r.s.id===focus)
 function refresh(force=''){go(0);start({n:run.n+1,force})}
 async function apply(undo=false){
  if(!active)return
  try{
   wait(true)
   if(undo)await undoUnits(active.user)
   else if(checked)await changeUnits(active.user,selected.map(({s,hint})=>({id:s.id,sha:s.sha256,date:s.updatedAt,before:s.unitName,after:topic.trim()||hint.unit})))
   say(undo?'已撤銷最近一批分類':'僅更新單元，未核准針點');refresh()
  }catch(e){say(e instanceof Error?e.message:'寫入失敗');wait(false)}
 }
 function status(rows:Entry[]){
  return [rows.length+' 張',rows.filter(r=>r.a.ready).length+' 自測',rows.filter(r=>r.unit).length+' 單元',rows.reduce((n,r)=>n+r.pins,0)+' 正式構造',rows.reduce((n,r)=>n+r.reverse,0)+' 反向',rows.reduce((n,r)=>n+r.original,0)+' 原題',rows.reduce((n,r)=>n+r.marks.filter(m=>!m.ready).length,0)+' 待核標記',rows.filter(r=>r.a.rescued).length+' 修復',rows.filter(r=>!r.a.ready).length+' 暫停'].join(' · ')
 }
 return <main className="field stack-sm">
  <nav><a href="?">首頁</a>　<a href="?unit=HISTO-ALL">全庫出題</a>　<a href="?unit=HISTO-BONE">軟骨與骨</a>　<a href="?audit=studio">構造練習與核對</a><a href="?audit=vault">含原圖備份</a>　<a href="?audit=finish">已核答案快轉</a>　<a href="?audit=packet">教材定位候選</a>　<a href="?audit=gallery&quick=1">逐點核對</a></nav>
  <h2>圖庫清冊與修復</h2>
  <div role="status">{progress}{active?' · 索引 '+active.indexed+' ms · 全檢 '+active.total+' ms':''} {msg}</div>
  {reading&&<button onClick={()=>reader.current?.abort()}>取消讀字，保留已完成項目</button>}
  {busy&&!active?<div>{['暫停','取消'].map(x=><button key={x} onClick={()=>{cancel.current?.abort();wait(false);change('已'+x+'，已完成的索引保留')}}>{x}</button>)}</div>:<div>
   <button disabled={busy} onClick={()=>refresh()}>續跑及重試失敗項</button>
   <button disabled={busy} onClick={()=>refresh('*')}>重新掃描全庫</button>
   {active&&<><button disabled={busy} onClick={()=>download(ledger(items),'library-'+new Date().getTime())}>下載私人逐圖清冊 CSV</button>
   <button disabled={busy} onClick={()=>{wait(true);say('測速中，請保持分頁在前景');void speedTrial(active,im.current!).then(r=>{download(r,'speed-'+Date.now());say('測速完成')}).catch(()=>say('測速中斷')).finally(()=>wait(false))}}>三輪測速並下載 CSV</button></>}
  </div>}
  <img ref={im} style={{maxHeight:busy?'25vh':0,maxWidth:'100%'}} alt=""/>
  {active&&<>
   {courseIds.map(id=><div key={id}><b>{courses[id]}</b>　{status(items.filter(x=>x.s.courseId===id))}</div>)}
   <div>軟骨與骨　{status(items.filter(x=>x.s.courseId==='histology'&&canonicalUnit(x.s.unitName)==='軟骨與骨'))}</div>
   <small>自測與單元按圖片計，構造按通過核對和遮字檢查的站數計。各欄可重疊。分類建議不會自動套用。</small>
   <details><summary>補查未分類圖片的本機 OCR · 已讀 {items.filter(r=>r.words).length} 張</summary>
   <p>只在這台裝置辨識影像文字。先取教材頁面，再比對影像中文字。色調與紋理只用於找出可供對照的圖片，不會直接指定分類。</p>
   <button disabled={busy} onClick={async()=>{
    const c=reader.current=new AbortController()
    wait(true);scan(true)
    try{await readEvidence(items.filter(r=>!r.unit&&r.a.ready),c.signal,say)}
    catch{say('已中止，可接續')}
    finally{wait(false);scan(false);refresh()}
   }}>接續未分類圖本機讀字</button></details>
   <div className="field-tools">
    <select aria-label="篩選清冊" value={filter} onChange={e=>{pick(e.target.value);go(0)}}>{['全部','待分類','有建議','暫停','有標記','原過量','原空白'].map(t=><option key={t}>{t}</option>)}</select>
    <input placeholder="單元、來源或識別碼" value={keyword} onChange={e=>{search(e.target.value);go(0)}}/>
    <button disabled={!page} onClick={()=>go(page-1)}>上一頁</button>{page+1} / {Math.ceil(matches.length/8)||1} · {matches.length} 張
    <button disabled={(page+1)*8>=matches.length} onClick={()=>go(page+1)}>下一頁</button>
   </div>
   {current&&<div className="card"><button onClick={()=>open('')}>收起</button><button disabled={busy} onClick={()=>refresh(current.s.id)}>重算本張</button><Preview key={current.a.key} row={current}/><div>影像文字 · {current.words?.text||'未取得'}</div><p>色調與紋理相近，僅供比較</p>{current.neighbours.map(n=><button key={n.id} onClick={()=>open(n.id)}>{n.unit} · 距離 {n.distance.toFixed(1)}</button>)}</div>}
   <div><button onClick={()=>{select(visible.map(r=>r.s.id));mark(false)}}>選取本頁</button>
   <button onClick={()=>{select([]);mark(false)}}>取消勾選</button>
   <button disabled={busy} onClick={()=>void apply(true)}>撤銷上批分類</button></div>
   {visible.map(({s,a,hint,advice,marks},i)=><div className="card" key={s.id}>
    <label><input type="checkbox" checked={selection.includes(s.id)} onChange={e=>{mark(false);select(e.target.checked?[...selection,s.id]:selection.filter(k=>k!==s.id))}}/>{page*8+i+1} · {s.unitName||'未指定'} · {a.after}</label>
    <button onClick={()=>{open(s.id);window.scrollTo(0,0)}}>檢視 / 拆圖</button>
    <div>{advice}　建議 {hint.unit||'待補'} · {hint.level}　{hint.via}</div>
    {marks.map(m=><small key={m.no}>{m.group} {m.no} {m.status}　{m.issues.join('、')||m.pixels}<br/></small>)}
   </div>)}
   {!!selected.length&&<fieldset><legend>批次核對 · {selected.length} 張</legend>
    <input value={topic} list="units" onChange={e=>{write(e.target.value);mark(false)}} placeholder="留空採各張建議"/>
    <datalist id="units">{HISTO_TOPICS.map(x=><option key={x}>{x}</option>)}</datalist>
    {selected.map(x=><div key={x.s.id}>{x.s.sourceMaterialTitle} · {x.s.unitName} → {topic.trim()||x.hint.unit||'請指定'}</div>)}
    <label><input type="checkbox" checked={checked} onChange={e=>mark(e.target.checked)}/>本人已逐張確認上述單元</label>
    <button disabled={busy||!checked||selected.some(x=>!topic.trim()&&!x.hint.unit)} onClick={()=>void apply()}>只儲存分類</button></fieldset>}
  </>}
 </main>
}
