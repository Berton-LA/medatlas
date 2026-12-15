import {useEffect,useRef,useState} from 'react'
import {db} from '../db/medatlasDb'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {canPractice} from '../engines/slidePractice'
import {failures,labels,scanPractice,summary,inspect,type Row} from '../engines/practiceAudit'
import type {AuditResult} from '../engines/practiceMasks'

function Preview({s}:{s:Spec}){
 const [pair,set]=useState<{src:string;result:AuditResult}|null>()
 useEffect(()=>{
  let live=true
  const src=URL.createObjectURL(s.imageBlob!)
  void inspect(s).then(result=>{if(live)set({src,result})},()=>{if(live)set(null)})
  return ()=>{live=false;URL.revokeObjectURL(src)}
 },[s])
 if(!pair)return <p>{pair===null?'無法顯示此圖':'載入中…'}</p>
 return <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,360px),1fr))',gap:12}}>
  {['遮罩預覽','原圖'].map((name,k)=><div key={name}>
   <strong>{name}</strong>
   <div style={{position:'relative'}}>
    <img style={{width:'100%',display:'block'}} src={pair.src} alt={name}/>
    {k===0&&pair.result.masks.map((m,i)=><span key={i} style={{position:'absolute',left:m.u*100+'%',top:m.v*100+'%',width:m.w*100+'%',height:m.h*100+'%',background:'#152130'}}/>)}
   </div>
  </div>)}
 </div>
}

export function PracticeAudit(){
 const [run,start]=useState(0)
 return <main style={{maxWidth:1100,margin:'3vh auto',padding:16}}>
  <div className="card stack-md">
   <div className="row-between"><h1 className="section-title">全圖庫遮罩檢查</h1><a className="btn" href="./">回 MedAtlas</a></div>
   <p>自動逐張檢查此瀏覽器的組織學自由練習圖庫。圖片與報告只留在本機，請保持此頁開啟。</p>
   <Run key={run} restart={()=>start(run+1)}/>
  </div>
 </main>
}

function Run({restart}:{restart:()=>void}){
 const [pool,load]=useState<Spec[]>([])
 const [rows,update]=useState<Row[]>([])
 const [state,set]=useState<'loading'|'running'|'finished'|'failed'|'stopped'>('loading')
 const controller=useRef<AbortController|null>(null)
 const [filter,choose]=useState('')
 const [selection,select]=useState(0)
 useEffect(()=>{
  const ctrl=new AbortController()
  controller.current=ctrl
  async function run(){
   const list=(await db.labSpecimens.where('courseId').equals('histology').toArray()).filter(canPractice)
   if(ctrl.signal.aborted)return
   load(list);set('running')
   await scanPractice(list,ctrl.signal,row=>update(prev=>[...prev,row]))
   if(!ctrl.signal.aborted)set('finished')
  }
  void run().catch(()=>{if(!ctrl.signal.aborted)set('failed')})
  return ()=>ctrl.abort()
 },[])
 const report=summary(pool.length,rows)
 const list=rows.filter(r=>filter?r.issue===filter:r.issue!=='ok')
 const index=list.findIndex(r=>r.n===selection)
 const selected=list[index]
 function download(){
  const a=document.createElement('a')
  a.download='MedAtlas-mask-audit-'+Date.now()+'.json'
  a.href=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:'application/json'}))
  a.click()
  window.setTimeout(()=>URL.revokeObjectURL(a.href),10000)
 }
 return <>
  <strong role="status">{({loading:'讀取圖庫中',running:'檢查中',finished:'檢查結束',failed:'無法讀取本機圖庫',stopped:'已停止'})[state]} · {rows.length} / {pool.length} 張</strong>
  <progress style={{width:'100%'}} max={pool.length||1} value={rows.length}/>
  {state==='finished'&&!pool.length&&<p role="alert">找不到可練習的圖片。請在原本看到圖庫的裝置、瀏覽器與使用者設定檔開啟此頁。請勿清除網站資料。</p>}
  <div className="row" style={{flexWrap:'wrap',gap:8}}>
   {state==='running'?<button className="btn" onClick={()=>{controller.current?.abort();set('stopped')}}>停止檢查</button>
    :state!=='loading'&&<button className="btn" onClick={restart}>重新檢查</button>}
   {!!rows.length&&state!=='running'&&<button className="btn btn-primary" onClick={download}>下載{report.complete?'':'部分'}檢查報告</button>}
  </div>
  {!!rows.length&&<>
   <small>報告只含序號、分類、遮罩統計和錯誤類型，不含檔名、答案或圖片。序號依本機圖庫順序，與隨機練習順序不同。</small>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:8}}>
    {Object.entries(labels).map(([k,title])=><button className="btn" key={k} aria-pressed={filter===k} onClick={()=>{choose(k);select(0)}}>{title} · {report.counts[k]}</button>)}
   </div>
   <div>已縮小自動遮罩邊距 {rows.filter(r=>r.trimmed).length} 張 · 第二次偵測補遮 {rows.filter(r=>r.added).length} 張 · 避開箭尖拆框 {rows.filter(r=>r.split).length} 張 · 降低解析度重試 {rows.filter(r=>r.retry).length} 張</div>
   <small>已獲得分析結果 {rows.length-report.counts.error} 張，仍需處理 {report.counts.error} 張。補遮與拆框均為自動判斷。</small>
   <p>每張只計一個主要結果。自由練習會跳過疑似大綱或空白頁，隱藏疑似漏遮、遮到箭尖、遮罩過多及錯誤的圖片。自動檢查仍可能漏判，原圖與手繪遮罩均保留。</p>
   <div className="row" style={{flexWrap:'wrap',gap:8}}>
    <button className="btn" onClick={()=>{choose('');select(0)}}>所有需留意的圖片</button>
    <button className="btn" disabled={index<=0} onClick={()=>select(list[index-1].n)}>上一張</button>
    <button className="btn" disabled={index+1>=list.length} onClick={()=>select(list[index+1].n)}>{index<0?'開始比對':'下一張'}</button>
   </div>
   <label>比對原圖與遮罩 <select value={selection} onChange={e=>select(+e.target.value)}>
    <option value={0}>{filter?labels[filter as Row['issue']]:'所有需留意的圖片'} · {list.length} 張</option>
    {list.map(r=><option key={r.n} value={r.n}>第 {r.n} 張 · {labels[r.issue]} · 遮住約 {r.coverage}%</option>)}
   </select></label>
   {selected&&<>
    <strong>第 {selection} 張 · {selected.failure?failures[selected.failure]:labels[selected.issue]}</strong>
    {!selected.failure&&<div>遮罩範圍約 {selected.beforeCoverage}% → {selected.coverage}% · 縮小 {selected.trimmed||0} 個邊框 · 補遮 {selected.added||0} 處 · 偵測到 {selected.arrows} 支箭頭</div>}
    {!!selected.split&&<small>在文字間的空隙拆開遮罩 {selected.split} 處，請對照箭尖是否可見。</small>}
    {selected.retry&&<small>原圖標記太多，改用縮圖檢查，請核對細字。</small>}
    <Preview key={selection} s={pool[selection-1]}/>
   </>}
  </>}
 </>
}
