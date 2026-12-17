import {useEffect,useState,useRef} from 'react'
import {type Library,type Finding,url,weights,version} from '../engines/tissueMatch'
import {models,libraries,resultsFor} from '../engines/tissueStore'
import {mergePack,parsePack,parseSources} from '../engines/tissuePack'
import {partition,sha} from '../engines/atlasScan'
import {names,type Spec,type Target} from '../engines/atlasTargets'

export function TissuePanel({images,src,busy,reload,jump,pending}:{images:Spec[];src:Spec[];busy:boolean;reload:()=>Promise<void>;jump:(s:Spec,id:string)=>void;pending:Target[]}){
 const scope=partition('histology')
 const [lib,set]=useState<Library>(),[lines,show]=useState<Finding[]>([]),[ready,ok]=useState(false)
 const [status,say]=useState(''),[running,run]=useState(false),[labels,change]=useState<string[]>([])
 const ctrl=useRef<AbortController|null>(null)
 async function refresh(){
  const l=await libraries.get(scope),rows=await resultsFor(scope,images)
  if(scope!==partition('histology'))return
  ok(!!await models.get(weights));show(rows)
  if(l?.version===version){set(l);change(l.pages.map(p=>p.label))}else{set(undefined);change([])}
 }
 useEffect(()=>{void refresh().catch(e=>say(String(e)));return()=>ctrl.current?.abort()},[scope,images])
 async function task(fn:(signal:AbortSignal)=>Promise<string>){
  if(ctrl.current||busy)return
  const c=ctrl.current=new AbortController()
  const work=async()=>{const msg=await fn(c.signal);say(msg)}
  run(true);say('準備中…')
  try{
   if(navigator.locks)await navigator.locks.request('medatlas-local-scan',{ifAvailable:true},async l=>{if(!l)throw Error('另有分析進行中');await navigator.locks.request('medatlas-vision-11435',{ifAvailable:true},async runner=>{if(!runner)throw Error('本機正在判讀其他影像，請完成後重試');await work()})})
   else await work()
  }catch(e){say(c.signal.aborted?'已取消，已完成的結果保留':String(e))}
  finally{ctrl.current=null;run(false);await refresh();await reload()}
 }
 const install=(file?:File)=>task(async sig=>{say('校驗免費模型…');await (await import('../engines/tissueRuntime')).install(sig,file);return '模型已存於本機'})
 const takePack=(file:File)=>task(async signal=>{
  if(file.size>20_000_000)throw Error('特徵檔過大')
  const digest=await sha(file)
  const raw=JSON.parse(await file.text()),pack=parsePack(raw),sources=parseSources(raw)
  signal.throwIfAborted()
  if(scope!==partition('histology')||(await libraries.get(scope))?.revision!==lib?.revision)throw Error('索引或帳號已變更')
  const next=mergePack(scope,lib,pack,digest,sources)
  await libraries.put(next)
  return '已匯入 '+next.refs.filter(r=>r.id.startsWith('pack-')).length+' 張講義特徵，請跨頁比對'
 })
 const supplement=lib?.refs.filter(r=>r.id.startsWith('pack-'))||[]
 const locked=busy||running
 const byId=new Map(src.map(s=>[s.id,s])),rows=lines.filter(f=>byId.has(f.specimen))
 const dirty=lib?.pages.some((p,i)=>p.label!==labels[i])
 return <details className="tissue"><summary>講義輔助辨識 · DINOv2 {ready?'已就緒':'免費本機模型'}</summary>
 <p>先匯入組織學講義，檢查各頁分類，再比對上方範圍。圖片與特徵僅留本機。跨頁比對排除原圖、同頁與近重複圖。講義箭尖單獨列出。所有建議均待核、不計分。</p>
 {ready&&<button disabled={locked} onClick={()=>void task(async sig=>(await import('../engines/tissueRuntime')).preflight(sig,say))}>預先準備離線判讀 · 下載約 3.83 MB，解壓 14.85 MB</button>}
 {!ready&&<div className="atl-row"><button disabled={locked} onClick={()=>void install()}>下載免費模型（24.5 MB）</button><a href={url} rel="noreferrer" target="_blank">另存權重</a>
 <label>或載入模型<input aria-label="載入 DINOv2" type="file" accept=".onnx" disabled={locked} onChange={e=>{const f=e.target.files?.[0];if(f)void install(f);e.target.value=''}}/></label></div>}
 <fieldset style={{minWidth:0,border:'1px solid #91a7be',borderRadius:10,padding:12}}>
 <legend>跨講義特徵與自動定位</legend>
 <label>{lib?.pack?'更新':'匯入'}本機講義特徵檔（JSON）<input type="file" aria-label="匯入本機講義特徵" accept=".json" disabled={!images.length||locked||!ready||dirty} onChange={e=>{
  const file=e.target.files?.[0];e.target.value=''
  if(file)void takePack(file)
 }}/></label>
 <p>只匯入可信來源。可單用特徵檔，或先建 PPTX 索引再補充特徵。重新建 PPTX 索引後須重載特徵檔。透明軟骨與骨磨片通過比對後，系統會從原圖尋找陷窩或中央管，以十字標出待核位置。若同圖教材或跨頁比對支持血液抹片，另以染色形態定位白血球候選。同圖出處另列，跨圖保留數不代表答對數。自動定位僅供核對，不判定白血球亞型或細胞邊界。</p>
 {lib?.pack&&<details><summary>{new Set(supplement.map(r=>r.book)).size} 份參考來源 · {supplement.length} 張特徵{supplement.some(r=>r.auxiliary)&&' · 多圖複核已啟用'} · 檔案指紋 {lib.pack.slice(0,10)}</summary>
 {supplement.map(r=><p key={r.id}>{r.file} · {r.file==='BCCD training set'?'訓練集序號 ':'p.'}{r.page} · {r.label}{r.label==='Decalcified bone'?'（僅供排除）':''}</p>)}
 <button disabled={locked} onClick={()=>void task(async()=>{
  if(scope!==partition('histology')||(await libraries.get(scope))?.revision!==lib.revision)throw Error('索引或帳號已變更')
  if(lib.pages.length)await libraries.put({...lib,refs:lib.refs.filter(r=>!r.id.startsWith('pack-')),pack:undefined,citations:undefined,revision:crypto.randomUUID()})
  else await libraries.delete(scope)
  return '已卸下特徵檔，圖庫與已核對考點均保留'
 })}>卸下補充特徵</button></details>}
 </fieldset>
 <div className="atl-row"><label>{lib?'替換參考講義':'建立參考索引'}<input type="file" aria-label="建立講義影像索引" accept=".pptx" disabled={!images.length||locked||!ready} onChange={e=>{
  const file=e.target.files?.[0];e.target.value=''
  if(file)void task(async sig=>{const l=await (await import('../engines/tissueRuntime')).indexBook(file,images,sig,say);return '已建立 '+l.refs.length+' 筆參考影像'})
 }}/></label>
 {lib&&<button disabled={!ready||locked||!src.length||dirty} onClick={()=>void task(async sig=>{
  const failed=await (await import('../engines/tissueRuntime')).compare(src,lib,sig,say)
  return '比對完成 · 失敗 '+failed+' 張'+(failed?'，請重試':'')
 })}>跨頁比對／續跑 · {src.length} 張</button>}
 {running&&<button onClick={()=>ctrl.current?.abort()}>取消比對</button>}</div>
 <p role="status">{status}</p>
 {lib&&<>{lib.pages.length>0&&<details><summary>{lib.file} · 參考頁與分類 · {lib.refs.filter(r=>r.label&&!r.id.startsWith('pack-')).length} / {lib.refs.filter(r=>!r.id.startsWith('pack-')).length}</summary>
 <p>頁標題只提供初步分類。請排除示意圖、混合頁或測試頁，清空該列即不採用。儲存後需重新比對。</p>
 {lib.pages.map((p,i)=><div className="atl-row" key={p.page}><input disabled={locked} aria-label={'分類頁 '+p.page} value={labels[i]||''} maxLength={80} onChange={e=>change(labels.map((v,j)=>i===j?e.target.value:v))}/>p.{p.page} · {p.title}</div>)}
 <button disabled={!dirty||locked} onClick={()=>void task(async()=>{
  if((await libraries.get(scope))?.revision!==lib.revision)throw Error('索引已變更')
  const pages=lib.pages.map((p,i)=>({...p,label:labels[i].trim()}))
  await libraries.put({...lib,pages,revision:crypto.randomUUID(),refs:lib.refs.map(r=>r.id.startsWith('pack-')?r:({...r,label:pages.find(p=>p.page===r.page)!.label}))})
  return '已更新參考頁'
 })}>儲存參考分類</button></details>}
 <b>已比對 {rows.length} / {src.length} · 跨頁保留 {rows.filter(f=>!f.reason).length} · 跨頁未判定 {rows.filter(f=>f.reason).length} · 同圖可查 {rows.filter(f=>f.citation).length} · 僅同圖出處 {rows.filter(f=>f.reason&&f.citation).length} · 無候選 {rows.filter(f=>!f.targets.length).length}</b>
 <div style={{maxHeight:350,overflow:'auto'}}>{rows.map(f=><div key={f.id} className="atl-row">{byId.get(f.specimen)!.sourceMaterialTitle} · {f.reason||'跨頁可複核'} · {f.seconds.toFixed(1)} 秒 {f.reason&&f.match?.evidence&&<small>僅供排查 · {f.match.evidence}</small>}{f.citation&&<small>同圖教材 · {f.citation.file} p.{f.citation.page} · {f.citation.label}（待核）</small>}{!f.reason&&f.match?.review&&<small>{f.match.review==='local'?'局部染色與多圖複核':'多圖複核'} · 特徵中心化後 {f.match.consensus?.votes}/11 個視野支持</small>}{f.recheck&&<small>九視野複核 · {f.recheck.votes}/9 · {f.recheck.reason||'通過'}</small>}
 {f.targets.filter(t=>pending.some(p=>p.id===t.id)).map(t=><button key={t.id} onClick={()=>jump(byId.get(f.specimen)!,t.id)}>{t.atlas?.suggestion?.source==='view'?'相似視野':t.atlas?.suggestion?.source==='focus'?'自動定位':t.atlas?.suggestion?.source==='label'?'同圖教材':'講義箭尖'} · {names(t)[0]} p.{t.sourcePageNum}</button>)}</div>)}</div></>}
 </details>
}
