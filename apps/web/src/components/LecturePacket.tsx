import {useEffect,useRef,useState} from 'react'
import {owner} from '../engines/occlusion'
import {parsePacket,checkLeaves,filePending,type Check} from '../engines/lecturePacket'
import {Crops,useUrl} from './PinReviewQueue'

export function LecturePacket(){
 const [scope]=useState(owner)
 const [rows,update]=useState<Check[]>([]),[index,choose]=useState(0),[busy,lock]=useState(false),[text,say]=useState('')
 const [saved,done]=useState(false)
 const abort=useRef<AbortController|undefined>(undefined)
 useEffect(()=>()=>abort.current?.abort(),[])
 async function read(f:File){
  const c=new AbortController()
  abort.current=c
  update([]);choose(0);lock(true);done(false);say('讀取候選…')
  try{
   if(f.size>2_000_000)throw Error('檔案超過 2 MB')
   const data=parsePacket(await f.text())
   const checks=await checkLeaves(data,scope,n=>say('檢查圖版 '+n+' / '+data.pages.length),c.signal)
   c.signal.throwIfAborted()
   update(checks);choose(Math.max(0,checks.findIndex(x=>x.s&&x.leaf.style==='切片')));say('')
  }catch(e){say(c.signal.aborted?'已取消，未寫入':e instanceof Error?e.message:'讀取失敗')}
  finally{abort.current=undefined;lock(false)}
 }
 async function submit(batch:Check[]){
  lock(true)
  try{const n=await filePending(batch,scope);done(true);say('新增 '+n+' 筆待核 · 新增正式題 0。請到逐點核對，重新選檔可檢查重複。')}
  catch(e){say(e instanceof Error?e.message:'匯入失敗')}
  finally{lock(false)}
 }
 const matches=rows.filter(x=>x.s)
 const slides=matches.filter(x=>x.leaf.style==='切片')
 const total=slides.reduce((n,x)=>n+x.exists.filter(v=>!v).length,0)
 const row=rows[index]
 return <main className="main-content"><section className="card pin-desk stack-md">
 <div className="chooser"><h2>教材定位候選</h2><a href="?audit=finish">已核答案快轉</a><a href="?audit=gallery&quick=1&source=lecture">逐點核對與轉題</a><a href="?audit=library">圖庫清冊</a></div>
 <p>只讀本機 JSON。依原圖內容、頁碼、來源與尺寸配對，示意圖與索引僅供對照。虛線框為反向建議，未核准前不計分。</p>
 <label>選擇私人候選檔 <input type="file" accept=".json" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void read(f)}}/></label>
 {busy&&abort.current&&<button onClick={()=>abort.current?.abort()}>取消檢查</button>}
 <div role="status">{text} {saved&&<a href="?audit=gallery&quick=1&source=lecture">只看教材待核頁 →</a>}</div>
 {row&&<><strong>符合 {matches.length} / {rows.length} 頁 · 切片 {slides.length} 頁 · {saved?'已處理本批':'可新增 '+total+' 筆待核'}</strong>
 <div className="chooser">{rows.map(({leaf:l,s},i)=><button key={l.id} disabled={busy||index===i} onClick={()=>choose(i)}>{l.page} {!s?'不符':l.style==='切片'?l.pins.length+' 點':l.style}</button>)}</div>
 <Compare key={row.leaf.id} row={row}/>
 <div className="chooser">
 <button disabled={busy||saved||!row.s||row.leaf.style!=='切片'||!row.exists.includes(false)} onClick={()=>void submit([row])}>只新增本頁待核</button>
 <button className="btn btn-primary" disabled={busy||saved||!total} onClick={()=>void submit(slides)}>批次新增 {total} 筆待核，不核准</button></div>
 <small>保留原標記與已退回的位置。遮罩、針尖有衝突者仍須修框，請逐點查證。匯入前可重新選檔，完成後請至逐點核對。</small></>}
 </section></main>
}
function Compare({row}:{row:Check}){
 const {s,leaf:l,checks,exists}=row
 const src=useUrl(s?.imageBlob),[i,select]=useState(0)
 const p=l.pins[i]
 return <section className="pin-help"><h3>第 {l.page} 頁 · {l.style} · {l.note}</h3>
 {!s?<p role="alert">{row.reason}</p>:<>
 <small>{l.source} · SHA-256 {l.sha.slice(0,12)} · {row.ms} ms</small>
 <div className="pin-compare"><div className="pin-figure" style={{alignSelf:'start'}}>
 {src&&<img src={src} alt="原始教材圖版"/>}
 {p&&<><i className="region" style={{left:p.box.u*100+'%',top:p.box.v*100+'%',width:p.box.w*100+'%',height:p.box.h*100+'%',outlineStyle:'dashed'}}/>
 <span className="pin-tip" style={{left:p.u*100+'%',top:p.v*100+'%'}}>{i+1}</span></>}
 </div>
 {p&&<div><div className="chooser">{l.pins.map((t,j)=><button key={j} disabled={i===j} onClick={()=>select(j)}>{j+1} · {t.zh}</button>)}</div>
 <h3>{p.kind} · {p.zh} / {p.en}</h3><p>{p.clue}</p>
 <Crops src={src} t={p}/>
 <p>待核 · {checks[i]} {exists[i]?' · 此處已有紀錄，略過':''}</p>
 </div>}</div></>}
 </section>
}
