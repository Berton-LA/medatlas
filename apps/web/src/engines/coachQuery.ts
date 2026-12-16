import {expandMedicalQueryTerms} from './knowledgeIndexEngine'
import {type Row,day,date,uniq,toggle,splitPath} from './coach'
export {toggle}
export const filters=['全部','未見題','所有錯題','今日錯題','最近七天錯題','反覆答錯','高信心答錯','猜對但不熟','訂正待延遲複習','已精熟歸檔','尚未精熟','收藏','今日到期','昨天錯題','即將遺忘']
export const order=['推薦優先','最近答錯','最早加入','錯誤次數','正確率最低','高信心答錯優先','即將遺忘','國考出現頻率']
export type Query={text:string;any:boolean;tags:string[];exclude:string[];either:boolean;courses:string[];chapters:string[];from:string;to:string;sitting:string;source:string;status:string;sort:string;concept:string}
export const empty:Query={text:'',any:false,tags:[],exclude:[],either:false,courses:[],chapters:[],from:'',to:'',sitting:'',source:'',status:'全部',sort:order[0],concept:''}
export function terms(input:string){
 const text=input.trim().normalize('NFKC').toLowerCase()
 const aliases=[['dna replication','dna複製','dna 複製'],['cgmp','cyclic gmp','環磷酸鳥苷'],['urea cycle','尿素循環','ornithine cycle'],['mhc class ii','mhc ii','mhc-ii','第二類主要組織相容性複合體'],['tap1','tap-1'],['mhc class i','mhc i','mhc-i']]
 const parts:string[][]=[]
 let rest=text
 for(const g of aliases)for(const s of g){
  if(!rest.includes(s))continue
  rest=rest.replaceAll(s,' ');parts.push(g);break
 }
 for(const t of rest.match(/"[^"]+"|[^\s,，]+/g)||[]){
  const v=t.replaceAll('"','')
  parts.push(uniq([v,...(!t.includes('"')?expandMedicalQueryTerms(v):[])]))
 }
 return parts
}
export function select(rows:Row[],q:Query,now=Date.now()){
 const list=terms(q.text),today=date(now),yesterday=date(now-day)
 const checks=list.map(g=>g.map(t=>/^mhc[ -](class )?i+$/i.test(t)?new RegExp(t+'(?![iv])'):t))
 const result=rows.filter(r=>{
  const {paper:p,misses:m,lastWrong:w,mastered,auto,due}=r
  if(q.courses.length||q.chapters.length){
   if(!r.paths.some(path=>{const parts=splitPath(path);return (!q.courses.length||q.courses.includes(parts[0]))&&(!q.chapters.length||q.chapters.includes(parts.slice(0,3).join(' / ')))}))return false
  }
  if((q.source&&q.source!==r.q.sourceCategory)||(q.concept&&!r.concepts.includes(q.concept))||
   (q.from&&(!p||p.year<+q.from))||(q.to&&(!p||p.year>+q.to))||(q.sitting&&!p?.termOrSession.includes(q.sitting)))return false
  const tags=[...r.manual,...auto],has=(t:string)=>tags.includes(t)
  if(q.exclude.some(has)||q.tags.length&&!(q.either?q.tags.some(has):q.tags.every(has)))return false
  const match=(g:(string|RegExp)[])=>g.some(t=>typeof t==='string'?r.words.includes(t):t.test(r.words))
  if(checks.length&&!(q.any?checks.some(match):checks.every(match)))return false
  switch(q.status){
   case '未見題':return !r.last
   case '所有錯題':return m.length>0
   case '今日錯題':return w&&date(w.createdAt)===today
   case '昨天錯題':return m.some(a=>date(a.createdAt)===yesterday)
   case '最近七天錯題':return w&&date(w.createdAt)>=date(now-6*day)
   case '訂正待延遲複習':return w&&!mastered&&((r.note.corrected||'')>=w.createdAt||r.last!.createdAt>w.createdAt&&r.last!.isCorrect)
   case '已精熟歸檔':return mastered
   case '尚未精熟':return !mastered
   case '今日到期':return due&&Date.parse(due)<=now
   case '即將遺忘':return due&&Date.parse(due)<=now+day
   case '全部':return true
   default:return has(q.status)
  }
 })
 const score=(r:Row)=>{switch(q.sort){
   case order[1]:return -Date.parse(r.lastWrong?.createdAt||'1970-01-01')
   case order[2]:return Date.parse(r.misses[0]?.createdAt||'9999-01-01')
   case order[3]:return -r.misses.length
   case order[4]:{const n=r.history.filter(a=>a.creditType!=='bonus_all_credit').length;return n?1-r.misses.length/n:2}
   case order[5]:return -Number(r.auto.includes('高信心答錯'))
   case order[6]:return Date.parse(r.due||'9999-01-01')
   case order[7]:return -r.frequency
   default:return -r.priority
 }}
 return result.sort((a,b)=>score(a)-score(b))
}
