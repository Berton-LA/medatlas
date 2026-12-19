import type {Passage} from './privateBook'

export function chapterText(parts:Passage[]){
 const complete=parts.filter(p=>p.lesson?.draft).length
 const lines=['醫學教材草稿 · 已編寫 '+complete+' / '+parts.length+' 段','OCR 與 AI 內容請對照原始教材。']
 const recall:string[]=[]
 const terms=new Set<string>()
 for(const [i,p] of parts.entries()){
  const draft=p.lesson?.draft
  lines.push('',(i+1)+'．'+(draft?.guide||'待補正文')+'（'+(p.verified?'已核對':'待核對')+'）')
  if(draft){
   lines.push(draft.body)
   if(draft.term)terms.add(draft.term)
   if(draft.recall)recall.push((i+1)+'．'+draft.recall)
   if(draft.quote){
    const compact=(t:string)=>t.trim().replace(/\s+/g,' ')
    const valid=compact(draft.quote)&&compact(p.original).includes(compact(draft.quote))
    lines.push(valid?'原文摘錄｜'+draft.quote:'引文未能比對，請回原頁核對')
   }
  }else lines.push(p.original.startsWith('〔待判讀')?'圖片待判讀':p.original)
  for(const r of p.refs)lines.push('來源｜'+r.title+' · '+r.at+' · '+r.version.slice(0,20))
 }
 return [...lines,'','名詞索引',...terms,'','主動回想（編號對應正文）',...recall].join('\n')
}
