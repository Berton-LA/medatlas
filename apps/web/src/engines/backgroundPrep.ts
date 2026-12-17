import {fingerprint,jobId,type Analysis} from './atlasScan'
import {allowedImage} from './labReview'
import type {Point,Spec} from './atlasTargets'
import {db} from '../db/medatlasDb'
import {indexFields} from '../components/fieldIndex'
import {readEvidence,textEvidence} from '../components/photoEvidence'
import {unitKey} from './unitExam'

export const failureAction=(message:string,model:string,successive:number)=>{
 if(/記憶體不足|out of memory/i.test(message))return model==='qwen3-vl:4b'?'offer2b':'stop'
 if(/逾時|中斷|連線|權限/.test(message)||successive>=3)return 'stop'
 return 'continue'
}
export function nextBatch(specs:Spec[],points:Point[],prior:Analysis[],limit=10){
 return specs.filter(s=>allowedImage(s)&&s.imageBlob?.size&&
  !points.some(p=>p.specimenId===s.id&&p.imageVersionHash===s.sha256&&p.verificationStatus!=='revoked')&&
  !prior.some(a=>a.id===jobId(s)&&a.fingerprint===fingerprint(s)&&a.complete&&!a.error))
  .slice(0,limit).map(s=>s.id)
}
export async function prepareInputs(s:Spec,signal:AbortSignal,status:(msg:string)=>void){
 const [points,questions]=await Promise.all([db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray(),
  db.labOspeQuestions.where('specimenId').equals(s.id).toArray()])
 const [r]=await indexFields([s],{questions,points},signal,()=>{})
 if(!r||r.a.failed||r.a.hash!==s.sha256)throw Error('原圖版本或分析失敗')
 const source=s.sourceMaterialId?await db.materials.get(s.sourceMaterialId):undefined
 const revision=source?.currentVersionId?await db.materialVersions.get(source.currentVersionId):undefined
 const page=s.sourcePageOrSlideNum
 const embedded=page&&revision?.materialId===source?.id?revision?.pageTextIndex?.[page]?.text:''
 // OCR supplies search terms only. A page heading or a nearby word cannot name a cell.
 if(!embedded&&!(await textEvidence([r]))[0])await readEvidence([r],signal,status)
 signal.throwIfAborted()
 status([r.a.kind,unitKey(s)||'待分類',embedded?'原頁文字':(await textEvidence([r]))[0]?'本機讀字':'無文字證據'].join(' · '))
}
