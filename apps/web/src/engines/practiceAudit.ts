import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {ospeCourses} from './ospeCourses'
import {withPointers} from './practicePointers'
import {analyzePractice,type AuditIssue,type AuditResult} from './practiceMasks'
import {slideFrame,findArrows} from './slideMarks'

export const labels:Record<AuditIssue,string>={
 ok:'未發現明顯異常',check:'建議複核',missing:'疑似漏遮',overlap:'遮到箭尖或針點',
 excess:'遮罩過多',textPage:'疑似大綱或空白頁',error:'讀圖或遮罩錯誤'
}
export const failures={
 invalidMask:'手繪遮罩座標無效',decode:'圖片解碼失敗',timeout:'讀圖逾時',frame:'無法讀取像素',
 dense:'圖上標記過多',analysis:'分析失敗'
}
type Failure=keyof typeof failures
class InspectionError extends Error{
 code:Failure
 constructor(code:Failure){super(code);this.code=code}
}
export type Row={n:number;issue:AuditIssue;coverage:number;maskCount:number;arrows:number;extra:number;
 beforeCoverage?:number;split?:number;trimmed?:number;added?:number;retry?:boolean;failure?:Failure}
export function inspectFrame(s:Spec,img:HTMLImageElement,focus?:number[]){
 for(const size of [1800,1200,720,360]){
  let frame
  try{frame=slideFrame(img,size)}catch{throw new InspectionError('frame')}
  try{
   const detected=ospeCourses[s.courseId].arrows?findArrows(frame,!focus&&!s.isReferenceOnly):[]
   const audit=analyzePractice(s,frame,detected,focus)
   if(s.courseId==='physiology'&&audit.issue==='textPage'&&frame.data.some((v,i)=>i%4===0&&v<120))audit.issue='check'
   const result=focus||!ospeCourses[s.courseId].arrows?audit:withPointers(frame,audit)
   if(size===1800)return {frame,result}
   // A lower-resolution retry is useful for review but may hide small text.
   return {frame,result:{...result,retry:true,issue:result.issue==='ok'||result.issue==='check'?'excess' as const:result.issue}}
  }catch(e){
   if(!(e instanceof Error)||e.message!=='too many marks')throw new InspectionError('analysis')
  }
 }
 throw new InspectionError('dense')
}
export function summary(total:number,rows:Row[]){
 const counts=Object.fromEntries(Object.keys(labels).map(k=>[k,rows.filter(r=>r.issue===k).length]))
 return {version:3,total,processed:rows.length,complete:rows.length===total&&total>0&&rows.every((r,i)=>r.n===i+1),counts,rows}
}
export async function inspect(s:Spec):Promise<AuditResult>{
 const img=new Image()
 const url=URL.createObjectURL(s.imageBlob!)
 let timer=0
 try{
  img.src=url
  try{
   await Promise.race([img.decode(),new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(new InspectionError('timeout')),20000)})])
  }catch(e){
   throw e instanceof InspectionError?e:new InspectionError('decode')
  }
  return inspectFrame(s,img).result
 }finally{
  window.clearTimeout(timer)
  img.removeAttribute('src')
  URL.revokeObjectURL(url)
 }
}
export async function scanPractice(pool:Spec[],signal:AbortSignal,progress:(row:Row)=>void,read=inspect){
 for(let i=0;i<pool.length&&!signal.aborted;i++){
  let row:Row
  try{
   const result=await read(pool[i])
   row={n:i+1,issue:result.issue,coverage:result.coverage,maskCount:result.masks.length,arrows:result.arrows.length,extra:result.extra,
    beforeCoverage:result.beforeCoverage,split:result.split,trimmed:result.trimmed,added:result.added,retry:result.retry,failure:result.failure}
  }catch(e){
   row={n:i+1,issue:'error',coverage:0,maskCount:0,arrows:0,extra:0,failure:e instanceof InspectionError?e.code:'analysis'}
  }
  if(signal.aborted)return
  progress(row)
 }
}
