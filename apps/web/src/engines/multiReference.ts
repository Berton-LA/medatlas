import {centered} from './fieldConsensus'
import {dot,fields,rank,similarHash,unit,type View,type Ref,type Match} from './tissueMatch'

// Pool the whole and central fields separately from local maxima. A small
// discriminative patch is insufficient for promotion to a tissue candidate.
function overview(views:View[]){
 const sum=new Float32Array(768)
 for(const {vec} of views.slice(0,2))for(let i=0;i<sum.length;i++)sum[i]+=vec[i]
 return new Float32Array([...unit(sum.slice(0,384)),...unit(sum.slice(384))])
}
function overviewRank(views:View[],refs:Ref[]){
 const vector=overview(views)
 return refs.map(r=>({r,score:dot(vector,overview(r.views))/2})).sort((a,b)=>b.score-a.score)
}
function different(a:Ref,b:Ref){
 return a.hash!==b.hash&&!similarHash(a.perceptual,b.perceptual)
}
function otherPage(a:Ref,b:Ref){
 return different(a,b)&&(a.book!==b.book||a.page!==b.page)
}

// At each scale let each picture (or page) contribute only its best view.
// Keep classes with fewer examples in the competition at full strength.
function vote(views:View[],refs:Ref[],label:string,n:1|2|3){
 const byPage=n===2
 const groups=new Map<string,Map<string,number[]>>()
 for(const ref of refs){
  const book=groups.get(ref.label)??new Map<string,number[]>()
  const key=byPage?ref.book+'#'+ref.page:ref.hash
  const scores=book.get(key)??views.map(()=>-2)
  for(const [i,v] of views.entries())for(const other of ref.views){
   scores[i]=Math.max(scores[i],dot(v.vec,other.vec)/2)
  }
  book.set(key,scores);groups.set(ref.label,book)
 }
 if((groups.get(label)?.size??0)<n)return
 const table=Array.from(groups,([name,items])=>{
  const local=views.map((_,i)=>{
   const best=Array.from(items.values(),v=>v[i]).sort((a,b)=>b-a).slice(0,n)
   return best.reduce((a,b)=>a+b,0)/best.length
  })
  return {name,local,mean:local.reduce((a,b)=>a+b,0)/views.length}
 }).sort((a,b)=>b.mean-a.mean)
 const lead=table.find(t=>t.name===label),rest=table.filter(t=>t.name!==label)
 if(!lead||!rest.length)return
 return {gap:lead.mean-rest[0].mean,mean:lead.mean,
  votes:lead.local.filter((x,i)=>rest.every(c=>x>c.local[i])).length}
}

function tissueAgreement(views:View[],refs:Ref[],z:View[],bank:Ref[],raw:Match,m:Match){
 if(raw.score-raw.other<.015||m.score-m.other<.03)return false
 const wide=overviewRank(z,bank)
 const rival=wide.find(a=>a.r.label!==raw.label)
 if(!rival||wide[0].r.label!==raw.label||wide[0].score-rival.score<.04)return false
 const top=bank.find(r=>r.id===m.ref)!
 const second=vote(z,bank.filter(r=>different(top,r)),m.label,1)
 if(!second||second.votes<6)return false
 if(raw.votes>=9&&m.votes>=9&&raw.score>=.85&&m.score>=.60){
  const a=vote(views,refs,m.label,2),b=vote(z,bank,m.label,2)
  return !!a&&!!b&&a.votes>=9&&b.votes>=9&&a.mean>=.80&&a.gap>=.015&&b.gap>=.06
 }
 // Heterogeneous field: check the top three photographs at each scale,
 // then verify that the winner survives removing its entire leading page.
 if(m.votes<7||m.score<.55||wide[1]?.r.label!==m.label)return false
 const drop=bank.filter(r=>otherPage(r,top))
 const third=rank(z,drop)
 if(!third||third.label!==m.label||third.votes<6||third.score-third.other<.02)return false
 const support=refs.filter(r=>r.label===m.label)
 if(new Set(support.map(r=>r.book+'#'+r.page)).size<3||support.some((r,i)=>support.slice(i+1).some(t=>!different(t,r))))return false
 const a=vote(views,refs,m.label,3),b=vote(z,bank,m.label,3)
 return !!a&&!!b&&a.votes>=8&&b.votes>=8&&a.gap>=.015&&b.gap>=.05
}

// Existing high-confidence matches must also withstand the larger set of
// competitors. A failure here vetoes the suggestion, never relabels it.
export function corroborated(views:View[],refs:Ref[],label:string){
 if(!refs.some(r=>r.auxiliary))return true
 const raw=rank(views,refs)
 if(!raw||raw.label!==label||raw.votes<6)return false
 try{
  const {z,bank}=centered(views,refs)
  const m=rank(z,bank)
  return !!m&&m.label===label&&m.votes>=7&&m.score>=.60&&m.score-m.other>=.05
 }catch{return false}
}

// Separate verifier, never an override of a competing accepted label.
// No source table, exam answer, filename or query ID enters the vote.
export function multiReference(views:View[],refs:Ref[],localCells:number,localOnly=false):Match|undefined{
 if(views.length!==11||!refs.some(r=>r.auxiliary)||new Set(refs.map(r=>r.book)).size<3)return
 const unique:Ref[]=[]
 for(const r of refs){
  if(!unique.some(a=>r.label===a.label&&!different(a,r)))unique.push(r)
 }
 refs=unique
 const raw=rank(views,refs)
 if(!raw||raw.score<.80)return
 const blood=raw.label==='Blood smear'
 if(localOnly&&(!blood||localCells<2))return
 if(!blood&&!['Small intestine','Esophagus','Liver','Pancreas','Skeletal muscle','Cardiac muscle','CNS nervous tissue','Dorsal root ganglion'].includes(raw.label))return
 const top=refs.find(r=>r.id===raw.ref)
 if(!top||!refs.some(r=>r.label===raw.label&&otherPage(r,top)))return
 try{
  const {z,bank}=centered(views,refs)
  const m=rank(z,bank)
  if(!m||m.label!==raw.label)return
  if(!blood){
   if(!tissueAgreement(views,refs,z,bank,raw,m))return
   return {...raw,reason:'',review:'ensemble',rect:fields[0],
    consensus:{score:m.score,gap:m.score-m.other,votes:m.votes}}
  }
  if(raw.votes<8||m.score<.60||m.votes<10||m.score-m.other<.08)return
  const wide=overviewRank(views,refs),residual=overviewRank(z,bank)
  const runner=residual.find(a=>a.r.label!==raw.label)
  if(!runner||residual[0].r.label!==raw.label||residual[0].score-runner.score<.05)return
  const sibling=wide.find(a=>different(a.r,wide[0].r))
  if(wide[0].r.label!==raw.label||!sibling||sibling.r.label!==raw.label||sibling.score<.75)return
  const best=refs.find(r=>r.id===m.ref)!
  const second=rank(z,bank.filter(r=>otherPage(best,r)))
  if(!second||second.label!==raw.label||second.votes<6)return
  if(!localCells&&(raw.votes<10||m.votes<10||raw.score-raw.other<.05))return
  return {...raw,reason:'',review:localOnly?'local':'ensemble',rect:fields[0],
   consensus:{score:m.score,gap:m.score-m.other,votes:m.votes}}
 }catch{return}
}
