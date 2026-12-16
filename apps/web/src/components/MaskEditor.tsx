import {useState,useEffect,useRef,type PointerEvent} from 'react'
import {uid,adjust,bounds,clip,center,valid,terms,audit,ready,type Sheet,type Shape,type Mark} from '../engines/occlusion'
import type {XY,Rect} from '../engines/atlasTargets'
import {probe} from '../engines/maskSource'
import {hash} from '../engines/maskSource'

export function useURL(blob?:Blob){
 const [src,set]=useState<{blob:Blob;url:string}>()
 useEffect(()=>{if(!blob)return;const url=URL.createObjectURL(blob);set({blob,url});return()=>URL.revokeObjectURL(url)},[blob])
 return src&&src.blob===blob?src.url:undefined
}
export function Glyph({b,...props}:{b:Shape}&React.SVGProps<SVGElement>){
 if(b.path)return <polygon {...props as React.SVGProps<SVGPolygonElement>} points={b.path.map(p=>[p.u*1000,p.v*1000].join(',')).join(' ')}/>
 if(b.shape==='橢圓')return <ellipse {...props as React.SVGProps<SVGEllipseElement>} cx={center(b).u*1000} cy={center(b).v*1000} rx={b.w*500} ry={b.h*500}/>
 return <rect {...props as React.SVGProps<SVGRectElement>} x={b.u*1000} y={b.v*1000} width={b.w*1000} height={b.h*1000}/>
}
const shapes=['矩形','橢圓','多邊形','自由圈選'] as const
type Tool=typeof shapes[number]|'移動'|'大小'|'平移'|'引線'|'箭尖'
const len=(a:XY,b:XY)=>Math.hypot(a.u-b.u,a.v-b.v)
const empty={u:0,v:0}
export function MaskEditor({s,change,next,points,focus}:{focus?:string;s:Sheet;points:import('../types/models').KnowledgePoint[];change:(r:Sheet)=>void;next:()=>void}){
 const [tool,pick]=useState<Tool>('矩形'),[target,aim]=useState(false),[sel,choose]=useState(focus||''),[multi,add]=useState<string[]>([])
 const [scale,zoom]=useState(1),[pan,shift]=useState(empty),[view,toggle]=useState(0),[trace,draw]=useState<XY[]>([])
 const [note,tell]=useState(''),[ok,confirm]=useState(false),[testing,test]=useState(false)
 const undo=useRef<Mark[][]>([]),redo=useRef<Mark[][]>([]),start=useRef(Date.now())
 function elapsed(){
  const now=Date.now(),seconds=Math.max(0,(now-start.current)/1000)
  start.current=now
  return (s.elapsed||0)+seconds
 }
 const pen=useRef<number|undefined>(undefined)
 const fingers=useRef(new Map<number,XY>()),drag=useRef<XY[]>([]),pinch=useRef(false),host=useRef<SVGSVGElement>(null)
 const src=useURL(s.blob),list=s.marks,m=list.find(x=>x.id===sel),selected=list.filter(x=>x===m||x.group&&m?.group===x.group||addIds(x))
 function addIds(x:Mark){return multi.includes(x.id)}
 function apply(marks:Mark[],remember=true){
  if(remember){undo.current=[...undo.current.slice(-49),list];redo.current=[]}
  confirm(false);tell('');change({...s,marks,elapsed:elapsed(),sealed:false,sourceReview:false,review:undefined,reviewActions:(s.reviewActions||0)+1})
 }
 function back(reverse=false){
  const [a,b]=reverse?[redo,undo]:[undo,redo],v=a.current.pop()
  if(v){b.current.push(list);apply(v,false)}
 }
 function patch(data:Partial<Mark>,verify=false){
  apply(list.map(x=>x===m?{...x,verified:verify,...data}:x))
 }
 function remove(){if(m){apply(list.filter(x=>!selected.includes(x)));choose('');add([])}}
 function push(b:Shape){
  if(!valid(b)||b.w<.002||b.h<.002)return
  if(target&&m){patch({target:b,tip:undefined});aim(false);pick('箭尖')}
  else{
   const id=uid();apply([...list,{...b,id,name:'',reason:'手繪'}]);choose(id);add([])
  }
 }
 function finish(points:XY[]){
  draw([]);drag.current=[]
  if(points.length<2)return
  const a=points[0],b=points.at(-1)!
  if(tool==='移動'||tool==='大小'){
   if(!m)return
   const delta={u:b.u-a.u,v:b.v-a.v}
   const rows=list.map(x=>{
    if(!selected.includes(x))return x
    const base=target?x.target:x
    if(!base)return x
    const r:Rect={u:base.u,v:base.v,w:base.w,h:base.h}
    if(tool==='大小'){r.w+=delta.u;r.h+=delta.v}else{r.u+=delta.u;r.v+=delta.v}
    const mod=adjust(base,r)
    if(!valid(mod))return x
    return {...x,...(target?{target:mod}:mod),verified:false}
   })
   apply(rows);return
  }
  if(tool==='箭尖'||tool==='引線'){if(m)patch({tip:b,...(tool==='引線'?{tail:a}:{})});return}
  if(tool==='平移')return
  const path=tool==='多邊形'||tool==='自由圈選'?points:undefined
  push({...bounds(points),path,shape:tool})
 }
 function point(e:PointerEvent){
  const r=host.current!.getBoundingClientRect()
  return {u:clip((e.clientX-r.left)/r.width),v:clip((e.clientY-r.top)/r.height)}
 }
 function track(e:PointerEvent,down=false){
  const f=fingers.current
  if(!down&&!f.has(e.pointerId))return
  const before=[...f.values()],p={u:e.clientX,v:e.clientY},last=f.get(e.pointerId)
  f.set(e.pointerId,p)
  if(f.size>1){
   pinch.current=true;drag.current=[];draw([])
   const pts=[...f.values()]
   if(before.length===2&&last){
    zoom(x=>Math.max(.5,Math.min(8,x*len(pts[0],pts[1])/Math.max(1,len(before[0],before[1])))))
    shift(t=>({u:t.u+(p.u-last.u)/2,v:t.v+(p.v-last.v)/2}))
   }
   return
  }
  if(pinch.current)return
  if(tool==='平移'&&last){shift(t=>({u:t.u+p.u-last.u,v:t.v+p.v-last.v}));return}
  const a=point(e)
  if(tool==='多邊形')return
  if(down)drag.current=[a]
  else if(tool==='自由圈選')drag.current.push(a)
  else drag.current=[drag.current[0],a]
  draw([...drag.current])
 }
 const select=(id:string)=>{choose(id);aim(false);add([])}
 function press(e:React.KeyboardEvent){
  if(/input|textarea|select/i.test((e.target as Element).tagName))return
  if(m&&e.key.toLowerCase()==='s')patch({skip:true,ignore:false})
  if(m&&e.key.toLowerCase()==='r')patch({skip:true,ignore:true})
  if(m&&e.key.toLowerCase()==='j')choose(list[(list.indexOf(m)+1)%list.length].id)
  if(e.key==='Delete')remove()
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();back(e.shiftKey)}
  if(e.key==='Escape'){draw([]);drag.current=[]}
  if(m&&e.key.startsWith('Arrow')){
   e.preventDefault()
   const step=e.shiftKey?.01:.001
   const r={u:m.u+(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0),v:m.v+(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0),w:m.w,h:m.h}
   if(valid(r))patch(adjust(m,r))
  }
 }
 async function check(){
  test(true)
  try{
   if(await hash(s.blob)!==s.image)throw Error('圖版校驗失敗')
   const {boxes}=await probe(s.blob)
   const reasons=audit(list,s.native?s.checks||[]:boxes)
   if(s.warnings.includes('未重建'))reasons.push('改由 PDF 匯入')
   if(list.some(x=>ready(x)&&x.target&&!x.tip))reasons.push('需在目標範圍內核定箭尖')
   if(!list.some(x=>ready(x)||!x.ignore&&!x.labelOnly))reasons.push('尚無可用遮罩或已核准位置')
   if(list.some(x=>ready(x)&&x.labelOnly&&!x.tip))reasons.push('位置缺少箭尖')
   if(s.kind==='流程排序'){
    const ns=list.filter(ready).map(x=>x.order)
    if(ns.length>5||ns.length<2||ns.some(x=>!x||x<1)||new Set(ns).size!==ns.length)reasons.push('請設定 2–5 個相異步驟')
   }
   if(reasons.length){tell(reasons.join(' · '));return}
   if(!ok){tell('自動檢查通過，請本人檢查原圖和遮罩，勾選後再儲存。');return}
   change({...s,sealed:true,sourceReview:true,checks:s.native?s.checks:boxes,elapsed:elapsed(),review:new Date().toISOString()})
   tell(list.some(ready)?'已核對，可練習。未核准的答案不計分。':'圖面已核對，只能不計分自測')
  }catch{tell('無法完成檢查，請重新選取原檔')}
  finally{test(false)}
 }
 return <fieldset disabled={testing} onKeyDown={press} tabIndex={0}>
 <legend>{s.title} · p.{s.page} · {s.sealed?'已核對':'待核'} · v{s.revision}</legend>
 <div className="oc-row"><select aria-label="卡片類型" value={s.kind} onChange={e=>{confirm(false);change({...s,kind:e.target.value,sealed:false,review:undefined,sourceReview:false,marks:s.marks.map(x=>({...x,verified:false}))})}}>
 {['圖片遮字','段落填空','流程排序','圖表回想'].map(k=><option key={k}>{k}</option>)}</select>
 {[...shapes,'移動','大小','平移','箭尖','引線'].map(k=><button key={k} aria-pressed={tool===k} onClick={()=>{pick(k as Tool);draw([])}}>{k}</button>)}
 {tool==='多邊形'&&<button onClick={()=>finish(trace)} disabled={trace.length<3}>閉合</button>}
 <button disabled={!m} aria-pressed={target} onClick={()=>{aim(!target);pick('矩形')}}>{target?'正在畫目標區':'畫目標區'}</button>
 <button onClick={()=>back()}>復原</button><button onClick={()=>back(true)}>重做</button>
 <button onClick={()=>toggle((view+1)%3)}>{['看原圖','看遮罩','回編輯'][view]}</button>
 <button onClick={()=>zoom(Math.min(scale*1.5,8))}>放大</button><button onClick={()=>{zoom(1);shift(empty)}}>重置視角</button>
 </div>
 <small>J 下一項 · S 只遮 · R 駁回 · Ctrl+Z 復原。{s.warnings} 選取後拖移或調整大小。按方向鍵微調，雙指平移縮放。引線從標籤拖至箭尖。</small>
 <div className="oc-stage"><div style={{position:'relative',transform:'translate('+pan.u+'px,'+pan.v+'px) scale('+scale+')'}}>
 <img src={src} alt="編輯圖版" draggable={false}/>
 <svg ref={host} viewBox="0 0 1000 1000" preserveAspectRatio="none" style={{touchAction:'none'}}
 onPointerDown={e=>{
  if(e.pointerType==='touch'&&(pen.current!==undefined||Math.max(e.width,e.height)>42))return
  if(e.pointerType==='pen'){
   pen.current=e.pointerId;fingers.current.clear();pinch.current=false;drag.current=[]
  }
  e.currentTarget.setPointerCapture(e.pointerId);track(e,true)
 }}
 onPointerMove={e=>track(e)} onPointerCancel={e=>{if(!fingers.current.has(e.pointerId))return;pen.current=undefined;fingers.current.clear();drag.current=[];draw([]);pinch.current=false}}
 onPointerUp={e=>{
  const f=fingers.current
  if(!f.delete(e.pointerId))return
  if(e.pointerId===pen.current)pen.current=undefined
  if(pinch.current){if(!f.size)pinch.current=false;return}
  if(tool==='多邊形'){draw([...trace,point(e)]);return}
  if(drag.current.length)finish([...drag.current,point(e)])
 }}>
 {view!==1&&list.map(x=><g key={x.id}>
 {!x.labelOnly&&(!x.ignore||!view)&&<Glyph b={x} stroke={view?'#152130':x===m?'#ffab08':x.ignore?'#94a3b8':'#2084cc'} strokeWidth={3}
 fill={view?'#152130':x===m?'#ffa50066':'#073e7650'} onPointerDown={e=>{if(!view&&tool==='移動'&&!target&&!selected.includes(x)){select(x.id);e.currentTarget.ownerSVGElement?.focus()}}}/>}
 {!view&&x.target&&<Glyph b={x.target} fill="#00bc8930" stroke="teal" strokeWidth={4}/>}
 {!view&&x.tip&&<circle cx={x.tip.u*1000} cy={x.tip.v*1000} r={8} fill="#ea2341"/>}
 {!view&&x.tip&&x.tail&&<line x1={x.tip.u*1000} x2={x.tail.u*1000} y1={x.tip.v*1000} y2={x.tail.v*1000} stroke="orange"/>}
 </g>)}
 {trace.length>0&&<Glyph b={{...bounds(trace),path:tool==='多邊形'||tool==='自由圈選'?trace:undefined,shape:tool==='橢圓'?tool:undefined}} fill="#fdba7438" stroke="#f59e0b" strokeWidth={4}/>}
 </svg></div></div>
 <div className="oc-row oc-list">{list.map((x,i)=><button key={x.id} aria-pressed={selected.includes(x)} onClick={()=>select(x.id)}>{i+1} {x.texture?'紋理？ ':''}{x.ignore?'排除':ready(x)?'✓':x.skip?'僅遮':'待核'} {x.name.slice(0,20)}</button>)}</div>
 {m&&<><div className="oc-row"><small>{m.reason}</small>
 <small>{m.reason} · {m.tip?'已定位箭尖':'無核准針點'} · {m.target?'有目標區':'無反向區域'}</small>
 <button onClick={()=>{const {u,v}=m.tip||center(m);const r=host.current?.getBoundingClientRect();zoom(3);shift({u:(.5-u)*3*(r?.width||0)/scale,v:(.5-v)*3*(r?.height||0)/scale})}}>局部放大</button>
 <button onClick={()=>patch({skip:false,ignore:false})}>撤銷核准</button>
 <input aria-label="核准答案" placeholder="名稱 | 可接受別名" value={m.name} onChange={e=>patch({name:e.target.value,skip:false,ignore:false})}/>
 {points.length>0&&<select aria-label="關聯既有知識點" value={m.concept||''} onChange={e=>patch({concept:e.target.value||undefined})}>
 <option value="">獨立複習或選擇關聯知識點</option>{points.map(p=><option key={p.id} value={p.id}>{p.titleZh||p.titleEn}</option>)}</select>}
 <input aria-label="辨認依據" placeholder="原頁可見的鑑別依據" value={m.clue||''} onChange={e=>patch({clue:e.target.value})}/>
 {s.kind==='流程排序'&&<input type="number" aria-label="順序" min={1} value={m.order||''} onChange={e=>patch({order:+e.target.value})}/>}
 <button onClick={()=>patch({skip:false,ignore:false},true)} disabled={!terms(m.name).length||m.labelOnly&&!m.tip}>核准此項</button>
 <button onClick={()=>patch({skip:true,ignore:false})}>只遮不考</button><button onClick={()=>patch({ignore:true,skip:true})}>排除非答案</button>
 <button onClick={()=>patch({tip:undefined,target:undefined,tail:undefined})}>解除定位</button>
 <button onClick={()=>{const id=uid();apply([...list,{...m,id,verified:false,group:undefined,target:undefined,tip:undefined}]);select(id);pick('移動')}}>複製</button>
 <button onClick={remove}>刪除</button>
 <select value="" aria-label="加選" onChange={e=>add([...multi,e.target.value])}><option value="">加選</option>{list.map((x,i)=><option value={x.id} key={x.id}>{i+1}</option>)}</select>
 {[true,false].map(g=><button key={String(g)} onClick={()=>{const group=g?uid():undefined;apply(list.map(x=>selected.includes(x)?{...x,group}:x));add([])}}>{g?'群組':'拆分'}</button>)}
 </div></>}
 <div className="oc-row"><label><input type="checkbox" checked={ok} onChange={e=>confirm(e.target.checked)}/>本人已核對圖版、全部答案與別名、殘字、箭尖及目標（只核准已選考點，其他標籤仍遮住）</label>
 <button className="primary" onClick={check}>修正後重測並儲存</button><button onClick={next}>下一張</button>{note}</div>
 </fieldset>
}
