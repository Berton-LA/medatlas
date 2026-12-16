import {useRef,useState,useEffect} from 'react'
import {owner,blindTable,uid,terms,center,contains,bounds,type Shape} from '../engines/occlusion'
import {digest} from '../engines/pageEvidence'
import {hash} from '../engines/maskSource'
import {computeImageDHash64} from '../engines/labAtlasEngine'
import {similarHash,type Finding,version} from '../engines/tissueMatch'
import {libraries} from '../engines/tissueStore'
import {partition} from '../engines/atlasScan'
import {decoded} from '../engines/examPixels'
import {localAnswer,checkLocal} from './qwenPractice'
import {VisionTimeout} from './VisionConnection'
import type {XY,Spec} from '../engines/atlasTargets'
import {Glyph,useURL} from './MaskEditor'

type Gold={id:string;image:Blob;sha:string;dh:string;glass:string;book:string;group:string;level:string;role:string;name:string;region?:Shape}
type Run={id:string;owner:string;data:Gold[];lock?:string;revision?:string;rows:Row[]}
type Row={id:string;method:string;level:string;status:string;ms:number;name?:string;hit?:boolean;extra?:number}
const roles=['保留','參考','開發','爭議'],levels=['器官','組織','構造','細胞']
export function conflict(list:Gold[]){
 return list.some((g,i)=>list.slice(i+1).some(h=>g.role!==h.role&&[g.role,h.role].includes('保留')&&
  (g.sha===h.sha||g.book===h.book||g.glass===h.glass||g.group===h.group||similarHash(g.dh,h.dh))))
}
function totals(rows:Row[]){
 const n=rows.length,count=(k:string)=>rows.filter(r=>r.status===k).length,c=count('正確'),w=count('錯誤')
 const pct=(a:number,b:number)=>b?(a*100/b).toFixed(1)+'%':'待驗'
 const loc=rows.filter(r=>r.hit!==undefined),hit=loc.filter(r=>r.hit).length
 return '首試 '+n+' · 正確 '+c+' · 錯誤 '+w+' · 拒答 '+count('拒答')+' · 逾時 '+count('逾時')+' · 中止 '+count('中止')+' · 已答準確率 '+pct(c,c+w)+' · 覆蓋率 '+pct(c+w,n)+' · 命中率 '+pct(c,n)+(loc.length?' · 定位 '+hit+'/'+loc.length+' · 漏標 '+(loc.length-hit)+' · 誤標 '+loc.reduce((v,x)=>v+(x.extra||0),0):'')
}
export function BlindDesk(){
 const [run,set]=useState<Run>(),[index,pick]=useState(0),[ok,approve]=useState(false),[note,tell]=useState(''),[busy,lock]=useState(false)
 const ctrl=useRef<AbortController|null>(null),origin=useRef<XY|null>(null),write=useRef(Promise.resolve())
 const g=run?.data[index],url=useURL(g?.image)
 useEffect(()=>{
  void blindTable.where('owner').equals(owner()).toArray().then(list=>set(list.find(r=>!r.archived&&!r.sample)||{id:uid(),owner:owner(),data:[],rows:[]}))
  return()=>{ctrl.current?.abort()}
 },[])
 if(!run)return null
 function store(v:Run){
  set(v);write.current=write.current.then(async()=>{await blindTable.put(v)}).catch(()=>tell('儲存失敗，請檢查磁碟空間'))
 }
 function patch(obj:Partial<Gold>){
  if(!run||run.lock)return
  approve(false);store({...run,data:run.data.map(a=>a===g?{...a,...obj}:a)})
 }
 async function freeze(){
  if(!run||!ok)return
  const test=run.data.filter(a=>a.role==='保留')
  if(!test.length||run.data.some(a=>a.role!=='爭議'&&(!a.glass||!a.group||!a.book||!a.dh))||test.some(a=>!terms(a.name).length||!a.region||!a.region.w||!a.region.h)||conflict(run.data)){
   tell('缺少標準答案、來源或區域，或保留集與其他資料重疊。');return
  }
  const lib=await libraries.get(partition('histology'))
  if(test.some(a=>lib?.refs.some(b=>b.hash===a.sha||similarHash(a.dh,b.perceptual)||b.book===a.book))){
   tell('保留集與教材索引重疊');return
  }
  const revision=lib?.revision
  store({...run,revision,lock:await digest([run.data.map(r=>({...r,image:null})),revision,version,'alias-exact-region-v1'])});tell('名單與比對規則已凍結')
 }
 async function evaluate(method:string){
  if(!run?.lock||busy)return
  const cancel=ctrl.current=new AbortController()
  let r=run
  lock(true)
  try{
   const lib=await libraries.get(partition('histology'))
   if(method==='跨圖'&&(!lib||r.revision!==lib.revision)){tell('缺少凍結時的跨圖索引，請重新分組');return}
   if(method!=='跨圖')await checkLocal('qwen3-vl:2b',cancel.signal)
   for(const a of r.data.filter(x=>x.role==='保留')){
    if(r.rows.some(t=>t.id===a.id&&t.method===method)||cancel.signal.aborted)continue
    if(owner()!==r.owner)throw Error('帳號已變更')
    const start=performance.now(),row:Row={id:a.id,method,level:a.level,status:'中止',ms:0}
    const spec={id:uid(),imageBlob:a.image,sha256:a.sha,courseId:'histology',annotations:[],isReferenceOnly:false,sourceMaterialTitle:''} as unknown as Spec
    const stop=AbortSignal.any([cancel.signal,AbortSignal.timeout(190000)])
    try{
     let name=''
     if(method==='跨圖'&&lib){
      const f={targets:[]} as unknown as Finding
      const {scan}=await import('../engines/tissueRuntime')
      await scan(spec,{...lib,pages:[],citations:[]},stop,f)
      name=f.reason?'':f.match?.label||''
      const points=f.targets.flatMap(t=>t.atlas?.suggestion&&t.atlas.levels.includes('cell')?[center(t.atlas.suggestion.rect)]:[])
      if(a.level==='細胞'){row.hit=points.some(p=>contains(a.region!,p));row.extra=points.length-Number(row.hit)}
     }else{
      const result=await decoded(a.image,im=>localAnswer('qwen3-vl:2b',{s:spec,targets:[{...center(a.region!),kind:'verified'}],masks:[],useText:false},im,stop,true,undefined,{edge:512}),191000)
      name=result.answers[0]?.name||''
     }
     stop.throwIfAborted()
     row.name=name;row.status=!name.trim()?'拒答':terms(a.name).some(n=>n.toLowerCase()===name.toLowerCase().trim())?'正確':'錯誤'
    }catch(e){row.status=e instanceof VisionTimeout||stop.aborted&&!cancel.signal.aborted?'逾時':'中止'}
    row.ms=performance.now()-start
    r={...r,rows:[...r.rows,row]};store(r);await write.current;tell('已保留 '+r.rows.length+' 次首試')
   }
  }catch{tell('請確認索引與本機模型已就緒')}
  finally{lock(false)}
 }
 const point=(e:React.PointerEvent)=>{const r=e.currentTarget.getBoundingClientRect();return {u:(e.clientX-r.left)/r.width,v:(e.clientY-r.top)/r.height}}
 return <article><h3>人工金標 · 本機獨立集合</h3>
 <p>每張一處。限已去除標籤、無答案提示的獨立原圖。先登錄開發、參考和近重複組。拖曳框選目標，中心為視覺提示點。爭議另列。</p>
 {!run.lock&&<input type="file" multiple accept="image/png,image/jpeg" onChange={async e=>{
  const data=[...run.data]
  for(const image of Array.from(e.target.files||[])){
   const sha=await hash(image)
   if(!data.some(g=>g.sha===sha))data.push({id:uid(),image:new Blob([image],{type:image.type}),sha,dh:await computeImageDHash64(image)||'',book:'',glass:'',group:'',level:'組織',role:'保留',name:''})
  }
  store({...run,data});approve(false)
 }}/>}
 {g&&<><select aria-label="盲測圖版" value={index} onChange={e=>pick(+e.target.value)}>{run.data.map((x,i)=><option key={i} value={i}>{i+1} · {x.role}</option>)}</select>
 <div style={{position:'relative'}}><img alt="盲測" src={url}/>
 <svg style={{position:'absolute',inset:0,width:'100%',height:'100%',touchAction:'none'}} viewBox="0 0 1000 1000" preserveAspectRatio="none"
 onPointerDown={e=>{origin.current=point(e)}} onPointerUp={e=>{if(origin.current)patch({region:bounds([origin.current,point(e)])})}}>
 {g.region&&<Glyph b={g.region} fill="none" stroke="orange" strokeWidth={4}/>}</svg></div>
 <fieldset disabled={!!run.lock}>
 {(['glass','book','group','name'] as const).map((k,j)=><input key={k} value={g[k]} placeholder={['原玻片代碼','講義來源代碼','近重複群','答案 | 別名'][j]} onChange={e=>patch({[k]:e.target.value.trimStart()})}/>)}
 <select value={g.level} onChange={e=>patch({level:e.target.value})}>{levels.map(v=><option key={v}>{v}</option>)}</select>
 <select value={g.role} onChange={e=>patch({role:e.target.value})}>{roles.map(v=><option key={v}>{v}</option>)}</select>
 <label><input type="checkbox" checked={ok} onChange={e=>approve(e.target.checked)}/>本人已核對原圖、去字、來源及分組，保留集與舊開發圖、參考教材、裁切和快取皆獨立</label>
 <button disabled={!ok} onClick={freeze}>凍結名單</button></fieldset></>}
 {run.lock&&<><p>凍結 {run.lock.slice(0,12)} · 每圖每法只接受首試</p>
 {['純視覺 2B','跨圖'].map(t=><div key={t}><button disabled={busy} onClick={()=>evaluate(t)}>{t} · 執行或續跑</button>
 {levels.map(v=><div key={v}>{v} · {totals(run.rows.filter(x=>x.level===v&&x.method===t))}</div>)}</div>)}
 <button onClick={()=>ctrl.current?.abort()}>取消</button>
 <button disabled={busy} onClick={async()=>{await write.current;await blindTable.update(run.id,{archived:true});set({id:uid(),owner:owner(),data:[],rows:[]});pick(0);approve(false)}}>封存並開始新批</button></>}
 {note}</article>
}
