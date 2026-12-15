import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {analyzePractice,type AuditIssue,type AuditResult} from './practiceMasks'
import {slideFrame,findArrows} from './slideMarks'

export const labels:Record<AuditIssue,string>={
 ok:'未發現明顯異常',check:'建議複核',missing:'疑似漏遮',overlap:'遮到箭尖或針點',
 excess:'遮罩過多',textPage:'疑似大綱或空白頁',error:'讀圖或遮罩錯誤'
}
export type Row={n:number;issue:AuditIssue;coverage:number;maskCount:number;arrows:number;extra:number}
export function summary(total:number,rows:Row[]){
 const counts=Object.fromEntries(Object.keys(labels).map(k=>[k,rows.filter(r=>r.issue===k).length]))
 return {total,processed:rows.length,complete:rows.length===total&&total>0,counts,rows}
}
export async function inspect(s:Spec):Promise<AuditResult>{
 const img=new Image()
 const url=URL.createObjectURL(s.imageBlob!)
 let timer=0
 try{
  img.src=url
  await Promise.race([img.decode(),new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error('decode timeout')),20000)})])
  const frame=slideFrame(img)
  return analyzePractice(s,frame,findArrows(frame,!s.isReferenceOnly))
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
   row={n:i+1,issue:result.issue,coverage:result.coverage,maskCount:result.masks.length,arrows:result.arrows.length,extra:result.extra}
  }catch{
   row={n:i+1,issue:'error',coverage:0,maskCount:0,arrows:0,extra:0}
  }
  if(signal.aborted)return
  progress(row)
 }
}
