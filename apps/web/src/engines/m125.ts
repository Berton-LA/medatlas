import timetable from '../data/m125.json'
import {isExam,type Lesson,type Group} from './studyPlan'
export const catalogue=[
 ['BINT','人類生物學導論','Introduction to Human Biology','5／1.7','0104','INT'],
 ['BMUS','骨骼肌肉系統 I','Musculoskeletal System I','4／1.8','0226','MUS'],
 ['BINF','宿主防禦 I','Infection & Immunity I','5／2.7','0322','INF'],
 ['BPUL','呼吸系統 I','Pulmonary System I','4／1.7','0426','PUL'],
 ['BCAR','心臟血管系統 I','Cardiovascular System I','3／2.2','0830','CAR'],
 ['BGAS','腸胃系統','Gastrointestinal System','2.5／1.7','0920','GAS'],
 ['BNEU','腦科學及行為科學（神經科學）I','Brain and Behaviors (Neuroscience) I','5.5／3.4','1007','NEU'],
 ['BNEP','腎臟和泌尿系統 I','Nephrology and Urology I','2／1.6','1115','NEP'],
 ['BREP','生殖系統','Reproduction System','2／1.2','1129','REP'],
 ['BEND','內分泌與新陳代謝 I','Endocrine and Metabolism I','2／0.8','1213','END'],
 ['MICRO','微生物及免疫學','Microbiology and Immunology','全學期／待核','','IMMUNO_MICRO'],
 ['ANAT_LAB','解剖學實驗','Anatomy Laboratory','18／2.2','','ANAT_LAB']
].map(([id,title,en,credits,start,alias],i)=>({id,title,en,credits,start,alias,term:i<4||i===10?'115-2':'116-1',shared:i>=10}))
export function m125Code(old:string,text=''){
 const direct=catalogue.find(c=>[c.id,c.alias].includes(old))
 if(direct)return direct.id
 const hits=catalogue.filter(c=>(old!=='YEAR3'||c.term==='116-1')&&
  (new RegExp('(?:^|[^a-z0-9])'+c.id+'(?=$|[^a-z0-9])','i').test(text)||text.includes(c.title)))
 return hits.length===1?hits[0].id:old
}
export type Slot={date:string;start:string;end:string;source:string}
export type Exam={id:string;title:string;block:string;version:string;choices:Slot[];dateNote:string}
const version='M125-1216'
const day=(s:string)=>'2027-'+s.slice(0,2)+'-'+s.slice(2)
const hh=(s:string)=>s.slice(0,2)+':'+s.slice(2)
function choice(d:string,t='10001150',source='手冊 p.25 與週課表'):Slot{
 return {date:day(d),start:hh(t.slice(0,4)),end:hh(t.slice(4)),source}
}
const alternate:Record<string,[string,string,string]>={
 BCAR:['0920','10001150','總表標週一，09/16 實為週四。週表列 09/20 週一。'],
 'BNEU-1':['1104','15301720','總表標週三，11/04 實為週四。結束時間有差異。'],
 'BNEU-2':['1117','10001150','起訖時間有差異。']
}
export const exams:Exam[]=[
 ['BINT','0225'],['BMUS','0326'],['BINF','0426'],['BPUL','0524'],['BCAR','0916'],['BGAS','1013'],
 ['BNEU-1','1104','15301630'],['BNEU-2','1117','10301130'],['BNEP','1201'],['BREP','1215'],['BEND','1227','13301520'],
 ['MICRO-1','0323'],['MICRO-2','0420'],['MICRO-3','0526'],
 ...['1012','1123','1228'].map((d,i)=>['ANAT_LAB-'+(i+1),d,'13301720']),
 ...['0222','0521','1021','1223'].map((d,i)=>['HIST-'+(i+1),d,i===2?'13301520':'13301620','組織學實驗']),
 ['PHYS-1','0525','09000950','生理學實驗'],['PHYS-2','1228','10001050','生理學實驗'],
 ['PATH-1','0527','10001050','病理學實驗'],['PATH-2','1229','10001050','病理學實驗'],
 ['NEURO_LAB','1122','17301820','神經解剖學實驗']
].map(([id,d,t,label])=>{
 const [block,no]=id.split('-'),alt=alternate[id]
 return {id:'M125-'+id,version,block,title:(label||catalogue.find(c=>c.id===block)!.title)+(no?' 第'+no+'次':'')+(/實驗/.test(label||'')||block==='ANAT_LAB'?'考試':' 區段考'),
  choices:alt?[choice(d,t,'手冊 p.25 測驗總表'),choice(alt[0],alt[1],'116-1 週課表')]:[choice(d,t)],dateNote:alt?.[2]||''}
})
export const slotKey=(s:Slot)=>[s.date,s.start,s.end].join('/')
export type Adoption=Record<string,string>
export const chosen=(e:Exam,p:Adoption)=>e.choices.length===1?e.choices[0]:e.choices.find(c=>slotKey(c)===p[e.id])
export function slots(rows:string[][]):Lesson[]{
 return rows.map(([d,s,t,title,group])=>{
  const block=title.startsWith('微')?'MICRO':title==='解剖學實驗'&&d>='0830'?'ANAT_LAB':
    catalogue.filter(c=>c.start&&c.start<=d).at(-1)?.id||'待分類'
  return {date:day(d),start:hh(s),end:hh(t),block,title:title+(group?' '+group+' 班':''),group:group as Group,
   kind:title.includes('實驗')?'lab':title.includes('模擬考')?'other':/PBL|問題導向/.test(title)?'pbl':'class',
   source:(d<'0801'?'115-2':'116-1')+' 週課表 · '+version,note:''}
 })
}
export const officialSlots=slots(timetable)
export function mergeM125(personal:Lesson[],p:Adoption,entries=officialSlots,tests=exams){
 const rows=[...personal],pending:Exam[]=[],kept:string[]=[]
 const intersects=(a:Lesson,b:Slot)=>a.date===b.date&&a.start<b.end&&b.start<a.end
 for(const e of tests){
  const manual=personal.find(a=>isExam(a)&&(a.title===e.title||e.choices.some(b=>intersects(a,b))))
  if(manual){kept.push(e.title+' · 已有個人考程，請核對');continue}
  const s=chosen(e,p)
  if(!s){pending.push(e);continue}
  rows.push({...s,title:e.title,block:e.block,kind:'exam',group:'',source:s.source+' · '+e.version,note:e.dateNote?'個人採用 · '+e.dateNote:''})
 }
 for(const e of entries){
  if(personal.some(a=>intersects(a,e)&&(!a.group||!e.group||a.group===e.group))){kept.push(e.date+' '+e.title);continue}
  rows.push(e)
 }
 return {rows:rows.sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start)),pending,kept}
}
