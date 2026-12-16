import {useEffect,useState} from 'react'
import {db} from '../db/medatlasDb'
import {distinct,history,key,names,imgKey,level,levels,emptyPoint,split,type Spec,type Target,type Attempt,type Item,type Question} from '../engines/atlasTargets'
import {norm} from '../engines/labReview'
import {partition,saveEntry} from '../engines/atlasScan'
import type {LabCourseConfig} from '../types/labModels'
export function stats(rows:Attempt[]){
 const ok=rows.filter(a=>a.outcome==='correct').length
 return rows.length?ok+'/'+rows.length+' · '+Math.round(100*ok/rows.length)+'% · '+(rows.reduce((a,b)=>a+b.durationMs,0)/rows.length/1000).toFixed(1)+' 秒':'尚無作答'
}
export function Coverage({images,items,pending,attempts,terms,done,available,review}:{images:Spec[];items:Item[];pending:Target[];attempts:Attempt[];terms:Target[];done:number;available:number;review:(s:Spec)=>void}){
 const union=new Map<string,Target>()
 for(const p of [...terms,...pending,...items.map(a=>a.p)])if(key(p))union.set(key(p),p)
 const lines=[...union.values()].map(p=>{
  const h=history(p,attempts),e=items.filter(t=>key(t.p)===key(p)),draft=pending.filter(t=>key(t)===key(p))
  return {p,h,confirmed:e.length>0,photos:distinct([...e.map(t=>imgKey(t.s)),...images.filter(s=>draft.some(p=>p.specimenId===s.id)).map(imgKey)]).length}
 })
 const real=attempts.filter(a=>lines.some(l=>l.h.includes(a))).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
 const buckets=(f:(p:Target)=>string)=>distinct(lines.map(l=>f(l.p))).map(v=>{
  const a=lines.filter(l=>f(l.p)===v)
  return <li key={v}>{v}　{a.filter(l=>l.confirmed).length}/{a.length} 已核對 · 已練 {a.filter(l=>l.h.length).length}</li>
 })
 const wrong=real.filter(a=>a.outcome!=='correct'),recommend=lines.slice().sort((a,b)=>a.h.length===0?-1:b.h.length===0?1:a.h.filter(x=>x.outcome==='correct').length/a.h.length-b.h.filter(x=>x.outcome==='correct').length/b.h.length)
 return <section className="card stack-sm">
 <h3>考點覆蓋率與弱點</h3>
 <p>依目前範圍及已收錄的清單計算。相同構造合併，多點不重複計入知識考點。AI 未核對練習不列入成績。</p>
 <div className="atl-figures">{Object.entries({'範圍考點':lines.length,'有圖候選或已核對':lines.filter(x=>x.photos).length,'已核對構造':lines.filter(x=>x.confirmed).length,'候選點待核':pending.length,'獨立原圖':distinct(images.map(imgKey)).length,'待分析圖檔':images.length-done,'正式圖像考點':items.length,'有效位置':distinct(items.flatMap(a=>a.p.points.map(p=>[a.s.id,key(a.p),p.u,p.v].join('/')))).length,'可組成正式站':available,'未練考點':lines.filter(x=>!x.h.length).length}).map(([k,v])=><div key={k}><strong>{v}</strong>{k}</div>)}</div>
 <p>缺圖或待建立位置　{lines.filter(x=>!x.photos).map(x=>names(x.p)[0]).join('、')||'目前清單無缺口'}</p>
 <p>建議先練　{recommend.filter(x=>x.confirmed).slice(0,5).map(x=>names(x.p)[0]).join('、')||'請先核對圖片位置'}</p>
 <div className="atl-row"><span>陌生圖　{stats(real.filter(a=>a.isUnseenImage))}</span><span>重複圖　{stats(real.filter(a=>!a.isUnseenImage))}</span></div>
 <p>最近 20 次　{stats(real.slice(0,20))}　前 20 次　{stats(real.slice(20,40))}</p>
 <details open><summary>章節、器官系統、層級</summary><div className="atl-grid"><ul>{buckets(p=>p.topic||p.unitName)}</ul><ul>{buckets(p=>p.atlas?.system||'未標系統')}</ul><ul>{buckets(p=>levels[level(p)]||level(p))}</ul></div></details>
 <details open><summary>各考點 · 不同原圖數、正確率與平均作答時間</summary>
 <table><thead><tr><th>考點</th><th>原圖</th><th>正式成績</th></tr></thead><tbody>{lines.map(x=><tr key={key(x.p)}><td>{names(x.p)[0]}</td><td>{x.photos}</td><td>{stats(x.h)}</td></tr>)}</tbody></table></details>
 <details><summary>逐圖考點數</summary>{images.map(s=><button key={s.id} onClick={()=>review(s)}>{s.sourceMaterialTitle} · {distinct(items.filter(a=>a.s.id===s.id).map(a=>key(a.p))).length}</button>)}</details>
 <details><summary>易混淆與錯因 · {wrong.length} 筆</summary>{wrong.slice(0,100).map(a=><p key={a.id}>{a.expectedAnswer} ← {a.userAnswer||'空白'}　{a.errorReason||'未標記'}</p>)}</details>
 </section>
}

export function Catalogue({course,images,questions,known,save,go}:{course:LabCourseConfig;images:Spec[];questions:Question[];known:Target[];save:()=>Promise<void>;go?:(id:string,page:number)=>void}){
 const [q,query]=useState(''),[text,edit]=useState(''),[message,tell]=useState('')
 const [hits,set]=useState<{label:string;page:number;excerpt:string;id:string}[]>([]),[hints,hint]=useState<string[]>([])
 const scope=partition(course.id)
 useEffect(()=>{
  let active=true
  const timer=setTimeout(async()=>{
   const linked=new Set(images.map(s=>s.sourceMaterialId).filter(Boolean))
   const indices=await db.materialKnowledgeIndices.toArray()
   const chapters=distinct(images.map(s=>s.unitName)),search=norm(q)
   const words=new Set([...known.flatMap(p=>names(p)),...questions.flatMap(t=>t.subQuestions.flatMap(r=>r.verifiedByUser?r.acceptedAnswers:[])),...images.flatMap(s=>s.keyStructures||[])])
   const kp=await db.knowledgePoints.toArray()
   kp.filter(p=>p.courseIds.includes(course.id)).forEach(p=>[p.titleZh,p.titleEn,...p.keyTermsEn].forEach(w=>words.add(w)))
   const found:typeof hits=[]
   for(const i of indices){
    if(i.status!=='indexed'||!linked.has(i.materialId)&&!(i.courseBucket===course.id&&chapters.includes(i.chapterHint||'')))continue
    for(const v of Object.values(i.pageTextIndex||{})){
     if(!v.text?.trim()||v.pageNum<1||v.pageNum>i.pageCount)continue
     const at=v.text.toLowerCase().indexOf(search)
     if(at<0)continue
     if(found.length<40)found.push({label:i.name,id:i.materialId,page:v.pageNum,excerpt:v.text.slice(Math.max(0,at-38),at+130)})
     for(const line of v.text.split(/\n|[•●]/).slice(0,60)){
      const w=line.replace(/^(\d+[.)、]|\*)\s*/,'').trim()
      if(w.length>=3&&w.length<68&&!/[。!?@]|http/i.test(w)&&!/^([0-9. ]+)$/.test(w)&&words.size<5000)words.add(w)
     }
    }
   }
   if(active){set(found);hint([...words].filter(w=>w&&norm(w).includes(search)).slice(0,100))}
  },260)
  return()=>{clearTimeout(timer);active=false}
 },[course.id,images,questions,known,q])
 async function insert(){
  const sample=images[0]
  const rows=text.trim().split('\n').filter(s=>s.trim())
  for(const row of rows){
   const [en,zh,unit,cat,system,aliases,parents,typical,source]=row.split('\t').map(t=>t.trim())
   if(!en&&!zh)continue
   const p=emptyPoint(sample||{id:'theory',courseId:course.id,sha256:'',unitName:unit||'未分類'} as Spec)
   const point={...p,specimenId:'theory',imageVersionHash:'',unitName:unit||sample?.unitName||'未分類',nameEn:en||'',nameZh:zh||'',aliases:split(aliases),sourceRef:source||'',sourcePageNum:undefined,
    atlas:{theoryOnly:true,levels:[Object.keys(levels).find(k=>levels[k]===cat)||cat||'other'],parents:split(parents),system,typical}}
   await saveEntry({scope,id:scope+'/term/'+point.unitName+'/'+key(point),point,status:'term',time:new Date().toISOString()})
  }
  await save();edit('');tell('已整理 '+rows.length+' 列清單，僅供範圍及缺圖分析')
 }
 return <section className="card stack-sm">
  <h3>教材與考點清單</h3>
  <input aria-label="搜尋教材" placeholder="搜尋已連結教材、圖庫關鍵詞或核對過的考題" value={q} onChange={e=>query(e.target.value)}/>
  <small>掃描已連結的本機全文索引、考題、結構與知識點。下方可能包含標題及非考點文字。選取詞彙整理清單，教材提及不代表圖中可見。</small>
  <div className="atl-tags">{hints.map(w=><button key={w} onClick={()=>edit(t=>t+(t?'\n':'')+w)}>{w}</button>)}</div>
  {hits.map((h,i)=><details key={i}><summary>{h.label} · p.{h.page}</summary>{h.excerpt}{go&&<button onClick={()=>go(h.id,h.page)}>回教材</button>}</details>)}
  <label>每行一筆，用 Tab 分隔英文、中文、單元、層級、系統、別名、上層、教材特徵、出處
  <textarea rows={5} value={text} onChange={e=>edit(e.target.value)} placeholder="可直接貼上實驗辨識清單或表格"/></label>
  <button disabled={!text.trim()} onClick={()=>void insert().catch(e=>tell(String(e)))}>存入範圍清單</button><output>{message}</output>
 </section>
}
