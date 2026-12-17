import type {LabExtendedSpotterPoint as Point,LabSlideSpecimen as Spec} from '../types/labModels'
import {validPin,validBox,validRegion} from './ospeScope'
import {allowedImage,maskBlocks,maskVersion} from './labReview'
import {seal} from './examPixels'
import {labels} from './practiceAudit'

export const originNames={teacher_original:'教師原題',past_exam:'考古',textbook_extension:'教材延伸',ai_suggested:'AI 候選'}
export const stageNames={pending:'待核',verified:'已核',revoked:'已撤銷'}
export function pinIssues(p:Point,s?:Spec){
 const issues:string[]=[]
 if(p.verificationStatus!=='verified')issues.push(p.verificationStatus==='pending'?'答案待核':'已撤銷或狀態不明')
 if(!(p.nameEn.trim()||p.nameZh.trim()))issues.push('缺名稱')
 if(!p.points.length||!p.points.every(validPin))issues.push('缺有效針點')
 if(p.needsHigherMagOriginal)issues.push('需高倍率原圖')
 if(!s)return [...issues,'找不到原圖']
 if(p.courseId!==s.courseId||p.specimenId!==s.id)issues.push('圖或課程不符')
 if(!s.imageBlob?.size)issues.push('缺圖檔')
 else if(!allowedImage(s))issues.push('參考圖、解答或缺版本')
 if(!p.imageVersionHash||p.imageVersionHash!==s.sha256)issues.push('圖版不符')
 if(s.verificationStatus!=='mask_confirmed_exam_ready')issues.push('圖版未核')
 const masks=s.annotations.filter(m=>m.kind==='answer_mask')
 if(!s.answerMaskConfirmed)issues.push('遮罩未核')
 if(s.hasEmbeddedAnswerText&&!masks.length)issues.push('缺答案遮罩')
 if(masks.some(m=>!validBox({u:m.u,v:m.v,w:m.w||0,h:m.h||0})))issues.push('遮罩超界')
 if(p.points.some(t=>maskBlocks(s,t)))issues.push('手繪遮到針尖')
 if(s.spotterSafety?.held?.includes(p.id))issues.push('已隔離，請重查圖面')
 if(!s.spotterSafety)issues.push('未核舊標字與箭頭')
 else if(!s.spotterSafety.safe)issues.push('圖面已停用')
 else if(s.spotterSafety.sha!==s.sha256||s.spotterSafety.masks!==maskVersion(s))issues.push('核對後換圖或改遮罩')
 return issues
}
export function safeError(e:unknown){
 const message=e instanceof Error?e.message:''
 return [...Object.values(labels),'手繪遮罩與針尖衝突，請回原編輯器調整','遮到箭尖或針點','請核對調整區域','遮罩核對版本失效，請重新核對','排除後仍須保留有效遮罩，且不能遮蔽過多','已有智慧遮字核對，請在原編輯器更新','原圖已改版','處理逾時','缺少原圖'].includes(message)?message:'圖面檢查失敗'
}
export function numberPoints(points:Point[]){
 const ids=new Map<string,number>()
 return points.slice().sort((a,b)=>a.id.localeCompare(b.id)).map((p,i)=>{
  if(!ids.has(p.specimenId))ids.set(p.specimenId,ids.size+1)
  return {p,no:'M'+String(i+1).padStart(2,'0'),group:'圖'+String(ids.get(p.specimenId)).padStart(2,'0')}
 })
}
export async function diagnosePin(p:Point,s:Spec|undefined,admitted:boolean){
 const issues=pinIssues(p,s)
 let pixels='未檢'
 if(s&&allowedImage(s)&&p.imageVersionHash===s.sha256&&p.points.length&&p.points.every(validPin)){
  try{await seal(s,p.points);pixels='通過'}catch(e){pixels=safeError(e);issues.push(pixels)}
 }
 if(!admitted&&!issues.length)issues.push('出卷資格未過')
 const area=p.acceptedRegions.some(validRegion)
 const ready=admitted&&pixels==='通過'&&!issues.length
 return {origin:originNames[p.origin]||'未知',status:stageNames[p.verificationStatus]||'未知',tips:p.points.length,
  area,pixels,ready,issues}
}
export type PinRow=Awaited<ReturnType<typeof diagnosePin>>&{no:string;group:string}
