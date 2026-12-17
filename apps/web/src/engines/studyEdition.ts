import {hash,type Passage} from './privateBook'
export async function applyEdition(parts:Passage[],file:string){
 const {format,entries}=JSON.parse(file)
 if(format!=='study-edition-v1'||!Array.isArray(entries)||!parts.length||entries.length!==parts.length)throw Error('請先開啟對應的原文章節')
 const index=new Map(entries.map(r=>[r.digest,r]))
 if(index.size!==parts.length)throw Error('段落重複')
 return Promise.all(parts.map(async p=>{
  const row=index.get(await hash(p.original.replace(/\r/g,'')))
  if(!row||!['guide','body','recall','term'].every(k=>typeof row[k]==='string'&&row[k].trim()&&row[k].length<=800))throw Error('原文或段落不符，未套用')
  const {guide,body,recall,term}=row
  return {...p,verified:false,lesson:{...p.lesson,draft:{guide,body,recall,term,quote:p.original.slice(0,120)}}}
 }))
}
