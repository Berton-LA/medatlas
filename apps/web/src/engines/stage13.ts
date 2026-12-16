import type {AnatomyStructureEntry as Entry} from '../components/RealAnatomy3DAtlas'
import type {GrantsDissectionVideoRecord as Video} from '../types/anatomyVideoModels'
export type Region={region_id:string;name_zh:string;structures:Entry[]}
export type Mode='verified'|'explore'|'nerve'
export type Station={region:string;area:string;target:Entry;options:string[];answer:string;lesion?:typeof cases[number]}
const msd='https://www.msdmanuals.com/professional/neurologic-disorders/peripheral-nervous-system-and-motor-unit-disorders/mononeuropathies'
export const cases=[
 {group:'deltoid',nerve:'腋神經 Axillary',story:'肩關節前脫位復位後，肩外側觸覺變鈍。',test:'肩外展起始後，抵抗外展明顯無力，屈肘仍有力。',why:'三角肌負責肩外展的主要行程。肩外側感覺異常有助於和單純棘上肌損傷區分。',url:'https://www.ncbi.nlm.nih.gov/books/NBK539895/'},
 {group:'dorsal_interossei_hand',nerve:'尺神經 Ulnar',story:'長期靠著手肘讀書，出現小指及無名指尺側麻木。',test:'手指張開抵抗施力時無力，伸腕仍有力。',why:'背側骨間肌使手指外展，受尺神經深支支配。小指感覺異常提示病灶可能在深支分出之前。',url:msd},
 {group:'extensor_digitorum',nerve:'橈神經 Radial',story:'上臂長時間受壓後出現垂腕，手背第一指蹼麻木。',test:'腕及掌指關節伸展均弱，伸肘保留。',why:'指伸肌由橈神經的後骨間神經支配。合併手背感覺異常，比單獨後骨間神經損傷更符合近端橈神經病變。',url:msd},
 {group:'opponens_pollicis',nerve:'正中神經 Median',story:'夜間拇、食、中指掌側麻醒，精細捏取漸趨困難。',test:'拇指對掌變弱，小指感覺與手指外展保留。',why:'拇對掌肌由正中神經返支支配。合併橈側手指感覺改變符合腕隧道內正中神經受壓。',url:msd},
 {group:'tibialis_anterior',nerve:'腓總神經 Common fibular',story:'腓骨頸受壓後，走路時足尖常勾到地面。',test:'足背屈和外翻同時變弱，內翻相對保留。',why:'脛前肌由腓深神經支配，外翻主要靠腓淺神經。兩者同受影響提示病灶位在分支之前。',url:msd},
 {group:'gluteus_medius',nerve:'上臀神經 Superior gluteal',story:'骨盆手術後，單腳站立時對側骨盆下沉。',test:'支撐側髖外展無力，伸膝正常。',why:'支撐側臀中肌及臀小肌可穩定骨盆。若從周邊神經選擇，優先考慮支撐側上臀神經。',url:'https://www.ncbi.nlm.nih.gov/books/NBK555987/'},
 {group:'rectus_femoris',nerve:'股神經 Femoral',story:'上下樓梯時膝蓋容易軟腳，大腿前側感覺減退。',test:'伸膝無力，髕腱反射減弱，足背屈保留。',why:'股直肌屬股四頭肌，經股神經控制伸膝。髕腱反射和前側感覺可協助定位。',url:'https://www.ncbi.nlm.nih.gov/mesh?term=Femoral+Neuropathy'}
]
export const chapters:Record<string,string>={upper_limb:'Upper Limb',lower_limb:'Lower Limb',thorax:'Thorax',head_neck:'Head and Neck',back_spine:'Back',abdomen:'Abdomen',pelvis_perineum:'Pelvis and Perineum'}
export function verified(r:Region,s:Entry,flags:Record<string,boolean>){
 const mark=flags[s.structure_id]
 return mark===true||(mark!==false&&(r.region_id==='upper_limb'||['verified','verified_by_user'].includes(s.anatomical_verification_status)))
}
export function shuffle<T>(items:T[]){
 const out=items.slice()
 for(let i=out.length-1;i>0;i--){
  const j=Math.floor(Math.random()*(i+1))
  ;[out[i],out[j]]=[out[j],out[i]]
 }
 return out
}
export function label(s:Entry){return s.name_zh+' · '+s.name_en}
export function plan(regions:Region[],flags:Record<string,boolean>,mode:Mode,limit:number){
 const deck:Station[]=[]
 const seen=new Set<string>()
 const pools=shuffle(regions).map(r=>({r,items:shuffle(r.structures.filter(s=>mode!=='verified'||verified(r,s,flags)))}))
 const queues=pools.map(p=>p.items.slice())
 const max=Math.max(0,...queues.map(q=>q.length))
 for(let i=0;i<max&&deck.length<limit;i++){
  for(const [index,{r,items}] of pools.entries()){
   const queue=queues[index]
   while(queue.length&&seen.has(queue[0].structure_id))queue.shift()
   const target=queue.shift()
   if(!target||deck.length>=limit)continue
   const lesion=mode==='nerve'?cases.find(c=>c.group===target.group_id):undefined
   if(mode==='nerve'&&!lesion)continue
   const key=lesion?.nerve||target.structure_id
   if(seen.has(key))continue
   const answer=lesion?.nerve||label(target)
   const others=lesion?cases.map(c=>c.nerve):items.filter(s=>s.group_id!==target.group_id).map(label)
   const wrong=shuffle([...new Set(others.filter(n=>n!==answer))]).slice(0,3)
   if(!wrong.length)continue
   seen.add(key)
   deck.push({region:r.region_id,area:r.name_zh,target,lesion,answer,options:shuffle([...wrong,answer])})
  }
 }
 return deck
}
export function matchVideo(v:Video,q:Station){
 try{
  const u=new URL(v.officialUrl)
  if(u.protocol!=='https:'||u.hostname!=='clinicalcontext.lww.com'||u.username||u.password||u.port||!v.contentVerified)return false
 }catch{return false}
 const ids=[q.target.structure_id,q.target.group_id]
 const terms=[q.target.name_zh.replace(/^[左右]側/,''),q.target.name_en.replace(/^(left|right) /i,''),q.lesion?.nerve.split(' ')[0]].filter(Boolean)
 return v.related3DModelIds.some(id=>ids.includes(id))||v.relatedStructures.some(n=>terms.some(t=>t&&t.toLowerCase()===n.trim().toLowerCase()))||
   v.timestamps.some(t=>t.verifiedByUser&&t.linkedStructureIds.some(id=>ids.includes(id)))
}
