import type {Question,ExamPaper,Material,MaterialVersion,PageTextEntry} from '../types/models'
import {db} from '../db/medatlasDb'
import {begin,events,replay,submit,event,type Sheet} from './coach'
import {official,revision,digest} from './pageEvidence'
import {computeBytesSha256} from './materialBlobSync'
import {officePages} from './prepared'
import {m125Code} from './m125'
import {clean} from './media15'

export const unitName='BINF · 宿主防禦 I'
export function inUnit(block:string,title=''){
 return m125Code(block,title)==='BINF'
}
export function usable(q:Question,p?:ExamPaper){
 if(!p||p.id!==q.examPaperId||p.holdoutForMock||p.isTestFixture||q.isTestFixture||q.reviewStatus!=='approved'||q.parentQuestionId||
   q.officialEvidence?.missing||q.officialEvidence?.figure&&!q.imageDataUrl||!q.stem.trim()||q.options.length<2||
   q.scoringRule.type==='all_credit'||!q.scoringRule.acceptedOptionLabels.length||!q.scoringRule.acceptedOptionLabels.every(a=>a.length>0&&[...a].every(x=>q.options.some(o=>o.label===x))))return false
 return official(q,p)||p.category==='school'&&q.sourceCategory==='school_past'
}
export function deck(v?:MaterialVersion){return !!v&&/\.pptx$/i.test(v.fileName)}
export function readable(m?:Material,v?:MaterialVersion){
 return !!m&&!!v?.localBlob&&v.materialId===m.id&&v.versionId===m.currentVersionId&&m.accessPolicy==='downloadable'&&
  !['view_only','campus_restricted'].includes(m.classification||'')&&['downloaded','parsed','synced_to_ipad','pending_sync'].includes(m.syncStatus)
}
export async function checkPage(id:string,version:string,page:number){
 const [m,v,log]=await Promise.all([db.materials.get(id),db.materialVersions.get(version),events()])
 if(!readable(m,v)||!v?.localBlob||!Number.isInteger(page)||page<1||page>v.pageCount||replay(log).runs.some(r=>!r.finished))throw Error('原頁缺件、已改版或正在作答')
 if(await computeBytesSha256(new Uint8Array(await v.localBlob.arrayBuffer()))!==v.sha256)throw Error('原始檔案校驗不符')
 return v
}
export async function readLessonFile(file:File,kind:string,course:string){
 if(!file.size||file.size>100*1024**2||!/\.(pdf|pptx)$/i.test(file.name))throw Error('請使用 100 MB 內的 PDF 或 PPTX')
 const bytes=new Uint8Array(await file.arrayBuffer()),sha256=await computeBytesSha256(bytes)
 const now=new Date().toISOString(),slides=/\.pptx$/i.test(file.name)
 const title=kind+' · '+clean(file.name.replace(/\.[^.]+$/,''),155)
 const id='lesson-'+(await digest([course,title,slides])).slice(0,32)
 const old=await db.materials.get(id)
 const previous=old&&await db.materialVersions.get(old.currentVersionId)
 if(previous?.sha256===sha256&&previous.localBlob)return
 if(old&&!confirm('同名教材有新版本。保留原版並重新核對關聯？'))return
 const versionId=id+'-'+sha256.slice(0,28)
 let pageTextIndex:Record<number,PageTextEntry>={},pageFingerprints:string[]=[]
 if(slides){
  const pages=await officePages(bytes,true)
  for(const [i,text] of pages.entries()){
   pageTextIndex[i+1]={text,pageNum:i+1,source:text?'pptx_text':'empty',charCount:text.length,extractedAt:now}
   pageFingerprints.push(await digest(text))
  }
 }else{
  const {getDocument}=await import('pdfjs-dist')
  const {buildPdfPageTextIndex}=await import('./pdfTextEngine')
  const task=getDocument({data:bytes.slice()})
  const pdf=await task.promise
  try{({pageTextIndex,pageFingerprints}=await buildPdfPageTextIndex(pdf))}finally{await task.destroy()}
 }
 const m:Material={id,title,subject:course==='MICRO'?'IMMUNO_MICRO':'INT',courseId:course,sourceType:'local',syncStatus:'parsed',
  accessPolicy:'downloadable',classification:'unclassified',cloudEgressConfirmedByUser:false,currentVersionId:versionId,updatedAt:now}
 const v:MaterialVersion={materialId:id,versionId,versionNum:(previous?.versionNum||0)+1,fileName:file.name,sha256,
  pageCount:pageFingerprints.length,pageTextIndex,pageFingerprints,discoveredAt:now,downloadedAt:now,parsedAt:now,localBlob:file}
 return {m,v,previous:old?.currentVersionId}
}
export type Anchor={concept:string;kind:'cue'|'page'|'question';id:string;at:number;version:string;proof:string;checked:boolean}
export const identity=(r:Anchor)=>JSON.stringify([r.kind,r.id,r.at,r.concept])
export function anchorState(a:Anchor,items:Anchor[]){
 const old=items.findLast(r=>identity(a)===identity(r))
 if(!old&&items.some(r=>r.kind===a.kind&&r.id===a.id&&r.concept===a.concept&&r.version!==a.version))return '已改版，請重核'
 return !old?'候選':old.proof!==a.proof||old.version!==a.version?'已改版，請重核':old.checked?'已核對':'已撤回'
}
export async function startUnit(q:Question,concept:string,device:string,course:'BPUL'|'BINF'='BINF'){
 const proof=await revision(q)
 const scope=course+'/'+concept
 const linked={...q,knowledgePointIds:q.knowledgePointIds.length?q.knowledgePointIds:[course+'-'+concept]}
 const run=begin((course==='BINF'?unitName:'BPUL · 呼吸系統 I')+' · '+concept,true,[linked],[[course==='BINF'?unitName:'BPUL',concept]],0,scope)
 return db.transaction('rw',db.questions,db.examPapers,db.syncEvents,async()=>{
  const now=await db.questions.get(q.id)
  if(!now||!usable(now,await db.examPapers.get(q.examPaperId))||JSON.stringify(now)!==JSON.stringify(q))throw Error('試題內容已變更或未核對')
  const log=await events()
  if(replay(log).runs.some(s=>!s.finished))throw Error('請先完成進行中的測驗')
  const last=log.filter(e=>e.entityType==='coach').sort((a,b)=>a.createdAt.localeCompare(b.createdAt))
   .map(e=>(e.payload as {unit?:Anchor}).unit).filter((x):x is Anchor=>!!x)
  if(anchorState({id:q.id,at:0,kind:'question',concept,version:q.examInstanceId,proof,checked:true},last)!=='已核對')throw Error('請重新核對關聯')
  await db.syncEvents.add(event(device,{sheet:run}))
 })
}
export async function finishUnit(run:Sheet,selected:string[],device:string){
 if(!/^(BPUL|BINF)\//.test(run.scope)||run.finished||run.questions.length!==1||!selected.length)return false
 const q=run.questions[0]
 if(selected.some(s=>!q.options.some(o=>o.label===s)))throw Error('選項異常')
 const now=Date.now(),next={...run,finished:now,answers:[{...run.answers[0],selected,ms:Math.max(0,now-run.start)}]}
 return submit(next,device)
}
