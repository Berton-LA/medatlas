import Dexie from 'dexie'
import {useState,useEffect,useRef} from 'react'
import {db} from '../db/medatlasDb'
import {owner} from '../engines/occlusion'
import {digest} from '../engines/pageEvidence'
import {partition,sha} from '../engines/atlasScan'
import {libraries,resultsFor} from '../engines/tissueStore'
import {sourceFor} from '../engines/tissuePack'
import {version} from '../engines/tissueMatch'
import {inspectFrame,labels} from '../engines/practiceAudit'
import {allowedImage,keyFor} from '../engines/labReview'
import {validPin} from '../engines/ospeScope'
import {isStructure} from '../engines/slideMarks'
import {decoded,seal} from '../engines/examPixels'
import type {Spec,XY,Point} from '../engines/atlasTargets'

type Scan={key:string;hash:string;decoded:boolean;status:string;arrows:XY[];masks:number;failed?:boolean}
type Entry={s:Spec;key:string;n:number;marked:boolean;source:string;answer:string;hint:string;spot?:XY;scan?:Scan;repeat?:boolean}
const store=new Dexie('MedAtlasLocalIntake')
store.version(1).stores({checks:'key'})
const checks=store.table<Scan>('checks')
export function classify(colors:Uint8ClampedArray){
 let lo=255,hi=0
 for(let i=0;i<colors.length;i+=4){
  const v=(colors[i]+colors[i+1]+colors[i+2])*colors[i+3]/765
  lo=Math.min(lo,v);hi=Math.max(hi,v)
 }
 return hi-lo<6?'空白或對比不足':''
}
async function examine({s,key}:Entry):Promise<Scan>{
 const r:Scan={key,hash:'',decoded:false,status:'缺原圖',arrows:[],masks:0,failed:true}
 try{
  if(!s.imageBlob?.size)return r
  r.hash=await sha(s.imageBlob)
  return await decoded(s.imageBlob,async im=>{
   r.decoded=true
   if(!allowedImage(s)||s.sha256.toLowerCase()!==r.hash)return {...r,status:'非考圖或版本不符',failed:false}
   const c=document.createElement('canvas')
   c.width=c.height=64
   const g=c.getContext('2d')!
   g.drawImage(im,0,0,64,64)
   const blank=classify(g.getImageData(0,0,64,64).data)
   if(blank)return {...r,status:blank,failed:false}
   const {result:a}=inspectFrame(s,im)
   r.arrows=a.arrows.filter(validPin).map(({u,v})=>({u,v}))
   r.masks=a.masks.length
   r.status=labels[a.issue];r.failed=!!a.failure||!!a.retry
   return r
  })
 }catch{return {...r,status:r.decoded?'分析失敗':'解碼失敗'}}
}
async function getEntries(scope:string){
 const [files,pts,bank]=await Promise.all([db.labSpecimens.toArray(),db.labExtendedSpotterPoints.toArray(),db.labOspeQuestions.toArray()])
 const marked=new Set(pts.map(p=>p.specimenId))
 const lib=await libraries.get(partition('histology'))
 const findings=await resultsFor(partition('histology'),files.filter(s=>s.courseId==='histology'))
 const order=(s:Spec)=>[s.courseId,s.unitName,s.sourceMaterialId||s.sourceType,s.id].join('|')
 const entries:Entry[]=await Promise.all(files.sort((a,b)=>order(a).localeCompare(order(b))).map(async(s,i)=>{
  const key=await digest([scope,keyFor(s),'intake-2',s.imageBlob?.size,s.imageAssetRole,s.isReferenceOnly])
  const cit=s.courseId==='histology'&&lib?.version===version?sourceFor(lib,s.sha256):undefined
  const hit=bank.filter(q=>q.courseId===s.courseId&&q.specimenId===s.id&&q.imageVersionHash===s.sha256).flatMap(q=>q.subQuestions).find(q=>q.verifiedByUser&&q.acceptedAnswers.length)
  const f=findings.find(x=>x.specimen===s.id)
  const hint=f?.match&&!f.match.reason?f.match.label:''
  const source=cit?[cit.book,cit.file,'第 '+cit.page+' 頁',cit.label].join(' · '):s.sourceMaterialId&&s.sourcePageOrSlideNum?s.sourceMaterialTitle+' · 來源記載第 '+s.sourcePageOrSlideNum+' 頁':''
  return {s,key,n:i+1,marked:marked.has(s.id),source,answer:hit?.acceptedAnswers[0]||'',spot:hit?.locationSpots?.[0],hint}
 }))
 const cached=await checks.bulkGet(entries.map(e=>e.key))
 if(scope!==owner())throw Error('帳號已變更')
 return entries.map((x,i)=>({...x,scan:cached[i]}))
}
function markRepeats(rows:Entry[]){
 const unique=new Set<string>()
 for(const e of rows){
  const h=e.scan?.decoded&&e.scan.hash
  e.repeat=!!h&&unique.has(h)
  if(h)unique.add(h)
 }
 return unique.size
}
const tag=(x:Entry)=>[x.n,+x.marked,+!!x.scan?.decoded,+!!x.repeat,+!!x.source,+!!x.answer,+!!x.hint,x.scan?.arrows.length??0,x.scan?.masks??0,x.scan?.status||'未跑',+!!x.scan?.failed].join(',')
const csvTitle='序,原有標記,已解碼,重複,來源頁線索,原核答,跨圖候選,箭尖,框,狀態,失敗'
function Preview({item:x,done}:{item:Entry;done:()=>void}){
 const {s,scan}=x
 const [scope]=useState(owner)
 const [src,show]=useState(''),[raw,flip]=useState(false),[msg,say]=useState('')
 const [name,set]=useState(x.answer)
 const [pt,pin]=useState<XY|undefined>(x.spot||scan?.arrows[0])
 const [saving,lock]=useState(false)
 useEffect(()=>{
  let live=true,url=''
  show('');say('')
  void (raw?Promise.resolve(s.imageBlob!):seal(s)).then(b=>{if(live){url=URL.createObjectURL(b);show(url)}}).catch(()=>{if(live)say('圖面有阻擋，請先核對原圖')})
  return()=>{live=false;if(url)URL.revokeObjectURL(url)}
 },[s,raw])
 async function save(){
  if(!isStructure(name.trim())||!pt||!validPin(pt)||!allowedImage(s)){say('請輸入有效構造名稱，並在圖上指定位置');return}
  lock(true)
  try{
   const now=new Date().toISOString(),id='review_'+crypto.randomUUID()
   const p:Point={id,specimenId:s.id,courseId:s.courseId,unitName:s.unitName,origin:'ai_suggested',verificationStatus:'pending',imageVersionHash:s.sha256,
    nameZh:name.trim(),nameEn:'',aliases:[],identificationClues:'圖庫初篩，須對照原頁',differentialPoints:'',acceptedRegions:[],
    sourceRef:s.sourceMaterialTitle,sourcePageNum:s.sourcePageOrSlideNum,points:[{id:id+'-1',u:pt.u,v:pt.v}],createdAt:now,updatedAt:now}
   await db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints],async()=>{
    const current=await db.labSpecimens.get(s.id)
    if(!current||keyFor(current)!==keyFor(s)||await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).count()||owner()!==scope)throw Error('資料已變更')
    await db.labExtendedSpotterPoints.add(p)
   })
   done()
  }catch{say('無法加入。請重新盤點並檢查本機儲存。');lock(false)}
 }
 return <div className="pin-record"><b>第 {x.n} 筆 · {scan?.status}</b>
 <button onClick={()=>flip(!raw)}>{raw?'遮字自測，不計分':'對照原圖與來源'}</button>
 {msg&&<span>{msg}</span>}
 {src&&<div style={{position:'relative',width:'100%'}}><img alt="本機預覽" style={{display:'block',width:'100%'}} src={src} onClick={e=>{const b=e.currentTarget.getBoundingClientRect();pin({u:(e.clientX-b.left)/b.width,v:(e.clientY-b.top)/b.height})}}/>
 {pt&&<span style={{position:'absolute',top:pt.v*100+'%',left:pt.u*100+'%',transform:'translate(-50%,-50%)',pointerEvents:'none',color:'#ffcc33',fontSize:26,textShadow:'0 0 2px black'}}>⊕</span>}</div>}
 {raw&&<><span>{s.unitName} · {x.source||'未找到版本一致的原頁'} · 原核答 {x.answer||'缺'} · 跨圖提示 {x.hint||'無'}</span>
 <label>考點名稱 <input value={name} onChange={e=>set(e.target.value)}/></label>
 <span>請點原圖指定位置，偵測的箭尖僅供參考。</span>
 <button disabled={saving||!pt||!name.trim()} onClick={()=>void save()}>加入待核並重算，不核准</button></>}
 </div>
}
export function GalleryIntake({done}:{done:()=>void}){
 const [scope]=useState(owner),[rows,set]=useState<Entry[]>([]),[busy,lock]=useState(false)
 const [error,tell]=useState(''),[active,pick]=useState<Entry>(),[index,page]=useState(0)
 const stop=useRef(false)
 useEffect(()=>{
  let live=true
  void getEntries(scope).then(v=>{if(live)set(v)}).catch(()=>tell('讀取失敗，請重新開啟盤點'))
  return()=>{live=false;stop.current=true}
 },[scope])
 const unique=markRepeats(rows)
 const batch=rows.filter(x=>!x.marked),scanned=batch.filter(x=>x.scan)
 const progress=rows.filter(x=>x.scan)
 const score=(x:Entry)=>Number(!!x.answer)*16+Number(!!x.source)*8+Number(!!x.hint)*4+Number(!!x.scan?.arrows.length)
 const list=scanned.filter(x=>x.scan?.decoded&&!x.repeat&&!x.scan.failed&&!/空白|非考|大綱/.test(x.scan.status)).sort((a,b)=>score(b)-score(a))
 async function run(failed:boolean){
  stop.current=false;lock(true);tell('');pick(undefined)
  try{
   for(const e of [...batch,...rows.filter(x=>x.marked)]){
    if(stop.current||scope!==owner())break
    if(failed?!e.scan?.failed:!!e.scan)continue
    const scan=await examine(e)
    if(scope!==owner())break
    await checks.put(scan)
    e.scan=scan;set([...rows])
    await new Promise(r=>setTimeout(r,0))
   }
  }catch{tell('處理中斷，請檢查儲存空間後續跑')}finally{lock(false)}
 }
 function download(){
  const a=document.createElement('a')
  a.download='MedAtlas-intake.csv'
  a.href=URL.createObjectURL(new Blob(['\uFEFF'+[csvTitle,...rows.map(tag)].join('\r\n')],{type:'text/csv'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
 return <section className="pin-desk">
 <h2>未標記圖初篩</h2>
 <p>依課程、單元及來源循序處理，最後補查已標記圖。僅存本機進度，不會送出圖片。比對已裝索引、同版核答及已有的跨圖結果，無證據只提取幾何候選。非醫學判讀。</p>
 <div className="chooser">{busy?<button onClick={()=>stop.current=true}>暫停於本張後</button>:<>
 <button disabled={progress.length===rows.length} onClick={()=>void run(false)}>從未標記圖開始／續跑 · {batch.length} 筆</button>
 <button disabled={!progress.some(x=>x.scan?.failed)} onClick={()=>void run(true)}>只重試失敗</button>
 <button disabled={!progress.length} onClick={download}>下載去識別初篩 CSV</button></>}</div>
 <p role="status">未標記已查 {scanned.length} / {batch.length} · 全庫已查 {progress.length} / {rows.length} · 解碼 {progress.filter(x=>x.scan?.decoded).length} · 獨立影像 {unique} · 失敗 {progress.filter(x=>x.scan?.failed).length}</p>
 <p>未標記來源頁 {scanned.filter(x=>x.source).length} · 同版核答 {scanned.filter(x=>x.answer).length} · 跨圖提示 {scanned.filter(x=>x.hint).length} · 有幾何候選 {scanned.filter(x=>x.scan?.arrows.length).length} · 待查圖 {list.length}</p>
 {error&&<p role="alert">{error}</p>}
 {!busy&&!!list.length&&<><label>優先核對來源與考點 <select value={active?.key||''} onChange={e=>pick(list.find(x=>x.key===e.target.value))}><option value="">選取圖版</option>
 {list.map(x=><option key={x.key} value={x.key}>#{x.n} {x.s.unitName} · {x.answer?'有核答':x.source?'有頁次':x.hint?'有提示':x.scan?.arrows.length+' 個疑似箭尖'}</option>)}</select></label>
 {active&&<Preview key={active.key} item={active} done={done}/>}</>}
 {!!progress.length&&!busy&&<details><summary>逐筆初篩明細</summary>
 <button disabled={!index} onClick={()=>page(index-1)}>上一批明細</button>
 <button disabled={(index+1)*100>=rows.length} onClick={()=>page(index+1)}>下一批明細</button>
 <pre style={{overflow:'auto'}}>{[csvTitle,...rows.slice(index*100,index*100+100).map(tag)].join('\n')}</pre></details>}
 </section>
}
