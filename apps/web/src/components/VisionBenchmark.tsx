import {useEffect,useRef,useState} from 'react'
import type {LabSlideSpecimen as Spec,LabExtendedSpotterPoint as Point} from '../types/labModels'
import {eligiblePoints,legacyPracticePoints,norm} from '../engines/labReview'
import {getExpectedMaterialAccountKey} from '../engines/driveAction'
import {localAnswer,type BlindRun} from './qwenPractice'
import {letter} from '../engines/practiceTargets'
import type {LocalModel} from './labVision'
import {ServiceError,VisionTimeout} from './VisionConnection'

type Page={s:Spec;points:Point[]}
type Edge=BlindRun['edge']
type Row={count:number;timeout?:boolean;edge:Edge;page:number;time:string;detail:string;error?:string;results:{label:string;expected:string;name:string;hit:boolean}[]}
export function blindTotals(rows:Pick<Row,'results'|'count'|'error'|'timeout'>[]){
 const n=rows.reduce((sum,r)=>sum+r.count,0),all=rows.flatMap(r=>r.results)
 const c=all.filter(a=>a.hit).length,answered=all.filter(a=>a.name.trim()).length
 const timeout=rows.reduce((s,r)=>s+(r.timeout?r.count:0),0)
 const pct=(a:number,b:number)=>b?(100*a/b).toFixed(1)+'%':'無法估計'
 return {n,c,wrong:answered-c,abstain:all.length-answered,timeout,error:n-all.length-timeout,
  accuracy:pct(c,answered),coverage:pct(answered,n),overall:pct(c,n)}
}
export function blindPages(specimens:Spec[],points:Point[]):Page[]{
 const groups=new Set<string>()
 return specimens.flatMap(s=>{
  if(s.courseId!=='histology')return []
  const valid=s.spotterSafety?eligiblePoints(s,points):legacyPracticePoints(s,points)
  const unique=valid.filter((p,i)=>valid.findIndex(a=>a.id===p.id)===i)
  const key=s.originImageGroupId||s.sha256||s.id
  if(groups.has(key))return []
  if(unique.length)groups.add(key)
  return unique.length?[{s,points:unique.slice(0,12)}]:[]
 }).slice(0,5)
}
export function matchBlind(p:Point,name:string){
 const ref=p.nameEn.trim()||p.nameZh.trim()
 return !!name.trim()&&[ref,...p.aliases].some(v=>norm(v)===norm(name))
}
async function measure(model:LocalModel,{s,points}:Page,page:number,edge:Edge,signal:AbortSignal,status:(v:string)=>void):Promise<Row>{
 const start=performance.now()
 const img=new Image(),url=URL.createObjectURL(s.imageBlob!)
 const cancel=()=>img.removeAttribute('src')
 signal.addEventListener('abort',cancel,{once:true})
 const timer=setTimeout(cancel,15000)
 try{
  img.src=url
  await img.decode()
  clearTimeout(timer)
  signal.throwIfAborted()
  const masks=s.annotations.filter(a=>a.kind==='answer_mask').map(({u,v,w,h})=>({u,v,w:w!,h:h!}))
  const targets=points.map(p=>({u:p.points[0].u,v:p.points[0].v,kind:'verified' as const}))
  const decode=performance.now()-start
  let first=0,detail=''
  const res=await localAnswer(model,{s,masks,targets,useText:false},img,signal,true,
   n=>{if(n&&!first)first=performance.now()-start;status(n?'已輸出 '+n+' 字元':'模型讀圖中')},{edge,timing:(...ms)=>{detail=[decode,first,...ms].map(x=>(x/1000).toFixed(1)).join(' / ')}})
  const results=points.map((p,i)=>{
   const name=res.answers[i].name
   return {label:letter(i),expected:p.nameEn.trim()||p.nameZh.trim(),name,hit:matchBlind(p,name)}
  })
  return {count:points.length,edge,page,time:((performance.now()-start)/1000).toFixed(1),detail,results}
 }finally{
  signal.removeEventListener('abort',cancel)
  clearTimeout(timer);cancel();URL.revokeObjectURL(url)
 }
}
export function VisionBenchmark({specimens,points}:{specimens:Spec[];points:Point[]}){
 const pages=blindPages(specimens,points)
 const [model,choose]=useState<LocalModel>('qwen3-vl:2b')
 const [rows,setRows]=useState<Row[]>([]),[message,status]=useState(''),[busy,setBusy]=useState(false)
 const job=useRef<AbortController|null>(null)
 const account=getExpectedMaterialAccountKey()
 useEffect(()=>()=>{job.current?.abort();job.current=null},[account])
 if(!pages.length)return null
 async function run(compare=false){
  if(job.current)return
  const c=job.current=new AbortController()
  const assertCurrent=()=>{
   c.signal.throwIfAborted()
   if(getExpectedMaterialAccountKey()!==account)throw Error('帳號已切換。')
  }
  setRows([]);setBusy(true)
  try{
   for(const [i,p] of pages.entries()){
    for(const edge of (compare?(i%2?[1024,512]:[512,1024]):[512]) as Edge[]){
     assertCurrent()
     const report=(v:string)=>{if(!c.signal.aborted)status('第 '+(i+1)+' / '+pages.length+' 張 · '+edge+' px · '+v)}
     report('準備遮字圖')
     const start=performance.now()
     const tick=setInterval(()=>report('已等待 '+Math.round((performance.now()-start)/1000)+' 秒'),2000)
     try{
      const row=await measure(model,p,i+1,edge,c.signal,report)
      assertCurrent()
      setRows(prev=>[...prev,row])
     }catch(e){
      assertCurrent()
      const error=e instanceof Error?e.message:'無法判讀'
      setRows(prev=>[...prev,{count:p.points.length,timeout:e instanceof VisionTimeout||/逾時|超過 4 分鐘/.test(error),page:i+1,edge,time:((performance.now()-start)/1000).toFixed(1),detail:'',results:[],error}])
      if(e instanceof ServiceError)throw e
     }finally{clearInterval(tick)}
    }
   }
   status('盲測結束。拒答、逾時與錯誤均列入整體命中率分母。')
  }catch(e){
   if(job.current===c)status(c.signal.aborted?'盲測已停止。':e instanceof Error?e.message:'盲測中斷。')
  }finally{if(job.current===c){job.current=null;setBusy(false)}}
 }
 return <details className="card-subtle">
  <summary>本機 AI 遮字盲測 · {pages.length} 張 · {pages.reduce((n,p)=>n+p.points.length,0)} 個針點</summary>
  <label>盲測模型 <select disabled={busy} value={model} onChange={e=>{choose(e.target.value as LocalModel);setRows([]);status('')}}>
   <option value="qwen3-vl:2b">Qwen 2B</option><option value="qwen3-vl:4b">Qwen 4B</option>
  </select></label>
  <p>快速盲測用 512 px，對照測試另跑 1024 px。同圖組取第一張，每個已核對考點取第一個位置，最多 5 張、每張 12 點。使用既有遮罩，含尚待複核原圖的舊版。請先確認圖中沒有殘留答案。</p>
  <p>只比較英文名稱（無英文時用中文）及既有別名。結果會顯示答案，只留在本頁，不讀寫快取、成績或複習紀錄。</p>
  <button type="button" className="btn btn-sm" onClick={()=>busy?job.current?.abort():void run()}>{busy?'停止盲測':'開始本機盲測'}</button>
  {!busy&&<button type="button" className="btn btn-sm" onClick={()=>void run(true)}>比較兩種解析度</button>}
  <div role="status">{message}</div>
  {([512,1024] as const).map(edge=>{
   const group=rows.filter(r=>r.edge===edge),v=blindTotals(group)
   return group.length?<p key={edge}>{model} · {edge} px · 已測 {group.length} 張 / {v.n} 點 · 答對 {v.c} · 答錯 {v.wrong} · 拒答 {v.abstain} · 逾時 {v.timeout} · 錯誤 {v.error} · 已答準確率 {v.accuracy} · 覆蓋率 {v.coverage} · 整體命中率 {v.overall}</p>:null
  })}
  {rows.map(r=><div key={r.edge+'-'+r.page}>
   <strong>盲測圖 {r.page} · {r.edge} px · 共 {r.time} 秒</strong>
   <div>{r.error||'解碼 / 至首字 / 載入 / 讀圖與提示 / 生成（秒） '+r.detail}</div>
   {r.results.map(a=><div key={a.label}>針點 {a.label} · {a.name||'未作答'} → {a.expected} · {a.hit?'命中':'未命中'}</div>)}
  </div>)}
 </details>
}
