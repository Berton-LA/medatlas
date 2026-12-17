import {seal} from '../engines/examPixels'
import {useState,useEffect,useRef} from 'react'
import {markKind,inside,regionBounds,type XY,type Rect,type Target,type Spec,type Region} from '../engines/atlasTargets'
import {validRegion} from '../engines/ospeScope'
export function imageXY(x:number,y:number,r:{left:number;top:number;width:number;height:number},turn:number){
 const a=(x-r.left)/r.width,b=(y-r.top)/r.height
 return [{u:a,v:b},{u:b,v:1-a},{u:1-a,v:1-b},{u:1-b,v:a}][turn%4]
}
const dist=(a:XY,b:XY)=>Math.hypot(a.u-b.u,a.v-b.v)
export function selection(a:XY,b:XY):Rect{
 return {u:Math.min(a.u,b.u),v:Math.min(a.v,b.v),w:Math.abs(a.u-b.u),h:Math.abs(a.v-b.v)}
}
export function overlay(r:Region,i:number){
 if(!validRegion(r))return null
 const b=regionBounds(r)
 return r.kind==='box'?<rect key={i} x={b.u*1000} y={b.v*1000} width={b.w*1000} height={b.h*1000}/>:<polygon key={i} points={r.polygon!.map(t=>t.u*1000+','+t.v*1000).join(' ')}/>
}
export function Lens({s,targets=[],masks=[],cursor=[],onDraw,areas=false,raw=false,clip,forceMany=false,compact=false,locked=false,suggestions=[],onReady,shape='point'}:{
 s:Spec;targets?:Target[];masks?:Rect[];cursor?:XY[];onDraw?:(start:XY,end:XY)=>void;areas?:boolean;raw?:boolean;clip?:Rect;forceMany?:boolean;compact?:boolean;locked?:boolean;shape?:string;onReady?:()=>void;suggestions?:import('../engines/studio').Zone[]}){
 const [ratio,measure]=useState((s.width||1)/(s.height||1))
 const aspect=clip?ratio*clip.w/clip.h:ratio
 const [view,set]=useState<{src:Blob;raw:boolean;url:string}>(),[scale,zoom]=useState(1),[turn,rotate]=useState(0),[pan,move]=useState({u:0,v:0}),[drag,dragging]=useState(false),[visible,toggle]=useState(true)
 const host=useRef<HTMLDivElement>(null),layer=useRef<HTMLDivElement>(null)
 const [preview,show]=useState<XY[]>([])
 const fingers=useRef(new Map<number,XY>()),start=useRef<XY|null>(null)
 const unmask=raw&&!locked||!!onDraw&&!locked
 const url=view&&view.src===s.imageBlob&&view.raw===unmask?view.url:''
 useEffect(()=>{
  const src=s.imageBlob
  if(!src)return
  let live=true,url=''
  void (unmask?Promise.resolve(src):seal(s)).then(b=>{
   if(live){url=URL.createObjectURL(b);set({src,raw:unmask,url})}
  }).catch(()=>{if(live)set(undefined)})
  return()=>{live=false;if(url)URL.revokeObjectURL(url)}
 },[s,unmask])
 const point=(e:React.PointerEvent)=>imageXY(e.clientX,e.clientY,layer.current!.getBoundingClientRect(),turn)
 const adjust=(v:number)=>zoom(Math.min(8,Math.max(.5,v)))
 const marks=preview.length?preview:cursor
 const box=marks.length>1?selection(marks[0],marks.at(-1)!):undefined
 const inner=<div className="atl-original" ref={layer} style={clip?{width:100/clip.w+'%',transform:'translate('+(-clip.u*100)+'%,'+(-clip.v*100)+'%)'}:{}}>
  {url&&<img onLoad={e=>{measure(e.currentTarget.naturalWidth/e.currentTarget.naturalHeight);onReady?.()}} draggable={false} src={url} alt="作答影像" style={{width:'100%',display:'block'}}/>}
  <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="atl-over">
   {visible&&<g fill="#0cb89136" stroke="#5afad3" strokeWidth={3}>{suggestions.map((z,i)=>z.box?<rect key={i} x={z.box.u*1000} y={z.box.v*1000} width={z.box.w*1000} height={z.box.h*1000}/>:<polygon key={i} points={z.path?.map(t=>[t.u*1000,t.v*1000].join(',')).join(' ')}/>)}</g>}
   {areas&&visible&&targets.map(t=>{const b=t.atlas?.suggestion?.rect
    return b&&t.verificationStatus==='pending'?<g key={'guide'+t.id}>
    {t.atlas?.suggestion?.source==='focus'&&<path transform={'translate('+((b.u+b.w/2)*1000)+' '+((b.v+b.h/2)*1000)+')'} stroke="#fef08a" strokeWidth={2} d="M-18 0H-3M3 0H18M0 -18V-3M0 3V18"/>}
    <rect x={b.u*1000} y={b.v*1000} width={b.w*1000} height={b.h*1000} fill="none" stroke="#67e8f9" strokeDasharray="14 6" strokeWidth={t.atlas?.suggestion?.source==='focus'?1:5}/></g>:null})}
   {!raw&&[...s.annotations.filter(m=>m.kind==='answer_mask') as Rect[],...masks].map((b,i)=><rect key={i} x={b.u*1000-1} y={b.v*1000-1} width={b.w*1000+2} height={b.h*1000+2} fill="#172332"/>)}
   {visible&&targets.map((p,i)=>{
    const kind=forceMany?'arrow':markKind(p)
    const regs=p.acceptedRegions.filter(validRegion)
    const pins=['many','dots','line'].includes(kind)||areas?p.points:p.points.slice(0,1)
    const colour=['#fbbf24','#53e3ff','#ff8585','#93ff99'][i%4]
    return <g key={i} className="atl-mark" stroke={colour} fill="none" strokeWidth={4}>
     {(areas?regs:kind==='pair'?regs.slice(0,2):regs.filter(r=>r.kind===kind)).map(overlay)}
     {kind==='line'&&pins.length>1&&<line x1={pins[0].u*1000} y1={pins[0].v*1000} x2={pins[1].u*1000} y2={pins[1].v*1000}/>}
     {(areas||!['whole','polygon','box','pair','line'].includes(kind))&&pins.map(({u,v},j)=>{
      const x=u*1000,y=v*1000,dx=x>810?-1:1,dy=y<160?1:-1
      return <g key={j}>
       {kind==='circle'||kind==='dots'||areas?<ellipse cx={x} cy={y} rx={kind==='dots'?10:22} ry={kind==='dots'?10:22}/>:<path d={'M'+(x+dx*77)+' '+(y+dy*70)+' L'+x+' '+y+' l'+(dx*23)+' '+(dy*5)+' M'+x+' '+y+' l'+(dx*6)+' '+(dy*23)}/>}
       {(targets.length>1||kind==='many'||areas)&&<text x={x+dx*86} y={y+dy*76} fontSize="38" fill={colour} stroke="#172332" textAnchor="middle" paintOrder="stroke">{targets.length>1?String.fromCharCode(65+i):j+1}</text>}
      </g>
     })}
    </g>
   })}
   {box&&shape!=='polygon'&&<g stroke="#00e6f2" fill="#0ff2" strokeWidth="4">{shape==='circle'?<ellipse cx={(box.u+box.w/2)*1000} cy={(box.v+box.h/2)*1000} rx={box.w*500} ry={box.h*500}/>:overlay({kind:'box',id:'draw',confirmedByUser:true,box},0)}</g>}
   {shape==='polygon'&&<polyline points={marks.map(p=>p.u*1000+','+p.v*1000).join(' ')} stroke="#0ff" strokeWidth="4" fill="none"/>}
   {marks.map((p,i)=><circle key={i} cx={1000*p.u} cy={1000*p.v} r={8} fill="#00e6f2" stroke="black" strokeWidth="2"/>)}
  </svg>
 </div>
 return <div className="atl-lens" ref={host}>
  {!compact&&<div className="atl-row">
   <button onClick={()=>adjust(scale*1.35)}>＋</button><button onClick={()=>adjust(scale/1.35)}>−</button>
   <button onClick={()=>{zoom(1);move({u:0,v:0});rotate(0)}}>還原</button>
   {!clip&&<button onClick={()=>rotate((turn+1)%4)}>旋轉 90°</button>}
   <button aria-pressed={drag} onClick={()=>dragging(!drag)}>{drag?'移動中 · 返回標記':'拖曳圖片'}</button>
   {!locked&&<button onClick={()=>toggle(!visible)}>{visible?'隱藏標記':'顯示標記'}</button>}
   <button onClick={()=>void (document.fullscreenElement?document.exitFullscreen():host.current?.requestFullscreen?.())?.catch(()=>{})}>全螢幕</button>
  </div>}
  <div className="atl-stage" style={{touchAction:compact?'auto':'none',cursor:drag?'grab':onDraw?'crosshair':'default'}}
   onPointerDown={e=>{
    if(compact)return
    e.currentTarget.setPointerCapture(e.pointerId);fingers.current.set(e.pointerId,{u:e.clientX,v:e.clientY})
    start.current=fingers.current.size===1&&!drag?point(e):null;show([])
   }}
   onPointerMove={e=>{
    const f=fingers.current,old=f.get(e.pointerId);if(!old)return
    const now={u:e.clientX,v:e.clientY}
    if(f.size>1){const other=[...f].find(([id])=>id!==e.pointerId)![1];adjust(scale*dist(now,other)/Math.max(1,dist(old,other)))}
    else if(drag||!onDraw)move(t=>({u:t.u+now.u-old.u,v:t.v+now.v-old.v}))
    else if(start.current&&['box','circle','mask','crop'].includes(shape))show([start.current,point(e)])
    f.set(e.pointerId,now)
   }}
   onPointerCancel={()=>{fingers.current.clear();start.current=null;show([])}}
   onPointerUp={e=>{
    const a=start.current,b=point(e);start.current=null;fingers.current.delete(e.pointerId);show([])
    if(a&&[a.u,a.v,b.u,b.v].every(v=>v>=0&&v<=1))onDraw?.(a,b)
   }}>
   <div style={{width:'min(100%, '+(80*(turn%2?1/aspect:aspect))+'vh)',flexShrink:0,position:'relative',aspectRatio:String(turn%2?1/aspect:aspect)}}>
    <div style={{position:'absolute',left:'50%',top:'50%',width:(turn%2?100*aspect:100)+'%',overflow:clip?'hidden':'visible',aspectRatio:String(aspect),transform:'translate(-50%, -50%) translate('+pan.u+'px,'+pan.v+'px) scale('+scale+') rotate('+turn*90+'deg)'}}>{inner}</div>
   </div>
  </div>
 </div>
}
export function validMark(p:Target){
 return p.acceptedRegions.every(r=>validRegion(r)&&p.points.some(x=>inside(r,x)))
}
