import {useRef,useState,useEffect} from 'react'
import {owner,pages,blindTable,uid,terms,center,contains,bounds,type Shape} from '../engines/occlusion'
import {digest} from '../engines/pageEvidence'
import {hash} from '../engines/maskSource'
import {computeImageDHash64} from '../engines/labAtlasEngine'
import {similarHash,type Finding,version,weights} from '../engines/tissueMatch'
import {libraries} from '../engines/tissueStore'
import {partition} from '../engines/atlasScan'
import {decoded} from '../engines/examPixels'
import {localAnswer,checkLocal} from './qwenPractice'
import {onPhone} from '../engines/platform'
import {VisionTimeout,visionBase} from './VisionConnection'
import type {XY,Spec} from '../engines/atlasTargets'
import {Glyph,useURL} from './MaskEditor'

type Gold={id:string;image:Blob;sha:string;dh:string;patient?:string;glass:string;book:string;group:string;level:string;role:string;name:string;region?:Shape}
type Run={schema?:number;modelHash?:string;id:string;owner:string;data:Gold[];lock?:string;revision?:string;rows:Row[]}
type Row={id:string;method:string;level:string;status:string;ms:number;name?:string;hit?:boolean;extra?:number;errorFraction?:number}
const roles=['保留','參考','開發','爭議'],levels=['器官','組織','構造','細胞']
export function conflict(list:Gold[]){
 return list.some((g,i)=>list.slice(i+1).some(h=>[g.role,h.role].includes('保留')&&
  (g.sha===h.sha||!!g.patient&&g.patient===h.patient||g.glass===h.glass||g.group===h.group||similarHash(g.dh,h.dh)||g.role!==h.role&&g.book===h.book)))
}
export function locateOne(region:Shape,points:XY[]){
 const aim=center(region)
 const distances=points.filter(p=>contains(region,p)).map(p=>Math.hypot(p.u-aim.u,p.v-aim.v))
 return {hit:!!distances.length,extra:points.length-Number(!!distances.length),errorFraction:distances.length?Math.min(...distances):undefined}
}
async function modelHash(){
 if(onPhone())return
 const res=await fetch(visionBase+'tags',{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(4500)})
 const id=(await res.json()).models?.find((m:{name:string})=>m.name==='qwen3-vl:2b')?.digest
 return typeof id==='string'&&/^[a-f0-9]{64}$/i.test(id)?id:undefined
}
function fingerprint(run:Run){
 return digest([run.data.map(r=>({...r,image:null})),run.revision,version,weights,run.modelHash,
  'clean-input-v2 / full scan vs masked point / nearest inside, one per image / 0.8 and 0.03 / aliases exact'])
}
function totals(rows:Row[]){
 const n=rows.length,count=(k:string)=>rows.filter(r=>r.status===k).length,c=count('正確'),w=count('錯誤')
 const pct=(a:number,b:number)=>b?(a*100/b).toFixed(1)+'%':'待驗'
 const bounds=(k:number,n:number)=>{
  if(!n)return ''
  const z=1.959964,p=k/n,a=(p+z*z/(2*n))/(1+z*z/n),b=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/(1+z*z/n)
  return '（Wilson 95% '+pct(a-b,1)+'–'+pct(a+b,1)+'）'
 }
 const offsets=rows.flatMap(x=>x.errorFraction==null?[]:[x.errorFraction])
 const loc=rows.filter(r=>r.hit!==undefined),hit=loc.filter(r=>r.hit).length
 const fp=loc.reduce((v,x)=>v+(x.extra||0),0)
 return '首試 '+n+' · 正確 '+c+' · 錯誤 '+w+' · 拒答 '+count('拒答')+' · 逾時 '+count('逾時')+' · 技術失敗或中止 '+count('中止')+' · 已答準確率 '+pct(c,c+w)+bounds(c,c+w)+' · 覆蓋率 '+pct(c+w,n)+' · 命中率 '+pct(c,n)+(loc.length?' · Precision '+pct(hit,hit+fp)+bounds(hit,hit+fp)+' · Recall '+pct(hit,loc.length)+bounds(hit,loc.length)+' · F1 '+pct(2*hit,hit+fp+loc.length)+' · 定位 '+hit+'/'+loc.length+' · 漏標 '+(loc.length-hit)+' · 誤標 '+loc.reduce((v,x)=>v+(x.extra||0),0)+' · 命中中心偏差（歸一化）'+(offsets.length?(offsets.reduce((a,b)=>a+b)/offsets.length).toFixed(4):'待驗'):'')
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
  if(!test.length||run.data.some(a=>a.role!=='爭議'&&(!a.patient?.trim()||!a.glass||!a.group||!a.book||!a.dh))||test.some(a=>!terms(a.name).length||!a.region||!a.region.w||!a.region.h)||conflict(run.data)){
   tell('缺少標準答案、病人群、來源或區域，或保留集與其他資料重疊。');return
  }
  const lib=await libraries.get(partition('histology'))
  if(test.some(a=>lib?.refs.some(b=>b.hash===a.sha||similarHash(a.dh,b.perceptual)||b.book===a.book))){
   tell('保留集與教材索引重疊');return
  }
  const known=await pages.where('owner').equals(run.owner).toArray()
  if(test.some(a=>lib?.citations?.some(x=>x.hash===a.sha||x.book===a.book)||known.some(p=>p.image===a.sha||similarHash(a.dh,p.dh)))){tell('與已使用的教材或遮罩圖版重疊');return}
  const frozen={...run,schema:2,revision:lib?.revision,modelHash:await modelHash().catch(()=>undefined)}
  if(run.owner!==owner())return
  store({...frozen,lock:await fingerprint(frozen)});tell('名單與比對規則已凍結')
 }
 async function evaluate(method:string){
  if(!run?.lock||busy)return
  const cancel=ctrl.current=new AbortController()
  let r=run
  lock(true)
  try{
   if(r.schema!==2||r.lock!==await fingerprint(r)){tell('凍結格式或資料已變更。請封存並使用新一批未見影像');return}
   const lib=await libraries.get(partition('histology'))
   if(method==='跨圖'&&(!lib||r.revision!==lib.revision)){tell('缺少凍結時的跨圖索引，請重新分組');return}
   if(method!=='跨圖'){
    if(!r.modelHash||await modelHash()!==r.modelHash){tell('2B 版本與凍結時不符或缺失。請重新建立獨立批次');return}
    await checkLocal('qwen3-vl:2b',cancel.signal)
   }
   for(const a of r.data.filter(x=>x.role==='保留')){
    if(r.rows.some(t=>t.id===a.id&&t.method===method)||cancel.signal.aborted)continue
    if(owner()!==r.owner)throw Error('帳號已變更')
    const start=performance.now(),row:Row={id:a.id,method,level:a.level,status:'中止',ms:0}
    const spec={id:uid(),imageBlob:a.image,sha256:a.sha,courseId:'histology',annotations:[],isReferenceOnly:false,sourceMaterialTitle:''} as unknown as Spec
    // Reserve the first attempt before inference. A tab crash or a second
    // device window must not silently give a difficult sample another try.
    await write.current
    const reserved=await blindTable.db.transaction('rw',blindTable,async()=>{
     const latest=await blindTable.get(r.id) as Run&{archived?:boolean}
     if(!latest||latest.archived||latest.lock!==r.lock||latest.rows.some(x=>x.method===method&&x.id===a.id))return
     const pending={...latest,rows:[...latest.rows,{...row,...(method==='跨圖'&&a.level==='細胞'?{hit:false,extra:0}:{})}]}
     await blindTable.put(pending)
     return pending
    })
    if(!reserved){tell('首試已被其他分頁登記，請重新開啟核對');return}
    const stop=AbortSignal.any([cancel.signal,AbortSignal.timeout(190000)])
    try{
     if(await hash(a.image)!==a.sha)throw Error('圖版異動')
     let name=''
     if(method==='跨圖'&&lib){
      const f={targets:[]} as unknown as Finding
      const {scan}=await import('../engines/tissueRuntime')
      await scan(spec,{...lib,pages:[],citations:[]},stop,f)
      name=f.reason?'':f.match?.label||''
      const points=f.targets.flatMap(t=>t.atlas?.suggestion&&t.atlas.levels.includes('cell')?[center(t.atlas.suggestion.rect)]:[])
      if(a.level==='細胞')Object.assign(row,locateOne(a.region!,points))
     }else{
      const result=await decoded(a.image,im=>localAnswer('qwen3-vl:2b',{s:spec,targets:method==='整圖 2B'?[]:[{...center(a.region!),kind:'verified'}],masks:[],useText:false},im,stop,true,undefined,{edge:512}),191000)
      name=result.answers[0]?.name||''
     }
     stop.throwIfAborted()
     row.name=name;row.status=!name.trim()?'拒答':terms(a.name).some(n=>n.toLowerCase()===name.toLowerCase().trim())?'正確':'錯誤'
    }catch(e){row.status=e instanceof VisionTimeout||stop.aborted&&!cancel.signal.aborted?'逾時':'中止'}
    if(method==='跨圖'&&a.level==='細胞'&&row.hit===undefined)Object.assign(row,locateOne(a.region!,[]))
    row.ms=performance.now()-start
    r=await blindTable.db.transaction('rw',blindTable,async()=>{
     const latest=await blindTable.get(reserved.id) as Run&{archived?:boolean}
     if(!latest||latest.archived||latest.lock!==reserved.lock)throw Error('已封存')
     const done={...latest,rows:latest.rows.map(x=>x.id===a.id&&x.method===method?row:x)}
     await blindTable.put(done)
     return done
    })
    set(r);tell('已保留 '+r.rows.length+' 次首試')
   }
  }catch{tell('請確認索引與本機模型已就緒')}
  finally{lock(false)}
 }
 const point=(e:React.PointerEvent)=>{const r=e.currentTarget.getBoundingClientRect();return {u:(e.clientX-r.left)/r.width,v:(e.clientY-r.top)/r.height}}
 return <article><h3>人工金標 · 本機獨立集合</h3>
 <p>每張一處。限已去除標籤、無答案提示的獨立原圖。先登錄開發、參考和近重複組。拖曳框選目標，中心為視覺提示點。爭議另列。</p>
 {!run.lock&&<input disabled={busy} type="file" multiple accept="image/png,image/jpeg" onChange={async e=>{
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
 onPointerDown={e=>{origin.current=point(e)}} onPointerUp={e=>{if(!run.lock&&!busy&&origin.current)patch({region:bounds([origin.current,point(e)])})}}>
 {g.region&&<Glyph b={g.region} fill="none" stroke="orange" strokeWidth={4}/>}</svg></div>
 <fieldset disabled={!!run.lock||busy}>
 {(['glass','book','group','name','patient'] as const).map((k,j)=><input key={k} value={g[k]} placeholder={['原玻片代碼','講義來源代碼','近重複群','答案 | 別名','病人群代碼（去識別）'][j]} onChange={e=>patch({[k]:e.target.value.trimStart()})}/>)}
 <select value={g.level} onChange={e=>patch({level:e.target.value})}>{levels.map(v=><option key={v}>{v}</option>)}</select>
 <select value={g.role} onChange={e=>patch({role:e.target.value})}>{roles.map(v=><option key={v}>{v}</option>)}</select>
 <label><input type="checkbox" checked={ok} onChange={e=>approve(e.target.checked)}/>本人未看過模型預測，已獨立核對原圖、去字、來源、爭議及分組，保留集與舊開發圖、參考教材、裁切和快取皆獨立</label>
 <button disabled={!ok||busy} onClick={()=>{lock(true);void freeze().catch(()=>tell('無法凍結，請檢查資料')).finally(()=>lock(false))}}>凍結名單</button></fieldset></>}
 {run.lock&&<><p>凍結 {run.lock.slice(0,12)} · 每圖每法只接受首試</p>
 <p>每張一個標準區。只有跨圖自主預測計入細胞定位，落區且最靠近中心的一點算命中，多餘點算誤標。中心提示不算自主定位。模型 {run.modelHash?.slice(0,10)||'凍結時未連線，限跨圖'}。</p>
 <button disabled={busy} onClick={()=>{const a=document.createElement('a');const url=URL.createObjectURL(new Blob([JSON.stringify({test:run.lock,independent:run.data.filter(a=>a.role==='保留').length,disputed:run.data.filter(a=>a.role==='爭議').length,rows:run.rows.map(({name:_,id,...r})=>({...r,index:run.data.findIndex(a=>a.id===id)+1}))})],{type:'application/json'}));a.href=url;a.download='MedAtlas-first-tries.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}>匯出首試統計（無答案）</button>
 {['純視覺 2B','整圖 2B','跨圖'].map(t=><div key={t}><button disabled={busy} onClick={()=>evaluate(t)}>{t==='純視覺 2B'?'中心提示 2B':t} · 執行或續跑</button>
 {levels.map(v=><div key={v}>{v} · {totals(run.rows.filter(x=>x.level===v&&x.method===t))}</div>)}</div>)}
 <button onClick={()=>ctrl.current?.abort()}>取消</button>
 <button disabled={busy} onClick={async()=>{await write.current;await blindTable.update(run.id,{archived:true});set({id:uid(),owner:owner(),data:[],rows:[]});pick(0);approve(false)}}>封存並開始新批</button></>}
 {note}</article>
}
