import {useState,useMemo} from 'react'
import type {UnitProps} from './HostDefense'
import {Exercise,usePilot} from './InfPilot'
import {lessons,refs} from '../engines/infPilot'
import {owner} from '../engines/occlusion'
import {chapterBank} from '../engines/chapterBank'
import {locate,qText} from '../engines/pageEvidence'
import {sources} from '../engines/coach'

export const chapters=[
 ['抗原呈現','先看細胞表面','T 細胞如何看見藏在細胞裡的蛋白質？','抗原處理把蛋白質切成胜肽，呈現則讓胜肽與 MHC 結合並出現在膜上。T 細胞受體辨識兩者組成的表面。看到蛋白質已經被吞入，還不能推論哪一類 T 細胞會辨識它。','切割 → 裝載 → 辨識','3'],
 ['TAP1','從細胞質到內質網','細胞質與 MHC I 的結合槽隔著膜，胜肽怎麼過去？','典型路徑中，蛋白酶體先切割細胞質蛋白。TAP1 與 TAP2 組成轉運器，利用 ATP 將胜肽送入內質網腔。合適的胜肽穩定 MHC I，複合體經高基氏體到達膜面，供 CD8 T 細胞辨識。','蛋白酶體切，TAP 運。','05'],
 ['CD74','保護結合槽','MHC II 在內質網合成，為何能等到內體才取樣？','不變鏈在內質網與 MHC II 組合，佔住結合槽，並引導複合體進入內體路徑。酸性區室的蛋白酶分解攝入的蛋白質，也逐步切去不變鏈。此時槽中仍留有一小段 CLIP。','Ii 導航並佔位，CLIP 留在槽內。','14'],
 ['HLA-DM','交換胜肽','CLIP 留在槽內時，哪一步還沒完成？','HLA-DM 促進 CLIP 解離及胜肽交換，有利於形成穩定的胜肽與 MHC II 複合體。複合體再到膜面供 CD4 T 細胞辨識。別把促進交換的分子和負責跨膜運送的 TAP 混在一起。','DM 協助交換，並非轉運器。','3'],
 ['CD8','交叉呈現','樹突細胞吞入其他細胞的碎片，能讓 CD8 T 細胞辨識嗎？','可以。某些樹突細胞能將攝入的外源抗原交由 MHC I 呈現。判題時先找最終呈現分子，再追溯來源。交叉呈現描述呈現路徑，初始 T 細胞能否活化還要考慮共刺激等條件。','外源不一定走 II 類。','2']
]
export const cards=[
 ['MHC','Major histocompatibility complex','主要組織相容性複合體','呈現胜肽供 T 細胞辨識。'],
 ['抗原呈現','Antigen presentation','抗原呈現','把抗原片段與呈現分子組成的複合體展示在膜面。'],
 ['TAP1','Transporter associated with antigen processing 1','抗原處理相關轉運蛋白 1','與 TAP2 合作轉運胜肽。'],
 ['TAP2','Transporter associated with antigen processing 2','抗原處理相關轉運蛋白 2','與 TAP1 形成異二聚體，並不負責切割蛋白。'],
 ['CD74','Invariant chain (Ii)','不變鏈','保護 MHC II 結合槽並協助運送。'],
 ['CLIP','Class II-associated invariant chain peptide','第二類不變鏈胜肽','不變鏈降解後留在槽中的片段。'],
 ['HLA-DM','Human leukocyte antigen DM','人類白血球抗原 DM','協助 MHC II 交換胜肽。'],
 ['CD4','Cluster of differentiation 4','分化群 4','典型辨識 MHC II 的共同受體。'],
 ['CD8','Cluster of differentiation 8','分化群 8','典型辨識 MHC I 的共同受體。'],
 ['交叉呈現','Cross-presentation','交叉呈現','外源抗原透過 MHC I 呈現。']
]
const modes=['詳細教科書','核心講義','考前衝刺','極速回憶']
export function MhcBook({ctx}:{ctx:UnitProps}){
 const key='ma-book-mhc-v1-'+owner()
 const [i,set]=useState(()=>Math.max(0,chapters.findIndex(c=>c[0]===(new URLSearchParams(location.search).get('section')||localStorage.getItem(key)))))
 const [mode,read]=useState(0),[hidden,hide]=useState(false),[mark,bookmark]=useState(localStorage.getItem(key+'-mark'))
 const {rows}=usePilot()
 const [topic,title,prompt,detail,core,practice]=chapters[i]
 function go(n:number){
  set(n);localStorage.setItem(key,chapters[n][0])
  const u=new URL(location.href);u.searchParams.set('unit','BINF');u.searchParams.set('section',chapters[n][0]);u.hash='mhc-book';history.replaceState(null,'',u)
  document.getElementById('mhc-book')?.scrollIntoView()
 }

 const bank=useMemo(()=>chapterBank(ctx.questions,ctx.papers),[ctx.questions,ctx.papers])
 const related=(term:string)=>bank.filter(q=>locate(qText(q),term))
 function open(term:string,id=''){
  ctx.select(term);ctx.choose(id)
  requestAnimationFrame(()=>document.querySelector(id?'#mhc-bank':'.unit-grid')?.scrollIntoView())
 }
 return <article className="card stack-sm" id="mhc-book" style={{lineHeight:1.8,scrollMarginTop:80,overflowWrap:'anywhere'}}>
 <small>微免電子教科書　/　BINF 跨課參照 · 自編，非教授授課紀錄</small>
 <h2>MHC 與抗原呈現</h2>
 <p>同一種蛋白質，進入不同區室後，會被哪種 T 細胞看見？讀完請畫出兩條路徑，標出裝載位置，再用交叉呈現解釋例外。</p>
 <div className="chooser">{chapters.map((c,n)=><button key={c[0]} aria-pressed={n===i} onClick={()=>go(n)}>{n+1} {c[1]}</button>)}</div>
 <div className="chooser">{modes.map((m,n)=><button key={m} aria-pressed={mode===n} onClick={()=>read(n)}>{m}</button>)}</div>
 <section key={i+'-'+mode}>
 <h3>{i+1} / 5　{title}</h3><strong>{prompt}</strong>
 {mode===3?<details><summary>核對回憶</summary>{detail}</details>:<><p>{mode===0?detail:core}</p>{mode===0&&<b>{core}</b>}</>}
 {mode===2&&<p>本節已核題名詞命中 {related(topic).length} 題。完整考次與覆蓋率資料不足，無法推估考頻。</p>}
 {mode===2&&<section><h4>本節比對 / 本機已核原題（去重）</h4>
 {(['school_past','moex_official'] as const).map(source=>{
 const all=bank.filter(q=>q.sourceCategory===source)
 const hits=related(topic).filter(q=>q.sourceCategory===source)
 const errors=ctx.attempts.filter(a=>a.creditType==='incorrect'&&hits.some(q=>q.id===a.questionId))
 return <p key={source}>{source==='school_past'?'校內':'一階醫學（一、二）'} · {all.length?hits.length+' / '+all.length:'資料不足'}　{[...new Set(hits.map(q=>q.yearSessionLabel))].join('、')}　個人答錯 {errors.length} 次</p>
 })}
 <small>二階、缺考次、未分類題與教授強調內容尚無完整資料。文字命中不代表已核考點。</small></section>}
 {refs.map(([name,url])=><p key={url}><a href={url} target="_blank" rel="noreferrer">{name}</a></p>)}
 <h4>名詞回想 · 點開核對</h4>
 {cards.slice(i*2,i*2+2).map(([term,en,zh,note])=><details key={term}><summary style={{minHeight:44,cursor:'pointer'}}>{term}　{en}</summary>{zh} · {note}
 <div className="chooser"><button onClick={()=>open(term=== '交叉呈現'?'抗原呈現':term)}>查教材與字幕</button>
 {term!=='交叉呈現'&&related(term).map(q=><button key={q.id} onClick={()=>open(term,q.id)}>{sources[q.sourceCategory]} {q.yearSessionLabel} #{q.originalNumber}</button>)}</div></details>)}
 <div className="chooser"><button onClick={()=>open(topic)}>教材與字幕</button><span>原題文字比對 · {related(topic).length} 題，關聯待核</span>
 {related(topic).map(q=><button key={q.id} onClick={()=>open(topic,q.id)}>{sources[q.sourceCategory]} {q.yearSessionLabel} #{q.originalNumber}</button>)}</div>
 <details><summary>路徑比較與逐步回想</summary><button onClick={()=>hide(!hidden)}>{hidden?'揭曉':'遮住右欄'}</button>
 {[[['類別','來源','辨識'],['I','典型為細胞質','CD8'],['II','典型為囊泡','CD4']],[['分子','位置','作用'],['TAP','內質網膜','轉運'],['HLA-DM','內體路徑','交換']]].map(t=><table key={t[0][0]} style={{width:'100%'}}><tbody>{t.map((r,j)=><tr key={r[0]}>{r.map((v,k)=><td key={k}>{j&&hidden&&k===2?'？':v}</td>)}</tr>)}</tbody></table>)}
 {['細胞質蛋白','吞入蛋白'].map((v,n)=><details key={v}><summary>{v} → 典型路徑？</summary>{n?'內體分解 → DM 協助交換':'蛋白酶體 → TAP 轉運'}<details><summary>→ 膜面</summary>{n?'MHC II → CD4':'MHC I → CD8'}</details></details>)}</details>
 <details><summary>本節自編練習 · 不列入考頻</summary>{[...practice].map(k=><Exercise key={k} start={lessons[+k].id} rows={rows} device={ctx.device} at={c=>open(c)} next={()=>go((i+1)%5)}/>)}</details>
 </section>
 <div className="chooser"><button disabled={!i} onClick={()=>go(i-1)}>上一節</button><button disabled={i===4} onClick={()=>go(i+1)}>下一節</button><button onClick={()=>{localStorage.setItem(key+'-mark',topic);bookmark(topic)}}>加入書籤</button>{mark&&chapters.some(c=>c[0]===mark)&&<button onClick={()=>go(chapters.findIndex(c=>c[0]===mark))}>回書籤 · {mark}</button>}</div>
 </article>
}

