import {useEffect,useRef,useState} from 'react'
import type {PointerEvent} from 'react'
import {bounds,clip,owner} from '../engines/occlusion'
import {labels} from '../engines/practiceAudit'
import {covers} from '../engines/labReview'
import {validBox} from '../engines/ospeScope'
import {stageNames,type PinRow} from '../engines/pinAudit'
import type {XY,Rect} from '../engines/atlasTargets'
import {commitGroup,inspectDraft,loadGroup,compatible,movable,positions,type Group,type Draft,type Preview} from '../engines/pinQueue'
import {redundantMasks,explainMasks} from '../engines/pinCorrections'
import './pinReview.css'

const toggle=<T,>(a:T[],v:T)=>a.includes(v)?a.filter(x=>x!==v):[...a,v]
const note=(e:unknown)=>e instanceof Error?e.message:'請重新盤點'
const pct=(v:number)=>100*v+'%'
const pos=(b:Rect)=>({left:pct(b.u),top:pct(b.v),width:pct(b.w),height:pct(b.h)})
type Report={group:string;ms:number;count:number;held:number;added:number}
function download(rows:Report[]){
 const csv=['圖號,開啟至寫入毫秒,通過針點,隔離,本次核准候選',...rows.map(r=>[r.group,r.ms,r.count,r.held,r.added].join(','))].join('\r\n')
 const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
 const a=document.createElement('a');a.href=url;a.download='MedAtlas-pin-review.csv';a.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
export function PinReviewQueue({rows,finish}:{rows:PinRow[];finish:()=>void}){
 const [scope]=useState(owner)
 const groups=[...new Set(rows.filter(r=>!r.ready&&r.status!=='已撤銷').sort((a,b)=>score(b)-score(a)).map(r=>r.group))]
 function score(r:PinRow){return (r.pixels==='通過'?2:0)+(r.status==='已核'?1:0)}
 const [index,go]=useState(0),[log,record]=useState<Report[]>([]),[group,open]=useState<Group>(),[error,tell]=useState('')
 const [busy,lock]=useState(false),[repeat,retry]=useState(0)
 const name=groups[index]
 useEffect(()=>{
  if(!name)return
  let live=true
  open(undefined);tell('')
  void loadGroup(name,scope).then(g=>{if(live)open(g)}).catch(e=>{if(live)tell(note(e))})
  return()=>{live=false}
 },[name,scope,repeat])
 function move(i:number){open(undefined);go(i);retry(x=>x+1);window.scrollTo(0,0)}
 const last=log.at(-1)
 return <main className="main-content"><section className="card stack-md pin-desk">
 <header className="chooser"><h2>逐圖核對與轉題</h2>
 <button disabled={busy} onClick={finish}>返回並重算題數</button>
 {last&&<button onClick={()=>download(log)}>下載本輪核對時間 CSV</button>}</header>
 {last&&<p role="status">{last.group} 已儲存 · 通過 {last.count} 站 · 隔離 {last.held} 筆 · 新核 {last.added} 筆 · {(last.ms/1000).toFixed(1)} 秒</p>}
 <div className="chooser">{groups.map((v,i)=><button key={v} disabled={busy||name===v} onClick={()=>move(i)}>{v}{log.some(x=>x.group===v)?' 已存':''}</button>)}</div>
 {error&&<p role="alert">{error}</p>}
 {!name?<p>本輪結束。請重算題數，回到實驗跑台選「已核對針點」。已有其他分頁時請重新整理圖庫。</p>:
 group?<Review key={name+repeat} group={group} busy={busy} lock={lock} saved={r=>{record([...log,{...r,group:name}]);move(index+1)}}/>:!error&&<p>讀取 {name}…</p>}
 {name&&<button disabled={busy} onClick={()=>move(index+1)}>暫跳此圖，不儲存</button>}
 </section></main>
}
function useUrl(blob?:Blob){
 const [src,set]=useState<{blob:Blob;url:string}>()
 useEffect(()=>{
  if(!blob)return
  const url=URL.createObjectURL(blob)
  set({blob,url})
  return()=>URL.revokeObjectURL(url)
 },[blob])
 return src&&src.blob===blob?src.url:undefined
}
const empty:Draft={masks:[],excluded:[],boxes:{}}
function Review({group,busy,lock,saved}:{group:Group;busy:boolean;lock:(v:boolean)=>void;saved:(r:Omit<Report,'group'>)=>void}){
 const {s,numbers}=group
 const [start]=useState(()=>performance.now())
 const [draft,change]=useState<Draft>(empty),[view,show]=useState<Preview>(),[error,tell]=useState('')
 const points=positions(s,group.points,draft)
 const [picked,pick]=useState<string[]>([]),[inspected,confirm]=useState(false),[noText,none]=useState(false)
 const [topic,unit]=useState([s.unitName,...points.map(p=>p.topic)].find(t=>t&&t!=='未分類／待核對')||'')
 const [draw,tool]=useState(''),[drag,trace]=useState<Rect>(),[large,zoom]=useState(false)
 const [loaded,seen]=useState(''),[original,read]=useState(false)
 const origin=useRef<XY|undefined>(undefined)
 const raw=useUrl(s.imageBlob),raster=useUrl(view?.blob)
 const manual=s.annotations.filter(a=>a.kind==='answer_mask').length+draft.masks.length
 const redundant=view?redundantMasks(view.scan,manual,draft.excluded):[]
 const active=points.filter(p=>!view?.errors.has(p.id)&&compatible(s,p)&&(p.verificationStatus==='verified'||picked.includes(p.id)))
 const ok=!!view?.blob&&!!raster&&loaded===raster&&original&&active.length>0&&!draw&&!!topic.trim()&&topic.trim()!=='未分類／待核對'&&(manual>0||noText&&!s.hasEmbeddedAnswerText)
 useEffect(()=>{
  let live=true
  void inspectDraft(group,draft).then(v=>{if(live)show(v)}).catch(e=>{if(live)tell(note(e))})
  return()=>{live=false}
 },[group,draft])
 function revise(next:Draft){
  confirm(false);none(false);pick([]);tell('');show(undefined);seen('');change(next);tool('')
 }
 function at(e:PointerEvent){
  const b=e.currentTarget.getBoundingClientRect()
  return {u:clip((e.clientX-b.left)/b.width),v:clip((e.clientY-b.top)/b.height)}
 }
 function end(e:PointerEvent){
  if(!origin.current||!draw||draw.startsWith('exclude:')||busy)return
  if(draw.startsWith('move:')){
   origin.current=undefined;trace(undefined)
   revise({...draft,moves:{...draft.moves,[draw.slice(5)]:at(e)}})
   return
  }
  const box=bounds([origin.current,at(e)])
  origin.current=undefined;trace(undefined)
  if(!validBox(box)||box.w<.004||box.h<.004){tell('請拖曳出完整的框');return}
  if(draw==='mask'){
   revise({...draft,excluded:[],masks:[...draft.masks,{...box,id:crypto.randomUUID(),kind:'answer_mask',color:'#152130'}]})
  }else{
   if(!points.find(p=>p.id===draw)?.points.some(t=>covers(box,t))){tell('反向框須包含該標記的針尖');return}
   revise({...draft,boxes:{...draft.boxes,[draw]:box}})
  }
 }
 const sending=useRef(false)
 async function save(){
  if(!view||!ok||!inspected||sending.current)return
  sending.current=true;lock(true);tell('')
  try{
   const result=await commitGroup(group,{...draft,topic,inspected,noText,picked},view)
   saved({ms:Math.round(performance.now()-start),count:result.ready.length,held:result.held.length,added:picked.length})
  }catch(e){tell(note(e));confirm(false)}
  finally{sending.current=false;lock(false)}
 }
 return <fieldset disabled={busy} className="stack-md">
 <div className="chooser">
 <label>考試單元 <input value={topic} placeholder="填入本圖單元" onChange={e=>{unit(e.target.value);confirm(false)}}/></label>
 <button onClick={()=>zoom(!large)}>{large?'並排對照':'放大對照'}</button>
 <button disabled={!view} onClick={()=>{tool(draw?'':'mask');confirm(false)}}>{draw?'取消畫框':'補畫答案遮罩'}</button>
 <button disabled={!draft.masks.length} onClick={()=>revise({...draft,excluded:[],masks:draft.masks.slice(0,-1)})}>復原補框</button>
 </div>
 <small>原圖 · {s.sourceMaterialTitle} {s.sourcePageOrSlideNum?'第 '+s.sourcePageOrSlideNum+' 頁':''} · 切圖將捨棄未儲存的調整。計時從本張載入至儲存，含停留時間。</small>
 <div className={'pin-compare'+(large?' wide':'')}>
 <div><b>原圖與針尖</b>
 <div className="pin-figure" style={{touchAction:draw?'none':'auto'}}
 onPointerDown={e=>{if(draw&&!draw.startsWith('exclude:')&&e.isPrimary){origin.current=at(e);e.currentTarget.setPointerCapture(e.pointerId)}}}
 onPointerMove={e=>{if(origin.current&&e.isPrimary&&!draw.startsWith('move:'))trace(bounds([origin.current,at(e)]))}}
 onPointerUp={e=>{if(e.isPrimary)end(e)}} onPointerCancel={()=>{origin.current=undefined;trace(undefined)}}>
 {raw&&<img src={raw} alt="原圖核對" draggable={false} onLoad={()=>read(true)}/>}
 {view?.scan.masks.map((m,i)=>i<manual?<i key={i} style={pos(m)}/>:<button key={i} aria-label={'自動遮罩 '+(i+1)} disabled={!!draw}
  aria-pressed={draft.excluded.includes(i)} style={{...pos(m),...(draw==='exclude:'+i?{outline:'4px solid #d91750',zIndex:2}:{})}} onClick={()=>{confirm(false);tool('exclude:'+i)}}/>)}
 {points.map((p,i)=>compatible(s,p)&&p.points.map(t=><span className="pin-tip" key={p.id+t.id} style={{left:pct(t.u),top:pct(t.v)}}>{numbers[i]}</span>))}
 {Object.entries(draft.boxes).map(([id,b])=><i className="region" key={id} style={pos(b)}/>)}
 {drag&&<i style={pos(drag)}/>}
 </div></div>
 <div><b>正式遮字預覽 · 不含作答時加上的針尖</b>
 {raster?<img src={raster} alt="正式遮字預覽" onLoad={()=>seen(raster)}/>:<p role="status">{view?.problem||error||'正在檢查圖版與遮罩…'}</p>}</div></div>
 {view&&<div className="pin-help">原始檢測 · {labels[view.scan.issue]} · 共 {view.scan.masks.length} 框 · 手繪 {manual} · 明確排除 {draft.excluded.length}
 <p><strong>{explainMasks(view.scan,manual,draft.excluded)}</strong></p>
 {redundant.length>0&&<button disabled={!!draw} onClick={()=>revise({...draft,excluded:[...draft.excluded,...redundant]})}>合併完全重疊的 {redundant.length} 個自動框，保留全部遮蔽範圍</button>}
 {!!draft.excluded.length&&<button disabled={!!draw} onClick={()=>revise({...draft,excluded:[]})}>恢復全部自動框</button>}
 <p>橘框是自動遮罩。點框可逐一排除誤認的非文字區域。若框內有字，請先補畫較精確的遮罩，再核對重疊框。改遮罩會重設勾選，增減手繪框也會重算自動框。</p>
 {!!view.scan.masks.slice(manual).length&&<label>逐框檢查 <select aria-label="選取自動遮罩" value={draw.startsWith('exclude:')?draw:''} disabled={!!draw&&!draw.startsWith('exclude:')} onChange={e=>{tool(e.target.value);confirm(false)}}>
 <option value="">依編號選取</option>
 {view.scan.masks.map((m,i)=>i<manual?null:<option key={i} value={'exclude:'+i}>第 {i+1} 框 {draft.excluded.includes(i)?'已排除':points.some(p=>p.points.some(t=>covers(m,t,.003)))?'靠近針尖':view.scan.arrows.some(a=>covers(m,a,.003))?'靠近箭尖':''}</option>)}
 </select></label>}
 {draw.startsWith('exclude:')?<button onClick={()=>{const i=Number(draw.slice(8));revise({...draft,excluded:toggle(draft.excluded,i)})}}>
 {draft.excluded.includes(Number(draw.slice(8)))?'恢復此遮罩':'本人確認此框無未遮答案，排除第 '+(Number(draw.slice(8))+1)+' 框'}</button>:
 draw.startsWith('move:')?<strong>在原圖點選新的針尖位置，請對照教材，切勿為通過檢查而移開遮擋。</strong>:draw&&<strong>在原圖拖曳，畫出{draw==='mask'?'答案遮罩':'包含指定針尖的反向框'}。</strong>}</div>}
 <div className="pin-list">{points.map((p,i)=>{
  const warning=view?.errors.get(p.id)||view?.problem
  const on=picked.includes(p.id)
  return <div className="pin-record" key={p.id}>
  <strong>{numbers[i]} · {stageNames[p.verificationStatus]} · {[p.nameZh,p.nameEn].filter(Boolean).join(' / ')}</strong>
  <small>{p.identificationClues} {warning||(!view?'檢查中':p.verificationStatus==='verified'?'沿用已核答案':'可逐項核對')}</small>
  {p.verificationStatus==='pending'&&<label><input type="checkbox" disabled={!view?.blob||!!warning||!!draw} checked={on}
   onChange={()=>{pick(toggle(picked,p.id));confirm(false)}}/>我已對照教材，確認 {numbers[i]} 答案及針尖</label>}
  {movable(s,p)&&!draft.boxes[p.id]&&<button disabled={!!draw||!view} onClick={()=>{
   if(draft.moves?.[p.id]){const moves={...draft.moves};delete moves[p.id];revise({...draft,moves})}
   else{tool('move:'+p.id);confirm(false)}
  }}>{draft.moves?.[p.id]?'復原定位':'調整針尖'} {numbers[i]}</button>}
  {compatible(s,p)&&<button disabled={!!draw||!view} onClick={()=>{
   if(draft.boxes[p.id]){const boxes={...draft.boxes};delete boxes[p.id];revise({...draft,boxes})}
   else{tool(p.id);confirm(false)}
  }}>{draft.boxes[p.id]?'取消新框':'畫反向框'} {numbers[i]}</button>}
  </div>
 })}</div>
 {!manual&&(s.hasEmbeddedAnswerText?<p>原圖已有內嵌答案標記，請先補畫遮罩。</p>:<label><input type="checkbox" checked={noText} onChange={e=>{none(e.target.checked);confirm(false)}}/>原圖確無答案文字</label>)}
 <label><input type="checkbox" checked={inspected} disabled={!ok} onChange={e=>confirm(e.target.checked)}/>本人已核對單元、答案、針尖及新增反向框，確認遮字後沒有洩題文字、舊箭頭提示或目標遮擋</label>
 {error&&<p role="alert">{error}</p>}
 <button className="btn btn-primary" disabled={!ok||!inspected} onClick={()=>void save()}>儲存並轉題 · {view?.blob?active.length:0} 站，接續下一張</button>
 </fieldset>
}
