import Dexie from 'dexie'
import type {Question,KnowledgePoint} from '../types/models'
import {terms,scanStem} from './stemLinks'
import {hash} from './privateBook'

const aliases=[
 '粒線體dna|粒線體去氧核糖核酸|mitochondrial dna|mtdna',
 'dna連接酶|dna ligase|dna接合酶','dna聚合酶|dna polymerase|dna多聚酶',
 '限制酶|限制性內切酶|restriction endonuclease|restriction enzyme',
 '核小體|nucleosome|nucleosomes','拓撲異構酶|拓樸異構酶|topoisomerase',
 'dna甲基化|dna methylation','dna超螺旋|dna supercoiling',
 '常染色質|真染色質|euchromatin','綠色螢光蛋白|green fluorescent protein',
 'pcr|聚合酶連鎖反應|聚合酵素鏈鎖反應|polymerase chain reaction',
 'sanger定序|桑格定序|sanger sequencing|chain termination sequencing',
 'dna變性|dna denaturation','dna損傷|dna damage','質體載體|plasmid vector',
 '糖苷鍵|糖苷結合|glycosidic bond','鹼基配對|base pairing',
 '基因治療|gene therapy','基因編輯|gene editing|genome editing',
 '環腺苷酸|cyclic amp|camp','胰島素受體|insulin receptor','核受體|nuclear receptor',
 '脂蛋白|lipoprotein','致癌基因|oncogene','血清素|serotonin','心磷脂|cardiolipin',
 '粗糙內質網|rough endoplasmic reticulum','染色質|chromatin',
 '氧化壓力|oxidative stress','次級主動運輸|secondary active transport','膜蛋白|membrane protein',
 '囊性纖維化|cystic fibrosis','高雪氏症|gaucher disease','視紫質|rhodopsin',
 '青黴素|penicillin','細胞色素p450|cytochrome p450|cytochrome p-450',
 '電子傳遞鏈|electron transport chain','去胺反應|deamination','端粒酶|telomerase',
 '端粒|telomere','內含子|intron','核苷酸|nucleotide','細胞凋亡|apoptosis',
 '組織相容性複合體|major histocompatibility complex',
 '脂質體|liposome','蛋白激酶|protein kinase','g蛋白|g protein',
 '葡萄糖轉運蛋白|glucose transporter','酵母人工染色體|yeast artificial chromosome'
].map(row=>row.split('|'))
const normal=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
export function bilingual(points:KnowledgePoint[]){
 return points.map(p=>{
  const names=[p.titleZh,p.titleEn,...(p.keyTermsEn||[])].filter(Boolean).map(normal)
  return {...p,keyTermsEn:[...new Set([...names,...aliases.filter(a=>a.some(n=>names.includes(n))).flat()])]}
 })
}
// Compare short, stem-only contexts. Ignore frequent exam boilerplate and never index answers.
// Share semantic features across languages, with word boundaries for Latin terms.
const concepts=aliases.map(group=>({
 label:group[0],patterns:group.map(v=>new RegExp('(?<![a-z0-9])'+v.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')+'(?![a-z0-9])'))
}))
export function tokens(text:string){
 let canonical=normal(text)
 const found=new Set<string>()
 for(const c of concepts){
  for(const re of c.patterns){
   if(!re.test(canonical))continue
   found.add(c.label)
   canonical=canonical.replace(re,' ')
  }
 }
 const words=canonical.replace(/下列|何者|有關|敘述|關於|何種|正確|錯誤|which|following|what|with|from|that|these/g,' ')
 const result=new Set(words.match(/[a-z][a-z0-9-]{3,}/g)||[])
 for(const z of words.match(/[\u3400-\u9fff]{3,}/g)||[])for(let i=2;i<z.length;i++)result.add(z.slice(i-2,i+1))
 for(const label of found)result.add(label)
 return result
}
export function contextModel(examples:Question[]){
 const docs=examples.filter(q=>q.sourceCategory==='school_past'&&q.knowledgePointIds.length===1)
  .map(q=>({id:q.knowledgePointIds[0],features:tokens(q.stem)}))
 const df=new Map<string,number>()
 for(const doc of docs)for(const word of doc.features)df.set(word,(df.get(word)||0)+1)
 const weight=(w:string)=>Math.log(1+(docs.length+1)/(1+(df.get(w)||0)))**2
 const norm=(v:Set<string>)=>Math.sqrt([...v].reduce((s,w)=>s+weight(w),0))
 const index=docs.map(d=>({...d,size:norm(d.features)}))
 return (stem:string)=>{
  const v=tokens(stem),size=norm(v)
  const scores=new Map<string,{id:string;term:string;score:number}>()
  for(const d of index){
   const shared=[...d.features].filter(w=>v.has(w))
   if(shared.length<2||!shared.some(w=>w.length>=5||/[\u3400-\u9fff]/.test(w)))continue
   const score=shared.reduce((s,w)=>s+weight(w),0)/(size*d.size)
   if(score>=.53&&score>(scores.get(d.id)?.score||0))
    scores.set(d.id,{id:d.id,term:shared.sort((a,b)=>weight(b)-weight(a))[0],score})
  }
  return [...scores.values()].sort((a,b)=>b.score-a.score).slice(0,2)
 }
}
type Hit={id:string;term:string;score?:number;vector?:boolean}
type Vector=Map<string,number>
// Sparse positive pointwise mutual information over stem contexts. No options or key data.
export async function distributional(bank:Question[],signal:AbortSignal){
 const docs:{q:Question;words:string[]}[]=[]
 const df=new Map<string,number>()
 for(const [i,q] of bank.entries()){
  if(i%150===0){signal.throwIfAborted();await new Promise(r=>setTimeout(r,0))}
  const words=[...tokens(q.stem)].slice(0,64)
  docs.push({q,words})
  for(const t of words)df.set(t,(df.get(t)||0)+1)
 }
 const generic=new Set('cell cells human plasma blood following correct incorrect statement statements protein proteins function during false true about these most which molecular structure would best found normal related'.split(' '))
 const eligible=(t:string)=>!generic.has(t)&&df.get(t)!>=2&&df.get(t)!<=docs.length*.15
 const pairs=new Map<string,Vector>()
 for(const [i,d] of docs.entries()){
  if(i%180===0){signal.throwIfAborted();await new Promise(r=>setTimeout(r,0))}
  d.words=d.words.filter(eligible)
  for(const t of d.words){
   let row=pairs.get(t)
   if(!row){row=new Map();pairs.set(t,row)}
   for(const u of d.words)if(t!==u)row.set(u,(row.get(u)||0)+1)
  }
 }
 for(const [t,row] of pairs)for(const [u,n] of row){
  const value=Math.log(n*docs.length/(df.get(t)!*df.get(u)!))
  if(n<2||value<=0)row.delete(u)
  else row.set(u,value)
 }
 function encode(words:string[]){
  const v:Vector=new Map()
  for(const w of words)for(const [u,x] of pairs.get(w)||[])v.set(u,(v.get(u)||0)+x)
  const norm=Math.hypot(...v.values())
  for(const [u,x] of v)v.set(u,x/norm)
  return v
 }
 const byId=new Map(docs.map(d=>[d.q.id,d.words]))
 const examples=docs.filter(d=>d.q.sourceCategory==='school_past'&&d.q.knowledgePointIds.length===1)
  .map(d=>({id:d.q.knowledgePointIds[0],v:encode(d.words),words:d.words}))
 return (id:string):Hit[]=>{
  const words=byId.get(id)||[]
  const v=encode(words)
  if(v.size<4)return []
  const best=new Map<string,Hit>()
  for(const e of examples){
   // A single ambiguous word can dominate all neighbour dimensions.
   // Require two non-overlapping lexical anchors in the actual stems.
   const anchors=e.words.filter(t=>words.includes(t)&&pairs.get(t)?.size)
   const independent=anchors.some((a,i)=>anchors.slice(i+1).some(b=>
    !a.includes(b)&&!b.includes(a)&&(!/[\u3400-\u9fff]/.test(a)||![...b].some(ch=>a.includes(ch)))))
   if(!independent)continue
   let score=0,n=0,peak=0
   for(const [word,x] of e.v){
    const product=x*(v.get(word)||0)
    if(product>0){score+=product;n++}
    peak=Math.max(peak,product)
   }
   if(n>=4&&peak<score*.6&&score>=.70&&score>(best.get(e.id)?.score||0))best.set(e.id,{id:e.id,term:anchors[0],score,vector:true})
  }
  const ranked=[...best.values()].sort((a,b)=>b.score!-a.score!)
  return ranked.length&&ranked[0].score!-(ranked[1]?.score||0)>=.08?[ranked[0]]:[]
 }
}
type Row={qid:string;matches:Hit[]}
const cache=new Dexie('ma-stem-candidates-v1')
cache.version(1).stores({batches:'[owner+digest]'})
const table=cache.table<{owner:string;digest:string;rows:Row[]},[string,string] >('batches')
export async function candidates(bank:Question[],points:KnowledgePoint[],owner:string,signal:AbortSignal,progress:(n:number)=>void){
 const targets=bank.filter(q=>q.sourceCategory==='moex_official'&&!q.knowledgePointIds.length)
 const references=bank.filter(q=>q.sourceCategory==='school_past')
 const dict=terms(bilingual(points))
 const infer=contextModel(references)
 let vector:Awaited<ReturnType<typeof distributional>>|undefined
 const corpus=await hash(JSON.stringify(targets.map(q=>[q.id,q.stem])))
 const version=await hash(JSON.stringify([4,corpus,aliases,dict.map(t=>[t.id,t.term]),references.map(q=>[q.knowledgePointIds,q.stem])]))
 const output:Row[]=[]
 let reused=0
 for(let i=0;i<targets.length;i+=40){
  progress(i)
  await new Promise(r=>setTimeout(r,0))
  signal.throwIfAborted()
  const block=targets.slice(i,i+40)
  const digest=await hash(version+JSON.stringify(block.map(q=>[q.id,q.stem])))
  const saved=await table.get([owner,digest])
  if(saved){output.push(...saved.rows);reused+=block.length;continue}
  vector??=await distributional([...references,...targets],signal)
  const rows:Row[]=[]
  for(const q of block){
   const direct=scanStem(normal(q.stem),dict)
   const matches=[...direct,...infer(q.stem).filter(t=>!direct.some(x=>x.id===t.id))]
   for(const m of vector(q.id))if(!matches.some(x=>x.id===m.id))matches.push(m)
   if(matches.length)rows.push({qid:q.id,matches})
  }
  await table.put({owner,digest,rows})
  output.push(...rows)
 }
 return {output,reused,total:targets.length}
}
