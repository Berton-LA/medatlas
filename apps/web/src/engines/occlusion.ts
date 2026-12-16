import Dexie,{type Table} from 'dexie'
import type {Rect,XY} from './atlasTargets'
import {getExpectedMaterialAccountKey} from './driveAction'
import {topic,topics,digest} from './pageEvidence'
import {similarHash} from './tissueMatch'
import {db} from '../db/medatlasDb'
import {event} from './coach'
import {scheduleKnowledgePointReview} from './srsEngine'

export type Shape=Rect&{shape?:'矩形'|'橢圓'|'多邊形'|'自由圈選';path?:XY[]}
export type Mark=Shape&{texture?:boolean;id:string;group?:string;name:string;reason:string;verified?:boolean;skip?:boolean
 target?:Shape;tip?:XY;tail?:XY;labelOnly?:boolean;clue?:string;order?:number;ignore?:boolean;concept?:string}
export type Sheet={detected?:number;reviewActions?:number;sourceReview?:boolean;id:string;owner:string;course:string;refs:string[];title:string;page:number;sha:string;version:string;image:string;dh:string
 blob:Blob;marks:Mark[];checks?:Rect[];revision:number;sealed?:boolean;review?:string;warnings:string;material?:string;spec?:string;kind:string;elapsed?:number;native?:boolean}
export type RecordRow={id:string;owner:string;title:string;page:number;course:string;sha:string;status:string;reason:string}
export const owner=()=>getExpectedMaterialAccountKey()||'local'
export const uid=()=>crypto.randomUUID() as string
export const pipeline='occlusion-1'
const store=new Dexie('medatlas-private-occlusion')
store.version(1).stores({pages:'id,owner',history:'id,owner',jobs:'id,owner',blind:'id,owner'})
export const pages=store.table('pages') as Table<Sheet,string>,historyTable=store.table('history') as Table<Sheet,string>,jobs=store.table('jobs') as Table<RecordRow,string>
export const blindTable=store.table('blind')
export async function save(s:Sheet){
 return store.transaction('rw',pages,historyTable,async()=>{
  if(owner()!==s.owner)throw Error('帳號已變更')
  const prev=await pages.get(s.id)
  if((prev?.revision||0)!==s.revision)throw Error('另一頁已更新。請重新載入並比對歷史版本。')
  if(prev?.sealed&&!s.sealed)await historyTable.put({...prev,id:prev.id+'/'+prev.revision})
  const next={...s,revision:s.revision+1}
  await pages.put(next)
  return next
 })
}
export const clip=(v:number)=>Math.max(0,Math.min(v,1))
export function bounds(points:XY[]):Rect{
 const x=points.map(a=>a.u),y=points.map(a=>a.v),u=Math.min(...x),v=Math.min(...y)
 return {u,v,w:Math.max(...x)-u,h:Math.max(...y)-v}
}
export function contains(b:Shape,p:XY){
 const x=(p.u-b.u)/b.w,y=(p.v-b.v)/b.h
 if(x< -1e-8||y< -1e-8||x>1.00000001||y>1.00000001)return false
 if(b.shape==='橢圓')return (x-.5)**2+(y-.5)**2<=.250000001
 if(!b.path)return true
 let yes=false
 for(let i=0,j=b.path.length-1;i<b.path.length;j=i++){
  const a=b.path[i],c=b.path[j]
  if(Math.abs((p.u-a.u)*(c.v-a.v)-(p.v-a.v)*(c.u-a.u))<1e-10&&(p.u-a.u)*(p.u-c.u)+(p.v-a.v)*(p.v-c.v)<=0)return true
  if((a.v>p.v)!==(c.v>p.v)&&p.u<(c.u-a.u)*(p.v-a.v)/(c.v-a.v)+a.u)yes=!yes
 }
 return yes
}
export function adjust(m:Shape,f:Rect){
 return {...m,...f,path:m.path?.map(p=>({u:f.u+(p.u-m.u)*f.w/m.w,v:f.v+(p.v-m.v)*f.h/m.h}))}
}
export const valid=(m:Shape)=>m.w>0&&m.h>0&&m.u>=0&&m.v>=0&&m.u+m.w<=1.000001&&m.v+m.h<=1.000001&&
 (!m.path||m.path.length>=3&&m.path.every(p=>p.u>=0&&p.v>=0&&p.u<=1&&p.v<=1))
export const terms=(s:string)=>s.split(/[|；]/).map(x=>x.trim()).filter(Boolean)
export const canonical=(s:string)=>s.trim()==='II'?'II':/^tap1\s*\/\s*2$/i.test(s.trim())?'TAP1/2':topic(s)
export const same=(a:Mark,b:Mark)=>terms(a.name).some(x=>terms(b.name).some(y=>canonical(x)===canonical(y)))
export const center=(b:Rect)=>({u:b.u+b.w/2,v:b.v+b.h/2})
export function audit(marks:Mark[],probes:Rect[]=[]){
 const masks=marks.filter(m=>!m.labelOnly&&!m.ignore)
 const fail:string[]=[]
 if(marks.some(m=>!valid(m)||m.target&&!valid(m.target)))fail.push('座標無效')
 if(masks.reduce((n,m)=>n+m.w*m.h,0)>=.48||masks.length>100)fail.push('遮蔽過多')
 if(marks.some(m=>m.tip&&masks.some(b=>contains(b,m.tip!))))fail.push('遮到箭尖')
 if(marks.some(m=>m.target&&m.tip&&!contains(m.target,m.tip)))fail.push('箭尖不在目標內')
 if(probes.some(b=>![.15,.5,.85].every(x=>[.25,.75].every(y=>marks.some(m=>!m.labelOnly&&contains(m,{u:b.u+x*b.w,v:b.v+y*b.h}))))))fail.push('疑似殘字，請補遮或明確排除非答案')
 return fail
}
export const ready=(m:Mark)=>!!m.verified&&!m.skip&&!m.ignore&&!!terms(m.name).length
export const modes=['全遮單答','單遮單答','全遮多答','反向定位','同圖換構造','相似圖鑑別']
export type Card={s:Sheet;items:Mark[];peer?:Sheet;other?:Mark}
export function plan(data:Sheet[],mode:number){
 const cards:Card[]=[]
 let pending=0,missing=0
 for(const s of data){
  if(!s.sealed||audit(s.marks,s.checks).length){pending++;continue}
  const rows=s.marks.filter(ready),seen:Mark[]=[]
  if(mode===2){
   for(let i=0;i<rows.length;i+=5)cards.push({s,items:rows.slice(i,i+5)})
   continue
  }
  for(const m of rows){
   if(seen.some(x=>same(x,m)))continue
   seen.push(m)
   if(mode===3&&!m.target||mode===4&&!rows.some(x=>!same(x,m))){missing++;continue}
   if(mode===5){
    const peer=data.find(a=>a.sealed&&a.course===s.course&&a.sha!==s.sha&&a.image!==s.image&&a.dh&&s.dh&&!similarHash(a.dh,s.dh)&&!audit(a.marks,a.checks).length&&a.marks.some(x=>ready(x)&&x.clue&&!same(x,m)))
    if(!peer||!m.clue){missing++;continue}
    cards.push({s,items:[m],peer,other:peer.marks.find(x=>ready(x)&&x.clue&&!same(x,m))})
   }else cards.push({s,items:[m]})
  }
 }
 return {cards,pending,missing}
}
export const visibleMasks=(s:Sheet,m:Mark,mode:number)=>s.marks.filter(b=>!b.ignore&&!b.labelOnly&&(mode!==1||!ready(b)||same(m,b)||!!m.group&&m.group===b.group))
export function grade(s:Sheet,m:Mark,value:string,point?:XY){
 if(point)return s.marks.some(x=>ready(x)&&same(x,m)&&x.target&&contains(x.target,point))
 return !!value.trim()&&terms(m.name).some(a=>canonical(value)===canonical(a))
}
export const fact=(s:Sheet,m:Mark)=>{
 // One fact per approved synonym set. Location history stays independent.
 const anchor=s.marks.find(a=>ready(a)&&same(a,m))||m
 return anchor.concept||'oc-'+s.id+'-'+anchor.id
}
export type Outcome={fact:string;place:string;mode:number;ok:boolean;run:string;at:string;card:string;revision:number}
export async function submit(device:string,run:string,mode:number,rows:{s:Sheet;m:Mark;ok:boolean}[]){
 const at=new Date().toISOString()
 const result=await Promise.all(rows.map(async({s,m,ok})=>{
  if(!ready(m)||!s.sealed||owner()!==s.owner||(await pages.get(s.id))?.revision!==s.revision)throw Error('圖版已更新，回原頁重新核准')
  const place=await digest([s.image,m.id,m.target,m.tip]),card=await digest([s.id,m.id,mode])
  return {fact:fact(s,m),place,mode,run,at,card,ok,revision:s.revision}
 }))
 await db.transaction('rw',db.syncEvents,db.srsStates,async()=>{
  const review=new Map<string,boolean>()
  for(const o of result){
   const id='oc-'+run+'-'+o.place+'-'+o.mode
   if(await db.syncEvents.get(id))continue
   await db.syncEvents.add(event(device,{occlusion:o},id))
   review.set(o.fact,(review.get(o.fact)??true)&&o.ok)
  }
  for(const [id,ok] of review){
   const eid='oc-fsrs-'+run+'-'+id
   if(await db.syncEvents.get(eid))continue
   const prev=await db.srsStates.get(id)
   // Switching a format after seeing the solution is another exposure,
   // not independent evidence of mastery. Preserve every location event.
   if(prev?.lastReviewedAt&&(prev.lastReviewedAt>=at||ok&&Date.parse(prev.dueAt)>Date.parse(at)||
    prev.lastRecallPassed===false&&Date.parse(at)-Date.parse(prev.lastReviewedAt)<600000))continue
   const next=scheduleKnowledgePointReview(prev,{knowledgePointId:id,recallPassed:ok,variantQuestionCorrect:ok,usedHint:false,creditType:ok?'earned':'incorrect',exposureType:prev?'seen_similar':'unseen',nowIso:at}).nextState
   await db.srsStates.put(next)
   await db.syncEvents.add({...event(device,{},eid),entityType:'srs_state',entityId:id,payload:next})
  }
 })
}
export function reason(term:string,course:string,hints:string[],exam:string[]){
 if(!term.trim()||term.length>65||/^(?:fig\.?|page|slide|第?\d+頁?|圖|and|the|of|[A-E])$/i.test(term))return ''
 if(hints.some(t=>t&&canonical(t)===canonical(term)))return '教師核對提示'
 if(exam.some(t=>t&&canonical(t)===canonical(term)))return '已核試題關聯'
 if(topics.some(a=>a.some(v=>v.toLowerCase()===term.toLowerCase())))return '醫學術語表'
 const rules:[RegExp,RegExp,string][]=[
 [/生化|bioc/i,/ase$|enzyme|酶|激酶|底物|調控|ATP|glucose|NAD/i,'酵素、底物或調控'],
 [/免|BINF|INF|micro/i,/CD\d|HLA|Ig[A-Z]|IL-\d|cell|receptor|細胞|受體|免疫|抗體|cytokine|virus/i,'免疫機轉或鑑別'],
 [/藥|pharm/i,/in$|ol$|mab$|抑制|作用|毒性|受體|藥|劑/i,'藥物或標的'],
 [/生理|pul|physio/i,/f[eiv]|pressure|壓|曲線|量|率|[=Δ↑↓]/i,'公式或變數'],
 [/解剖|組織|病理|hist|anat|path/i,/骨|肌|管|膜|皮|細胞|體|神經|ium|artery|cell|vein|nerve|tissue|muscle|cartilage|trabecula/i,'結構或形態']]
 return rules.find(([r,re])=>r.test(course)&&re.test(term))?.[2]||''
}
