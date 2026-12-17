import type {Passage} from './privateBook'

export function studyIndex(parts:Passage[]){
 const terms=new Map<string,{word:string;indices:number[]}>()
 const highlights:{index:number;at:string;context:string[]}[]=[]
 const guide:{index:number;heading:string}[]=[]
 for(const [index,p] of parts.entries()){
  const heading=p.original.split(/\r?\n|。/).map(x=>x.trim()).find(x=>x.length>=4)
  if(heading&&p.refs.some(r=>r.page||/^頁 /.test(r.at)))guide.push({index,heading:heading.slice(0,88)})
  for(const r of p.refs){
   if(r.seconds!=null&&r.at.includes('（待核對）')){
    highlights.push({index,at:r.at,context:r.context||[p.original]})
   }
  }
  const seen=new Set<string>()
  for(const word of p.original.match(/\b[A-Za-z][A-Za-z0-9-]{2,30}\b/g)||[]){
   if(!/^[A-Z][A-Z0-9-]{2,}$/.test(word)&&!/(?:ase|osis|itis|emia|genesis|cyte|protein|synthesis|receptor|kine|globulin|ation|lysis)$/i.test(word))continue
   const key=word.toLowerCase()
   if(seen.has(key)||/^(the|and|for|are|was|with|this|that|from|case|base|phase|please|these|those|copyright|all|figure|chapter|page|pdf)$/.test(key))continue
   seen.add(key)
   const term=terms.get(key)||{word,indices:[]}
   term.indices.push(index);terms.set(key,term)
  }
 }
 return {guide,highlights,cards:[...terms.values()].filter(t=>t.indices.length>=2).sort((a,b)=>b.indices.length-a.indices.length).slice(0,24)}
}
