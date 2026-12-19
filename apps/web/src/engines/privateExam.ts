import {db} from '../db/medatlasDb'
import type {ExamPaper,Question,KnowledgePoint,QuestionOption} from '../types/models'
import {hash} from './privateBook'

function requireValid(ok:unknown):asserts ok{
 if(!ok)throw Error('資料不完整，請核對考次、題號、選項、答案表及知識點')
}
function clean(value:unknown,max=300):string{
 requireValid(typeof value==='string'&&value.trim()&&value.length<=max&&!/\p{Cc}/u.test(value))
 return value.trim()
}
export async function readExamPack(text:string){
 requireValid(text.length<4000000)
 const pack=JSON.parse(text)
 requireValid(pack.format==='school-key-v1'&&Array.isArray(pack.papers)&&pack.papers.length>0&&pack.papers.length<=40)
 const papers:ExamPaper[]=[],questions:Question[]=[],points=new Map<string,KnowledgePoint>()
 for(const p of pack.papers){
  const title=clean(p.title),term=clean(p.sitting),file=clean(p.file)
  requireValid(/^[\w-]{12,120}$/.test(file)&&Number.isInteger(p.year)&&p.year>=1900&&p.year<=2100)
  const local=file.startsWith('sha256_')
  if(local)requireValid(/^sha256_[0-9a-f]{64}$/.test(file))
  const id='school-'+await hash(term.normalize('NFKC').toLowerCase())
  requireValid(!papers.some(x=>x.id===id)&&p.kind==='original'&&p.review==='checked-key'&&p.holdout===false)
  requireValid(Array.isArray(p.rows)&&p.rows.length>0&&p.rows.length<=300&&p.rows.length===p.key.length&&/^[A-E]+$/.test(p.key))
  const withheld=p.rows.filter((r:{figure:boolean})=>r.figure===true).length
  requireValid(!withheld||(p.withheldFigures===withheld&&withheld<p.rows.length))
  papers.push({id,examInstanceId:id,title,year:p.year,category:'school',subject:'INT',termOrSession:term,holdoutForMock:false,totalPoints:p.rows.length-withheld,durationMinutes:0})
  for(const [i,r] of p.rows.entries()){
   requireValid(r.number===i+1)
   if(r.figure===true)continue
   requireValid(Array.isArray(r.options)&&r.options.length>=2&&r.options.length<=5&&r.figure===false)
   const qid=id+'-'+r.number,answer=p.key[i],concept=clean(r.concept,80),kp='private-kp-'+await hash(concept)
   const options:QuestionOption[]=r.options.map((o:unknown,j:number)=>({label:'ABCDE'[j],optionId:qid+'-'+j,text:clean(o,3000),explanation:''}))
   requireValid(options.some(o=>o.label===answer)&&new Set(options.map(o=>o.text)).size===options.length)
   points.set(kp,{id:kp,titleZh:concept,titleEn:'',subject:'INT',moexSubject:'醫學（一）',courseIds:[],blockIds:[],examScopeIds:[],whyItWorks:'依校內試題主題歸類，請對照教材核對。',keyTermsEn:[],confusablePoints:[],readingGoals:[concept]})
   questions.push({id:qid,examPaperId:id,examInstanceId:id,originalNumber:r.number,yearSessionLabel:term,subject:'INT',sourceCategory:'school_past',knowledgePointIds:[kp],stem:clean(r.stem,5000),options,studyPaths:[term,concept],originalAnswerLabels:[answer],scoringRule:{type:'single',acceptedOptionLabels:[answer],sourceRef:local?'urn:sha256:'+file.slice(7)+'#q='+r.number:'https://drive.google.com/file/d/'+file+'/view'},difficulty:2,reviewStatus:'approved',pointsWeight:1})
  }
 }
 return {papers,questions,points:[...points.values()]}
}
export async function storeExamPack(pack:Awaited<ReturnType<typeof readExamPack>>){
 return db.transaction('rw',[db.examPapers,db.questions,db.knowledgePoints],async()=>{
  let added=0
  for(const paper of pack.papers){
   const old=await db.examPapers.where('examInstanceId').equals(paper.id).toArray()
   const rows=pack.questions.filter(q=>q.examPaperId===paper.id)
   if(old.length){
    const saved=await db.questions.bulkGet(rows.map(q=>q.id))
    if(old.length!==1||JSON.stringify(old[0])!==JSON.stringify(paper)||JSON.stringify(saved)!==JSON.stringify(rows))throw Error('考次已存在且版本不同，沒有覆寫')
    continue
   }
   await db.examPapers.add(paper)
   await db.questions.bulkAdd(rows)
   added+=rows.length
  }
  for(const point of pack.points)if(!await db.knowledgePoints.get(point.id))await db.knowledgePoints.add(point)
  return added
 })
}
