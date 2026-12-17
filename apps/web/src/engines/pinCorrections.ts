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
    layout!==layoutKey(r)||!excluded.length||new Set(excluded).size!==excluded.length||
    excluded.some(i=>!Number.isInteger(i)||i<manual.length||i>=r.masks.length)||
    manual.some((m,i)=>!r.masks[i]||(['u','v','w','h'] as const).some(k=>m[k]!==r.masks[i][k])))
  throw Error('遮罩核對版本失效，請重新核對')
 const masks=r.masks.filter((_,i)=>!excluded.includes(i))
 if(!masks.length||masks.some(m=>!validBox(m))||masks.length>100||masks.reduce((n,m)=>n+m.w*m.h,0)>=.48)
  throw Error('排除後仍須保留有效遮罩，且不能遮蔽過多')
 if(r.arrows.some(a=>masks.some(m=>covers(m,a,.003))))throw Error('遮到箭尖或針點')
 const checked={...r,masks,issue:'check' as const}
 return ospeCourses[s.courseId].arrows?withPointers(frame,checked):checked
}
