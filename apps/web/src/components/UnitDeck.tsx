import {useEffect,useState} from 'react'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {indexFields} from './fieldIndex'
import {unitExclusion,distinctUnits,unitChoices,unitKey} from '../engines/unitExam'
import {chooseRound} from '../engines/unitPractice'
import type {Scope} from './qwenPractice'

type Item={s:Spec;inferred:boolean}
type Report={items:Item[];ready:Spec[];graded:Spec[];rescued:number;held:{s:Spec;reason:string}[]}
type Props=Scope&{items:Item[];other:Spec[];sandbox:boolean;exam:(deck:Spec[],others:Spec[])=>void;count:number;random:boolean;start:(deck:Spec[])=>void;review?:(id:string)=>void;topics:string[]}
export function UnitDeck({items,other,sandbox,exam,count,random,start,review,questions,points,topics}:Props){
 const [report,update]=useState<Report>()
 const [pause,stop]=useState<Item[]>()
 const [retry,reset]=useState(0)
 const paused=pause===items
 const current=report?.items===items?report:undefined
 const ready=current?.ready||[],held=current?.held||[]
 const eligible=distinctUnits(current?.graded||[]).filter(s=>other.some(v=>v.id===s.id))
 const excluded=new Map<string,number>()
 if(current)for(const s of ready)if(!eligible.includes(s)){
   const reason=unitExclusion(s)||(!current.graded.includes(s)?'遮罩待檢查':'分類衝突、重複或單元不明')
   excluded.set(reason,(excluded.get(reason)||0)+1)
 }
 const options=unitChoices(eligible)
 const rivals=options.length===1?other.filter(s=>unitKey(s)&&unitKey(s)!==options[0]):[]
 const done=ready.length+held.length
 useEffect(()=>{
   if(paused)return
   const c=new AbortController()
   void indexFields(items.map(x=>x.s),{questions,points},c.signal,rows=>{
    update({items,ready:rows.filter(x=>x.a.ready).map(x=>x.s),graded:rows.filter(x=>x.a.grade).map(x=>x.s),
      rescued:rows.filter(x=>x.a.rescued).length,held:rows.filter(x=>!x.a.ready).map(x=>({s:x.s,reason:x.a.after}))})
   }).catch(()=>{if(!c.signal.aborted)stop(items)})
   return ()=>c.abort()
 },[items,questions,points,paused,retry])
 return <section className="card-subtle stack-sm" id="unit-deck">
   {topics.length===1&&topics[0]==='軟骨與骨'&&<a href="?unit=OSPE&scope=bone">本單元純構造題</a>}
   <a href="?audit=library">逐圖清冊 · 分類、視野裁切與失敗重算</a>
   <strong>{topics.join('、')||'全科圖庫'} · 可遮字自測 {ready.length} 張 · 暫不出題 {held.length} 張</strong>
   <small>已檢查 {done} / {items.length} 張 · 依來源推測單元 {items.filter(i=>i.inferred).length} 張。僅在本機檢查，已保留遮罩、改考其他目標或整體視野 {current?.rescued||0} 張。</small>
   {done<items.length&&<progress style={{width:'100%'}} max={items.length} value={done}/>}
   <div className="row" style={{flexWrap:'wrap',gap:8}}>
     <button className="btn btn-primary" id="unit-practice" disabled={!ready.length}
       onClick={()=>start(chooseRound(ready,count,random))}>
       {ready.length?'開始單元遮字自測 · '+Math.min(count,ready.length)+' 張（不計分）':done===items.length?'目前沒有通過遮罩檢查的圖片':paused?'已停止檢查':'檢查圖片中…'}
     </button>
     {!paused&&done<items.length?<button className="btn" onClick={()=>stop(items)}>停止檢查</button>:
       <button className="btn" onClick={()=>{stop(undefined);reset(x=>x+1)}}>{paused?'續跑':'重新檢查'}</button>}
   </div>
   {done<items.length&&ready.length<count&&<small>等候檢查可補足本輪張數，或先用已通過的圖片開始。</small>}
   {done===items.length&&<div className="stack-xs">
     <strong>圖庫單元辨識 · {eligible.length} 張可按分類計分</strong>
     {!!excluded.size&&<small>僅供自測 · {[...excluded].map(([why,n])=>why+' '+n+' 張').join('、')}</small>}
     {eligible.length>0&&(options.length>=2||rivals.length>0)?<>
       <small>採自動遮字，仍可能有殘字。按圖庫已指定的單元評分，與構造針點分開。{rivals.length?'為避免單一答案，開卷時另抽同科其他單元作對照。':''}每站選一個單元，交卷才公布答案。{sandbox?'測試模式不留紀錄。':'會記錄正式得分。'}</small>
       <button className="btn btn-primary" disabled={count<2} onClick={()=>exam(eligible,rivals)}>{count<2?'請選至少 2 站':(sandbox?'測試':'正式計分')+' · 跨單元辨識（最多 '+Math.min(count,rivals.length?2*Math.min(eligible.length,rivals.length):eligible.length)+' 站）'}</button>
     </>:<small>需至少兩個明確單元才能盲測。推測標籤和參考圖不計分。</small>}
   </div>}
   {!!held.length&&<details><summary>查看排除原因與修正入口（{held.length}）</summary>
     {held.map(({s,reason},i)=><div className="row" key={s.id} style={{gap:8,flexWrap:'wrap'}}>
       <span>第 {i+1} 張 · {reason}</span>
       {review&&<button className="btn btn-sm" onClick={()=>review(s.id)}>核對此圖</button>}
     </div>)}
   </details>}
 </section>
}
