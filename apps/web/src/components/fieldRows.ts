import Dexie from 'dexie'
import {digest} from '../engines/pageEvidence'
import {textEvidence,neighbours} from './photoEvidence'
import {db} from '../db/medatlasDb'
import {owner} from '../engines/occlusion'
import {partition} from '../engines/atlasScan'
import {libraries,resultsFor} from '../engines/tissueStore'
import {sourceFor} from '../engines/tissuePack'
import {version} from '../engines/tissueMatch'
import {decoded,seal} from '../engines/examPixels'
import {suggestUnit} from '../engines/fieldRepair'
import {balanced,distinctUnits,unitKey,unitExclusion} from '../engines/unitExam'
import {numberPoints,diagnosePin,type PinRow} from '../engines/pinAudit'
import type {Spec} from '../engines/atlasTargets'
import {stationPool} from './LabOspeSimulator'
import {indexedRaster,indexFields,type Indexed} from './fieldIndex'
import type {Scope} from './qwenPractice'

export const courses={histology:'組織學',pathology:'病理學',gross_anatomy:'大體解剖',neuro_anatomy:'神經解剖',immuno_micro:'微免',physiology:'生理學'}
export const courseIds=Object.keys(courses) as Spec['courseId'][]
export async function getScope(){
 const [specs,points,questions]=await Promise.all([db.labSpecimens.toArray(),db.labExtendedSpotterPoints.toArray(),db.labOspeQuestions.toArray()])
 return {specs,points,questions}
}
// Only cache diagnostic rows for held points. Graded admission still seals current pixels.
const diagnostics=new Dexie('MedAtlasPinDiagnostics')
diagnostics.version(1).stores({rows:'key'})
const reports=diagnostics.table<{key:string;result:Awaited<ReturnType<typeof diagnosePin>>},string>('rows')
export async function inspectPins(specs:Spec[],scope:Scope,signal:AbortSignal,keys?:Map<string,string>){
 const specMap=new Map(specs.map(s=>[s.id,s]))
 const passed=new Set<string>()
 const totals=new Map<string,{original:number;pins:number;reverse:number;failed:number;marks:PinRow[]}>()
 for(const s of specs)totals.set(s.id,{original:0,pins:0,reverse:0,failed:0,marks:[]})
 for(const id of courseIds){
  const cfg={questions:scope.questions.filter(q=>q.courseId===id),extendedPoints:scope.points.filter(p=>p.courseId===id),specMap,courseConfig:{id}}
  for(const [drillMode,key] of [['original_exam','original'],['verified_pins','pins'],['reverse_locate','reverse']] as const){
   for(const item of stationPool({...cfg,drillMode}).eligiblePool){
    signal.throwIfAborted()
    const t=totals.get(item.specimen.id)!
    try{
     await seal(item.specimen,item.extendedPoint?.points||item.question.subQuestions.flatMap(q=>q.locationSpots||[]))
     if(key==='pins'&&item.extendedPoint)passed.add(item.extendedPoint.id)
     t[key]++
    }catch{t.failed++}
   }
  }
 }
 for(const {no,group,p} of numberPoints(scope.points)){
  signal.throwIfAborted()
  const field=keys?.get(p.specimenId)
  const key=field&&!passed.has(p.id)?await digest(['audit26',field,p.id]):''
  const row=key?await reports.get(key).catch(()=>undefined):undefined
  const result=row?.result||await diagnosePin(p,specMap.get(p.specimenId),passed.has(p.id))
  if(!row&&key&&!result.ready&&!/失敗|逾時/.test(result.pixels))await reports.put({key,result}).catch(()=>{})
  totals.get(p.specimenId)?.marks.push({no,group,...result})
 }
 return totals
}
export async function inventory(signal:AbortSignal,progress:(n:number,total:number,hot:number)=>void,force=''){
 const start=performance.now(),user=owner(),scope=await getScope()
 const {specs,points}=scope
 const rows=await indexFields(specs,scope,signal,list=>progress(list.length,specs.length,list.filter(r=>r.cached).length),force)
 const indexed=Math.round(performance.now()-start)
 const [materials,lib,findings,totals]=await Promise.all([db.materials.toArray(),libraries.get(partition('histology')),resultsFor(partition('histology'),specs.filter(s=>s.courseId==='histology')),inspectPins(specs,scope,signal,new Map(rows.filter(r=>!r.a.failed&&r.a.hash===r.s.sha256).map(r=>[r.s.id,r.a.key])))])
 const bySource=new Map(materials.map(m=>[m.id,m.currentVersionId]))
 const ids=new Set(specs.map(s=>s.sourceMaterialId&&bySource.get(s.sourceMaterialId)).filter((x):x is string=>!!x))
 const versions=await db.materialVersions.bulkGet([...ids])
 const eligible=new Set(courseIds.flatMap(id=>distinctUnits(rows.filter(x=>x.s.courseId===id&&x.a.grade).map(x=>x.s))))
 const peers=rows.filter(x=>x.s.courseId==='histology'&&eligible.has(x.s)).map(x=>({unit:unitKey(x.s),feature:x.a.feature}))
 const printed=await textEvidence(rows),labels=new Map(printed.map(r=>[r?.key,r]))
 const near=neighbours(rows,eligible)
 const order=new Map(specs.map((s,i)=>[s.id,i]))
 const items=rows.sort((x,y)=>order.get(x.s.id)!-order.get(y.s.id)!).map(r=>{
  const {s,a}=r
  const cit=s.courseId==='histology'&&lib?.version===version?sourceFor(lib,a.hash):undefined
  const f=findings.find(x=>x.specimen===s.id)
  const page=s.sourcePageOrSlideNum,ver=versions.find(v=>v&&v.materialId===s.sourceMaterialId)
  const words=labels.get(a.key)
  const ocr=[page?ver?.pageTextIndex?.[page]?.text?.slice(0,300):'',words?.text].filter(Boolean).join(' ')
  const match=f?.match&&!f.match.reason?f.match.label:''
  const source=cit?[cit.book,cit.file,cit.page,cit.label].join(' · '):''
  const hint=suggestUnit(s,specs,points,{page:source,ocr,match,feature:a.feature,peers:s.courseId==='histology'?peers:[]})
  const t=totals.get(s.id)!
  const reason=!a.ready?a.after:!eligible.has(s)?unitExclusion(s)||'待查重或核對遮罩':''
  const advice=!a.ready?a.crops.length?'檢視局部，核對文字與邊界':'檢視原圖及版本':reason?'核對單元與圖版':t.pins?'可進入針點測驗':t.marks.length?'開啟逐點核對':'新增並核對考點'
  return {...r,...t,hint,words,neighbours:near(r),reason,advice,source,match,unit:eligible.has(s),kind:ocr&&/outline|大綱|目錄/i.test(ocr)?'大綱':ocr&&/題目|question|\?/i.test(ocr)?'題目頁':a.kind}
 })
 signal.throwIfAborted()
 if(user!==owner())throw Error('帳號已變更')
 return {items,indexed,scope,user,total:Math.round(performance.now()-start)}
}
export type Catalog=Awaited<ReturnType<typeof inventory>>
export type Entry=Catalog['items'][number]
export function download(rows:(string|number)[][],name:string){
 const text=rows.map(row=>row.map(x=>'"'+String(x??'').replace(/^([\s]*[=+@-])/,"'$1").replace(/"/g,'""')+'"').join(',')).join('\r\n')
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob(['\uFEFF'+text],{type:'text/csv;charset=utf-8'}))
 link.download='MedAtlas-'+name+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000)
}
export function ledger(list:Entry[]){
 return [['ID','SHA256','科目','單元','來源','頁碼','同圖索引','寬','高','箭尖','原框','原面積%','框','面積%','原遮尖','遮尖','原判','原自測','現判','可自測','單元計分','原題','正式構造','反向','延伸標記','核答','候選目標','來源與核對','排除','修復','建議分類','信心','依據','頁型','子視野','快取','處理ms','版本相符','失敗','跨圖候選','圖面檢查失敗','快取版本','本機OCR詞數','紋理相近單元（僅供比較）','器官','組織','構造','染色','倍率','箭尖座標','遮罩座標','來源版本'],
 ...list.map(({s,a,cached,marks,original,pins,reverse,source,unit,reason,advice,hint,kind,match,failed,words,neighbours})=>[
 s.id,a.hash,s.courseId,s.unitName,s.sourceMaterialTitle,s.sourcePageOrSlideNum||'',source,a.width,a.height,a.tips.length,a.oldCount,+a.oldArea.toFixed(3),a.masks.length,+a.area.toFixed(3),a.oldHits,a.hits,a.before,+a.oldReady,a.after,+a.ready,+unit,original,pins,reverse,marks.length,marks.filter(m=>m.status==='已核').length,a.targets,marks.map(p=>[p.group,p.no,p.origin,p.status,p.pixels,...p.issues].join('/')).join(' | ')||s.verificationStatus,reason,advice,hint.unit,hint.level,hint.via,kind,a.crops.length,+cached,a.time,+(a.hash===s.sha256?.toLowerCase()),+!!a.failed,match,failed,a.key,words?.count??'',neighbours.map(n=>n.unit).join(' | '),s.organ||'待查',s.tissueType||'待查',s.keyStructures?.join(' / ')||'待查',s.stainMethod||'待查',s.opticalMagnification||'待查',JSON.stringify(a.tips),JSON.stringify(a.masks),s.driveVersion||s.updatedAt])]
}
export async function speedTrial(data:Catalog,element:HTMLImageElement){
 const measure:(string|number)[][]=[['動作','次序','毫秒','狀態']]
 const rows:Indexed[]=data.items
 for(let j=1;j<=3;j++){
  let t=performance.now()
  const deck=await indexFields(rows.map(x=>x.s),data.scope,new AbortController().signal,()=>{})
  measure.push(['重讀索引',j,Math.round(performance.now()-t),'ok'])
  t=performance.now()
  const pick=balanced(deck.filter(x=>x.a.grade&&x.s.courseId==='histology').map(x=>x.s),10),urls:string[]=[]
  try{
   for(let i=0;i<pick.length;i+=3){
    const blobs=await Promise.all(pick.slice(i,i+3).map(async s=>{
     const blob=await indexedRaster(s,data.scope)
     await decoded(blob,async()=>true)
     return blob
    }))
    urls.push(...blobs.map(b=>URL.createObjectURL(b)))
   }
   measure.push(['十站遮字解碼',j,Math.round(performance.now()-t),urls.length===10?'ok':'不足十站'])
   for(const s of pick){
    const begin=performance.now()
    const key=unitKey(s)
    measure.push(['索引單元答案',j,performance.now()-begin,key?'ok':'缺單元'])
   }
   for(const url of urls){
    t=performance.now()
    element.src=url;await element.decode()
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    measure.push(['換圖',j,Math.round(performance.now()-t),'ok'])
   }
  }catch{measure.push(['開卷或換圖',j,Math.round(performance.now()-t),'失敗'])}
  finally{element.removeAttribute('src');urls.forEach(u=>URL.revokeObjectURL(u))}
 }
 return measure
}
