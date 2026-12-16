import {useState} from 'react'
const source='https://wwwq.moex.gov.tw/exam/wHandExamQandA_File.ashx?c=301&code=114020&q=1&s=0101&t=Q#page=1'
const examples=[
 ['聽覺傳導','聽覺訊號沿腦幹向上傳遞，外側丘系屬於哪一條感覺路徑？','聽覺','本體感覺','外側丘系是通往下丘的聽覺傳導路徑之一。'],
 ['脊髓後索','測試足趾位置覺時，脊髓中哪一區的感覺傳導最直接相關？','前角','後索','後索上傳意識性本體感覺與振動覺，前角含軀體運動神經元。']
]
function Sample({i}:{i:number}){
 const [answer,set]=useState<number>()
 const [topic,stem,a,b,note]=examples[i]
 return <article className="guide145"><a href={source} target="_blank" rel="noreferrer">考選部 · 114 年第一次醫師（一）醫學（一）第 {i+1} 題 · 原卷第 1 頁</a>
 <strong>自製合成示例 · {stem}</strong>
 <div className="chooser">{[a,b].map((v,k)=><button className="btn" key={v} onClick={()=>set(k)}>{v}</button>)}</div>
 {answer!==undefined&&<><strong>{answer===i?'答對':'再想想'} · {[a,b][i]}</strong>
 <details><summary>開啟對應知識點 · {topic}</summary><p>自製示例講義 p.{i+1}</p>{note}</details></>}
 </article>
}
export default function PublicStudy(){
 return <section className="card stack-sm"><h2>公開範例</h2><small>官方題只提供索引，下列自製練習不寫入題庫、成績或排程。</small><Sample i={0}/><Sample i={1}/></section>
}
