import type {Question,ExamPaper,Material,MaterialVersion,SyncEvent} from '../types/models'
import type {MaterialKnowledgeIndexRecord as Index} from '../db/medatlasDb'
import {expandMedicalQueryTerms} from './knowledgeIndexEngine'

export const topics=[
 ['MHC','主要組織相容性複合體','主要組織相容複合體','major histocompatibility complex'],['CD4','CD-4'],['CD8','CD-8'],['抗原呈現','抗原提呈','antigen presentation'],
 ['TAP1','TAP-1','TAP1/2','TAP 1'],['TAP2','TAP-2','TAP1/2','TAP 2'],
 ['CD74','CD-74','invariant chain','恆定鏈','不變鏈','Ii'],
 ['CLIP','class II-associated invariant chain peptide'],['HLA-DM','HLA DM','HLADM'],
 ['myoglobin','肌紅蛋白','肌紅素'],['hexokinase','己糖激酶'],['pyruvate kinase','丙酮酸激酶'],
 ['hemoglobin','血紅蛋白','血紅素']
]
export const clean=(s:string)=>s.normalize('NFKC').replace(/[‐‑–]/gu,'-').replace(/\s+/gu,' ').trim()
export function topic(raw:string){
 const name=clean(raw).toLowerCase()
 return topics.find(g=>g.some(t=>t.toLowerCase()===name))?.[0]||name
}
export function pattern(raw:string){
 const term=topic(raw)
 const list=topics.find(g=>g[0]===term)||[term,...expandMedicalQueryTerms(term).filter(t=>t.length>=3)]
 const aliases=list.filter(s=>s.length>=2&&s!=='Ii').map(s=>s.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&'))
 return new RegExp(aliases.length?'(?<![a-z0-9])('+aliases.join('|')+')(?![a-z0-9])':'(?!)','iu')
}
export function locate(text:string,key:string,rx=pattern(key)){
 const t=clean(text),m=rx.exec(t)
 const context=/MHC|HLA|CD74|antigen|invariant|抗原|免疫|胜肽|內體/i.test(t)
 if(topic(key)==='CLIP'&&!context)return
 const hit=m||(context&&topic(key)==='CD74'?/\bIi\b/.exec(t):undefined)
 if(!hit)return
 const start=hit.index,end=start+hit[0].length
 return {start,end,quote:t.slice(Math.max(0,start-60),end+90)}
}
export const qText=(q:Question)=>[q.stem,...q.options.map(o=>o.text)].join(' ')
export function official(q:Question,p?:ExamPaper){
 return !!p&&p.category==='moex'&&!p.holdoutForMock&&!p.isTestFixture&&p.id===q.examPaperId&&
  !q.isTestFixture&&q.sourceCategory==='moex_official'&&q.reviewStatus==='approved'&&!q.parentQuestionId
}
export type Page={slide?:boolean;material:string;title:string;kind:'共筆'|'教授簡報'|'待分類';version:string;sha:string;page:number;text:string;ocr:boolean}
export function pagesOf(m:Material,v?:MaterialVersion,idx?:Index):Page[]{
 if(m.isTestFixture||v?.isTestFixture||!v?.localBlob?.size||m.currentVersionId!==v.versionId||v.materialId!==m.id||!v.sha256||
   m.accessPolicy!=='downloadable'||m.classification==='campus_restricted'||m.classification==='view_only'||
   !['downloaded','parsed','synced_to_ipad','pending_sync'].includes(m.syncStatus))return []
 if(idx&&idx.status!=='indexed')return []
 const ix=idx?.materialId===m.id&&idx.contentSha256===v.sha256&&idx.status==='indexed'?idx:undefined
 const name=[m.title,ix?.category,ix?.folderPath].join(' ')
 const kind=/共筆|筆記|notes/i.test(name)?'共筆':/簡報|投影片|slides|教授/i.test(name)?'教授簡報':'待分類'
 return Object.values({...ix?.pageTextIndex,...v.pageTextIndex}).flatMap(p=>{
  if(!Number.isInteger(p.pageNum)||p.pageNum<1||p.pageNum>v.pageCount||!p.text?.trim())return []
  return [{slide:/\.pptx$/i.test(v.fileName),material:m.id,title:m.title,kind,version:v.versionId,sha:v.sha256,page:p.pageNum,text:p.text,ocr:p.source==='local_ocr'}]
 })
}
export type Link={
 question:string;revision:string;concept:string;material:string;version:string;sha:string;page:number
 start:number;end:number;proof:string;kind:Page['kind'];printed?:string;method:'text'|'ocr'
 action:'confirm'|'reject'|'revoke';parents:string[]
}
export type Edit=Link&{id:string;time:string}
export function links(events:SyncEvent[]){
 const seen=new Map<string,Edit>()
 for(const e of events){
  const r=(e.payload as {evidence?:Link})?.evidence
  if(e.entityType!=='coach'||!r||!['confirm','reject','revoke'].includes(r.action)||!Array.isArray(r.parents)||!r.parents.every(x=>typeof x==='string')||
    (r.printed!==undefined&&typeof r.printed!=='string')||!['共筆','教授簡報','待分類'].includes(r.kind)||
    ![r.question,r.concept,r.material,r.version,r.sha,r.proof,r.revision,r.kind,r.method].every(x=>typeof x==='string'&&x)||
    ![r.page,r.start,r.end].every(Number.isSafeInteger)||r.page<1||r.start<0||r.end<=r.start)continue
  seen.set(e.eventId,{...r,id:e.eventId,time:e.createdAt})
 }
 return [...seen.values()].sort((a,b)=>a.time.localeCompare(b.time)||a.id.localeCompare(b.id))
}
export const linkKey=(r:Pick<Link,'question'|'concept'|'material'|'page'|'version'>)=>JSON.stringify([r.question,r.concept,r.material,r.version,r.page])
export function history(items:Edit[]){
 const replaced=new Set(items.flatMap(x=>x.parents))
 return items.filter(x=>!replaced.has(x.id))
}
export function state(items:Edit[],current?:Pick<Link,'revision'|'sha'|'proof'|'start'|'end'>){
 const heads=history(items)
 if(!heads.length)return '候選'
 if(heads.length>1)return '衝突'
 const h=heads[0]
 if(h.action==='revoke')return '已撤銷'
 if(!current||h.sha!==current.sha||h.revision!==current.revision||h.proof!==current.proof||h.start!==current.start||h.end!==current.end)return '失效'
 return h.action==='confirm'?'已核對':'已駁回'
}
export async function digest(value:unknown){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}
export function revision(q:Question){return digest([q.examInstanceId,q.originalNumber,q.stem,q.options,q.scoringRule])}
export async function proposal(q:Question,p:Page,raw:string){
 const concept=topic(raw),position=locate(p.text,concept)
 if(!position||!locate(qText(q),concept))return
 const {material,version,sha,page,kind}=p
 const {start,end}=position
 const base={question:q.id,concept,material,version,sha,page,kind,start,end,
  revision:await revision(q),proof:await digest(clean(p.text)),method:p.ocr?'ocr' as const:'text' as const}
 return base
}
