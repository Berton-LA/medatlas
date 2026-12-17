import type {LabSlideSpecimen as Spec,LabExtendedSpotterPoint as Point,LabPracticeAttempt as Attempt,LabOspeQuestion as Question,OspeAcceptedRegion as Region} from '../types/labModels'
import {allowedImage,eligiblePoints,maskBlocks,norm,structureKey,checkedMasks,safeForNewTarget} from './labReview'
import {validPin,validRegion,allowedSub} from './ospeScope'
import {isPointInsidePolygon} from './spotterExtensionEngine'
import {hasEvidence,isStructure} from './slideMarks'

export type {Spec,Point,Attempt,Question,Region}
export type XY={u:number;v:number}
export type Rect=XY & {w:number;h:number}
export const levels:Record<string,string>={
 system:'器官系統',organ:'器官',region:'解剖分區',tissue:'組織',layer:'組織層次',unit:'結構或功能單位',
 structure:'解剖構造',gland:'腺體',duct:'導管',vessel:'血管與淋巴管',nerve:'神經',cell:'細胞',subcell:'細胞內與表面',
 matrix:'基質與纖維',space:'管腔與間隙',special:'特殊組織特徵',stain:'染色',spatial:'空間關係',function:'功能',other:'課程自訂'}
export const markers={auto:'依層級',whole:'整圖',arrow:'單箭頭',circle:'圈點',box:'方框',polygon:'多邊形',line:'線段',dots:'多點',pair:'雙區域',many:'多箭頭'}
export type Meta={
 suggestion?:{rect:Rect;source:'view'|'label'|'arrow'|'focus';book:string}
 state?:'正常'|'病理';lesion?:string;levels:string[]; system?:string;parents?:string[];children?:string[];confused?:string[];typical?:string;sites?:string;condition?:string
 marker?:keyof typeof markers; difficulty?:string;stain?:string;tip?:string;scope?:string;history?:number
 source?:'material'|'human'|'model'; model?:string;digest?:string;version?:string;imageVersion?:string;originKey?:string
 replaces?:string;tier?:1|2|3|4|5;note?:string;theoryOnly?:boolean;proposed?:Rect;pixelProof?:boolean
}
export type Target=Point&{atlas?:Meta}
export type Item={s:Spec;p:Target;rank:number;original?:boolean}
export const split=(s='')=>s.split(/[,，、;\n；|]/).map(x=>x.trim()).filter(Boolean)
export const names=(p:Target)=>[p.nameEn,p.nameZh,...p.aliases].map(t=>t.trim()).filter(Boolean)
export const level=(p:Target)=>p.atlas?.levels?.[0]||'other'
export const key=(p:Target)=>structureKey(p)
export const imgKey=(s:Spec)=>s.originImageGroupId||s.sha256||s.id
export const distinct=<T,>(l:T[])=>[...new Set(l.filter(Boolean))]
export const classify=(p:Target)=>p.verificationStatus==='verified'?p.atlas?.source==='material'?1:2:p.atlas?.tier===4?4:p.atlas?.tier===3?3:5
export function markKind(p:Target):keyof typeof markers{
 const regions=p.acceptedRegions.filter(validRegion)
 const k=p.atlas?.marker||'auto',l=level(p)
 if(k==='whole'||k==='auto'&&['organ','system'].includes(l))return 'whole'
 if(k==='pair'&&regions.length>1)return k
 if(k==='polygon'&&regions.some(r=>r.kind==='polygon'))return k
 if(k==='box'&&regions.some(r=>r.kind==='box'))return k
 if((k==='line'||k==='dots'||k==='many')&&p.points.length>1)return k
 if(k==='auto'&&regions.length&&['region','layer','unit','gland','tissue'].includes(l))return regions[0].kind
 if(k==='auto'&&p.points.length>1)return 'dots'
 return k==='circle'||k==='auto'&&l==='special'?'circle':'arrow'
}
export const inside=(r:Region,x:XY)=>validRegion(r)&&(r.box&&r.kind==='box'?x.u>=r.box.u&&x.u<=r.box.u+r.box.w&&x.v>=r.box.v&&x.v<=r.box.v+r.box.h:isPointInsidePolygon(x.u,x.v,r.polygon||[]))
export function regionBounds(r:Region):Rect{
 if(r.kind==='box'&&r.box)return r.box
 const u=r.polygon!.map(p=>p.u),v=r.polygon!.map(p=>p.v)
 return {u:Math.min(...u),v:Math.min(...v),w:Math.max(...u)-Math.min(...u),h:Math.max(...v)-Math.min(...v)}
}
export function intersects(a:Rect,b:Rect){
 return a.u<b.u+b.w&&a.u+a.w>b.u&&a.v<b.v+b.h&&a.v+a.h>b.v
}
export function safeRegions(s:Spec,p:Target){
 return p.acceptedRegions.filter(r=>validRegion(r)&&!s.annotations.some(a=>a.kind==='answer_mask'&&intersects(regionBounds(r),a as Rect)))
}
export function closeImage(a:Spec,b:Spec){
 if(a.id===b.id||a.sha256===b.sha256||imgKey(a)===imgKey(b))return true
 if(!a.dhash64||!b.dhash64||![a.dhash64,b.dhash64].every(x=>/^[0-9a-f]{16}$/i.test(x)))return false
 return (BigInt('0x'+a.dhash64)^BigInt('0x'+b.dhash64)).toString(2).replaceAll('0','').length<=4
}
export function emptyPoint(s:Spec):Target{
 const now=new Date().toISOString()
 return {id:crypto.randomUUID(),courseId:s.courseId,specimenId:s.id,imageVersionHash:s.sha256,unitName:s.unitName,
  origin:'textbook_extension',verificationStatus:'pending',nameZh:'',nameEn:'',aliases:[],identificationClues:'',differentialPoints:'',
  sourceRef:s.sourceMaterialTitle,sourcePageNum:s.sourcePageOrSlideNum,points:[],acceptedRegions:[],createdAt:now,updatedAt:now,
  atlas:{levels:['other'],tier:5,scope:s.examScopeId||s.examNumberTag,imageVersion:s.driveVersion||s.sha256}}
}
export function usable(s:Spec,p:Target){
 return eligiblePoints(s,[p]).length>0&&p.atlas?.theoryOnly!==true&&
 (!p.atlas?.imageVersion||p.atlas.imageVersion===(s.driveVersion||s.sha256))&&(!p.atlas?.tier||p.atlas.tier<=2)
}
export function checked(s:Spec,points:Target[],qs:Question[]):Item[]{
 const group=new Map<string,Item>()
 for(const p of points.filter(p=>usable(s,p))){
  const match=group.get(key(p))
  if(!match)group.set(key(p),{s,p:{...p,acceptedRegions:safeRegions(s,p)},rank:classify(p)})
  else{
   match.p={...match.p,points:[...match.p.points,...p.points],aliases:distinct([...match.p.aliases,...names(p)]),
    acceptedRegions:[...match.p.acceptedRegions,...safeRegions(s,p)]}
  }
 }
 const pool=[...group.values()]
 if(!safeForNewTarget(s)||!checkedMasks(s)||!allowedImage(s)||!s.answerMaskConfirmed||s.verificationStatus!=='mask_confirmed_exam_ready'||s.spotterSafety?.safe===false||
    s.hasEmbeddedAnswerText&&!s.annotations.some(a=>a.kind==='answer_mask'))return pool
 for(const q of qs.filter(q=>q.specimenId===s.id&&q.courseId===s.courseId&&q.imageVersionHash===s.sha256)){
  for(const sq of q.subQuestions.filter(sub=>allowedSub(sub,[],false))){
   if(sq.locationSpots!.some(z=>maskBlocks(s,z)))continue
   const p:Target={...emptyPoint(s),id:q.id+'::'+sq.id,linkedQuestionId:q.id,origin:'past_exam',verificationStatus:'verified',
    nameEn:sq.acceptedAnswers[0],aliases:sq.acceptedAnswers.slice(1),points:sq.locationSpots!,topic:sq.topic,sourceRef:q.sourceRef||s.sourceMaterialTitle,
    identificationClues:sq.explanation,acceptedRegions:(sq.acceptedRegions||[]).filter(r=>validRegion(r)&&!s.annotations.some(a=>a.kind==='answer_mask'&&intersects(regionBounds(r),a as Rect))),updatedAt:q.updatedAt,createdAt:q.createdAt,
    atlas:{levels:['other'],tier:2,source:'human',note:sq.sourceQuestionNumber?'原題 '+sq.sourceQuestionNumber:'原題'}}
   pool.push({s,p,rank:2,original:true})
  }
 }
 return pool
}
export type Criteria={units:string[];scopes:string[];levels:string[];systems:string[];structures:string[];difficulty:string}
export const emptyFilter:Criteria={units:[],scopes:[],levels:[],systems:[],structures:[],difficulty:''}
const member=(list:string[],value?:string)=>!list.length||!!value&&list.includes(value)
export const scoped=(f:Criteria,s:Spec,p?:Target)=>
 member(f.units,p?.topic||s.unitName)&&member(f.scopes,p?.atlas?.scope||s.examScopeId||s.examNumberTag)&&
 member(f.systems,p?.atlas?.system)&&(!f.levels.length||!!p?.atlas?.levels.some(x=>f.levels.includes(x)))&&
 (!f.structures.length||!!p&&f.structures.includes(key(p)))&&(!f.difficulty||p?.atlas?.difficulty===f.difficulty)
export function validCandidate(s:Spec,p:Target){
 return classify(p)===3&&p.verificationStatus==='pending'&&p.atlas?.pixelProof&&isStructure(p.nameEn||p.nameZh)&&hasEvidence(p.identificationClues)&&
 allowedImage(s)&&s.courseId===p.courseId&&s.id===p.specimenId&&s.sha256===p.imageVersionHash&&p.points.length>0&&p.points.every(x=>validPin(x)&&!maskBlocks(s,x))
}
export const formats={original:'原題針點',swap:'同圖異題',ladder:'同圖跨層級',transfer:'同題異圖',organ:'器官與分區',tissue:'組織與層次',local:'局部構造',cell:'細胞辨識',many:'多箭頭綜合',reverse:'反向定位',contrast:'相似構造鑑別',compare:'兩張切片比較',function:'構造與功能',stain:'染色與形態',context:'局部推測整體',seek:'整體尋找局部',mix:'混合模擬',single:'單一考點'}
export type Format=keyof typeof formats
export type Station={kind:Format;items:Item[];choices?:Item[]}
// Discrete reverse identification. Never create or infer anatomical boundaries.
// Input must be the sealed, in-scope official pool.
export function reverseDeck(pool:Item[]){
 const result=stations(pool,'reverse')
 const pins=pool.filter(a=>!a.original&&a.rank<=2&&a.p.verificationStatus==='verified'&&a.p.points.length===1&&
   names(a.p).length&&validPin(a.p.points[0])&&a.p.imageVersionHash===a.s.sha256&&
   a.p.specimenId===a.s.id&&a.p.courseId===a.s.courseId&&!maskBlocks(a.s,a.p.points[0]))
 for(const a of pins){
  if(a.p.acceptedRegions.some(validRegion))continue
  const same=pins.filter(b=>b.s.id===a.s.id&&b.s.sha256===a.s.sha256)
  const choices=same.filter(x=>same.every(y=>x===y||distinctTarget(x.p,y.p)&&
   Math.hypot(x.p.points[0].u-y.p.points[0].u,x.p.points[0].v-y.p.points[0].v)>=.04))
   .sort((x,y)=>x.p.points[0].u-y.p.points[0].u||x.p.points[0].v-y.p.points[0].v)
  const at=choices.indexOf(a)
  if(at<0||choices.length<2)continue
  const start=Math.min(Math.floor(at/5)*5,Math.max(0,choices.length-5))
  result.push({kind:'reverse',items:[a],choices:choices.slice(start,start+5)})
 }
 return result
}
export function gradeChoice(st:Station,loc:XY[],timeout=false):Verdict{
 const choices=st.choices||[],answer=choices.findIndex(x=>x.p.id===st.items[0].p.id)
 if(answer<0||choices.length<2)return {label:'選項失效',outcome:'partial',review:true}
 const idx=loc.length===1?choices.findIndex(({p})=>p.points[0].u===loc[0].u&&p.points[0].v===loc[0].v):-1
 const correct=idx===answer
 return {label:(correct?'答對':!loc.length?(timeout?'逾時':'未選'):'答錯')+' · 正確針點 '+String.fromCharCode(65+answer),outcome:correct?'correct':!loc.length?'blank':'incorrect',review:false}
}
export const related=(a:Target,b:Target)=>(a.atlas?.confused||[]).map(norm).some(n=>[key(b),...names(b).map(norm)].includes(n))
const distinctTarget=(a:Target,b:Target)=>key(a)!==key(b)&&!names(a).some(x=>names(b).map(norm).includes(norm(x)))
const canPoint=(a:Item)=>!['whole'].includes(markKind(a.p))&&a.p.points.length>0
export function stations(pool:Item[],kind:Format):Station[]{
 const out:Station[]=[]
 const add=(items:Item[],format=kind)=>out.push({kind:format,items})
 const photos=new Map<string,Item[]>(),concepts=new Map<string,Item[]>()
 for(const a of pool){
  for(const [m,k] of [[photos,a.s.id],[concepts,key(a.p)]] as const){
   const g=m.get(k)||[]
   if(!g.some(b=>b.s.id===a.s.id&&!distinctTarget(a.p,b.p)))g.push(a)
   m.set(k,g)
  }
 }
 const items=[...photos.values()].flat()
 if(kind==='mix')return (['original','single','many','reverse','contrast','compare','function','stain','context'] as Format[]).flatMap(k=>stations(pool,k))
 if(kind==='original'){for(const a of pool)if(a.original)add([a]);return out}
 if(kind==='transfer'||kind==='compare'){
  for(const g of concepts.values()){
   const diff:Item[]=[]
   for(const a of g)if(!diff.some(b=>closeImage(a.s,b.s)))diff.push(a)
   if(diff.length<2)continue
   if(kind==='transfer')for(const a of diff)add([a])
   else for(let i=1;i<diff.length;i++)add([diff[i-1],diff[i]])
  }
  return out
 }
 for(const g of photos.values()){
  if(kind==='many'){
   const pins=g.filter(canPoint).filter((a,i,list)=>!list.slice(0,i).some(b=>Math.hypot(a.p.points[0].u-b.p.points[0].u,a.p.points[0].v-b.p.points[0].v)<.035))
   for(let i=0;i+1<pins.length;i+=5)add(pins.slice(i,i+5))
  }
  if(kind==='contrast'){
   for(const [i,a] of g.entries())for(const b of g.slice(i+1))
    if((related(a.p,b.p)||related(b.p,a.p))&&a.p.differentialPoints&&b.p.differentialPoints&&canPoint(a)&&canPoint(b))add([a,b])
  }
  if(kind==='ladder'||kind==='swap'){
   const ok=kind==='ladder'?g.filter(a=>level(a.p)!=='other'):g
   if(ok.length<2||kind==='ladder'&&new Set(ok.map(a=>level(a.p))).size<2)continue
   for(const a of ok)add([a])
  }
 }
 for(const a of items){
  const p=a.p,l=level(p)
  if(kind==='organ'&&['organ','region','system'].includes(l)||kind==='tissue'&&['tissue','layer'].includes(l)||
     kind==='cell'&&['cell','subcell'].includes(l)||kind==='local'&&canPoint(a)&&!['cell','subcell','system','organ','tissue','layer'].includes(l)||
     (kind==='reverse'||kind==='seek')&&a.rank<=2&&p.acceptedRegions.some(validRegion)||
     kind==='function'&&p.functionAndExtension?.trim()&&p.sourceRef&&p.atlas?.source==='material'||
     kind==='stain'&&p.atlas?.stain&&p.sourceRef&&p.atlas.source==='material'||
     kind==='context'&&['organ','tissue','region'].includes(l)&&p.atlas?.proposed&&p.atlas.source==='material'||
     kind==='single')add([a])
 }
 return out
}
export function history(p:Target,attempts:Attempt[]){
 return attempts.filter(a=>a.courseId===p.courseId&&(a.extendedSpotterPointId===p.id||a.structureKey===p.courseId+'::'+key(p)||
  !a.extendedSpotterPointId&&names(p).map(norm).includes(norm(a.expectedAnswer||''))))
}
export type Priority='random'|'new'|'wrong'|'frequent'|'weak'|'due'
export function choose(input:Station[],count:number,prior:Priority,attempts:Attempt[],due:string[],balance=true){
 const score=(a:Item)=>{
  const h=history(a.p,attempts),miss=h.filter(r=>r.outcome!=='correct').length
  return prior==='wrong'?miss:prior==='new'?Number(!h.length):prior==='frequent'?(a.p.atlas?.history||Number(a.original||false)):
    prior==='weak'?(miss+1)/(h.length+2):prior==='due'?Number(due.includes(a.s.id)):0
 }
 const set=input.map(x=>({x,weight:Math.max(...x.items.map(score)),tie:Math.random()}))
  .filter(v=>prior!=='wrong'||v.weight>0).sort((a,b)=>b.weight-a.weight||a.tie-b.tie)
 const out:Station[]=[],seen=new Map<string,number>()
 while(out.length<count&&set.length){
  const last=out.at(-1)?.items[0],kind=set[0].x.kind
  const pair=kind==='swap'||kind==='ladder'||kind==='transfer'
  let at=0,best=-Infinity
  for(const [i,v] of set.entries()){
   const a=v.x.items[0],same=last&&closeImage(a.s,last.s)
   const follow=last&&(kind==='transfer'?key(a.p)===key(last.p)&&!same:a.s.id===last.s.id&&(kind!=='ladder'||level(last.p)!==level(a.p)))
   const rank=(pair&&follow?10000:0)+(same&&!pair?-4:0)-(balance?(seen.get(level(a.p))||0)*2:0)+Math.min(v.weight,10)-i/set.length
   if(rank>best){at=i;best=rank}
  }
  const x=set.splice(at,1)[0].x;out.push(x)
  const l=level(x.items[0].p);seen.set(l,1+(seen.get(l)||0))
 }
 return out
}
export function answers(a:Item,k:Format){
 return k==='function'?[a.p.functionAndExtension!]:k==='stain'?[a.p.atlas!.stain!]:names(a.p)
}
export type Verdict={label:string;outcome:Attempt['outcome'];review:boolean}
export function grade(a:Item,k:Format,value:string,coords:XY[],others:Target[],timeout=false):Verdict{
 const hit=(label:string,outcome:Attempt['outcome'],review=false)=>({label,outcome,review})
 if(a.rank>2)return hit('AI 暫定判讀 · 不計分','partial',true)
 const x=norm(value),p=a.p
 if(k==='reverse'||k==='seek'){
  const regions=p.acceptedRegions.filter(validRegion)
  if(!regions.length)return hit('無法可靠判定','partial',true)
  if(coords.length){
   if(!coords.every(validPin))return hit('定位超出圖片','incorrect')
   if(coords.some(t=>maskBlocks(a.s,t)))return hit('點到遮罩 · 待人工複核','partial',true)
   const center={u:coords.reduce((n,t)=>n+t.u,0)/coords.length,v:coords.reduce((n,t)=>n+t.v,0)/coords.length}
   if(regions.some(r=>inside(r,center)&&coords.every(t=>inside(r,t))))return hit('正確','correct')
   if(coords.length>1)return hit('選取邊界待人工複核','partial',true)
   return hit('定位錯誤','incorrect')
  }
 }else if(x){
  const choices=answers(a,k).map(norm)
  if(choices.includes(x))return hit('正確','correct')
  if(k==='stain'||k==='function')return hit('待人工複核','partial',true)
  const other=others.find(o=>key(o)!==key(p)&&names(o).map(norm).includes(x))
  const matches=(vs?:string[])=>vs?.some(v=>norm(v)===x||other&&norm(v)===key(other))
  if(matches(p.atlas?.parents))return hit('答案過於廣泛','partial',true)
  if(matches(p.atlas?.children))return hit('答案層級不符','partial',true)
  if(other)return hit(level(other)!==level(p)?'答案層級不符':'其他構造','incorrect')
  const parts=x.split(/\s*[（(）)／/、,]\s*|(?<=[\u3400-\u9fff])\s*(?=[a-z])|(?<=[a-z])\s*(?=[\u3400-\u9fff])/).filter(Boolean)
  if(parts.length>1&&parts.every(t=>choices.includes(t)))return hit('正確','correct')
  if(choices.some(t=>/^[a-z -]{4,}$/.test(t)&&!/(is|us|ss|as)$/.test(t)&&(x===t+'s'||x+'s'===t)))return hit('正確','correct')
  const similar=choices.some(t=>x.length>=5&&Math.abs(t.length-x.length)<=1&&[...t].some((_,i)=>
    [x,x.slice(0,i)+x.slice(i+1)].includes(t.slice(0,i)+t.slice(i+1))||t===x.slice(0,i)+x.slice(i+1)))
  if(similar)return hit('可能為同義詞或拼字差異','partial',true)
  if(choices.some(t=>x.length>=3&&(t.includes(x)||x.includes(t))))return hit('部分正確 · 待人工複核','partial',true)
  return hit('錯誤','incorrect')
 }
 return timeout?hit('超時','timeout'):hit('空白','blank')
}
