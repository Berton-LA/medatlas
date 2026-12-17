import {effective,protectedTips} from './maskRepair'
import type {Spec} from './atlasTargets'
import type {AuditResult} from './practiceMasks'
import {withPointers} from './practicePointers'
import type {PixelFrame} from './slideMarks'
import {ospeCourses} from './ospeCourses'
import {safeForNewTarget,covers} from './labReview'
import {validBox} from './ospeScope'

export const layoutKey=(r:AuditResult)=>JSON.stringify([r.issue,r.masks.map(x=>[x.u,x.v,x.w,x.h]),r.arrows.map(a=>[a.u,a.v])])

// Manual per-rectangle decisions are valid only for this exact detector layout.
// Keep every hand-drawn mask. Run the pointer pass again after a dense scan.
export function correctedFrame(s:Spec,frame:PixelFrame,r:AuditResult):AuditResult {
 const edit=s.spotterSafety?.correction
 if(!edit)return r
 const {excluded,layout}=edit
 const manual=s.annotations.filter(m=>m.kind==='answer_mask')
 if(!safeForNewTarget(s)||r.retry||r.failure||!['ok','check','overlap','excess'].includes(r.issue)||
    layout!==layoutKey(r)||(!excluded.length&&!edit.combine&&!edit.cut)||new Set(excluded).size!==excluded.length||
    excluded.some(i=>!Number.isInteger(i)||i<manual.length||i>=r.masks.length)||
    manual.some((m,i)=>!r.masks[i]||(['u','v','w','h'] as const).some(k=>m[k]!==r.masks[i][k])))
  throw Error('遮罩核對版本失效，請重新核對')
 const tips=[...protectedTips(r),...edit.tips||[]]
 if(edit.cut&&(!['split','shrink'].includes(edit.cut)||!tips.length))throw Error('請核對調整區域')
 if(edit.cut&&manual.some(m=>tips.some(t=>covers(m,t,.003))))throw Error('手繪遮罩與針尖衝突，請回原編輯器調整')
 const masks=effective(r,excluded,tips,edit.cut,edit.combine)
 if(!masks.length||masks.some(m=>!validBox(m))||masks.length>100||masks.reduce((n,m)=>n+m.w*m.h,0)>=.48)
  throw Error('排除後仍須保留有效遮罩，且不能遮蔽過多')
 if(protectedTips(r).some(a=>masks.some(m=>covers(m,a,.003))))throw Error('遮到箭尖或針點')
 const checked={...r,masks,issue:'check' as const}
 return ospeCourses[s.courseId].arrows?withPointers(frame,checked):checked
}


// Only drop a detector rectangle proven completely contained in a retained
// rectangle. Tie-break identical boxes by index, never drop a manual mask.
export function redundantMasks(r:AuditResult,manual:number,excluded:number[]){
 const keep=new Set(excluded)
 const found:number[]=[]
 r.masks.forEach((m,i)=>{
  if(i<manual||keep.has(i))return
  const far={u:m.u+m.w,v:m.v+m.h}
  if(r.masks.some((b,j)=>!keep.has(j)&&i!==j&&covers(b,m)&&covers(b,far)&&
     (j<i||!covers(m,b)||!covers(m,{u:b.u+b.w,v:b.v+b.h})))){
   found.push(i)
   keep.add(i)
  }
 })
 return found
}
export function explainMasks(r:AuditResult,manual:number,excluded:number[]){
 const hit=(x:number)=>[...r.arrows,...(r.obstruction?[r.obstruction]:[])].some(a=>covers(r.masks[x],a,.003))
 const numbers=r.masks.map((_,i)=>i).filter(i=>!excluded.includes(i)&&hit(i))
 const describe=(xs:number[])=>xs.length?'第 '+xs.map(i=>i+1).join('、')+' 框':''
 const parts=[]
 const pen=describe(numbers.filter(i=>i<manual)),auto=describe(numbers.filter(i=>i>=manual))
 if(pen)parts.push('手繪'+pen+' 靠近原箭尖，請回圖庫原編輯器核對')
 if(auto)parts.push('自動'+auto+' 靠近原箭尖')
 if(r.masks.length-excluded.length>100)parts.push('超出框數上限 '+(r.masks.length-excluded.length-100)+' 框')
 if(r.retry)parts.push('縮圖重試，必須重新處理原圖')
 return parts.join('。')
}
