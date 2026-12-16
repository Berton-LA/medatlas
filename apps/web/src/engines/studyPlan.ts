import type { LabCourseId } from '../types/labModels'

export type Group = ''|'A'|'B'
export type Lesson = {
  date:string; start:string; end:string; title:string; block:string
  kind:'class'|'lab'|'exam'|'pbl'|'info'|'other'
  source:string; note:string; group:Group
}
export type Plan = { version:1; name:string; entries:Lesson[] }
export const planKey = 'medatlas.local.study-plan.v1'
export const taipeiDay = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date())
const ms = (s:string) => Date.parse(s+'T00:00:00Z')
export const shift = (s:string,n:number) => new Date(ms(s)+n*86400000).toISOString().slice(0,10)
export const delta = (from:string,to:string) => (ms(to)-ms(from))/86400000
export const dayName = (s:string) => s.slice(5).replace('-','/')+'（'+'日一二三四五六'[new Date(ms(s)).getUTCDay()]+'）'
export const isExam = (e:Lesson) => e.kind==='exam'||e.kind==='other'
export function parsePlan(raw:string):Plan {
  const p=JSON.parse(raw)
  const fail=()=>{throw Error('請選擇有效的 MedAtlas 課表 JSON')}
  const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/
  if(p?.version!==1 || typeof p.name!=='string'||!p.name.trim()||p.name.length>120||
    !Array.isArray(p.entries)||!p.entries.length||p.entries.length>5000) fail()
  for(const e of p.entries) {
    if(!e||![e.date,e.start,e.end,e.title,e.note,e.source,e.block,e.kind,e.group].every(v=>typeof v==='string'&&v.length<600)||
      !/^(?:19|20)\d\d-\d\d-\d\d$/.test(e.date)||!Number.isFinite(ms(e.date))||shift(e.date,0)!==e.date||
      !e.title.trim()||!['class','lab','exam','pbl','info','other'].includes(e.kind)||!['','A','B'].includes(e.group)||
      !((!e.start&&!e.end&&e.kind==='info')||(time.test(e.start)&&time.test(e.end)&&e.start<e.end))) fail()
  }
  p.entries.sort((a:Lesson,b:Lesson)=>(a.date+a.start).localeCompare(b.date+b.start))
  return p
}
export function labFor(e:Lesson):LabCourseId|undefined{
  if(e.kind!=='lab'&&!/實驗考|實驗 第/.test(e.title)) return
  if(e.title.includes('神經解剖'))return 'neuro_anatomy'
  if(e.title.includes('解剖'))return 'gross_anatomy'
  if(e.title.includes('組織'))return 'histology'
  if(e.title.includes('生理'))return 'physiology'
  if(e.title.includes('病理'))return 'pathology'
  if(/微免|微生物/.test(e.title))return 'immuno_micro'
}
export const groupKey=(e:Lesson)=>e.title.startsWith('體育')?'體育':e.title.startsWith('生理')?'生理':'微免'
export function forGroup(list:Lesson[],groups:Record<string,Group>){
  return list.filter(e=>!e.group||!groups[groupKey(e)]||e.group===groups[groupKey(e)])
}
export function studyTasks(list:Lesson[],date:string){
  const seen=new Set<string>()
  return list.flatMap(e=>{
    const gap=delta(date,e.date)
    if(e.kind==='info')return []
    let action='',priority=5
    if(isExam(e)){
      if(![14,7,3,1,0].includes(gap)) return []
      action=gap===0?'考前看易錯點':gap===1?'最後訂正':gap===3?'限時模擬':gap===7?'做題找弱點':'整理考試範圍'
      priority=gap<=3?0:2
    }else if(e.kind==='pbl'){
      if(![0,1].includes(gap))return []
      action=gap===0?'整理討論紀錄':e.title.endsWith('-A')?'準備討論提綱':'依討論議題準備報告'
      priority=1
    }else{
      if(![1,0,-1,-3,-7].includes(gap))return []
      action=gap===1?'課前導讀':gap===0?'課後閉卷回想':'第 '+(-gap)+' 天複習'
      if(e.kind==='lab')action+=' · 看圖辨識'
      priority=gap===0?2:gap===1?4:3
    }
    const id=[date,e.date,e.kind,e.group,e.title].join('|')
    if(seen.has(id))return []
    seen.add(id)
    return [{e,action,id,priority}]
  }).sort((a,b)=>a.priority-b.priority||Math.abs(delta(date,a.e.date))-Math.abs(delta(date,b.e.date)))
}
