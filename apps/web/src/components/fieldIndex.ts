import Dexie from 'dexie'
import {db} from '../db/medatlasDb'
import {owner,pages,pipeline} from '../engines/occlusion'
import {digest} from '../engines/pageEvidence'
import {version} from '../engines/tissueMatch'
import {practiceImage} from '../engines/ospeCourses'
import {sha} from '../engines/atlasScan'
import {visiblePointers,unitKey,unitRenderSafe} from '../engines/unitExam'
import {texture,unionArea} from '../engines/fieldRepair'
import {safeFrame} from '../engines/safeFrames'
import {decoded} from '../engines/examPixels'
import {covers} from '../engines/labReview'
import {labels} from '../engines/practiceAudit'
import {isHeld,type PracticeMask as Rect} from '../engines/practiceMasks'
import type {Spec,XY} from '../engines/atlasTargets'
import {preparePractice,unitRaster,type Scope} from './qwenPractice'

const cache=new Dexie('MedAtlasFieldCache')
cache.version(1).stores({entries:'key',views:'key,parent',history:'key,owner'})
type Audit=ReturnType<typeof texture>&{key:string;hash:string;width:number;height:number;tips:XY[];before:string;after:string;oldCount:number;oldArea:number;oldHits:number;hits:number;masks:Rect[];area:number;ready:boolean;grade:boolean;rescued:boolean;oldReady:boolean;targets:number;failed?:boolean;time:number}
export type Indexed={s:Spec;a:Audit;cached:boolean}
cache.version(2).stores({ledger:'id,owner,kind'})
export const ledger=cache.table<import('../engines/studio').Log,string>('ledger')
const entries=cache.table<Audit,string>('entries')
type Change={id:string;before:string;after:string;sha:string;date:string}
const history=cache.table<{key:string;owner:string;changes:Change[]},string>('history')
export const views=cache.table<{key:string;parent:string;rect:Rect;when:string;source:string;blob:Blob},string>('views')
export async function changeUnits(scope:string,changes:Change[],undoKey?:string){
 if(!changes.length||scope!==owner())throw Error('請檢查帳號和勾選項目')
 const date=new Date().toISOString(),key=scope+'|'+date
 // Journal before writing. A stale record can never undo a newer edit.
 if(!undoKey)await history.add({key,owner:scope,changes:changes.map(x=>({...x,date}))})
 try{
  await db.transaction('rw',db.labSpecimens,async()=>{
   for(const c of changes){
    const s=await db.labSpecimens.get(c.id)
    if(!s||s.sha256!==c.sha||s.updatedAt!==c.date||s.unitName!==c.before||owner()!==scope)throw Error('資料已更新，請重讀後核對')
    await db.labSpecimens.update(s.id,{unitName:c.after,updatedAt:date})
   }
  })
 }catch(e){if(!undoKey)await history.delete(key);throw e}
 if(undoKey)await history.delete(undoKey)
}
export async function undoUnits(scope:string){
 const h=(await history.where('owner').equals(scope).sortBy('key')).pop()
 if(!h)throw Error('沒有可撤銷的分類')
 return changeUnits(scope,h.changes.map(c=>({...c,before:c.after,after:c.before})),h.key)
}
export async function fieldKeys(specs:Spec[],scope:Scope,user=owner()){
 const [sheets,materials]=await Promise.all([pages.where('owner').equals(user).toArray(),db.materials.bulkGet([...new Set(specs.map(s=>s.sourceMaterialId).filter((x):x is string=>!!x))])])
 const revisions=new Map(materials.map(m=>[m?.id,m?.currentVersionId]))
 const byHash=new Map(sheets.map(m=>[m.image,m]))
 return Promise.all(specs.map(s=>digest([user,'field-3',pipeline,version,s.sha256,s.imageBlob?.size,s,
   byHash.get(s.sha256),revisions.get(s.sourceMaterialId),
   scope.points.filter(p=>p.specimenId===s.id),scope.questions.filter(p=>p.specimenId===s.id)])))
}
async function compute(s:Spec,key:string,scope:Scope):Promise<Audit>{
 const t=performance.now()
 const a:Audit={key,hash:'',width:0,height:0,tips:[],before:'無可用原圖',after:'無可用原圖',oldCount:0,oldArea:0,oldHits:0,hits:0,masks:[],area:0,ready:false,grade:false,oldReady:false,rescued:false,targets:0,time:0,feature:[],crops:[],kind:'待檢查'}
 try{
  if(!s.imageBlob?.size)return a
  a.hash=await sha(s.imageBlob)
  await decoded(s.imageBlob,async im=>{
   a.width=im.naturalWidth;a.height=im.naturalHeight
   Object.assign(a,texture(im))
   if(!practiceImage(s)){a.before=a.after='非考圖';return}
   if(s.sha256?.length===64&&s.sha256.toLowerCase()!==a.hash){a.before=a.after='圖版不符';a.failed=true;return}
   let reduced=false
   const result=await preparePractice({s},im,scope,r=>{
    a.tips=r.arrows.map(({u,v})=>({u,v}))
    a.oldCount=r.masks.length;a.oldArea=r.coverage
    a.before=labels[r.issue];a.oldHits=a.tips.filter(t=>r.masks.some(m=>covers(m,t,0))).length
    a.oldReady=!isHeld(r.issue)||!!visiblePointers(r,r.masks)
    // Persistent rejection of an over-dense frame. Never grade a reduced-size retry.
    a.failed=!!r.failure
    reduced=!!r.retry
   })
   a.masks=result.masks;a.area=unionArea(a.masks)
   a.hits=a.tips.filter(t=>a.masks.some(m=>covers(m,t,0))).length
   a.ready=!reduced&&!result.blocked&&!!result.blob
   a.rescued=a.ready&&result.repaired
   a.grade=a.ready&&!!unitKey(s)&&unitRenderSafe(s,a.masks)
   a.after=a.ready?a.rescued?'保留遮字，避開衝突':'可自測':labels[result.issue]
   a.targets=result.targets.length
  })
 }catch{a.failed=true;a.oldReady=false;a.after='讀圖失敗或遮罩待核對'}
 a.time=Math.round(performance.now()-t)
 return a
}
export async function indexFields(specs:Spec[],scope:Scope,signal:AbortSignal,progress:(list:Indexed[])=>void,force=''){
 const user=owner(),keys=await fieldKeys(specs,scope,user)
 const prior=await entries.bulkGet(keys).catch(()=>[])
 const out:Indexed[]=[]
 const check=()=>{signal.throwIfAborted();if(user!==owner())throw Error('帳號已變更')}
 const pending:number[]=[]
 for(const [i,s] of specs.entries()){
  const a=prior[i]
  if(!a||a.failed||force==='*'||force===s.id)pending.push(i)
  else out.push({s,a,cached:true})
 }
 check();progress(out.slice())
 let last=performance.now()
 for(const i of pending){
  await new Promise(r=>setTimeout(r,0));check()
  const s=specs[i],a=await compute(s,keys[i],scope)
  check()
  if(!a.failed)await entries.put(a).catch(()=>{a.failed=true})
  out.push({s,a,cached:false})
  if(performance.now()-last>=200||out.length===specs.length){progress(out.slice());last=performance.now()}
 }
 return out
}
export async function indexedRaster(s:Spec,scope:Scope){
 const user=owner(),[key]=await fieldKeys([s],scope,user)
 const a=await entries.get(key).catch(()=>undefined)
 if(!a)return unitRaster(s,scope)
 if(user!==owner()||!a.grade||!unitKey(s)||!unitRenderSafe(s,a.masks)||!s.imageBlob||a.hash!==s.sha256.toLowerCase()||await sha(s.imageBlob)!==a.hash)throw Error('圖版或遮字已變更')
 return safeFrame(s,a.masks,key)
}
