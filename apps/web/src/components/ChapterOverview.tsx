import {reviewDraft} from '../engines/draftReview'
import {chapterText} from '../engines/chapterText'
import {useState} from 'react'
import type {Passage} from '../engines/privateBook'

export function ChapterOverview({parts,jump}:{parts:Passage[];jump:(n:number)=>void}){
 const [view,choose]=useState(0)
 const [open,expand]=useState(false)
 const ready=parts.filter(p=>p.lesson?.draft).length
 function download(){
  const url=URL.createObjectURL(new Blob(['\uFEFF',chapterText(parts)],{type:'text/plain;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url
  a.download='MedAtlas-全章草稿.txt'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
 }
 return <details onToggle={event=>expand(event.currentTarget.open)}>
  <summary>全章閱讀與回想 · 已編寫 {ready} / {parts.length} 段</summary>
  {open&&<>
   <div className="ma-filters">{['全章正文','名詞對照','主動回想','待核對'].map((v,i)=>
    <button key={v} aria-pressed={view===i} onClick={()=>choose(i)}>{v}</button>)}
    <button onClick={download} disabled={!parts.length}>下載全章草稿與來源</button></div>
   <p>待核對模式會檢查引文、名詞和數值。翻譯或單位轉換也可能觸發提示，請對照原頁。</p>
   <p>依教材順序列出已生成段落。無草稿時可回到該段查看來源。OCR 文字與 AI 草稿均須核對。</p>
   {view===3&&parts.every(p=>p.verified)&&<p>目前沒有待核對段落。</p>}
   {parts.map((p,i)=>{
    const d=p.lesson?.draft
    if(view===3&&p.verified)return null
    return <article key={p.id} className="ma-copy">
     <h4>{i+1} · {d?.guide||p.refs[0]?.at} · {p.verified?'已核對':'待核對'}</h4>
     {view===3&&d&&<details><summary>對照原文 · {reviewDraft(p).length} 項提示</summary>
      {reviewDraft(p).map(msg=><p key={msg}>{msg}</p>)}
      <blockquote>{p.original}</blockquote>
     </details>}
     {!d?<p>{p.original.startsWith('〔待判讀')?'圖片待判讀':'尚未編寫'}</p>:
      view===2?<details><summary>{d.recall}</summary><p>{d.body}</p><p>{d.quote}</p></details>:
      view===1?<p>{d.term}</p>:<><p>{d.body}</p><p>{d.term}</p>{d.quote&&<blockquote>{d.quote}</blockquote>}</>}
     <div className="ma-filters"><button onClick={()=>{jump(i);requestAnimationFrame(()=>document.querySelector('.ma-original')?.scrollIntoView({block:'center'}))}}>前往第 {i+1} 段</button>
      <small>{p.refs.map(r=>r.title+' · '+r.at).join('、')}</small></div>
    </article>
   })}
  </>}
 </details>
}
