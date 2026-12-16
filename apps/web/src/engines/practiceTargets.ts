import type {LabExtendedSpotterPoint as Point,LabOspeQuestion as Question,LabSlideSpecimen as Spec} from '../types/labModels'
import type {PixelFrame,SlideArrow} from './slideMarks'
import {validPin} from './ospeScope'
import type {PracticeMask} from './practiceMasks'

export type Target={originalId?:string;revision?:string;u:number;v:number;number?:number;answer?:string;kind:'original'|'verified'|'tissue'|'draft'}
export function letter(i:number):string{
 return (i>=26?letter(Math.floor(i/26)-1):'')+String.fromCharCode(65+i%26)
}
function masked(masks:PracticeMask[],u:number,v:number,pad=0){
 return masks.some(m=>u>=m.u-pad&&u<=m.u+m.w+pad&&v>=m.v-pad&&v<=m.v+m.h+pad)
}

// A visual anchor for a tissue-level question only. Never infer a structure
// or an answer from colour. Avoid borders, blank fields and printed labels.
function tissueField(f:PixelFrame,masks:PracticeMask[]){
 const {width:w,height:h,data}=f
 let best:Target|undefined,score=0
 for(let y=3;y<=17;y++)for(let x=3;x<=17;x++){
  const u=x/20,v=y/20
  if(masked(masks,u,v,.055))continue
  let count=0,sum=0,sum2=0,center=false
  for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
   const i=4*(Math.floor((v+dy*.01)*h)*w+Math.floor((u+dx*.01)*w))
   const r=data[i],g=data[i+1],b=data[i+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b)
   if(data[i+3]<200||hi<65||lo>228||hi-lo<18||hi-lo>194)continue
   if(!dx&&!dy)center=true
   const l=(r+g+b)/3
   count++;sum+=l;sum2+=l*l
  }
  if(!center||count<58)continue
  const variance=sum2/count-(sum/count)**2
  if(variance<2)continue
  const rank=count+Math.min(30,Math.sqrt(variance))-32*Math.hypot(u-.5,v-.5)
  if(rank>score){score=rank;best={u,v,kind:'tissue'}}
 }
 return best
}

export function targetsFor(s:Spec,questions:Question[],points:Point[],frame:PixelFrame,masks:PracticeMask[],original:SlideArrow[]):Target[]{
 const verified:Target[]=[]
 function add(p:{u:number;v:number},answer:string,revision:string|undefined,number?:number){
  if(!validPin(p)||!answer.trim()||masked(masks,p.u,p.v))return
  if(verified.some(t=>Math.hypot(t.u-p.u,t.v-p.v)<.009))return
  verified.push({u:p.u,v:p.v,answer,revision,number,originalId:number?revision:undefined,kind:'verified'})
 }
 for(const q of questions){
  if(s.spotterSafety?.safe===false||(q.imageVersionHash&&q.imageVersionHash!==s.sha256)||q.specimenId!==s.id||q.courseId!==s.courseId)continue
  for(const sub of q.subQuestions){
   if(!sub.verifiedByUser)continue
   for(const p of sub.locationSpots||[])add(p,sub.acceptedAnswers.filter(Boolean).join(' / '),JSON.stringify([q.id,q.questionType,q.updatedAt,sub,p.id]),sub.sourceQuestionNumber)
  }
 }
 for(const p of points){
  if(p.specimenId!==s.id||p.courseId!==s.courseId||p.verificationStatus!=='verified'||!s.sha256||p.imageVersionHash!==s.sha256)continue
  for(const spot of p.points)add(spot,[p.nameZh,p.nameEn].filter(Boolean).join(' / '),p.id?JSON.stringify([p.id,p.structureId,p.updatedAt,p.acceptedRegions,spot.id]):undefined)
 }
 const found:Target[]=original.filter(a=>validPin(a)&&!masked(masks,a.u,a.v)).map(a=>{
  const match=verified.find(p=>Math.hypot(a.u-p.u,a.v-p.v)<.018&&(!a.number||!p.number||p.number===a.number))
  return {kind:'original',u:a.u,v:a.v,number:a.number||match?.number,revision:match?.revision,answer:match?.answer}
 })
 if(verified.length&&found.some(t=>!t.answer))return verified
 if(found.length)return found
 if(verified.length)return verified
 if(!['histology','pathology'].includes(s.courseId))return []
 const field=tissueField(frame,masks)
 return field?[field]:[]
}
