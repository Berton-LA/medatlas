import type {LabSlideSpecimen as Spec,LabExtendedSpotterPoint as Point} from '../types/labModels'
import type {PracticeMask as Rect} from './practiceMasks'
import {assignedUnit,canonicalUnit,HISTO_TOPICS} from './ospeScope'
import {coalesce} from './maskRepair'
import {covers} from './labReview'

export const terms=[
 '消化道|digestive tract|gastrointestinal tract|gut|esophagus|stomach|intestine|十二指腸|小腸|胃底|食道|大腸',
 '心臟|heart|cardiac wall|myocardium|心肌層',
 '消化腺|liver|hepatic|pancreas|salivary gland|digestive gland|胰臟|肝臟|唾液腺',
 '口腔與牙齒|oral cavity|tongue|tooth|teeth|舌頭|牙齒',
 '血管|artery|vein|blood vessel|aorta|主動脈',
 '淋巴管|lymphatic vessel','上皮組織|epithelium|epithelial tissue|上皮',
 '結締組織|connective tissue|adipose tissue|結締|脂肪組織',
 '軟骨與骨|軟骨|硬骨|骨組織|cartilage|bone|osteon|哈氏系統',
 '肌肉組織|muscle|muscular tissue|骨骼肌|平滑肌',
 '神經組織|nervous tissue|neural tissue|nerve|ganglion|cerebellum|神經節|小腦',
 '血液與淋巴|血液與造血|blood|leukocyte|wbc|lymph node|spleen|thymus|骨髓|血球|血抹片|胸腺|脾臟',
 '皮膚|skin|integument|毛囊','呼吸系統|respiratory|lung|trachea|bronchus|肺泡|氣管',
 '泌尿系統|urinary|renal|kidney|ureter|urothelium|腎臟|腎小球|膀胱',
 '生殖系統|reproductive|ovary|testis|uterus|子宮|睪丸|卵巢',
 '內分泌器官|endocrine|thyroid|adrenal|pituitary|甲狀腺|腎上腺|腦下垂體',
 '特殊感覺器官|special senses|retina|cochlea|視網膜|耳蝸','細胞|cell biology|cytology'
]
export function inferUnit(text:string){
 const norm=text.normalize('NFKC').toLowerCase().replace(/[_./\\-]+/g,' ').replace(/\s+/g,' ').replace(/bone marrow/g,'骨髓').replace(/blood vessel/g,'血管')
 return terms.flatMap((line,i)=>line.split('|').some(x=>new RegExp('(?<![a-z])'+x+'(?![a-z])','i').test(norm))?[HISTO_TOPICS[i]]:[])
}
export function suggestUnit(s:Spec,all:Spec[],points:Point[],evidence:{page?:string;ocr?:string;match?:string;feature?:number[];peers?:{unit:string;feature:number[]}[]}={}){
 const weights=new Map<string,Map<string,number>>()
 function add(label:string,n:number,raw?:string,explicit=false){
  if(!raw)return
  const list=explicit&&assignedUnit(raw)?[canonicalUnit(raw)]:s.courseId==='histology'?inferUnit(raw):[]
  for(const key of list){
   const hits=weights.get(key)||new Map<string,number>()
   hits.set(label,n/list.length);weights.set(key,hits)
  }
 }
 add('同圖索引',9,evidence.page);add('教材檔名',4,s.sourceMaterialTitle);add('資料夾',3,s.sourceFolderPath)
 add('匯入建議',3,s.suggestedUnitName);add('原頁文字',4,evidence.ocr)
 for(const x of all)if(x.id!==s.id&&s.courseId===x.courseId&&s.sourceMaterialId&&x.sourceMaterialId===s.sourceMaterialId&&s.sourcePageOrSlideNum&&x.sourcePageOrSlideNum&&assignedUnit(x.unitName)){
  const d=Math.abs(x.sourcePageOrSlideNum-s.sourcePageOrSlideNum)
  if(d<=1)add(d?'相鄰原頁':'同教材同頁',d?1:5,x.unitName,true)
 }
 for(const p of points)if(p.specimenId===s.id&&p.courseId===s.courseId&&p.imageVersionHash===s.sha256&&p.verificationStatus==='verified')add('已核針點',7,p.topic||p.unitName,true)
 if(evidence.feature?.length){
  const f=evidence.feature
  const nearest=(evidence.peers||[]).filter(x=>x.feature.length===f.length).map(x=>({x,d:x.feature.reduce((a,b,i)=>a+Math.abs(b-f[i]),0)/f.length})).sort((a,b)=>a.d-b.d).slice(0,3)
  if(nearest.length===3&&nearest.every(r=>r.d<12&&r.x.unit===nearest[0].x.unit))add('近似圖色調與紋理',.5,nearest[0].x.unit,true)
 }
 add('跨圖模型',2,evidence.match)
 const sorted=[...weights].map(([unit,items])=>({unit,via:[...items.keys()],score:[...items.values()].reduce((a,b)=>a+b,0)})).sort((a,b)=>b.score-a.score)
 const a=sorted[0],diff=(a?.score||0)-(sorted[1]?.score||0)
 return {unit:a?.unit||'',level:!a?'缺證據':diff<2?'低或衝突':a.score>=7&&diff>=4?'高':'中',via:sorted.map(z=>z.unit+' · '+z.via.join(' / ')).join('；')}
}
export function simplify(m:Rect[],tips:{u:number;v:number}[]){
 const unique=m.filter((b,i)=>!m.some((a,j)=>j!==i&&a.u<=b.u&&a.v<=b.v&&a.u+a.w>=b.u+b.w&&a.v+a.h>=b.v+b.h&&(a.w*a.h>b.w*b.h||j<i)))
 const lines=unique.slice().sort((a,b)=>a.v-b.v||a.u-b.u)
 // Combine only short gaps in a single line. Never remove original pixels.
 const merged:Rect[]=[]
 for(const b of lines){
  const a=merged.find(t=>Math.abs(t.v-b.v)<.002&&Math.abs(t.h-b.h)<.003&&Math.max(t.u,b.u)-Math.min(t.u+t.w,b.u+b.w)<.004)
  if(a){
   const u=Math.min(a.u,b.u),v=Math.min(a.v,b.v)
   const join={u,v,w:Math.max(a.u+a.w,b.u+b.w)-u,h:Math.max(a.v+a.h,b.v+b.h)-v}
   if(join.w*join.h<=a.w*a.h+b.w*b.h+.00018&&!tips.some(t=>covers(join,t,.009))){
    merged[merged.indexOf(a)]=join;continue
   }
  }
  merged.push(b)
 }
 const result=coalesce(merged,tips)
 return {unique:unique.length,lines:merged.length,result}
}
export function texture(img:HTMLImageElement){
 const c=document.createElement('canvas');c.width=c.height=144
 const g=c.getContext('2d')!
 g.drawImage(img,0,0,144,144)
 const data=g.getImageData(0,0,144,144).data
 const feature:number[]=[],boxes:Rect[]=[]
 let min=255,max=0,detail=0
 for(let y=0;y<6;y++)for(let x=0;x<6;x++){
  let chroma=0,ink=0,grad=0
  for(let j=0;j<24;j++)for(let i=0;i<24;i++){
   const k=4*((24*y+j)*144+24*x+i),r=data[k],b=data[k+2],green=data[k+1]
   chroma+=Math.max(r,b,green)-Math.min(r,b,green)
   const v=(r+green+b)/3
   min=Math.min(v,min);max=Math.max(v,max)
   if(v<205)ink++
   if(i)grad+=Math.abs(green-data[k-3])
  }
  feature.push(Math.round(chroma/576),Math.round(ink/5.76),Math.round(grad/576))
  if(grad>3200)detail++
  if((chroma>7000||grad>6500)&&ink>15&&ink<565)boxes.push({u:x/6,v:y/6,w:1/6,h:1/6})
 }
 const crops:Rect[]=[]
 while(boxes.length){
  const group=[boxes.pop()!]
  for(const a of group)for(let i=boxes.length-1;i>=0;i--)if(Math.hypot(boxes[i].u-a.u,boxes[i].v-a.v)<.18)group.push(...boxes.splice(i,1))
  const u=Math.min(...group.map(x=>x.u)),v=Math.min(...group.map(x=>x.v))
  crops.push({u,v,w:Math.max(...group.map(x=>x.u))+1/6-u,h:Math.max(...group.map(x=>x.v))+1/6-v})
 }
 return {feature,crops:crops.sort((a,b)=>b.w*b.h-a.w*a.h),kind:max-min<6?'疑似空白':max-min<72?'低對比':crops.length>1?'多圖或分散區':crops.length&&crops[0].w*crops[0].h<.26?'小型嵌圖':crops.length?'組織區候選':detail?'疑似題目或大綱':'疑似純文字或空白'}
}
export function unionArea(m:Rect[]){
 const xs=[...new Set(m.flatMap(b=>[b.u,b.u+b.w]))].sort((a,b)=>a-b)
 let total=0
 const sorted=m.slice().sort((a,b)=>a.v-b.v)
 for(let i=1;i<xs.length;i++){
  let end=0
  for(const b of sorted)if(b.u<xs[i]&&b.u+b.w>xs[i-1]){
   total+=(xs[i]-xs[i-1])*Math.max(0,b.v+b.h-Math.max(end,b.v))
   end=Math.max(end,b.v+b.h)
  }
 }
 return 100*total
}
