import {reverseDeck,checked,stations,choose,key,names,level,imgKey,history,closeImage,type Item,type Attempt,type Format,type Spec,type Station,type Target,type Question} from './atlasTargets'
import {seal} from './examPixels'
import {assignedUnit,canonicalUnit} from './ospeScope'
import {maskVersion} from './labReview'
import {db} from '../db/medatlasDb'
import {event,events} from './coach'
import {owner} from './occlusion'
import {updateLabVisualSrs} from './labAtlasEngine'
import type {SyncEvent} from '../types/models'

export const modes={single:'看箭頭辨構造',injury:'神經損傷推論',due:'到期複習',reverse:'看名稱找位置',swap:'同圖換構造',transfer:'同構造換玻片',many:'同圖多考點 A–E',new:'陌生切片',contrast:'易混淆鑑別',pair:'正常與病理雙視野',weak:'弱點強化',all:'六科混合',cell:'細胞',tissue:'組織',organ:'器官',wrong:'錯題重測'}
export type Mode=keyof typeof modes
export type Course=Spec['courseId']
export const unitOf=({p,s}:Item)=>canonicalUnit(assignedUnit(p.topic,s.unitName,p.unitName))
export function anatomy(a:Item){
 const {s,p}=a
 return [s.courseId,unitOf(a),s.organ,s.tissueType,...(p.atlas?.parents||[]),...names(p),
  ...(p.atlas?.children||[]),p.atlas?.typical,p.identificationClues,p.atlas?.condition,p.atlas?.state,p.atlas?.lesion,p.differentialPoints,...(p.atlas?.confused||[])].filter(Boolean).join(' · ')
}
export function stratify(a:Attempt){
 if(a.questionId?.startsWith('unit_')||a.structureKey.includes('::unit::'))return '單元分類'
 if(a.questionId?.startsWith('pin-choice:'))return '反向選點'
 if(a.assessmentKind==='reverse_locate'||a.drillMode==='reverse_locate')return '反向定位'
 if(a.isUnseenImage)return '陌生圖轉移'
 return a.questionId?.startsWith('cell:')?'細胞辨認':'構造辨認'
}
export async function checkedPool(specs:Spec[],points:Target[],questions:Question[],signal:AbortSignal){
 const items:Item[]=[],held:Item[]=[]
 for(const s of specs){
  signal.throwIfAborted()
  const inImage=points.filter(p=>p.specimenId===s.id)
  if(!inImage.length&&!questions.some(q=>q.specimenId===s.id))continue
  const list=checked(s,inImage,questions)
  for(const a of list){
   try{await seal(s,a.p.points);items.push(a)}catch{held.push(a)}
  }
 }
 return {items,held}
}
function pairing(pool:Item[]){
 const out:Station[]=[]
 for(const n of pool.filter(a=>a.s.courseId==='histology')){
  const p=pool.find(b=>b.s.courseId==='pathology'&&!closeImage(n.s,b.s)&&
   ((n.p.atlas?.state==='正常'&&b.p.atlas?.state==='病理'&&n.s.organ&&n.s.organ===b.s.organ)||
    (n.p.atlas?.state==='正常'&&b.p.atlas?.state==='病理'&&n.s.knowledgePointIds?.some(k=>b.s.knowledgePointIds?.includes(k)))))
  if(p)out.push({kind:'compare',items:Math.random()<.5?[n,p]:[p,n]})
 }
 return out
}
export const novel=(a:Item,attempts:Attempt[])=>!attempts.some(r=>r.specimenId===a.s.id||r.originImageGroupId===imgKey(a.s))
export function smartPool(pool:Item[],course:Course,unit:string,mode:Mode,attempts:Attempt[],difficulty='',freshOnly=false,due=new Set<string>()){
 const scoped=pool.filter(a=>(mode==='all'||mode==='pair'&&(a.s.courseId==='histology'||a.s.courseId==='pathology')||mode!=='pair'&&a.s.courseId===course)&&
  (!unit||unitOf(a)===canonicalUnit(unit))&&(!difficulty||a.p.atlas?.difficulty===difficulty)&&(!freshOnly||novel(a,attempts)))
 const logs=attempts.filter(a=>stratify(a)!=='單元分類')
 const active=scoped.filter(a=>mode==='new'?novel(a,attempts):mode==='weak'||mode==='wrong'?
  history(a.p,logs).some(h=>h.outcome!=='correct'||mode==='weak'&&h.confidence===1):true)
 if(mode==='injury')return stations(active.filter(a=>a.s.courseId==='neuro_anatomy'&&a.rank<=2&&a.p.verificationStatus==='verified'&&
  !!a.p.sourcePageNum&&/病灶|損傷|受損|缺損|損害|麻痺|lesion|injury|deficit|paralys/i.test(a.p.functionAndExtension||'')),'function')
 if(mode==='due'){
  const has=(a:Item,c:string)=>due.has('ospe:'+c+':'+a.s.courseId+'::'+key(a.p))
  return [...reverseDeck(scoped).filter(st=>active.includes(st.items[0])&&has(st.items[0],st.choices?'反向選點':'反向定位')),...stations(active.filter(a=>has(a,'構造辨認')||has(a,'細胞辨認')),'single'),
   ...stations(active.filter(a=>has(a,'陌生圖轉移')&&novel(a,attempts)),'single')]
 }
 if(mode==='pair')return pairing(active)
 if(mode==='reverse')return reverseDeck(active)
 const regular=(['all','new','weak','wrong'].includes(mode)?'single':mode) as Format
 const set=stations(active,regular)
 if(regular==='single')return set.filter(st=>st.items[0].p.points.length)
 return set
}
export function selectDeck(input:Station[],mode:Mode,count:number,attempts:Attempt[],ratio=0){
 const n=Math.min(input.length,Math.min(100,Math.max(1,Math.floor(count)||1)))
 const priority=mode==='weak'||mode==='wrong'?'weak':'random'
 const order=choose(input,Math.min(input.length,Math.max(n*4,48)),priority,attempts.filter(a=>stratify(a)!=='單元分類'),[])
 if(mode==='all'){
  const groups=[...new Set(input.map(s=>s.items[0].s.courseId))]
  return groups.flatMap(id=>(order.find(s=>s.items[0].s.courseId===id)||input.find(s=>s.items[0].s.courseId===id)!)).concat(order.filter((s,i)=>order.findIndex(t=>t.items[0].s.courseId===s.items[0].s.courseId)!==i)).slice(0,n)
 }
 if(mode==='transfer'||mode==='swap'){
  const pair=(a:Station,b:Station)=>mode==='transfer'?key(a.items[0].p)===key(b.items[0].p)&&!closeImage(a.items[0].s,b.items[0].s):a.items[0].s.id===b.items[0].s.id
  const out:Station[]=[]
  for(const a of order){
   if(out.includes(a)||out.length+2>n)continue
   const b=order.find(b=>a!==b&&!out.includes(b)&&pair(a,b))
   if(b)out.push(a,b)
  }
  return out
 }
 const fresh=order.filter(s=>s.items.every(a=>novel(a,attempts))).slice(0,Math.round(n*ratio/100))
 return [...fresh,...order.filter(s=>!fresh.includes(s))].slice(0,n)
}
export type Answer={confidence?:1|2|3;text:string;loc:{u:number;v:number}[];note?:string;form?:string}
export type Saved={id:string;step:number;elapsed:number;seconds:number;rows:Answer[][];rev:number;done?:boolean;list:{kind:Format;ids:string[];choices?:string[]}[]}
export function identity(a:Item){return JSON.stringify([a.s.id,a.s.sha256,a.p.id,a.p.updatedAt,a.s.updatedAt,maskVersion(a.s),a.p.imageVersionHash,a.p.points,a.p.acceptedRegions,a.p.aliases,names(a.p)])}
export const plan=(deck:Station[])=>deck.map(s=>({kind:s.kind,ids:s.items.map(identity),choices:s.choices?.map(identity)}))
export function resume(run:Saved,pool:Item[]){
 const map=new Map(pool.map(a=>[identity(a),a]))
 if(!run.list.every(row=>[...row.ids,...(row.choices||[])].every(k=>map.has(k))))return []
 return run.list.map(row=>({kind:row.kind,items:row.ids.map(k=>map.get(k)!),choices:row.choices?.map(k=>map.get(k)!)}))
}
export function openRuns(rows:SyncEvent[]){
 const result=new Map<string,Saved>()
 for(const e of rows.slice().sort((a,b)=>a.eventId.localeCompare(b.eventId))){
  const x=(e.payload as {ospe?:Saved})?.ospe
  if(!x||e.entityType!=='coach')continue
  const prev=result.get(x.id)
  if(!prev||x.done||!prev.done&&(x.step>prev.step||x.step===prev.step&&x.rev>=prev.rev))result.set(x.id,x)
 }
 return [...result.values()].filter(x=>!x.done).sort((a,b)=>b.rev-a.rev)
}
export async function pendingRounds(){return openRuns(await events())}
export async function checkpoint(device:string,r:Saved){
 const id='ospe-done-'+r.id
 await db.transaction('rw',db.syncEvents,async()=>{
  if(await db.syncEvents.get(id))return
  await db.syncEvents.add(event(device,{ospe:r},r.done?id:undefined))
 })
}
export async function recordSkill(account:string,attempt:Attempt,s:Spec){
 if(owner()!==account)throw Error('帳號已變更')
 await db.transaction('rw',[db.labPracticeAttempts,db.labVisualSrs],async()=>{
  if(await db.labPracticeAttempts.get(attempt.id))return
  await db.labPracticeAttempts.add(attempt)
  if(attempt.needsManualReview||stratify(attempt)==='單元分類')return
  const id='ospe:'+stratify(attempt)+':'+attempt.structureKey
  for(const storage of (stratify(attempt)==='反向選點'?[id]:[id,s.id])){
   const prev=await db.labVisualSrs.get(storage)
   const next=updateLabVisualSrs(prev,s,attempt)
   if(attempt.confidence===1&&attempt.outcome==='correct')next.dueAt=new Date(Date.parse(attempt.createdAt)+86400000).toISOString()
   await db.labVisualSrs.put({...next,id:storage,structureLabel:attempt.expectedAnswer})
  }
  if(account!==owner())throw Error('帳號已變更')
 })
}
export const skillId=(a:Item)=>level(a.p)==='cell'||level(a.p)==='subcell'?'cell:'+a.p.id:a.p.linkedQuestionId
