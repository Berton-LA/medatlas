import {type Rect,type Spec,type Target,emptyPoint} from './atlasTargets'
import {fingerprint} from './atlasScan'
import {norm} from './labReview'

export const weights='3afdc8bc63b50558d6e5770f5b799bb82455c2311183a2de43803f343a29d917'
export const url='https://huggingface.co/Xenova/dinov2-small/resolve/c2bb04a51fab207c420665f1946016107bffc701/onnx/model_quantized.onnx'
export const version='dinov2-s14-q8-r1'
export type Vec=Float32Array
export type View={rect:Rect;vec:Vec}
export type Ref={auxiliary?:boolean;extension?:boolean;id:string;book:string;file:string;page:number;hash:string;perceptual:string;label:string;views:View[]}
export type Spot={name:string;rect:Rect;kind:'label'|'arrow'}
export type Page={page:number;label:string;title:string;images:{hash:string;spots:Spot[]}[]}
export type Citation=Pick<Ref,'file'|'book'|'page'|'hash'|'label'>
export type Library={citations?:Citation[];id:string;scope:string;book:string;file:string;version:string;pack?:string;pages:Page[];refs:Ref[];revision:string}
export type Match={evidence?:string;review?:'ensemble'|'local';consensus?:{score:number;gap:number;votes:number};label:string;page:number;score:number;other:number;votes:number;index:number;rect:Rect;reason:string;ref:string}
export type Finding={citation?:Citation;algorithm?:number;recheck?:Match;id:string;scope:string;fingerprint:string;specimen:string;library:string;match?:Match;reason:string;targets:Target[];seconds:number}

export const fields:Rect[]=[{u:0,v:0,w:1,h:1},{u:.15,v:.15,w:.7,h:.7},
 ...[0,.25,.5].flatMap(u=>[0,.25,.5].map(v=>({u,v,w:.5,h:.5})))]
export const labelKey=(s:string)=>norm(s).replace(/[\s.,，。]/gu,'')
export function titleLabels(pages:{page:number;lines:string[]}[]){
 const map=new Map<string,Set<string>>()
 const labels:[RegExp,string][]=[
  [/\b(?:hyaline cartilage)\b|透明軟骨|玻璃軟骨/i,'Hyaline cartilage'],
  [/\belastic cartilage\b|彈性軟骨/i,'Elastic cartilage'],
  [/\b(?:fibrocartilage|fibrous cartilage)\b|纖維軟骨/i,'Fibrocartilage'],
  [/\bground (?:section of )?(?:compact )?bone\b|骨磨片/i,'Ground bone'],
  [/\b(?:decalcified bone|bone,?\s*decalcified)\b|脫鈣骨/i,'Decalcified bone'],
  [/\bendochondral (?:ossification|bone formation)\b|軟骨內骨化/i,'Endochondral ossification'],
  [/\bintramembranous ossification\b|膜內骨化/i,'Intramembranous ossification'],
  [/\bskeletal muscle\b|骨骼肌/i,'Skeletal muscle'],[/\bsmooth muscle\b|平滑肌/i,'Smooth muscle'],
  [/\bcardiac muscle\b|心肌/i,'Cardiac muscle'],[/\badipose tissue\b|脂肪組織/i,'Adipose tissue'],
  [/\bperipheral nerve\b|周邊神經/i,'Peripheral nerve']
 ]
 function identify(t:string){
  const hits=labels.filter(([re])=>re.test(t))
  return hits.length===1?hits[0][1]:''
 }
 function ids(t:string){
  const m=t.match(/\bslides?\s*(?:no\.?|#)?\s*(\d+(?:(?:\s*,\s*|\s+and\s+)\d+)*)/i)
  return m?.[1].match(/\d+/g)?.map(x=>String(+x))||[]
 }
 function link(no:string,label:string){
  if(!label)return
  if(!map.has(no))map.set(no,new Set())
  map.get(no)!.add(label)
 }
 for(const p of pages){
  for(const t of p.lines){
   const m=t.match(/^\s*0*(\d{2,4})\s+(.{2,105})$/)
   if(m)link(String(+m[1]),identify(m[2]))
  }
  const line=p.lines.find(t=>/slides?\s*(?:no\.?|#)?\s*\d+/i.test(t))
  if(line)for(const n of ids(line))link(n,identify(line))
 }
 return pages.map(p=>{
  const t=p.lines.find(l=>/slides?\s*(?:no\.?|#)?\s*\d+/i.test(l))||p.lines[0]||''
  const choices=new Set<string>()
  for(const n of ids(t))for(const label of map.get(n)||[])choices.add(label)
  const direct=identify(t)||identify(p.lines[0]||'')
  if(direct)choices.add(direct)
  return choices.size===1?[...choices][0]:''
 })
}
export function similarHash(a:string,b:string){
 if(![a,b].every(x=>/^[\da-f]{16}$/i.test(x)))return false
 return (BigInt('0x'+a)^BigInt('0x'+b)).toString(2).replaceAll('0','').length<=6
}
export function excludeRefs(lib:Library,hash:string,dhash:string){
 const key=(book:string,page:number)=>book+'#'+page
 const same=new Set(lib.pages.filter(p=>p.images.some(im=>im.hash===hash)).map(p=>key(lib.book,p.page)))
 const packByHash=new Map(lib.refs.filter(r=>r.id?.startsWith('pack-')).map(r=>[r.hash,r]))
 for(const r of lib.refs)if(r.hash===hash||similarHash(r.perceptual,dhash))same.add(key(r.book,r.page))
 return lib.refs.filter(r=>!same.has(key(r.book,r.page))&&(r.id?.startsWith('pack-')||packByHash.get(r.hash)?.label!==r.label)&&labelKey(r.label)&&
  (!r.id?.startsWith('pack-')||!lib.refs.some(t=>!t.id?.startsWith('pack-')&&t.hash===r.hash&&t.label!==r.label)))
}
export function unit(x:Vec){
 const len=Math.hypot(...x)
 if(!Number.isFinite(len)||len<=1e-8)throw Error('特徵失效，請更換圖片')
 const normalized=new Float32Array(x.length)
 for(let i=0;i<x.length;i++)normalized[i]=x[i]/len
 return normalized
}
export function vector(tokens:Vec){
 if(tokens.length!==257*384)throw Error('模型特徵維度不符')
 const pooled=new Float32Array(384)
 for(let i=384;i<tokens.length;i++)pooled[i%384]+=tokens[i]/256
 return new Float32Array([...unit(tokens.slice(0,384)),...unit(pooled)])
}
export function dot(a:Vec,b:Vec,start=0,end=a.length){
 let sum=0
 for(let j=start;j<end;j++)sum+=a[j]*b[j]
 return sum
}
export function rank(views:View[],refs:Ref[],threeSites=false):Match|undefined{
 if(threeSites&&views.length!==9)return
 if(views.length<3||new Set(refs.map(r=>labelKey(r.label))).size<3)return
 const groups=new Map<string,{score:number;index:number;ref:Ref;local:number[]}>()
 const winners=[{score:-2,label:''},{score:-2,label:''}]
 for(const r of refs){
  const k=labelKey(r.label)
  const g=groups.get(k)||{score:-2,index:0,ref:r,local:views.map(()=>-2)}
  for(const [i,a] of views.entries())for(const b of r.views){
   if(a.vec.length!==768||b.vec.length!==768)throw Error('請重建特徵索引')
   const c=dot(a.vec,b.vec,0,384),p=dot(a.vec,b.vec,384),score=(c+p)/2
   if(c>winners[0].score)winners[0]={score:c,label:k}
   if(p>winners[1].score)winners[1]={score:p,label:k}
   if(score>g.score){g.score=score;g.ref=r;g.index=i}
   g.local[i]=Math.max(g.local[i],score)
  }
  groups.set(k,g)
 }
 // Three magnifications from the same centre count as one site. Apply the
 // original absolute score and margin to the mean across independent centres.
 if(threeSites)for(const g of groups.values()){
  g.score=[0,3,6].reduce((sum,i)=>sum+Math.max(...g.local.slice(i,i+3)),0)/3
 }
 const [a,b,...rest]=[...groups.values()].sort((x,y)=>y.score-x.score)
 const votes=a.local.filter((v,i)=>[b,...rest].every(t=>t.local[i]<v)).length
 const reason=a.score<.80?'相似度不足':a.score-b.score<.03?'前兩類過於接近':
  votes<Math.ceil(views.length*.5)?'多數視野不支持':winners.some(w=>w.label!==labelKey(a.ref.label))?'全局與局部特徵分歧':''
 // A whole-image win is not a coordinate. Select a smaller corroborating field
 // only when it independently prefers the same class.
 const best=views.map((v,i)=>({rect:v.rect,score:a.local[i],gap:a.local[i]-Math.max(...[b,...rest].map(t=>t.local[i]))}))
  .filter(v=>v.rect.w<1&&v.gap>.02&&v.score>=.72).sort((x,y)=>y.score-x.score)[0]
 const support=(g:typeof a)=>new Set(refs.filter(r=>labelKey(r.label)===labelKey(g.ref.label)).map(r=>r.book)).size
 const evidence=[a,b].map(g=>g.ref.label+' '+g.score.toFixed(3)+'（參考 '+support(g)+' 來源 · p.'+g.ref.page+'）').join(' / ')+
  ' · 差 '+(a.score-b.score).toFixed(3)+' · 全圖與局部特徵各支持 '+winners.map(x=>x.label).join(' / ')+' · 首類 '+votes+'/'+views.length+' 視野'
 return {evidence,label:a.ref.label,page:a.ref.page,ref:a.ref.id,score:a.score,other:b.score,votes,index:a.index,
  rect:best?.rect||fields[0],reason}
}
// The supplemental bank is a second opinion. It can add a new class only
// against all original competitors, and never override a strong disagreement.
export function supplement(views:View[],refs:Ref[]){
 if(!refs.some(r=>r.extension))return
 const m=rank(views,refs)
 if(m&&!m.reason&&m.votes>=10&&m.score-m.other>=.05&&refs.some(r=>r.id===m.ref&&r.extension)&&m.label!=='Decalcified bone')return m
}
export function candidate(s:Spec,lib:Library,name:string,page:number,rect:Rect,source:'view'|'label'|'arrow'|'focus',note:string,ref?:Citation):Target{
 const p=emptyPoint(s)
 const book=ref?.book||lib.book
 const originKey=JSON.stringify([version,s.id,s.sha256,book,source,labelKey(name),page,rect])
 return {...p,id:'ref-'+originKey,origin:source==='view'||source==='focus'?'ai_suggested':'textbook_extension',nameEn:/[\u3400-\u9fff]/.test(name)?'':name,nameZh:/[\u3400-\u9fff]/.test(name)?name:'',
  sourceRef:ref?.file||lib.file,sourcePageNum:page,points:[],identificationClues:'',acceptedRegions:[],
  atlas:{...p.atlas!,originKey,source:source==='view'||source==='focus'?'model':undefined,tier:5,levels:[source==='view'?'tissue':'structure'],pixelProof:false,
   suggestion:{rect,source,book},note}}
}
export function currentFinding(f:Finding,s:Spec,lib?:Library){
 const expected=f.match?.label==='Blood smear'&&!f.reason&&!s.hasEmbeddedAnswerText?6:5
 return f.algorithm===expected&&f.library===lib?.revision&&f.specimen===s.id&&f.fingerprint===fingerprint(s)
}
