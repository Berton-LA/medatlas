import {useEffect,useMemo,useRef,useState} from 'react'
import {plan,uid,owner,pages,save,jobs,modes,audit,fact,pipeline,historyTable,type Outcome,type Sheet,type RecordRow} from '../engines/occlusion'
import {build,hash,documentPages,Reader,probe,type Source} from '../engines/maskSource'
import type {Spec} from '../engines/atlasTargets'
import {digest,topics,qText,locate} from '../engines/pageEvidence'
import {events,replay,type Change} from '../engines/coach'
import {readable} from '../engines/unitEvidence'
import {db} from '../db/medatlasDb'
import {DeviceReview} from './DeviceReview'
import {ReviewBoard} from './ReviewBoard'
import {MaskEditor} from './MaskEditor'
import {Study,checked,flowCard,type Context,type Session} from './MaskStudy'
import {MaskSample} from './MaskSample'
import {BlindDesk} from './BlindDesk'
import {CardExport} from './CardExport'
import './occlusion.css'

export const openStudio=(specs:Spec[])=>window.dispatchEvent(new CustomEvent('ma-studio',{detail:specs}))
type Task={src:Source;page?:number}
const stateKey=()=> 'studio-'+owner()
export function StudioGate(props:Context&{tab:string;active:string;page:number}){
 const [active,open]=useState(false),[specs,pass]=useState<Spec[]>([]),[suspend,hold]=useState(false)
 const [msg,tell]=useState('')
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
  const node=dialog.current
  if(!node)return
  if(active&&!suspend&&!node.open)node.showModal()
  else if(suspend&&node.open)node.close()
  return()=>node.close()
 },[active,suspend])
 useEffect(()=>{
  const listen=(e:Event)=>void show((e as CustomEvent).detail)
  async function show(data:Spec[]){
   if(replay(await events()).runs.some(x=>!x.finished)){tell('請先完成作答');return}
   pass(data);open(true);hold(false)
  }
  window.addEventListener('ma-studio',listen)
  if(sessionStorage.getItem(stateKey()))void show([])
  return()=>window.removeEventListener('ma-studio',listen)
 },[])
 const current=props.tab==='reader'?props.active:''
 const ctx={...props,jump:(id:string,p:number)=>{hold(true);props.jump(id,p)},play:(id:string,t:number)=>{hold(true);props.play(id,t)},question:(q:Parameters<Context['question']>[0])=>{hold(true);props.question(q)}}
 if(active)return <>{suspend&&<button className="btn" onClick={()=>hold(false)}>返回遮蔽原題</button>}
 <dialog ref={dialog} className="oc-dialog" aria-label="智慧遮字" onCancel={e=>e.preventDefault()}><Studio key={owner()} ctx={ctx} specs={specs} active={current} at={props.page} exit={()=>open(false)}/></dialog></>
 return ['home','courses','reader','sync','unit'].includes(props.tab)?<div><button className="btn" onClick={()=>openStudio([])}>智慧遮字 · 遮蔽卡與盲測</button> {msg}</div>:null
}
function Studio({ctx,specs,active,at,exit}:{ctx:Context;specs:Spec[];active:string;at:number;exit:()=>void}){
 const [tab,go]=useState('匯入'),[status,tell]=useState(''),[scope]=useState(owner())
 const books=useRef(new Map<string,File>()),[focus,point]=useState<string>()
 const [knowledge,kp]=useState<import('../types/models').KnowledgePoint[]>([])
 const [list,show]=useState<Sheet[]>([]),[index,select]=useState(''),[records,log]=useState<RecordRow[]>([])
 const [course,setCourse]=useState(specs[0]?.courseId as string||'BINF'),[range,setRange]=useState(active?String(at):'')
 const [material,pick]=useState(active),[inputs,upload]=useState<Source[]>([]),[exclude,omit]=useState(''),[allow,permit]=useState(false)
 const [ocr,read]=useState(true),[rotate,turn]=useState(false),[busy,lock]=useState(false),[paused,pause]=useState(false)
 const [filter,search]=useState(''),[mode,setMode]=useState(0),[study,ask]=useState<Session>(),[free,learn]=useState(false)
 const [wrong,miss]=useState<Outcome[]>([]),[due,schedule]=useState<string[]>([]),[subset,limit]=useState('全部')
 const [history,prior]=useState<Sheet[]>([]),[total,count]=useState(0),[failed,retry]=useState<Task[]>([])
 const [rows,stats]=useState<{id:string;reasons:string[]}[]>([])
 const queue=useRef<Task[]>([]),controller=useRef<AbortController|null>(null),halt=useRef(false)
 const chain=useRef(Promise.resolve()),latest=useRef(new Map<string,number>()),error=useRef(false)
 const activeSheet=list.find(x=>x.id===index)||list[0]
 const target=ctx.materials.find(x=>x.id===material),v=ctx.versions.find(x=>x.versionId===target?.currentVersionId)
 const data=useMemo(()=>list.filter(x=>[x.title,...x.refs].join(' ').toLowerCase().includes(filter.trim().toLowerCase())),[list,filter])
 const usable=useMemo(()=>ctx.materials.filter(m=>readable(m,ctx.versions.find(a=>a.versionId===m.currentVersionId))),[ctx])
 async function refresh(){
  await chain.current
  const all=await pages.where('owner').equals(scope).toArray()
  all.forEach(s=>latest.current.set(s.id,s.revision))
  show(all);log(await jobs.where('owner').equals(scope).toArray())
  const hist=(await events()).map(v=>(v.payload as Change)?.occlusion).filter((a):a is Outcome=>!!a)
  miss(hist.filter(a=>!a.ok))
  schedule((await db.srsStates.toArray()).filter(a=>Date.parse(a.dueAt)<=Date.now()).map(a=>a.knowledgePointId))
  return all
 }
 useEffect(()=>{
  let live=true
  void db.knowledgePoints.toArray().then(a=>{if(live)kp(a)})
  void refresh().then(all=>{
   if(!live)return
   const resume=sessionStorage.getItem(stateKey())
   if(!resume)return
   const r=JSON.parse(resume)
   const c=plan(all,r.mode).cards.find(x=>x.s.id===r.page&&x.items[0]?.id===r.mark&&x.s.revision===r.rev&&x.peer?.id===r.peer)
   if(c)ask({id:r.id,mode:r.mode,card:r.order?{...c,items:[...c.items].sort((x,y)=>r.order.indexOf(x.id)-r.order.indexOf(y.id))}:c})
   else{sessionStorage.removeItem(stateKey());tell('圖版已改版或缺件，須重核')}
  }).catch(()=>tell('無法讀取草稿'))
  return()=>{live=false;controller.current?.abort()}
 },[])
 function change(s:Sheet){
  show(prev=>prev.map(x=>x.id===s.id?s:x))
  chain.current=chain.current.then(async()=>{
   if(error.current)return
   const next=await save({...s,revision:latest.current.get(s.id)??s.revision})
   latest.current.set(s.id,next.revision)
   show(prev=>prev.map(x=>x===s?next:x))
  }).catch(e=>{error.current=true;tell((e as Error).message+' · 尚未存檔')})
 }
 async function run(items?:Task[]){
  if(busy)return
  if(items){queue.current=items;retry([]);count(items.length);log([])}
  const ctrl=controller.current=new AbortController(),reader=new Reader(),signal=ctrl.signal
  lock(true);halt.current=false;pause(false);tell('準備中…')
  let last:Source|undefined,doc:Awaited<ReturnType<typeof documentPages>>|undefined,sha=''
  try{
  const hints=(await events()).flatMap(e=>{
   const a=(e.payload as Change)?.lecture
   return a&&ctx.videos.some(v=>v.id===a.videoId&&v.lecture?.version===a.version)?(a.items||[]).filter(x=>x.verification==='verified'&&['teacher_emphasis','explicit_exam'].includes(x.category)).map(x=>x.concept):[]
  })
  const exams=checked(ctx),exam=topics.filter(g=>exams.some(q=>locate(qText(q),g[0]))).flat()
  const points=specs.length?await db.labExtendedSpotterPoints.toArray():[]
   while(queue.current.length&&!signal.aborted&&!halt.current){
    const task=queue.current[0],src=task.src
    let row:RecordRow={id:uid(),owner:scope,title:src.title,course,sha:'',page:task.page||1,status:'失敗',reason:''}
    try{
     if(scope!==owner())throw Error('帳號已變更')
     if(last!==src||!doc){
      await doc?.close();doc=undefined;last=src;sha=await hash(src.blob)
      doc=await documentPages(src)
     }
     if(!task.page){
      const [a,b]=range?range.split(/[-–~]/).map(Number):[1,doc.n]
      const start=src.spec?1:a,end=src.spec?1:Math.min(b||start,doc.n)
      if(!Number.isInteger(start)||start<1||end<start)throw Error('請檢查頁段')
      const tasks=Array.from({length:end-start+1},(_,i)=>({src,page:start+i}))
      queue.current.splice(0,1,...tasks);count(v=>v+tasks.length-1);continue
     }
     const page=task.page,id=await digest([scope,sha,page,pipeline])
     row={...row,id,sha,page}
     const old=await pages.get(id)
     if(old){
      if(!old.refs.includes(course))await save({...old,refs:[...old.refs,course]})
      row.status='跳過';row.reason=old.sealed?'沿用已核對結果':'已有草稿，保留訂正'
     }else{
      tell('處理第 '+page+' 頁 · 剩 '+queue.current.length+' 項')
      const p=await doc.page(page)
      const s=await build({...src,points},p,page,sha,course,{reader:ocr?reader:undefined,signal,rotate,hints,exam,exclude:exclude.split(/[,，|]/).map(x=>x.trim()).filter(Boolean)})
      signal.throwIfAborted()
      if(s.owner!==scope)throw Error('帳號切換')
      await save(s);select(s.id);row.status='待核';row.reason=s.marks.length+' 項 · 編輯並逐項核准 '+s.warnings
     }
    }catch(e){
     if(signal.aborted)break
     row.reason=(e as Error).message+' · 請重選或關閉 OCR 手動補畫'
     retry(prev=>[...prev,task])
    }
    await jobs.put(row);queue.current.shift();log(prev=>[...prev,row])
   }
   tell(queue.current.length?'已暫停，未完成項目可續跑':'已處理，請開啟編輯核對')
  }catch{tell('未存檔，請檢查裝置空間後續跑')}
  finally{reader.close();await doc?.close();lock(false);pause(!!queue.current.length);const old=await pages.where('owner').equals(scope).toArray();show(old)}
 }
 const decks=plan(data,mode)
 const selected=decks.cards.filter(c=>subset==='全部'||c.items.some(m=>subset==='錯題'?wrong.some(o=>o.fact===fact(c.s,m)):due.includes(fact(c.s,m))))
 const prevKey='oc-prev-'+scope
 function begin(){
  const last=JSON.parse(localStorage.getItem(prevKey)||'{}')
  const position=selected.findIndex(c=>c.items[0].id===last.mark)
  const possible=[...selected.slice(position+1),...selected.slice(0,position+1)]
  const c=possible.find(x=>x.s.id!==last.page)||possible[0]
  if(!c)return
  const id=uid(),card=flowCard(c,mode)
  if(!free)sessionStorage.setItem(stateKey(),JSON.stringify({mode,id,order:card.items.map(m=>m.id),page:c.s.id,rev:c.s.revision,mark:c.items[0].id,peer:c.peer?.id}))
  localStorage.setItem(prevKey,JSON.stringify({page:c.s.id,mark:c.items[0].id}))
  ask({id,mode,card})
 }
 async function auditAll(repair=false){
  lock(true)
  const a=[]
  try{
   for(const s of data){
    let reasons:string[]=[]
    try{
     const r=await probe(s.blob)
     reasons=audit(s.marks,s.native?s.checks||[]:r.boxes)
     if(await hash(s.blob)!==s.image)reasons.push('圖版改版')
    }catch{reasons=['讀圖失敗']}
    if(repair&&!s.native&&!s.sealed&&!reasons.includes('圖版改版')&&!reasons.includes('讀圖失敗')){
     const {boxes}=await probe(s.blob)
     const marks=s.marks.map(m=>{
      if(m.reason!=='像素複查'||m.verified||m.ignore||m.name)return m
      const hit=boxes.find(b=>b.u===m.u&&b.v===m.v&&b.w===m.w&&b.h===m.h)
      return hit?{...m,texture:hit.texture}:m
     })
     for(const b of boxes){
      if(audit(marks,[b]).some(t=>t.startsWith('疑似殘字'))||(!b.texture&&boxes.length>100&&!marks.some(m=>m.u===b.u&&m.v===b.v&&m.w===b.w&&m.h===b.h)))
       marks.push({...b,name:'',reason:'像素複查',skip:true,id:uid()})
     }
     change({...s,checks:boxes,marks,sourceReview:false})
     reasons=audit(marks,boxes)
    }else if(reasons.length&&s.sealed)change({...s,sealed:false})
    a.push({id:s.id,reasons:s.sealed?reasons:[...reasons,'待核']})
    stats([...a])
   }
   await refresh()
  }finally{lock(false)}
 }
 const jump=(id:string,m?:string)=>{select(id);point(m);prior([]);go('編輯')}
 const chosen:Source[]=specs.length?specs.filter(s=>s.imageBlob).map(s=>({blob:s.imageBlob!,title:s.sourceMaterialTitle||'實驗切片',spec:s})):inputs.length?inputs:target&&v?.localBlob&&readable(target,v)?[{blob:v.localBlob,title:target.title,material:target.id,version:v.versionId}]:[]
 const n=(key:string)=>records.filter(x=>x.status===key).length
 return <div className="oc">
 <div className="oc-wrap">
 {study?<Study key={study.id} ctx={ctx} session={study} free={free} done={()=>{sessionStorage.removeItem(stateKey());ask(undefined);go('練習');void refresh()}}/>:<>
 <header className="oc-row"><h2>智慧遮字</h2><small>本機私人草稿 · NT$0</small>
 {['匯入','待核工作台','編輯','稽核','練習','獨立盲測','私人同步與真機驗收','匯出'].map(t=><button key={t} disabled={busy} aria-pressed={tab===t} onClick={async()=>{await refresh();go(t)}}>{t}</button>)}
 <button disabled={busy} onClick={async()=>{await chain.current;if(!error.current)exit()}}>關閉</button></header>
 <div role="status">{status}</div>
 {error.current&&<button onClick={async()=>{error.current=false;await refresh();tell('已重新載入')}}>重新載入已存版本</button>}
 {tab==='匯入'&&<>
 <h3>選取已授權來源</h3>
 {specs.length?<p>圖庫 {specs.length} 張 · 本機可讀 {chosen.length} 張</p>:<>
 <select aria-label="已下載教材" value={material} onChange={e=>{pick(e.target.value);upload([])}}><option value="">選取已下載的簡報或共筆</option>{usable.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select>
 <input aria-label="批次檔案" type="file" multiple accept=".pdf,.pptx,.png,.jpg,.jpeg,.webp" onChange={e=>upload(Array.from(e.target.files||[]).map(f=>({title:f.name,blob:f})))}/></>}
 <div className="oc-row"><label>課程 <input value={course} onChange={e=>setCourse(e.target.value)}/></label>
 <input placeholder="頁段如 2-5，留空整講" value={range} onChange={e=>setRange(e.target.value)}/>
 <input placeholder="排除詞，逗號分隔" value={exclude} onChange={e=>omit(e.target.value)}/></div>
 <div className="oc-row"><label><input type="checkbox" checked={ocr} onChange={e=>read(e.target.checked)}/>本機 OCR</label>
 <label><input type="checkbox" checked={rotate} onChange={e=>turn(e.target.checked)}/>多方向小字</label>
 <label><input type="checkbox" checked={allow} onChange={e=>permit(e.target.checked)}/>本人有權在此裝置處理及保存這些教材</label></div>
 <div className="oc-row"><button className="primary" disabled={!course.trim()||!chosen.length||!allow||busy} onClick={()=>void run(chosen.map(src=>({src})))}>產生草稿 · {chosen.length}</button>
 <button disabled={!busy} onClick={()=>{halt.current=true;tell('本頁完成後暫停')}}>暫停</button>
 <button disabled={!busy} onClick={()=>controller.current?.abort()}>取消</button>
 <button disabled={!paused||busy} onClick={()=>void run()}>續跑</button>
 <button disabled={!failed.length||busy} onClick={()=>void run(failed)}>只重試失敗項</button></div>
 <p>共 {total||records.length} · 已處理 {records.length} · 待核 {n('待核')} · 跳過 {n('跳過')} · 失敗 {n('失敗')}</p>
 <small>重新開啟後，重新選相同原檔即可跳過已存頁。OCR 無法確保遮住所有答案，請對照原頁再核准。</small>
 {records.map((r,i)=><div key={i}><button disabled={busy||r.status==='失敗'} onClick={()=>jump(r.id)}>{r.title} p.{r.page}</button> {r.status} · {r.reason}</div>)}
 </>}
 {tab==='編輯'&&(activeSheet?<><select aria-label="圖版" value={activeSheet.id} onChange={e=>jump(e.target.value)}>{list.map(s=><option key={s.id} value={s.id}>{s.sealed?'✓':'○'} {s.title} p.{s.page}</option>)}</select>
 <MaskEditor focus={focus} points={knowledge} key={activeSheet.id} s={activeSheet} change={change} next={()=>jump(list[(list.indexOf(activeSheet)+1)%list.length].id)}/>
 <button onClick={async()=>prior((await historyTable.where('owner').equals(scope).toArray()).filter(x=>x.id.startsWith(activeSheet.id+'/')))}>歷史核定版</button>
 {history.map(h=><button key={h.id} onClick={()=>change({...activeSheet,marks:h.marks,sealed:false})}>還原為待核 v{h.revision}</button>)}</>:<p>先匯入圖片或教材</p>)}
 {['待核工作台','稽核','練習','匯出'].includes(tab)&&<input placeholder="篩選課程或教材" value={filter} onChange={e=>search(e.target.value)}/>}
 {tab==='待核工作台'&&<ReviewBoard data={data} edit={jump} ctx={ctx} change={change} books={books.current} practice={card=>{learn(true);ask({id:uid(),mode:0,card})}}/>}
 {tab==='稽核'&&<><MaskSample data={data} hold={change}/><button disabled={busy} onClick={()=>auditAll()}>全庫重測 · {data.length}</button><button disabled={busy} onClick={()=>auditAll(true)}>更新待核圖的紋理提示與補框</button><small>保留人工修改。重測發現漏遮時暫停該版出題，補框後仍須逐張確認。</small>
 <p>已檢查 {rows.length} · 需修正 {rows.filter(r=>r.reasons.length).length}</p>
 {rows.map(r=><div key={r.id}><button disabled={busy} onClick={()=>jump(r.id)}>修正 · {list.find(x=>x.id===r.id)?.title}</button> {r.reasons.join(' · ')||'通過'}</div>)}</>}
 {tab==='練習'&&<>
 <div className="oc-row">{modes.map((name,i)=><button key={name} aria-pressed={i===mode} onClick={()=>setMode(i)}>{name}</button>)}</div>
 <select value={subset} onChange={e=>limit(e.target.value)}>{['全部','錯題','到期'].map(t=><option key={t}>{t}</option>)}</select>
 <p>{data.length} 頁 · 未核或異常 {decks.pending} 頁 · 缺區域或獨立對照 {decks.missing} 項 · 可出 {selected.length} 題</p>
 <label><input type="checkbox" checked={free} onChange={e=>learn(e.target.checked)}/>自由練習，不計分</label>
 <button className="primary" disabled={!selected.length} onClick={begin}>開始一題</button>
 {!selected.length&&<p>請在編輯頁補核答案、目標區或鑑別依據。原圖庫仍可使用不計分自由練習。<button onClick={()=>go('待核工作台')}>開啟待核工作台</button></p>}
 <details><summary>各位置錯誤歷史 · {wrong.length} 筆</summary>{wrong.map((x,i)=><p key={i}>{x.at} · {modes[x.mode]} · {x.place.slice(0,8)}</p>)}</details>
 </>}
 {tab==='私人同步與真機驗收'&&<DeviceReview data={list} refresh={refresh}/>}
 {tab==='獨立盲測'&&<BlindDesk/>}
 {tab==='匯出'&&<CardExport data={data} refresh={refresh}/>}
 </>}
 </div></div>
}
