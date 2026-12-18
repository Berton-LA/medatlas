import type {KnowledgePoint,Question} from '../types/models'
export function terms(points:KnowledgePoint[]){
 const names=new Map<string,Set<string>>()
 for(const p of points)for(const value of [p.titleZh,p.titleEn,...(p.keyTermsEn||[])]){
  const term=value?.normalize('NFKC').trim().toLowerCase()
  if(!term||term.length>90||term.length<(/[\u3400-\u9fff]/.test(term)?3:4))continue
  if(!names.has(term))names.set(term,new Set())
  names.get(term)!.add(p.id)
 }
 return [...names].filter(([,ids])=>ids.size===1).map(([term,ids])=>({
  id:[...ids][0],term,pattern:new RegExp('(?:^|[^a-z0-9])'+term.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&')+'(?![a-z0-9])')
 }))
}
export function scanStem(text:string,dictionary:ReturnType<typeof terms>){
 const normalized=text.normalize('NFKC').toLowerCase()
 return dictionary.filter(x=>normalized.includes(x.term)&&x.pattern.test(normalized)).map(({term,id})=>({term,id}))
}
export async function linkBatch(questions:Question[],points:KnowledgePoint[],signal:AbortSignal,progress:(n:number)=>void){
 const dict=terms(points)
 const rows=[]
 for(const [i,q] of questions.entries()){
  if(i%30===0){progress(i);await new Promise(r=>setTimeout(r,0))}
  signal.throwIfAborted()
  const matches=scanStem(q.stem,dict)
  if(matches.length)rows.push({qid:q.id,matches})
 }
 return rows
}
