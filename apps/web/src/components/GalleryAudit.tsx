import {GalleryIntake} from './GalleryIntake'
import {PinReviewQueue} from './PinReviewQueue'
import {useEffect,useState} from 'react'
import {db} from '../db/medatlasDb'
import type {Material,MaterialVersion} from '../types/models'
import type {LabCourseId} from '../types/labModels'
import {owner,pages,plan,audit,modes,type Sheet} from '../engines/occlusion'
import {queueSummary} from '../engines/reviewQueue'
import {hash,probe} from '../engines/maskSource'
import {readable} from '../engines/unitEvidence'
import {seal} from '../engines/examPixels'
import {numberPoints,diagnosePin,type PinRow} from '../engines/pinAudit'
import {stationPool} from './LabOspeSimulator'

const courses:Record<LabCourseId,string>={
 histology:'組織學',pathology:'病理學',gross_anatomy:'大體解剖',neuro_anatomy:'神經解剖',immuno_micro:'微免',physiology:'生理學'
}
type Inputs={materials:Material[];versions:MaterialVersion[]}
export async function inspectGallery({materials,versions}:Inputs,stop:AbortSignal,progress:(n:number)=>void){
 const scope=owner()
 const check=()=>{stop.throwIfAborted();if(scope!==owner())throw Error('帳號已切換，請重新檢查')}
 const [specs,points,bank,sheets]=await Promise.all([
  db.labSpecimens.toArray(),db.labExtendedSpotterPoints.toArray(),db.labOspeQuestions.toArray(),
  pages.where('owner').equals(scope).toArray()
 ])
 check()
 const specMap=new Map(specs.map(x=>[x.id,x]))
 const rows=[]
 const pins=new Set<string>()
 let scans=0,failed=0
 for(const id of Object.keys(courses) as LabCourseId[]){
  const entries=specs.filter(x=>x.courseId===id)
  const questions=bank.filter(x=>x.courseId===id)
  const extendedPoints=points.filter(x=>x.courseId===id)
  const group={questions,extendedPoints,specMap,courseConfig:{id}}
  const row={name:courses[id],images:entries.length,blobs:entries.filter(x=>!!x.imageBlob?.size).length,
   original:0,pins:0,reverse:0,failed:0,raw:questions.length,marks:extendedPoints.length}
  for(const [drillMode,key] of [['original_exam','original'],['verified_pins','pins'],['reverse_locate','reverse']] as const){
   const {eligiblePool}=stationPool({...group,drillMode})
   for(const item of eligiblePool){
    check()
    try{
     await seal(item.specimen,item.extendedPoint?.points||item.question.subQuestions.flatMap(q=>q.locationSpots||[]))
     if(key==='pins'&&item.extendedPoint)pins.add(item.extendedPoint.id)
     row[key]++
    }catch{row.failed++;failed++}
    progress(++scans)
   }
  }
  rows.push(row)
 }
 const keys:Record<string,string[][]>={}
 const lecture:Record<string,number>={}
 const details:PinRow[]=[]
 for(const {no,group,p} of numberPoints(points)){
  check()
  ;(keys[group]??=[]).push([p.id,p.specimenId,p.imageVersionHash,p.updatedAt])
  if(p.lectureDraft&&p.verificationStatus==='pending'&&p.sourcePageNum)lecture[group]=p.sourcePageNum
  details.push({no,group,...await diagnosePin(p,specMap.get(p.specimenId),pins.has(p.id))})
  progress(++scans)
 }
 const current:Sheet[]=[]
 let stale=0
 for(const s of sheets){
  check()
  if(s.spec&&specMap.get(s.spec)?.sha256!==s.sha||s.material&&!materials.some(m=>m.id===s.material&&m.currentVersionId===s.version&&versions.some(v=>v.versionId===s.version&&v.sha256===s.sha&&readable(m,v)))){
   stale++;continue
  }
  if(s.sealed){
   try{
    if(await hash(s.blob)!==s.image||audit(s.marks,s.native?s.checks||[]:(await probe(s.blob)).boxes).length){
     stale++;continue
    }
   }catch{stale++;continue}
   progress(++scans)
  }
  current.push(s)
 }
 check()
 const counts=queueSummary(current)
 return {keys,lecture,rows,details,counts,stale,failed,sheets:sheets.length,scans,
  modes:modes.map((name,i)=>({name,count:plan(current,i).cards.length})),
  time:new Date().toISOString()}
}
type Result=Awaited<ReturnType<typeof inspectGallery>>
export function GalleryAudit({materials,versions}:Inputs){
 const [review,begin]=useState(new URLSearchParams(location.search).get('quick')==='1')
 const [data,done]=useState<Result>(),[error,tell]=useState(''),[n,tick]=useState(0),[run,start]=useState(0)
 useEffect(()=>{
  const c=new AbortController()
  done(undefined);tell('');tick(0)
  void inspectGallery({materials,versions},c.signal,n=>{if(!c.signal.aborted)tick(n)})
   .then(d=>{if(!c.signal.aborted)done(d)}).catch(()=>{if(!c.signal.aborted)tell('無法確認全部圖版，請檢查帳號及本機儲存後重試。')})
  return()=>c.abort()
 },[materials,versions,run])
 const sum=(k:'images'|'blobs'|'pins'|'original'|'reverse')=>data?.rows.reduce((a,b)=>a+b[k],0)
 function download(){
  const url=URL.createObjectURL(new Blob([JSON.stringify({...data,keys:undefined},null,2)],{type:'application/json'}))
  const a=document.createElement('a');a.download='MedAtlas-gallery-counts.json';a.href=url;a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 if(data&&review&&data.details.some(r=>!r.ready&&r.status!=='已撤銷'))return <PinReviewQueue identities={data.keys} lecture={new URLSearchParams(location.search).get('source')==='lecture'?data.lecture:undefined} rows={data.details} finish={()=>{begin(false);done(undefined);start(run+1)}}/>
 return <main className="main-content"><section className="card stack-md unit155">
 <h1>本機圖庫可計分題數</h1>
 <small>全部範圍與單元 · 只讀取這個瀏覽器 · 不寫入作答紀錄，不送出圖片或答案</small>
 {error?<p role="alert">{error}</p>:!data?<p role="status">檢查原圖、版本與遮罩中，已查驗 {n} 項</p>:<>
 <p role="status">圖庫 {sum('images')} 筆 · 有原圖 {sum('blobs')} 筆 · 可計分原題 {sum('original')} 站 · 已核對針點 {sum('pins')} 站 · 反向定位 {sum('reverse')} 站</p>
 {data.details.some(r=>!r.ready&&r.status!=='已撤銷')&&<div className="chooser">
 <button className="btn btn-primary" onClick={()=>begin(true)}>逐圖核對與轉題 · {new Set(data.details.filter(r=>!r.ready&&r.status!=='已撤銷').map(r=>r.group)).size} 張</button>
 <span>優先處理已核答案且通過圖面檢查的 {data.details.filter(r=>!r.ready&&r.status==='已核'&&r.pixels==='通過').length} 筆。未確認不會寫入。</span>
 </div>}
 <GalleryIntake done={()=>start(run+1)}/>
 {data.rows.map(r=><div key={r.name} className="unit-proof">
 <b>{r.name}　圖庫 {r.images} 筆 · 有圖 {r.blobs} 筆 · 原題 {r.original} 站 · 針點 {r.pins} 站 · 反向 {r.reverse} 站</b>
 <small>原題紀錄 {r.raw} · 延伸標記 {r.marks} · 入選後圖面檢查未通過 {r.failed} 次</small>
 </div>)}
 {!!data.details.length&&<section>
 <h2>針點逐筆檢查 · {data.details.length} 筆</h2>
 <p>編號只對應本次清冊。同圖可共用一次圖面核對，每個答案仍需本人確認。圖面通過表示能產生遮字圖，仍須確認沒有漏字、舊箭頭或定位錯誤。</p>
 {data.details.map(t=><p key={t.no} className="unit-proof">{[t.no,t.group,t.origin,t.status,t.tips+' 點',t.area?'有反向框':'缺反向框','圖面 '+t.pixels,t.ready?'可計分':t.issues.join('、')].join(' · ')}</p>)}
 </section>}
 <h2>智慧遮字</h2>
 <p>工作台 {data.sheets} 筆 · 過期或圖面異常 {data.stale} 筆 · 目前標記 {data.counts[3]} 個 · 已核考點 {data.counts[5]} 個 · 可出題 {data.counts[6]} 題</p>
 <p>{data.modes.map(m=>m.name+' '+m.count).join(' · ')}</p>
 <p>原題以整站計數，針點需已核對、圖版相符且未被遮擋。反向定位與其他模式可能共用同一考點，請分開看。智慧遮字以同圖同義考點去重。</p>
 <small>盤點時間 {new Date(data.time).toLocaleString()}。更動圖庫後請重新盤點。實際開卷仍會檢查圖面。</small>
 </>}
 <div className="chooser"><a href="./">回首頁</a>
 <button disabled={!error&&!data} onClick={()=>start(run+1)}>重新盤點</button>
 {data&&<button onClick={download}>下載去識別統計</button>}</div>
 </section></main>
}
