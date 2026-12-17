import {useState} from 'react'
import type {XY} from '../engines/atlasTargets'
import type {Draft,Group,Preview} from '../engines/pinQueue'
import {manualBoxes,paintMask,polygonBands,restoreBoxes,splitManual} from '../engines/maskVersioning'
import {protectedTips} from '../engines/maskRepair'
export function MaskPatch({group,d,view,src,revise}:{group:Group;d:Draft;view?:Preview;src?:string;revise:(d:Draft)=>void}){
 const [path,draw]=useState<XY[]>([]),[msg,say]=useState(''),[which,choose]=useState(-1)
 const old=manualBoxes(group.s),now=d.replacement||old,last=restoreBoxes(group.s)
 const attempt=(fn:()=>Draft)=>{try{revise(fn());say('');draw([]);choose(-1)}catch(e){say((e as Error).message)}}
 return <details><summary>編輯手繪遮罩 · 原版 {old.length} 框 / 預覽 {now.length} 框</summary>
 <p>橘色是原框，藍色是待核版本。在下圖點選多邊形頂點，套用後再比較出題圖。請檢查所有切口是否露出答案。</p>
 <div className="chooser">{(['split','shrink'] as const).map((cut,i)=><button key={cut} disabled={!view||!now.length} onClick={()=>attempt(()=>splitManual(group,view!,d,cut))}>{i?'局部縮小衝突框':'沿針尖拆分手繪框'}</button>)}
 {last&&<button onClick={()=>attempt(()=>({...d,replacement:last,excluded:[]}))}>預覽前一版</button>}</div>
 <div style={{position:'relative',maxWidth:950}}>{src&&<img src={src} alt="多邊形底圖" style={{display:'block',width:'100%'}}/>}
 <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" style={{position:'absolute',inset:0,width:'100%',height:'100%',cursor:'crosshair'}} onClick={e=>{const b=e.currentTarget.getBoundingClientRect();if(path.length<48)draw([...path,{u:(e.clientX-b.left)/b.width,v:(e.clientY-b.top)/b.height}])}}>
 {[old,now].map((a,j)=>a.map((r,i)=><rect key={j+':'+i} x={1000*r.u} y={1000*r.v} width={1000*r.w!} height={1000*r.h!} stroke={j?'#008de0':'#ff8900'} fill={j&&which===i?'#0099ff66':'none'} strokeWidth={j?2:5}/>))}
 {group.points.flatMap(p=>p.points.map(t=><circle key={p.id+t.id} cx={t.u*1000} cy={t.v*1000} r={7} fill="#ed124f" stroke="white"/>))}
 <polygon points={path.map(p=>p.u*1000+','+p.v*1000).join(' ')} fill="#003b6488" stroke="cyan" strokeWidth={3}/>
 {path.map((p,i)=><circle key={i} cx={1000*p.u} cy={1000*p.v} r={5} fill="cyan"/>)}</svg></div>
 <div className="chooser"><select aria-label="編輯手繪框" value={which} onChange={e=>choose(+e.target.value)}><option value={-1}>新增多邊形</option>{now.map((r,i)=><option key={r.id} value={i}>重畫第 {i+1} 框</option>)}</select>
 <button disabled={!path.length} onClick={()=>draw(path.slice(0,-1))}>退一點</button>
 <button disabled={!view||path.length<3} onClick={()=>attempt(()=>({...d,excluded:[],replacement:[...now.filter((_,i)=>i!==which),...polygonBands(path,[...protectedTips(view!.scan),...group.points.flatMap(p=>d.moves?.[p.id]||p.points)]).map(paintMask)]}))}>預覽保守遮蔽範圍</button></div>
 {msg&&<p role="alert">{msg}</p>}</details>
}
