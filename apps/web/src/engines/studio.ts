import {db} from '../db/medatlasDb'
import {owner} from './occlusion'
import {type Target as Point,type Spec,type XY,type Rect,intersects,names,closeImage,validCandidate,usable} from './atlasTargets'
import {isPointInsidePolygon} from './spotterExtensionEngine'
import {validPin,validBox,validRegion} from './ospeScope'
import {allowedImage,maskBlocks,maskVersion,norm,covers} from './labReview'
import {hasPlate,safeFrame} from './safeFrames'
import {reviewedMasks,seal} from './examPixels'
import {numberPoints,pinIssues,safeError} from './pinAudit'
import {sha} from './atlasScan'
import {isStructure} from './slideMarks'
import {ledger} from '../components/fieldIndex'

// A projection is a private, version-bound mask proposal. It is never a sign-off.
export type Zone={box?:Rect;path?:XY[]}
export type Plan={plate?:string;spec:string;hash:string;stamp:string;id:string;updated:string;tip:XY;title:string;source:string;page:number;
 masks:Rect[];zones:Zone[];reason:string;note:string;crop?:Rect}
export type Layout={schema:'ospe-local-views/1';plans:Plan[]}
export type Card={s:Spec;p:Point;no:string;group:string;formal:boolean;issue:string;block:string;view?:Plan;zones:Zone[];evidence:string}
export type Log={id:string;date:number;owner:string;kind:'練習'|'驗收'|'回報'|'拒絕'|'復原'|'清單'|'分級'|'核對'|'復習';data:string}
export const record=(kind:Log['kind'],v:unknown,account=owner(),id=crypto.randomUUID() as string)=>{
 if(owner()!==account)throw Error('帳號已切換')
 return ledger.put({id,date:Date.now(),owner:account,kind,data:JSON.stringify(v)})
}
export async function journal(account:string){
 const a=await ledger.where('owner').equals(account).sortBy('date')
 if(account!==owner())throw Error('帳號已切換')
 return a as Log[]
}
export function parseLayout(json:string){
 const a:Layout=JSON.parse(json)
 const bad=()=>Error('請選取本人匯出的定位草稿，檢查圖版、遮罩與範圍')
 if(json.length>5000000||a?.schema!=='ospe-local-views/1'||!Array.isArray(a.plans)||!a.plans.length||a.plans.length>5000)throw bad()
 const ids=new Set<string>()
 for(const b of a.plans){
  if(!b||!b.id||ids.has(b.id)||!/^[a-f0-9]{64}$/.test(b.hash)||!validPin(b.tip)||!b.note?.trim()||
   !Array.isArray(b.masks)||b.masks.length>120||!b.masks.every(m=>m&&validBox(m))||b.crop&&!validBox(b.crop)||
   !Array.isArray(b.zones)||b.zones.length>30||!b.zones.every(validZone)||typeof b.reason!=='string')throw bad()
  ids.add(b.id)
 }
 return a
}
export function validZone(z:Zone){
 if(z.box)return !z.path&&validBox(z.box)&&z.box.w*z.box.h<=.15
 const pts=z.path
 if(!pts||pts.length<3||pts.length>150||!pts.every(validPin))return false
 const area=Math.abs(pts.reduce((sum,a,i)=>{const b=pts[(i+1)%pts.length];return sum+a.u*b.v-b.u*a.v},0))/2
 return area>1e-9&&area<=.15
}
export function hit(z:Zone,t:XY){
 return validPin(t)&&validZone(z)&&(z.box?covers(z.box,t):isPointInsidePolygon(t.u,t.v,z.path!))
}
export function bounds(z:Zone){
 if(z.box)return z.box
 const x=z.path!.map(p=>p.u),y=z.path!.map(p=>p.v),u=Math.min(...x),v=Math.min(...y)
 return {u,v,w:Math.max(...x)-u,h:Math.max(...y)-v}
}
export function fits(r:Rect,b:Rect,pad=0){
 return r.u+pad<=b.u&&r.v+pad<=b.v&&r.u+r.w-pad>=b.u+b.w&&r.v+r.h-pad>=b.v+b.h
}
export const hand=(s:Spec)=>s.annotations.filter(a=>a.kind==='answer_mask').map(a=>({u:a.u,v:a.v,w:a.w!,h:a.h!}))
export function guards(s:Spec,b:Plan){
 const masks=[...hand(s),...b.masks.map(({u,v,w,h})=>({u,v,w,h}))]
 const c=b.crop
 if(c)masks.push(...[{u:0,v:0,w:c.u,h:1},{u:c.u+c.w,v:0,w:1-c.u-c.w,h:1},
 {u:0,v:0,w:1,h:c.v},{u:0,v:c.v+c.h,w:1,h:1-c.v-c.h}].filter(r=>r.w>0&&r.h>0))
 return masks
}
export function matches(s:Spec,p:Point,b:Plan){
 return b.spec===s.id&&b.hash===s.sha256&&b.stamp===s.updatedAt&&b.id===p.id&&b.updated===p.updatedAt&&
 b.source===s.sourceMaterialTitle&&b.page===(s.sourcePageOrSlideNum||0)&&b.title===p.nameEn+'|'+p.nameZh&&p.points.length===1&&
 b.tip.u===p.points[0].u&&b.tip.v===p.points[0].v
}
export function preflight(s:Spec,p:Point,b?:Plan){
 if(!allowedImage(s)||!s.imageBlob?.size||s.id!==p.specimenId||s.courseId!==p.courseId||s.sha256!==p.imageVersionHash||
   !/^[a-f0-9]{64}$/.test(s.sha256)||!['verified','pending'].includes(p.verificationStatus)||s.spotterSafety?.held?.includes(p.id)||
   s.spotterSafety&&!s.spotterSafety.safe||p.needsHigherMagOriginal)return '已隔離、圖版或倍率不符'
 if(!p.points.length||p.points.some(t=>!validPin(t)||maskBlocks(s,t)))return '手繪遮罩碰尖或位置不明'
 if(!isStructure(p.nameEn||p.nameZh)||!s.sourceMaterialTitle?.trim()||!p.sourceRef?.trim()||
   (p.sourcePageNum&&p.sourcePageNum!==s.sourcePageOrSlideNum))return '缺構造名稱或可追溯來源'
 if(p.verificationStatus!=='verified'&&!validCandidate(s,p)&&!(p.origin==='textbook_extension'&&p.lectureDraft&&p.sourceRef===s.sourceMaterialTitle&&p.identificationClues?.trim()&&p.sourcePageNum))return '缺圖像與教材交叉證據'
 if(s.courseId==='physiology'&&names(p).some(n=>/\d/.test(n)))return '數值須另核對校準'
 if(!b)return '尚未排除原標字或舊箭頭'
 if(b.plate&&(!b.crop||!/^[a-f0-9]{64}$/.test(b.plate)))return '教材底圖無效'
 if(!matches(s,p,b))return '遮字方案已過期'
 if(b.reason)return b.reason
 const ms=guards(s,b)
 if(!ms.every(validBox)||ms.some(m=>covers(m,b.tip,.006)))return '遮罩超界或碰尖'
 if(b.crop&&(b.crop.w<.12||b.crop.h<.12||b.crop.w*b.crop.h<.04))return '視野不足'
 if(s.hasEmbeddedAnswerText&&!ms.length)return '原圖標字未處理'
 return ''
}
export function safeZones(s:Spec,b:Plan){
 const ms=guards(s,b)
 const a=b.zones.filter(z=>validZone(z)&&!ms.some(m=>intersects(m,bounds(z))))
 return a.some(z=>hit(z,b.tip))?a:[]
}
export function statusLog(log:Log[]){
 const views=new Map<string,Plan>(),hidden=new Set<string>()
 for(const e of log){
  if(e.kind==='清單')for(const b of parseLayout(e.data).plans)views.set(b.id,b)
  if(e.kind==='回報'||e.kind==='拒絕')hidden.add(JSON.parse(e.data).id)
  if(e.kind==='復原')hidden.delete(JSON.parse(e.data).id)
 }
 return {views,hidden}
}
export async function buildCards(account:string,log:Log[],signal:AbortSignal){
 const {views,hidden}=statusLog(log)
 const rows=numberPoints(await db.labExtendedSpotterPoints.toArray())
 const ids=[...new Set(rows.map(x=>x.p.specimenId))]
 const specs=await db.labSpecimens.bulkGet(ids)
 const out:Card[]=[],hashes=new Map<string,string>()
 for(const {p,no,group} of rows){
  signal.throwIfAborted()
  const s=specs[ids.indexOf(p.specimenId)]
  if(!s)continue
  const view=views.get(p.id)
  let issue=p.verificationStatus==='revoked'?'已撤銷核對，保留歷史紀錄':preflight(s,p,view),formal=false,block=pinIssues(p,s).join('、')
  if(!block&&usable(s,p)){
   try{await seal(s,p.points);formal=true;issue=''}catch(e){block=safeError(e)}
  }
  if(!formal){
   if(hidden.has(p.id))issue='本人隔離，可復原'
   else if(!issue){
    try{
     if(!hashes.has(s.id))hashes.set(s.id,await sha(s.imageBlob!))
     if(hashes.get(s.id)!==s.sha256)issue='原圖已改版'
     else if(view?.plate&&!await hasPlate(s,view.plate,account))issue='請重載同版教材定位包'
     else if((await reviewedMasks(s)).revision)issue='請另核對智慧遮罩'
    }catch{issue='請重查圖片或智慧遮罩'}
   }
  }
  const zones:Zone[]=formal?p.acceptedRegions.filter(validRegion).map(r=>({path:r.polygon,box:r.box})):!issue&&view?safeZones(s,view):[]
  const evidence=p.origin==='ai_suggested'?'本機模型建議':p.origin==='textbook_extension'?'教材延伸':'原題'
  out.push({p,s,no,group,formal,block,issue,view,zones,evidence})
 }
 if(account!==owner())throw Error('帳號已切換')
 signal.throwIfAborted()
 return out
}
export async function importViews(a:Layout,scope:string){
 const pins=await db.labExtendedSpotterPoints.bulkGet(a.plans.map(b=>b.id))
 const ids=[...new Set(a.plans.map(b=>b.spec))]
 const specs=new Map((await db.labSpecimens.bulkGet(ids)).map((s,i)=>[ids[i],s]))
 if(a.plans.some((b,i)=>!specs.get(b.spec)||!pins[i]||!matches(specs.get(b.spec)!,pins[i]!,b)))throw Error('草稿與目前圖庫不符，未寫入')
 const key=await sha(new Blob([scope,JSON.stringify(a)]))
 if(!await ledger.get(key))await record('清單',a,scope,key)
}
export function studyDeck(cards:Card[],mode:string,limit:number,errors=new Set<string>()){
 const list=cards.filter(c=>!c.issue&&!c.formal&&(mode!=='reverse'||c.zones.length)&&(mode!=='wrong'||errors.has(c.p.id)))
 const groups=new Map<string,Card[]>()
 for(const c of list){
  const id=c.s.originImageGroupId||c.s.sha256
  const a=groups.get(id)||[]
  if(!a.some(x=>names(x.p).some(n=>names(c.p).map(norm).includes(norm(n)))||
   Math.hypot(x.p.points[0].u-c.p.points[0].u,x.p.points[0].v-c.p.points[0].v)<.009))a.push(c)
  groups.set(id,a)
 }
 const shuffle=<T,>(a:T[])=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
 const a=shuffle([...groups.values()].filter(g=>mode!=='swap'||g.length>1)).map(shuffle)
 const out:Card[]=[]
 if(mode==='transfer'){
  const pool=a.flat()
  for(const x of pool){
   if(out.length+2>limit)break
   const label=norm(x.p.nameEn||'')
   if(!label||out.includes(x))continue
   const y=pool.find(y=>!out.includes(y)&&x.s.courseId===y.s.courseId&&norm(y.p.nameEn||'')===label&&!closeImage(x.s,y.s))
   if(y)out.push(x,y)
  }
  return out
 }
 if(mode==='swap'){
  // Choose a random set of whole groups or subsets of at least two.
  const cap=Math.min(limit,list.length)
  const sizes=new Map<number,number[]>([[0,[]]])
  for(let i=0;i<a.length&&!sizes.has(cap);i++){
   for(const [n,prior] of [...sizes]){
    for(let k=Math.min(cap-n,a[i].length);k>=2;k--){
     if(!sizes.has(n+k))sizes.set(n+k,[...prior,...Array(i-prior.length).fill(0),k])
    }
   }
  }
  const best=sizes.get(Math.max(...sizes.keys()))!
  best.forEach((k,i)=>{if(k)out.push(...a[i].slice(0,k))})
 }else{
  while(a.some(g=>g.length))for(const g of a)if(g.length)out.push(g.shift()!)
 }
 if(mode==='mixed')for(let i=1;i<Math.min(limit,out.length);i+=2){
  if(out[i].zones.length)continue
  let j=out.findIndex((c,k)=>k>=limit&&c.zones.length>0)
  if(j===-1)j=out.findIndex((c,k)=>k%2===0&&c.zones.length>0)
  if(j!==-1)[out[i],out[j]]=[out[j],out[i]]
 }
 if(mode==='weak')out.sort((a,b)=>Number(errors.has(b.p.id))-Number(errors.has(a.p.id)))
 return out.slice(0,limit)
}
export async function withdraw(c:Card,account:string){
 if(!c.formal||account!==owner())throw Error('請重查題目或帳號')
 await db.transaction('rw',db.labExtendedSpotterPoints,db.labSpecimens,async()=>{
  const p=await db.labExtendedSpotterPoints.get(c.p.id)
  const s=await db.labSpecimens.get(c.s.id)
  if(!p||!s||p.verificationStatus!=='verified'||JSON.stringify(p)!==JSON.stringify(c.p)||
    c.s.updatedAt!==s.updatedAt||c.s.sha256!==s.sha256||account!==owner())throw Error('圖版或答案已改變，未撤銷')
  await db.labExtendedSpotterPoints.update(p.id,{verificationStatus:'revoked',updatedAt:new Date().toISOString()})
  if(account!==owner())throw Error('帳號已切換')
 })
}
export async function ensureFresh(cards:Card[],account:string){
 const pins=await db.labExtendedSpotterPoints.bulkGet(cards.map(x=>x.p.id))
 const ids=[...new Set(cards.map(x=>x.s.id))]
 const specs=await db.labSpecimens.bulkGet(ids)
 const checked=new Set<string>()
 const {views,hidden}=statusLog(await journal(account))
 for(const [i,c] of cards.entries()){
  const s=specs[ids.indexOf(c.s.id)],p=pins[i]
  if(!s||!p||c.formal||c.issue||!c.view||hidden.has(p.id)||JSON.stringify(c.view)!==JSON.stringify(views.get(p.id))||
    JSON.stringify(c.p)!==JSON.stringify(p)||maskVersion(c.s)!==maskVersion(s)||preflight(s,p,c.view)||
    (!checked.has(s.id)&&((await reviewedMasks(s)).revision||await sha(s.imageBlob!)!==s.sha256)))throw Error('圖庫、遮罩或答案已更新，請重新盤點')
  checked.add(s.id)
 }
 if(account!==owner())throw Error('帳號已切換')
}
export async function renderCard(c:Card){
 if(!c.view||c.formal||c.issue||preflight(c.s,c.p,c.view))throw Error('此題已隔離')
 const ms=guards(c.s,c.view)
 const blob=await safeFrame(c.s,ms,'study',c.view.plate,c.view.crop)
 return {...c.s,imageBlob:blob,annotations:[]}
}

// Independent software controls, never learner attempts or evidence of correctness.
export function probeStation(c:Card,reverse:boolean){
 const evaluate=(value='',point?:XY)=>results(c,reverse,value,point,0,false).ok
 const t=c.p.points[0]
 const positive=reverse?!!t&&evaluate('',t):[c.p.nameZh,c.p.nameEn].filter(Boolean).every(n=>evaluate(n))&&!!(c.p.nameZh||c.p.nameEn)
 const outside=[.02,.98].flatMap(u=>[.02,.98].map(v=>({u,v}))).find(pt=>!c.zones.some(z=>hit(z,pt)))
 const negative=reverse?!!outside&&!evaluate('',outside):!evaluate('⟦control:unrelated⟧')
 return {positive,negative,blank:!evaluate()}
}
export function tier(c:Card){
 const {p,s,view}=c
 if(c.formal)return 'A'
 if(c.issue||!view||preflight(s,p,view))return 'D'
 const region=p.lectureDraft?.region
 // A page citation by itself cannot attach a label to a point.
 if(p.origin==='textbook_extension'&&p.sourceRef===s.sourceMaterialTitle&&p.sourcePageNum&&p.sourcePageNum===s.sourcePageOrSlideNum&&
  p.identificationClues?.trim()&&region&&validBox(region)&&covers(region,view.tip))return 'B'
 return 'C'
}
export function trace(c:Card){
 const {s,p,view}=c
 const issue=c.issue||c.block
 const repair=c.formal?'可組卷':/過期|圖版|版本|倍率/.test(issue)?'找回原倍率與同版來源，重新配對':/遮|尖|框|標字|箭頭/.test(issue)?'比較遮罩與原圖，保護針尖後核圖':/撤銷|拒絕/.test(issue)?'回查撤銷紀錄':/來源|證據|名稱/.test(issue)?'補同版教材、名稱與局部證據':'對照教材確認答案、針尖及全圖'
 return [tier(c),p.imageVersionHash===s.sha256?'相符':'不符',s.updatedAt,p.updatedAt,view?matches(s,p,view)?'同版':'過期':'無草稿',p.sourceRef,p.sourcePageNum||'',names(p).join(' / '),JSON.stringify(p.points),p.verificationStatus,c.formal?'核圖通過':c.issue||'僅練習可用',c.formal?'可組卷計分':'不可正式計分',repair]
}
export type Trial={tier?:string;checks?:ReturnType<typeof probeStation>;id:string;label:string;course:string;unit:string;sha:string;updated:string;value:string;point?:XY;seconds:number;reason:string;ok:boolean;reverse:boolean}
export function results(c:Card,reverse:boolean,value:string,point:XY|undefined,seconds:number,timeout:boolean):Trial{
 const ok=reverse?!!point&&c.zones.some(z=>hit(z,point)):!!value.trim()&&names(c.p).some(v=>norm(v)===norm(value))
 const reason=ok?'命中候選':timeout?'逾時':reverse?point?'未命中建議區域':'未點選':value?'名稱不符':'未作答'
 return {tier:tier(c),id:c.p.id,label:names(c.p).join(' / '),course:c.p.courseId,unit:c.s.unitName,sha:c.s.sha256,updated:c.p.updatedAt,value,point,seconds,reason,ok,reverse}
}
