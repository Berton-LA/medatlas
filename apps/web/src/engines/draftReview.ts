import type {Passage} from './privateBook'

const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
function quantities(s:string){
 return new Set(normalize(s).match(/(?<![a-z0-9.])\d+(?:\.\d+)?(?:\s?%)?(?![a-z0-9])/g)?.map(n=>n.replace(/\s/g,''))||[])
}
// Source checks only. A clean result does not certify factual accuracy.
export function reviewDraft(p:Passage):string[]{
 const d=p.lesson?.draft
 if(!d)return [p.original.startsWith('〔待判讀')?'請對照圖片':'尚未編寫']
 const issues:string[]=[]
 const source=normalize(p.original)
 if(!d.quote?.trim()||!p.original.replace(/\s+/g,' ').includes(d.quote.trim().replace(/\s+/g,' ')))issues.push('引文無法逐字對應')
 if(d.term?.trim()&&!source.includes(normalize(d.term)))issues.push('名詞未在原文逐字出現，請核對譯名')
 const original=quantities(source)
 const extra=[...quantities(d.guide+' '+d.body)].filter(n=>!original.has(n))
 if(extra.length)issues.push('原文未見相同數值或百分比：'+extra.join('、'))
 if(!d.recall?.trim())issues.push('缺少回想題')
 return issues
}
