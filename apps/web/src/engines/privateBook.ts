import JSZip from 'jszip'
export type Origin={material:string;title:string;version:string;at:string;page?:number;seconds?:number;end?:number;machine?:boolean;context?:string[]}
export type ShortLesson={draft:{quote?:string;guide:string;body:string;term:string;recall:string};stage?:string;notes?:string[];titles?:string[];questions?:string[];responses?:string[];responseUnavailable?:boolean;reflection?:string}
export type Passage={id:string;refs:Origin[];original:string;note:string;correction?:string;lesson?:ShortLesson;verified:boolean}
export type Book={id:string;account:string;title:string;time:number;parts:Passage[]}
export async function hash(s:string|ArrayBuffer){
 const bytes=typeof s==='string'?new TextEncoder().encode(s):s
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function extract(file:File,signal?:AbortSignal){
 const bytes=await file.arrayBuffer(),version=await hash(bytes)
 if(/\.pdf$/i.test(file.name)){
  const pdf=await import('pdfjs-dist')
  pdf.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url).toString()
  const task=pdf.getDocument({data:bytes})
  try{
   const doc=await task.promise
   const pages=[]
   for(let page=1;page<=doc.numPages;page++){
    signal?.throwIfAborted()
    const sheet=await doc.getPage(page)
    const content=await sheet.getTextContent()
    const text=content.items.map(t=>'str' in t?t.str:'').join(' ').replace(/\s+/g,' ').trim()
    const at='頁 '+page
    const ref={material:'file-'+version,version,title:file.name,at,page}
    if(text.length<40){
     pages.push({text:'〔待判讀圖片／OCR〕'+at+' '+text,ref})
    }else{
     for(let start=0;start<text.length;start+=2200)pages.push({text:text.slice(start,start+2200),ref})
    }
    sheet.cleanup()
   }
   return pages
  }finally{await task.destroy()}
 }
 const rows:{at:string;text:string}[]=[]
 if(/\.docx$/i.test(file.name)){
  const zip=await JSZip.loadAsync(bytes)
  const xml=await zip.file('word/document.xml')?.async('string')
  if(!xml)throw Error('缺少 DOCX 本文')
  const doc=new DOMParser().parseFromString(xml,'application/xml')
  if(doc.querySelector('parsererror'))throw Error('無法解析 DOCX')
  Array.from(doc.getElementsByTagNameNS('*','p')).forEach((p,i)=>rows.push({at:'段落 '+(i+1),text:Array.from(p.getElementsByTagNameNS('*','t'),t=>t.textContent).join('')}))
 }else{
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r/g,'')
  const sub=/\.(vtt|srt)$/i.test(file.name)
  if(!sub&&!/\.(md|txt|markdown)$/i.test(file.name))throw Error('請先在教材中心建立逐頁索引')
  let line=1
  for(const block of text.split(/\n\n/)){
   const lines=block.split('\n'),t=lines.findIndex(s=>s.includes('-->'))
   if(!sub||t>=0)rows.push({at:sub?lines[t]:'行 '+line,text:sub?lines.slice(t+1).join('\n'):block})
   line+=lines.length+1
  }
 }
 return rows.map(r=>({text:r.text,ref:{title:file.name,version,material:'file-'+version,at:r.at}}))
}
export async function compose(input:{text:string;ref:Origin}[],previous:Passage[]=[],signal?:AbortSignal,progress?:(i:number)=>void){
 const old=new Map(previous.map(p=>[p.original,p])),out=new Map<string,Passage>()
 for(const [i,row] of input.entries()){
  signal?.throwIfAborted()
  if(i%20===0){progress?.(i);await new Promise(r=>setTimeout(r,0))}
  const original=row.text.trim()
  if(!original)continue
  const seen=out.get(original)
  if(seen){
   if(!seen.refs.some(r=>r.material===row.ref.material&&r.at===row.ref.at&&r.version===row.ref.version))seen.refs.push(row.ref)
   continue
  }
  const before=old.get(original)
  out.set(original,{id:before?.id||await hash(original),original,refs:[row.ref],note:before?.note||'',...(before?.correction?{correction:before.correction}:{}),verified:false})
 }
 if(!out.size)throw Error('沒有可用文字，請核對索引或 OCR')
 return [...out.values()].map(p=>({...p,verified:!!old.get(p.original)?.verified&&JSON.stringify(old.get(p.original)?.refs)===JSON.stringify(p.refs)}))
}
