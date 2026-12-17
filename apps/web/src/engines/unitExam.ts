import type {LabSlideSpecimen as Spec} from '../types/labModels'
import type {AuditResult,PracticeMask} from './practiceMasks'
import {validBox,validPin} from './ospeScope'
import {canonicalUnit,assignedUnit} from './ospeScope'
import {allowedImage,covers} from './labReview'
import {chooseRound} from './unitPractice'

// Preserve every concealed pixel. Suppress compromised pointers, never
// extrapolate a moved tip or attach its answer to a different location.
export function visiblePointers(r:AuditResult,masks:PracticeMask[]){
 if(r.issue!=='overlap'||r.failure||r.retry||!masks.length||masks.length>100||
    !Number.isFinite(r.coverage)||r.coverage>=48||masks.some(m=>!validBox(m)))return
 return r.arrows.filter(a=>validPin(a)&&!masks.some(m=>covers(m,a,.009)))
}
// This tests only the catalogue label. Unit scoring also requires
// a successful masked render, independently of anatomical approval.
export function unitRenderSafe(s:Spec,masks:PracticeMask[]){
 if(s.hasEmbeddedAnswerText&&!masks.length)return false
 return masks.length<=100&&masks.every(m=>validBox(m))
}
export function unitExclusion(s:Spec){
 if(!allowedImage(s))return s.isReferenceOnly?'僅供參考':'圖片或指紋不足'
 if(s.spotterSafety?.safe===false)return '圖面已標為不安全'
 if(!assignedUnit(s.unitName))return '未指定單元'
 if(!/^[0-9a-f]{64}$/i.test(s.sha256))return '缺少完整圖版指紋'
 return ''
}
export function unitKey(s:Spec){
 if(unitExclusion(s))return ''
 const key=canonicalUnit(s.unitName)
 if(/^(全部|綜合|其他|未知|待分類|不限|未歸類|unknown|other|unclassified)/i.test(key))return ''
 return key
}
export function distinctUnits(pool:Spec[]){
 const result=new Map<string,Spec>()
 const conflict=new Set<string>()
 for(const s of pool){
  const key=unitKey(s)
  if(!key)continue
  const hash=s.sha256.toLowerCase()
  const prior=result.get(hash)
  if(prior&&unitKey(prior)!==key)conflict.add(hash)
  else if(!prior)result.set(hash,s)
 }
 return [...result].filter(([hash])=>!conflict.has(hash)).map(([,s])=>s)
}
export function unitChoices(pool:Spec[]){
 return [...new Set(pool.map(unitKey).filter(Boolean))].sort()
}
// Blind mixed exam. No one-unit "exam" with a predictable answer.
export function balanced(pool:Spec[],limit:number){
 const buckets=new Map<string,Spec[]>()
 const used=new Set<string>()
 for(const s of chooseRound(distinctUnits(pool),pool.length,true)){
  const group=s.originImageGroupId||s.sha256
  if(used.has(group))continue
  used.add(group)
  const key=unitKey(s)
  if(!buckets.has(key))buckets.set(key,[])
  buckets.get(key)!.push(s)
 }
 if(buckets.size<2||limit<2)return []
 const result:Spec[]=[]
 while(buckets.size&&result.length<limit){
  for(const [k,group] of buckets){
   result.push(group.pop()!)
   if(!group.length)buckets.delete(k)
   if(result.length===limit)break
  }
 }
 return result
}
