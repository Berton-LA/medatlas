import {digest,sourceLink,type Lecture} from './media15'
import {synonyms} from './lectureStudy'
import {getExpectedMaterialAccountKey} from './driveAction'

const fold=(s:string)=>s.normalize('NFKC').toLowerCase().trim()
export function searchCues(v:Lecture,raw:string){
 const q=fold(raw)
 if(!q)return []
 const words=synonyms.find(g=>g.includes(q))||[q]
 function excerpt(text:string){
  const normalized=text.normalize('NFKC'),low=normalized.toLowerCase()
  const start=words.map(w=>({at:low.indexOf(w),w})).filter(h=>h.at>=0).sort((a,b)=>a.at-b.at)[0]
  if(!start)return
  const lo=Math.max(0,start.at-34),hi=start.at+start.w.length+45
  return (lo?'…':'')+normalized.slice(lo,hi)+(hi<normalized.length?'…':'')
 }
 return v.segments.flatMap(s=>{
  const edited=s.textEdited&&excerpt(s.textEdited),original=excerpt(s.textOriginal)
  return edited||original?[{s,version:edited?'校正版':'原稿',snippet:edited||original}]:[]
 })
}
export function stableCode(input:string){
 const page=sourceLink(input)
 const match=/^https:\/\/eclass\.ndmutsgh\.edu\.tw\/((?:course|media|lesson|video|courseMaterial)\/[1-9]\d{0,12}(?:\/(?:media|lesson|video|material)\/[1-9]\d{0,12})?)\/?$/.exec(page)
 return match?.[1]||''
}
export function fromCode(code:string){
 const url='https://eclass.ndmutsgh.edu.tw/'+code
 return code&&stableCode(url)===code?url:''
}
export const profile=()=>getExpectedMaterialAccountKey()||'local'
export {onPhone} from './platform'
export async function sourceKey(v:Lecture,account:string){
 return 'ma-source-155-'+await digest(JSON.stringify([account,v.id]))
}
export function lectureKey(v:Lecture){return JSON.stringify([profile(),v.id,v.lecture.version])}
export const returnSearch=new Map<string,{query:string;id:string;offset:number;limits:Record<string,number>;time?:number}>()
