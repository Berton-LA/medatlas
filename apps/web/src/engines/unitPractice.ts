import {assignedUnit, canonicalUnit, matchesTopic} from './ospeScope'
import {practiceImage} from './ospeCourses'
import type {LabSlideSpecimen as Spec, LabOspeQuestion, LabExtendedSpotterPoint} from '../types/labModels'

// Unconfirmed import hints may select images for self-study only.
export function unitImages(specimens:Spec[], course:Spec['courseId'], scope:string, topics:string[],
  questions:LabOspeQuestion[], points:LabExtendedSpotterPoint[]) {
  const catalog=new Map<string,Set<string>>()
  function add(id:string,topic?:string){
    if(!assignedUnit(topic))return
    if(!catalog.has(id))catalog.set(id,new Set())
    catalog.get(id)!.add(canonicalUnit(topic))
  }
  const inScope=specimens.filter(s=>s.courseId===course&&(scope==='all'||s.examScopeId===scope)&&practiceImage(s))
  const hashes=new Map(inScope.map(s=>[s.id,s.sha256]))
  for(const p of points)if(p.courseId===course&&hashes.has(p.specimenId)&&(!p.imageVersionHash||p.imageVersionHash===hashes.get(p.specimenId)))add(p.specimenId,p.topic)
  for(const q of questions)if(q.courseId===course&&hashes.has(q.specimenId)&&(!q.imageVersionHash||q.imageVersionHash===hashes.get(q.specimenId))){
    add(q.specimenId,q.unitName)
    q.subQuestions.forEach(s=>add(q.specimenId,s.topic))
  }
  const seen=new Set<string>()
  return inScope.flatMap(s=>{
    add(s.id,s.unitName)
    const explicit=catalog.get(s.id)
    const key=s.sha256||s.id
    if(!topics.length||seen.has(key))return []
    if(explicit){
      if(![...explicit].some(t=>matchesTopic(topics,t)))return []
    }else{
      const labels=[s.sourceMaterialTitle,s.sourceFolderPath].join('/').normalize('NFKC')
        .replace(/cartilage\s+(?:and|&)\s+bone/ig,'軟骨與骨')
        .split(/[\s/\\_.\-、，,()[\]]+/).filter(Boolean)
      if(![s.suggestedUnitName,...labels].some(t=>matchesTopic(topics,t)))return []
    }
    seen.add(key)
    return [{s,inferred:!explicit}]
  })
}
export function chooseRound(pool:Spec[],count:number,random:boolean) {
  const list=pool.slice()
  if(random)for(let i=list.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1))
    ;[list[i],list[j]]=[list[j],list[i]]
  }
  return list.slice(0,count)
}
