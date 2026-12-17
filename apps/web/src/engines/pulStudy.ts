import {db} from '../db/medatlasDb'
import {event,events,replay,type Change} from './coach'
import {taipeiDay} from './studyPlan'
import {scheduleKnowledgePointReview} from './srsEngine'

export const modules=['氣流與組織','呼吸力學','肺功能','通氣與灌流','氣體交換','血氣推理']
export const keywords=['氣管','潮氣量','FEV1','V/Q','低血氧','酸鹼']
export const stems=['空氣從氣管往遠端移動，會先經過哪一站？','同樣的分鐘通氣改為快而淺，肺泡通氣會如何變？','FVC 低而比值未低，現在能確認限制型嗎？','只中斷灌流，這個區域會接近哪個極限？','其他條件固定，PaCO₂ 增高時 PAO₂ 如何變？','pH 在參考區間內能排除混合異常嗎？']
export const choices=[['肺泡','主支氣管','呼吸性細支氣管'],['上升','不變','下降'],['可以','需查 TLC'],['分流','死腔','兩者皆非'],['下降','不變','上升'],['可以','不能']]
export const correct=[1,2,1,1,0,1]
export const mechanism=[
 '氣管在隆嵴分為左右主支氣管，再經肺葉及肺段支氣管進入細支氣管。肺泡開始出現在呼吸性細支氣管壁。',
 '每次先填充死腔。總通氣相同時，頻率增加會增加每分鐘死腔通氣，因此肺泡通氣下降。',
 'FVC 降低也可能來自氣體滯留或呼氣未完成。確認限制需測得 TLC 低於其正常下限。',
 '空氣進入卻沒有血流帶走氧。Q 趨近零時，正通氣區的 V/Q 趨近無限大。',
 '在指定的簡化公式中，PaCO₂/R 是從濕化後吸入氧分壓扣掉的項目。其值越大，肺泡氧分壓越低。',
 '酸化與鹼化過程可能相互抵銷。先檢查資料一致性，再用原發假設估算代償範圍。'
]
export const why=['觀念','公式','單位','代償','圖形','定位']
export const defaults=[[0,0],[500,150,12,100,3],[3.2,4,.72,3.1,6,4.8,1.3,22,2.5,18,2.4],[4,5,4,5],[21,760,47,40,.8,90,0],[7.29,26,12,90,21,140,105,760,47,.8]]
export type Session={id:string;unit:number;revision:1;values:(number|null)[];predict:number;open:boolean;lecture:string;key:string;mode:number}
export type Result=Session&{ok:boolean;at:string;given:string;answer:string;explain:string;reason:string}
export type Log={draft?:Session;result?:Result;reason?:{id:string;name:string}}
export function fresh(unit:number):Session{
 return {id:crypto.randomUUID(),unit,values:defaults[unit].slice(),predict:-1,open:false,revision:1,lecture:'',key:keywords[unit],mode:0}
}
export const fact=(i:number)=>'bpul-example-v1-'+i
export function history(rows:Awaited<ReturnType<typeof events>>){
 const results=new Map<string,Result>(),drafts=new Map<string,Session>()
 let recent:Session|undefined
 for(const e of rows.slice().sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.eventId.localeCompare(b.eventId))){
  const l=(e.payload as Change)?.pul
  if(l?.draft?.revision===1&&!results.has(l.draft.id)){recent=l.draft;drafts.set(recent.id,recent)}
  if(l?.result?.revision===1&&!results.has(l.result.id)){results.set(l.result.id,l.result);drafts.delete(l.result.id);recent=l.result}
  if(l?.reason){const prev=results.get(l.reason.id);if(prev)results.set(prev.id,{...prev,reason:l.reason.name})}
 }
 const done=[...results.values()].reverse()
 const errors=[...new Set(done.map(x=>x.unit))].filter(i=>!done.find(x=>x.unit===i)?.ok)
 return {recent,done,errors,drafts:[...drafts.values()]}
}
export function persist(device:string,pul:Log){
 return db.transaction('rw',db.syncEvents,db.srsStates,async()=>{
  const list=await events()
  if(replay(list).runs.some(r=>!r.finished))throw Error('請先結束測驗')
  const a=pul.result
  const id=a?.id||pul.draft?.id
  if(id&&await db.syncEvents.get('pul-try-'+id))return false
  await db.syncEvents.add(event(device,{pul},a?'pul-try-'+a.id:undefined))
  if(!a)return true
  const key=fact(a.unit),gate=key+'-'+taipeiDay()
  const prev=await db.srsStates.get(key)
  if(await db.syncEvents.get(gate)||prev&&Date.parse(prev.dueAt)>Date.parse(a.at))return true
  const next=scheduleKnowledgePointReview(prev,{knowledgePointId:key,recallPassed:a.ok,variantQuestionCorrect:a.ok&&a.predict===correct[a.unit],
   usedHint:false,creditType:a.ok?'earned':'incorrect',exposureType:prev?'seen_similar':'unseen',nowIso:a.at}).nextState
  await db.srsStates.put(next)
  await db.syncEvents.add({...event(device,{},gate),entityType:'srs_state',entityId:key,payload:next})
  return true
 })
}
