import {analysis,entries,partition,fingerprint,pipeline} from './atlasScan'
import {validCandidate,names,type Spec,type Target as Point} from './atlasTargets'
import {db} from '../db/medatlasDb'
import {owner} from './occlusion'
import {norm} from './labReview'
import {parseLayout,importViews,preflight,type Plan} from './studio'
import {seal} from './examPixels'


export async function collectEvidence(course:Spec['courseId'],account:string,only?:string){
 const scope=partition(course)
 const [done,seen]=await Promise.all([analysis.where('scope').equals(scope).toArray(),entries.where('scope').equals(scope).toArray()])
 let count=0
 for(const a of done){
  if(!a.complete||a.error||!a.targets.length||only&&a.specimenId!==only)continue
  const s=await db.labSpecimens.get(a.specimenId)
  if(!s||s.courseId!==course||a.fingerprint!==fingerprint(s)||owner()!==account)continue
  const views:Plan[]=[]
  const accepted:Point[]=[]
  for(const p of a.targets){
   if(!validCandidate(s,p)||p.atlas?.version!==pipeline||p.atlas.digest!==a.digest||!p.atlas.originKey||
    seen.some(x=>x.point.atlas?.originKey===p.atlas?.originKey))continue
   const t=p.points[0]
   if(a.targets.some(q=>q.id!==p.id&&q.points.some(x=>Math.hypot(t.u-x.u,t.v-x.v)<.025)&&norm(q.nameEn)!==norm(p.nameEn)))continue
   accepted.push(p)
   if(a.arrows.length||s.hasEmbeddedAnswerText||a.masks.length||s.annotations.some(m=>m.kind==='answer_mask'))continue
   try{await seal(s,p.points)}catch{continue}
   const b:Plan={id:p.id,spec:s.id,updated:p.updatedAt,stamp:s.updatedAt,hash:s.sha256,title:p.nameEn+'|'+p.nameZh,
    tip:{u:t.u,v:t.v},source:s.sourceMaterialTitle,page:s.sourcePageOrSlideNum||0,masks:[],zones:[],reason:'',
    note:a.model+' · '+a.digest.slice(0,12)+' · '+pipeline+' · 同模型複看，仍可能錯誤。'}
   if(!preflight(s,p,b))views.push(b)
  }
  if(!accepted.length)continue
  const inserted=await db.transaction('rw',db.labSpecimens,db.labExtendedSpotterPoints,async()=>{
   const latest=await db.labSpecimens.get(s.id)
   if(!latest||latest.updatedAt!==s.updatedAt||fingerprint(latest)!==a.fingerprint||account!==owner())throw Error('圖版已變更')
   const previous:Point[]=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
   const added:string[]=[]
   for(const p of accepted){
    if(previous.some(q=>q.id===p.id||q.atlas?.originKey===p.atlas?.originKey||q.points.some(x=>p.points.some(y=>Math.hypot(x.u-y.u,x.v-y.v)<.012))||
     names(p).some(v=>names(q).map(norm).includes(norm(v)))))continue
    await db.labExtendedSpotterPoints.add({...p,verificationStatus:'pending',acceptedRegions:[]})
    previous.push(p);added.push(p.id)
   }
   return added
  })
  const plans=views.filter(b=>inserted.includes(b.id))
  if(plans.length)await importViews(parseLayout(JSON.stringify({schema:'ospe-local-views/1',plans})),account)
  count+=inserted.length
 }
 return count
}
