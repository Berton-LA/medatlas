import type {Material,MaterialVersion,VideoAsset,ExamPaper,Question} from '../types/models'
import {event,events,replay,type Change} from './coach'
import {db} from '../db/medatlasDb'
import {scheduleKnowledgePointReview} from './srsEngine'
import {planKey,parsePlan,forGroup,taipeiDay,type Lesson} from './studyPlan'
import {m125Code,mergeM125} from './m125'
import {anchorState,identity,usable,readable,type Anchor} from './unitEvidence'
import {pattern,locate,clean,pagesOf,revision,digest,qText} from './pageEvidence'

export const pilotVersion='presentation-v1'
export const refs=[
 ['British Society for Immunology · Antigen Processing and Presentation','https://www.immunology.org/public-information/bitesized-immunology/systems-processes/antigen-processing-and-presentation'],
 ['Antigen Processing and Presentation Mechanisms in Myeloid Cells','https://pmc.ncbi.nlm.nih.gov/articles/PMC6300129/']
]
type Exercise={id:string;kind:'排序'|'比較'|'遮字'|'回想';concept:string;question:string;steps?:string[];options?:string[];answer:string[];explain:string}
export const lessons:Exercise[]=[
 {id:'one',concept:'MHC',kind:'排序',question:'典型 MHC I 路徑如何把細胞質蛋白的訊息帶到細胞表面？',steps:['蛋白酶體產生胜肽','TAP 將胜肽送進內質網','胜肽與 MHC I 結合','細胞表面的複合體供 CD8 T 細胞辨識'],answer:[],explain:'先在細胞質產生胜肽，再運入內質網裝載。最後辨識的是表面的胜肽與 MHC I 複合體。'},
 {id:'two',concept:'抗原呈現',kind:'排序',question:'典型 MHC II 路徑中，結合槽如何換上抗原胜肽？',steps:['Ii 暫占 MHC II 結合槽','Ii 分解後留下 CLIP','HLA-DM 促進 CLIP 與抗原胜肽交換','細胞表面的複合體供 CD4 T 細胞辨識'],answer:[],explain:'Ii 保護結合槽。它被分解後，CLIP 仍占據槽位，接著才發生胜肽交換。'},
 {id:'co',concept:'CD8',kind:'比較',question:'哪一組對應符合典型的抗原呈現？',options:['MHC I 對 CD4，MHC II 對 CD8','MHC I 對 CD8，MHC II 對 CD4','兩類都只對 CD8'],answer:['1'],explain:'比較時先找 MHC 類別。典型 I 類配 CD8，II 類配 CD4。胜肽的來源有例外。'},
 {id:'role',concept:'HLA-DM',kind:'比較',question:'已經形成 CLIP 與 MHC II 的複合體。接下來主要需要哪一項功能？',options:['促進結合槽中的胜肽交換','將胜肽從細胞質送進內質網','分解細胞質蛋白'],answer:['0'],explain:'HLA-DM 協助交換。送入內質網是 TAP 的工作，分解蛋白則是上游的處理步驟。'},
 {id:'gap',concept:'CLIP',kind:'遮字',question:'Ii 降解後，暫留在 MHC II 胜肽結合槽的片段稱為 ▰▰▰▰。請填英文縮寫。',answer:['CLIP'],explain:'CLIP 是由 Ii 留下的片段。在 HLA-DM 協助下，它可被其他胜肽取代。'},
 {id:'transport',concept:'TAP1',kind:'回想',question:'典型 MHC I 呈現中，哪個轉運複合體將細胞質胜肽送入內質網？請寫英文縮寫。',answer:['TAP','TAP1/2','TAP1/TAP2'],explain:'TAP 負責跨膜轉運。將它與 MHC II 路徑中負責胜肽交換的 HLA-DM 分開記。'}
]
export const lessonId=(x:Lesson)=>JSON.stringify([x.date,x.start,x.end,x.group,x.title,x.block])
export function timetable(pul=false){
 let saved=false,personal:Lesson[]=[],prefs:{groups?:Record<string,''|'A'|'B'>}={}
 let preset:{enabled?:boolean;groups?:Record<string,''|'A'|'B'>;adopt?:Record<string,string>}={}
 try{
  const plan=localStorage.getItem(planKey)
  if(plan){personal=parsePlan(plan).entries;saved=true}
  prefs=JSON.parse(localStorage.getItem(planKey+'.progress')||'{}')||{}
  preset=JSON.parse(localStorage.getItem(planKey+'.M125')||'{}')||{}
 }catch{return {schedule:[],label:'課表無法讀取，請回首頁核對'}}
 const demo=!preset.enabled&&!saved
 const entries=preset.enabled||demo?mergeM125(personal,preset.adopt||{}).rows:personal
 const schedule=forGroup(entries,(preset.enabled?preset:prefs).groups||{}).filter(e=>
  ['class','lab','pbl'].includes(e.kind)&&(pul?['BPUL']:['BINF','MICRO']).includes(m125Code(e.block,e.title)))
 return {schedule,label:demo?'M125 預設預覽，尚未採用':preset.enabled?'已採用 M125 與個人課表':'個人課表'}
}
export function cloze(text:string,concept:string){
 const hit=locate(text,concept)
 if(!hit)return
 const rx=pattern(concept)
 const quote=clean(text).slice(Math.max(0,hit.start-60),hit.end+90)
 const masked=quote.replace(new RegExp(rx.source,'giu'),'▰▰▰').replace(concept==='CD74'?/\bIi\b/g:/(?!)/g,'▰▰▰')
 return masked!==quote?{masked,quote}:undefined
}
export type Proof={a:Anchor;key:string;kind:string;title:string;excerpt:string;kp:string[];native:boolean}
export async function collectProofs(list:Anchor[],materials:Material[],versions:MaterialVersion[],videos:VideoAsset[],questions:Question[],papers:ExamPaper[]){
 const valid:Proof[]=[]
 const latest=new Map(list.map(a=>[identity(a),a]))
 for(const a of latest.values()){
  if(!a.checked)continue
  const add=(proof:string,version:string,kind:string,title:string,excerpt:string,native:boolean,kp:string[]=[])=>{
   if(anchorState({...a,proof,version},list)!=='已核對')return
   valid.push({a,kind,title,excerpt,native,kp,key:JSON.stringify([identity(a),a.version,a.proof])})
  }
  if(a.kind==='page'){
   const m=materials.find(x=>x.id===a.id),v=versions.find(x=>x.versionId===a.version)
   if(!m||!v||!readable(m,v))continue
   const p=pagesOf(m,v).find(x=>x.page===a.at),h=p&&locate(p.text,a.concept)
   if(p&&h)add(await digest([p.sha,p.text]),p.version,p.kind,p.title+' · '+(p.slide?'投影片 ':'PDF p.')+p.page,h.quote,m125Code(m.courseId,m.title)==='BINF')
  }else if(a.kind==='cue'){
   const v=videos.find(x=>x.id===a.id),l=v?.lecture
   if(!v||!l||l.changed)continue
   const s=v.segments.find(x=>x.startSec===a.at)
   const excerpt=s&&s.textEdited&&locate(s.textEdited,a.concept)?s.textEdited:s?.textOriginal
   if(s&&excerpt&&locate(excerpt,a.concept))add(await digest([s,l.chapters]),l.version,'影音',v.title+' · '+a.at+' 秒',excerpt,m125Code(l.block,l.course)==='BINF')
  }else{
   const q=questions.find(x=>x.id===a.id)
   if(!q||!usable(q,papers.find(p=>p.id===q.examPaperId))||!locate(qText(q),a.concept))continue
   add(await revision(q),q.examInstanceId,q.sourceCategory==='school_past'?'校內':'國考',q.yearSessionLabel+' #'+q.originalNumber,q.stem,false,q.knowledgePointIds.length?q.knowledgePointIds:['BINF-'+a.concept])
  }
 }
 return valid
}

export type Progress={version:string;id:string;step:'draft'|'answer'|'reason';picks?:number[];ok?:boolean;why?:number;at:string;run:string}
export const getPilot=(rows:Awaited<ReturnType<typeof events>>)=>rows.flatMap(e=>{
 const x=(e.payload as Change)?.inf
 return x?.version===pilotVersion&&lessons.some(t=>t.id===x.id)?[x]:[]
}).sort((a,b)=>a.at.localeCompare(b.at))
export const knowledge=(item:Exercise)=>'inf-example-'+pilotVersion+'-'+item.concept
export function correct(item:Exercise,picks:number[],text:string){
 if(item.steps)return picks.length===item.steps.length&&picks.every((n,i)=>n===i)
 const v=(x:string)=>clean(x).toUpperCase().replace(/\s+/g,'')
 return item.answer.some(x=>v(x)===(item.options?picks.join(','):v(text)))
}
export function savePilot(device:string,item:Exercise,run:string,step:Progress['step'],picks:number[],text='',why?:number){
 const at=new Date().toISOString(),id=item.id
 const p:Progress={version:pilotVersion,run,step,at,id,picks,why}
 if(step==='answer')p.ok=correct(item,picks,text)
 return db.transaction('rw',db.syncEvents,db.srsStates,async()=>{
  const history=await events()
  if(replay(history).runs.some(x=>!x.finished))throw Error('請先結束測驗')
  const done=getPilot(history).some(x=>x.run===run&&x.step==='answer')
  if(step==='reason'?!done:done)return false
  const key='inf-try-'+run
  await db.syncEvents.add(event(device,{inf:p},step==='answer'?key:undefined))
  if(step!=='answer')return true
  const fact=knowledge(item),gate='inf-review-'+fact+'-'+taipeiDay()
  const prev=await db.srsStates.get(fact)
  if(await db.syncEvents.get(gate)||prev&&Date.parse(prev.dueAt)>Date.parse(at))return true
  const next=scheduleKnowledgePointReview(prev,{knowledgePointId:fact,recallPassed:!!p.ok,variantQuestionCorrect:false,usedHint:false,
   creditType:p.ok?'earned':'incorrect',exposureType:prev?'seen_similar':'unseen',nowIso:at}).nextState
  await db.srsStates.put(next)
  await db.syncEvents.add({...event(device,{},gate),entityType:'srs_state',entityId:fact,payload:next})
  return true
 })
}
