import {useEffect,useState} from 'react'
import {db} from '../db/medatlasDb'
import {owner} from '../engines/occlusion'
import {analysis,partition,fingerprint,type Analysis} from '../engines/atlasScan'
import {type Spec,type Point,usable,validCandidate} from '../engines/atlasTargets'
import {Batch} from './AtlasBatch'
import {Lens} from './AtlasLens'
import {getScope} from './fieldRows'
import {collectEvidence} from '../engines/collectEvidence'
import {ospeCourses} from '../engines/ospeCourses'

export function AnalysisDesk({course,refresh}:{course:Spec['courseId'];refresh:()=>void}){
 const [specs,set]=useState<Spec[]>([]),[items,change]=useState<Analysis[]>([]),[choice,select]=useState(''),[msg,say]=useState('')
 const [points,load]=useState<Point[]>([]),[scope]=useState(owner)
 const [history,attempts]=useState<import('../engines/atlasTargets').Attempt[]>([])
 async function reload(){
  const [data,done,prior]=await Promise.all([getScope(),analysis.where('scope').equals(partition(course)).toArray(),db.labPracticeAttempts.toArray()])
  if(scope!==owner())return
  const s=data.specs.filter(a=>a.courseId===course)
  set(s);load(data.points.filter(a=>a.courseId===course));attempts(prior)
  change(done.filter(a=>s.some(b=>a.specimenId===b.id&&a.fingerprint===fingerprint(b))))
 }
 useEffect(()=>{void reload().catch(()=>say('無法讀取分析紀錄'))},[course])
 const active=specs.find(s=>s.id===choice)||specs[0],found=items.find(a=>a.specimenId===active?.id)
 const pending=points.filter(p=>p.verificationStatus==='pending')
 async function collect(){
  try{
   const n=await collectEvidence(course,scope)
   say('新加入 '+n+' 筆待核標記。相同位置、既有標記與已拒絕項目略過。')
   await reload();refresh()
  }catch(e){say(e instanceof Error?e.message:'請重試')}
 }
 return <section>
 <p>{ospeCourses[course].task}。匯入後先排入本機圖面檢查。Windows 視覺分析只連線本機，低資源時關閉多尺度細查。已存結果可離線使用。</p>
 <div className="study-tools">
 <select aria-label="分析圖版" value={active?.id||''} onChange={e=>select(e.target.value)}>{specs.map(s=><option key={s.id} value={s.id}>{s.sourceMaterialTitle}</option>)}</select>
 <button onClick={()=>void collect()}>合併可追溯候選</button>
 <a href="?audit=library">圖面修復與文字索引</a>
 </div>
 <p>{msg}</p>
 {active&&<details><summary>目前圖版與分析依據</summary>
 <Lens s={active} raw targets={found?.targets||[]} forceMany/>
 {found&&<p>{found.model} · {found.digest.slice(0,12)} · {found.quality}</p>}
 {found?.targets.map(t=><p key={t.id}>{t.nameZh} / {t.nameEn} · {t.identificationClues} · {t.atlas?.note} · {validCandidate(active,t)?'同模型局部一致，非獨立證據':'不一致或待查'}</p>)}
 </details>}
 <Batch key={course} integrate={collect} images={specs} course={course} chosen={[]} active={active} filtered={specs} results={items} attempts={history} pending={pending} formal={points.filter(p=>p.verificationStatus==='verified').flatMap(p=>{const s=specs.find(a=>a.id===p.specimenId);return s&&usable(s,p)?[{p,s,rank:1}]:[]})}
 ai={items.reduce((n,a)=>n+a.targets.filter(t=>t.atlas?.pixelProof).length,0)}
 change={a=>change(prev=>[a,...prev.filter(x=>x.id!==a.id)])} reload={reload} jump={s=>{select(s.id);say('已選取圖版，請展開目前圖版與分析依據')}} go={()=>{location.href='?audit=studio&desk=review&course='+course}}/>
 </section>
}
