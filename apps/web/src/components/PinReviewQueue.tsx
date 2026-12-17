import {MaskPatch} from './MaskPatch'
import {EditDraft} from './EditDraft'
import {db} from '../db/medatlasDb'
import {LabOspeSimulator,stationPool} from './LabOspeSimulator'
import {updateLabVisualSrs} from '../engines/labAtlasEngine'
import {effective,protectedTips,type Cut} from '../engines/maskRepair'
import {seal} from '../engines/examPixels'
import {maskVersion} from '../engines/labReview'
import {type Point,type Spec} from '../engines/atlasTargets'
import type {LabCourseConfig,LabPracticeAttempt} from '../types/labModels'

type Ticket={s:Spec;points:Point[]}
const snapshot=(s:Spec)=>JSON.stringify([s.sha256,s.updatedAt,s.spotterSafety,maskVersion(s)])
export async function recheck(ticket:Ticket,scope:string){
 const s=await db.labSpecimens.get(ticket.s.id)
 if(!s||scope!==owner()||snapshot(s)!==snapshot(ticket.s))throw Error('圖版或帳號已變更，請重算')
 const current=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
 const points=current.filter(p=>ticket.points.some(q=>q.id===p.id&&JSON.stringify(q)===JSON.stringify(p)))
 const pool=stationPool({questions:[],extendedPoints:points,specMap:new Map([[s.id,s]]),courseConfig:{id:s.courseId},drillMode:'verified_pins'}).eligiblePool
 if(!pool.length||pool.length!==ticket.points.length)throw Error('題數變動，請重算')
 for(const x of pool)await seal(s,x.extendedPoint!.points)
 const course:LabCourseConfig=await db.labCourseConfigs.get(s.courseId)??{id:s.courseId,titleZh:'已核對針點',titleEn:'',driveFolderKeywords:[],examScopes:[],digitalSlidePortals:[],studyTips:[],updatedAt:''}
 if(scope!==owner())throw Error('帳號已切換')
 return {course,points,s}
}
export function Crops({src,t,boxes,zoom=1}:{zoom?:number;src?:string;t:XY;boxes?:Rect[]}){
 const canvas=useRef<HTMLCanvasElement>(null)
 useEffect(()=>{
  const c=canvas.current
  if(!src||!c)return
  const im=new Image()
  im.onload=()=>{
   const g=c.getContext('2d')!,w=im.naturalWidth,h=im.naturalHeight
   g.fillStyle='#263546';g.fillRect(0,0,320,180)
   const factor=zoom*320/(Math.max(100,Math.min(w,h)*.26))
   g.save();g.translate(160,90);g.scale(factor,factor);g.translate(-t.u*w,-t.v*h)
   g.drawImage(im,0,0);g.fillStyle=g.strokeStyle='#152130';g.lineWidth=3
   for(const m of boxes||[]){g.fillRect(m.u*w,m.v*h,m.w*w,m.h*h);g.strokeRect(m.u*w,m.v*h,m.w*w,m.h*h)}
   g.restore()
   for(const color of ['#151624','#ffea64']){g.strokeStyle=color;g.lineWidth=color==='#151624'?4:2;g.beginPath();g.arc(160,90,13,0,Math.PI*2);g.stroke()}
  }
  im.src=src
  return()=>{im.onload=null}
 },[src,t,boxes,zoom])
 return src?<canvas ref={canvas} width={320} height={180} style={{width:'min(230px,100%)'}} aria-label="局部放大，圈心為待核位置"/>:null
}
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
type Report={ticket:Ticket;group:string;ms:number;count:number;held:number;added:number}
function download(rows:Report[]){
 const csv=['圖號,開啟至寫入毫秒,通過針點,隔離,本次核准候選',...rows.map(r=>[r.group,r.ms,r.count,r.held,r.added].join(','))].join('\r\n')
 const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
 const a=document.createElement('a');a.href=url;a.download='MedAtlas-pin-review.csv';a.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
export function PinReviewQueue({rows,finish,identities,lecture}:{lecture?:Record<string,number>;identities:Record<string,string[][]>;rows:PinRow[];finish:()=>void}){
 const [scope]=useState(owner)
 const groups=[...new Set(rows.filter(r=>(!lecture||lecture[r.group])&&!r.ready&&r.status!=='已撤銷').sort((a,b)=>score(b)-score(a)).map(r=>r.group))]
 function score(r:PinRow){return (r.pixels==='通過'?2:0)+(r.status==='已核'?1:0)}
 const [index,go]=useState(()=>Math.max(0,groups.indexOf(new URLSearchParams(location.search).get("group")||""))),[log,record]=useState<Report[]>([]),[group,open]=useState<Group>(),[error,tell]=useState('')
 const [busy,lock]=useState(false),[repeat,retry]=useState(0)
 const [round,play]=useState<Awaited<ReturnType<typeof recheck>>>()
 const name=groups[index]
 useEffect(()=>{
  if(!name)return
  let live=true
  open(undefined);tell('')
  void loadGroup(name,scope,JSON.stringify(identities[name])).then(g=>{if(live)open(g)}).catch(e=>{if(live)tell(note(e))})
  return()=>{live=false}
 },[name,scope,repeat])
 function move(i:number){open(undefined);go(i);retry(x=>x+1);window.scrollTo(0,0)}
 useEffect(()=>{
  function keys(e:KeyboardEvent){
   if(busy||round||e.repeat||!e.altKey||/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName))return
   if(e.key==='ArrowDown'&&index<groups.length){e.preventDefault();move(index+1)}
   if(e.key==='ArrowUp'&&index>0){e.preventDefault();move(index-1)}
  }
  window.addEventListener('keydown',keys)
  return()=>window.removeEventListener('keydown',keys)
 })
 const last=log.at(-1)
 if(round){
  const {course,s,points}=round
  async function recordAttempt(a:LabPracticeAttempt){
   if(owner()!==scope)throw Error('請重開')
   await db.transaction('rw',[db.labPracticeAttempts,db.labVisualSrs],async()=>{
    if(await db.labPracticeAttempts.get(a.id))return
    await db.labPracticeAttempts.add(a)
    await db.labVisualSrs.put(updateLabVisualSrs(await db.labVisualSrs.get(s.id),s,a))
   })
  }
  return <main className="main-content"><button onClick={()=>play(undefined)}>離開這輪，返回清冊</button>
   <LabOspeSimulator courseConfig={course} questions={[]} specimens={[s]} extendedPoints={points} priorAttempts={[]} startVerified onRecordAttempt={recordAttempt}/></main>
 }
 return <main className="main-content"><section className="card stack-md pin-desk">
 <header className="chooser"><h2>逐圖核對與轉題</h2><a href="?audit=finish">已核答案快轉</a>　<a href="?audit=packet">教材定位候選</a>　
 <button disabled={busy} onClick={finish}>返回並重算題數</button>
 {last&&<button className="btn btn-primary" disabled={busy} onClick={async()=>{
 lock(true);tell('')
 try{play(await recheck(last.ticket,scope));window.scrollTo(0,0)}catch(e){tell(note(e))}finally{lock(false)}
 }}>開始這 {Math.min(10,last.count)} 站</button>}
 {last&&<button onClick={()=>download(log)}>下載本輪核對時間 CSV</button>}</header>
 {last&&<p role="status">{last.group} 已儲存 · 通過 {last.count} 站 · 隔離 {last.held} 筆 · 新核 {last.added} 筆 · {(last.ms/1000).toFixed(1)} 秒</p>}
 <div className="chooser">{groups.map((v,i)=><button key={v} disabled={busy||name===v} onClick={()=>move(i)}>{lecture?'p.'+lecture[v]+' · ':''}{v}{log.some(x=>x.group===v)?' 已存':''}</button>)}</div>
 {error&&<p role="alert">{error}</p>}
 {!name?<p>{lecture&&<a href="?audit=gallery&quick=1">查看全部標記</a>} 本輪結束。請重算題數，回到實驗跑台選「已核對針點」。已有其他分頁時請重新整理圖庫。</p>:
 group?<Review refresh={finish} key={name+repeat} group={group} busy={busy} lock={lock} saved={r=>{record([...log,{...r,group:name}]);move(index+1)}}/>:!error&&<p>讀取 {name}…</p>}
 {name&&<button disabled={busy} onClick={()=>move(index+1)}>暫跳此圖，不儲存 · Alt ↓ / ↑</button>}
 </section></main>
}
export function useUrl(blob?:Blob){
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
function Review({group,busy,lock,saved,refresh}:{refresh:()=>void;group:Group;busy:boolean;lock:(v:boolean)=>void;saved:(r:Omit<Report,'group'>)=>void}){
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
 const manual=(draft.replacement?.length??s.annotations.filter(a=>a.kind==='answer_mask').length)+draft.masks.length
 const redundant=view?redundantMasks(view.scan,manual,draft.excluded):[]
 const tips=view?[...protectedTips(view.scan),...points.filter(p=>compatible(s,p)).flatMap(p=>p.points)]:[]
 const collisions=view?tips.filter(t=>view.scan.masks.some(m=>covers(m,t,.003))):[]
 const [focus,setFocus]=useState(0)
 const center=collisions[focus]||collisions[0]
 const boxes=(mode?:Cut)=>view?effective(view.scan,draft.excluded,tips,mode,draft.combine):[]
 const [history,remember]=useState<Draft[]>([])
 const hints=points.find(p=>compatible(s,p)&&p.verificationStatus==='pending'&&p.lectureDraft?.masks.length)?.lectureDraft?.masks
 const canSplit=!!view&&!!collisions.length&&tips.every(t=>view.scan.masks.slice(0,manual).every(m=>!covers(m,t,.003)))
 const batch=points.filter(p=>p.verificationStatus==='pending'&&compatible(s,p)&&p.points.length>0&&
  !p.needsHigherMagOriginal&&!!(p.nameZh.trim()||p.nameEn.trim())&&!view?.errors.has(p.id)&&!view?.problem&&
  !s.spotterSafety?.held?.includes(p.id))
 const regions=points.flatMap(p=>{
  const b=p.lectureDraft?.region
  return p.verificationStatus==='pending'&&compatible(s,p)&&!draft.boxes[p.id]&&p.points.length===1&&
   b&&validBox(b)&&covers(b,p.points[0])&&!points.some(q=>q.id!==p.id&&q.points.some(t=>covers(b,t)))?
   [{id:p.id,b}]:[]
 })
 const active=points.filter(p=>!view?.errors.has(p.id)&&compatible(s,p)&&(p.verificationStatus==='verified'||picked.includes(p.id)))
 const ok=!!view?.blob&&!!raster&&loaded===raster&&original&&active.length>0&&Object.keys(draft.boxes).every(id=>active.some(p=>p.id===id))&&!draw&&!!topic.trim()&&topic.trim()!=='未分類／待核對'&&(manual>0||noText&&!s.hasEmbeddedAnswerText)
 useEffect(()=>{
  let live=true
  void inspectDraft(group,draft).then(v=>{if(live)show(v)}).catch(e=>{if(live)tell(note(e))})
  return()=>{live=false}
 },[group,draft])
 function revise(next:Draft,undo=false){
  remember(undo?history.slice(0,-1):[...history,draft]);setFocus(0)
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
   saved({ticket:{s:result.updated,points:result.ready},ms:Math.round(performance.now()-start),count:result.ready.length,held:result.held.length,added:picked.length})
  }catch(e){tell(note(e));confirm(false)}
  finally{sending.current=false;lock(false)}
 }
 return <fieldset disabled={busy} className="stack-md">
 <div className="chooser">
 <label>考試單元 <input value={topic} placeholder="填入本圖單元" onChange={e=>{unit(e.target.value);confirm(false)}}/></label>
 <button onClick={()=>zoom(!large)}>{large?'並排對照':'放大對照'}</button>
 <MaskPatch group={group} d={draft} view={view} src={raw} revise={revise}/>
 {canSplit&&hints&&!draft.cut&&<button disabled={!!draw} onClick={()=>revise({...draft,cut:'split'})}>試拆衝突框，逐處檢查漏字</button>}
 {hints&&hints.length<=50&&hints.every(validBox)&&!draft.masks.length&&<button disabled={!view||!!draw} onClick={()=>revise({...draft,excluded:[],masks:hints.map(({u,v,w,h})=>({id:crypto.randomUUID(),kind:'answer_mask',color:'#152130',u,v,w,h}))})}>試套教材標字遮罩，保留原框</button>}
 <button disabled={!view} onClick={()=>{tool(draw?'':'mask');confirm(false)}}>{draw?'取消畫框':'補畫答案遮罩'}</button>
 <button disabled={!history.length} onClick={()=>revise(history[history.length-1],true)}>撤銷上次調整</button>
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
 <p>自動框 {view.scan.masks.length-manual} · 完全包含 {redundant.length} · 靠近目標 {collisions.length} 處 · 本版 {boxes(draft.cut).length} 框</p>
 {view.scan.masks.length>100&&<button disabled={!!draw} onClick={()=>revise({...draft,combine:!draft.combine})}>{draft.combine?'撤回合併':'合併相鄰碎框，保留全部已遮像素'}</button>}
 {center&&<div>
 <label>檢查遮擋 <select value={focus} onChange={e=>setFocus(+e.target.value)}>{collisions.map((_,i)=><option key={i} value={i}>第 {i+1} 處</option>)}</select></label>
 <p>黃圈內為待核位置。下列方案套用至本圖衝突處，請逐處比對殘字。若露出任何答案或仍有箭頭提示，請勿通過。原手繪框保留。</p>
 <div className="chooser">
 {([undefined,'shrink','split'] as const).map((cut,i)=><div key={i}><Crops src={raw} t={center} boxes={boxes(cut)}/><br/>
 <button disabled={!!draw||cut===draft.cut||!!cut&&!canSplit} onClick={()=>revise({...draft,cut})}>{['原框','縮框','拆框'][i]}{cut===draft.cut?' · 目前':'預覽'}</button></div>)}
 </div></div>}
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
 {regions.length>0&&<button disabled={busy||!!draw||!view} onClick={()=>{
  const boxes={...draft.boxes}
  for(const {id,b} of regions)boxes[id]=b
  revise({...draft,boxes})
 }}>一起預覽 {regions.length} 個教材反向框 · 只套用草稿</button>}
 {batch.length>1&&<div className="card">
  <strong>本圖可一起核對 {batch.length} 筆</strong>
  <p>{batch.map(p=>numbers[points.indexOf(p)]+' '+(p.nameZh||p.nameEn)).join('、')}</p>
  <button disabled={busy||!!draw||!view?.blob||!raster||loaded!==raster||!original}
   onClick={()=>{pick([...new Set([...picked,...batch.map(p=>p.id)])]);confirm(false)}}>我已逐項核對上列答案及針尖，勾選這 {batch.length} 筆</button>
  <button disabled={busy} onClick={()=>{pick([]);confirm(false)}}>清除本圖勾選</button>
  <small>可在下方取消個別項目。最後核對試卷圖並儲存後才會轉題。</small>
 </div>}
 <div className="pin-list">{points.map((p,i)=>{
  const warning=view?.errors.get(p.id)||view?.problem
  const on=picked.includes(p.id)
  return <div className="pin-record" key={p.id}>
  <strong>{numbers[i]} · {stageNames[p.verificationStatus]} · {[p.nameZh,p.nameEn].filter(Boolean).join(' / ')}</strong>
  <small>{p.identificationClues} {p.differentialPoints} {(p as import('../engines/atlasTargets').Target).atlas?.note}</small>
  <small>依據　{p.sourceRef||'待補'} {p.sourcePageNum?'p.'+p.sourcePageNum:''} · 圖版 {p.imageVersionHash?.slice(0,10)} · {p.updatedAt}</small>
  {p.verificationStatus!=='verified'&&<EditDraft s={s} p={group.points[i]} scope={group.scope} done={refresh}/>}
  {compatible(s,p)&&p.points.map(t=><div key={t.id}><Crops src={raw} t={t}/><Crops src={raster} t={t}/></div>)}
  <small>{p.identificationClues} {warning||(!view?'檢查中':p.verificationStatus==='verified'?'沿用已核答案':'可逐項核對')}</small>
  {p.verificationStatus==='pending'&&<label><input type="checkbox" disabled={!view?.blob||!!warning||!!draw} checked={on}
   onChange={()=>{pick(toggle(picked,p.id));confirm(false)}}/>我已對照教材，確認 {numbers[i]} 答案及針尖</label>}
  {movable(s,p)&&!draft.boxes[p.id]&&<button disabled={!!draw||!view} onClick={()=>{
   if(draft.moves?.[p.id]){const moves={...draft.moves};delete moves[p.id];revise({...draft,moves})}
   else{tool('move:'+p.id);confirm(false)}
  }}>{draft.moves?.[p.id]?'復原定位':'調整針尖'} {numbers[i]}</button>}
  {p.verificationStatus==='pending'&&p.lectureDraft&&p.points.length===1&&validBox(p.lectureDraft.region)&&covers(p.lectureDraft.region,p.points[0])&&!draft.boxes[p.id]&&
   <button disabled={!view||!!draw} onClick={()=>revise({...draft,boxes:{...draft.boxes,[p.id]:p.lectureDraft!.region}})}>預覽教材反向框 {numbers[i]}，再核對</button>}
  {draft.boxes[p.id]&&p.verificationStatus==='pending'&&!on&&<small>須核對此針點與反向框，或取消新框後再儲存。</small>}
  {compatible(s,p)&&<button disabled={!!draw||!view} onClick={()=>{
   if(draft.boxes[p.id]){const boxes={...draft.boxes};delete boxes[p.id];revise({...draft,boxes})}
   else{tool(p.id);confirm(false)}
  }}>{draft.boxes[p.id]?'取消新框':'畫反向框'} {numbers[i]}</button>}
  </div>
 })}</div>
 {!manual&&(s.hasEmbeddedAnswerText?<p>原圖已有內嵌答案標記，請先補畫遮罩。</p>:<label><input type="checkbox" checked={noText} onChange={e=>{none(e.target.checked);confirm(false)}}/>原圖確無答案文字</label>)}
 <label><input type="checkbox" checked={inspected} disabled={!ok} onChange={e=>confirm(e.target.checked)}/>{draft.replacement&&"我同意保存手繪新版並封存舊版。"}本人已核對單元、答案、針尖及新增反向框，確認遮字後沒有洩題文字、舊箭頭提示或目標遮擋</label>
 {error&&<p role="alert">{error}</p>}
 <button className="btn btn-primary" disabled={!ok||!inspected} onClick={()=>void save()}>儲存並轉題 · {view?.blob?active.length:0} 站，接續下一張</button>
 </fieldset>
}
