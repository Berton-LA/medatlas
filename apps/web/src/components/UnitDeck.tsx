import {useEffect,useState} from 'react'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {decoded} from '../engines/examPixels'
import {labels} from '../engines/practiceAudit'
import {chooseRound} from '../engines/unitPractice'
import {preparePractice,type Scope} from './qwenPractice'

type Item={s:Spec;inferred:boolean}
type Report={items:Item[];ready:Spec[];held:{s:Spec;reason:string}[]}
type Props=Scope&{items:Item[];count:number;random:boolean;start:(deck:Spec[])=>void;review?:(id:string)=>void;topics:string[]}
export function UnitDeck({items,count,random,start,review,questions,points,topics}:Props){
 const [report,update]=useState<Report>()
 const [pause,stop]=useState<Item[]>()
 const [retry,reset]=useState(0)
 const paused=pause===items
 const current=report?.items===items?report:undefined
 const ready=current?.ready||[],held=current?.held||[]
 const done=ready.length+held.length
 useEffect(()=>{
   if(paused)return
   let live=true
   const ready:Spec[]=[],held:Report['held']=[]
   update({items,ready:[],held:[]})
   async function scan(){
     for(const {s} of items){
       await new Promise(resolve=>setTimeout(resolve,12))
       if(!live)return
       try{
         const result=await decoded(s.imageBlob!,img=>preparePractice({s},img,{questions,points}),15000)
         if(!live)return
         if(result.blocked||!result.blob)held.push({s,reason:labels[result.issue]})
         else ready.push(s)
       }catch{
         if(!live)return
         held.push({s,reason:'讀圖失敗或遮罩待核對'})
       }
       update({items,ready:ready.slice(),held:held.slice()})
     }
   }
   void scan()
   return ()=>{live=false}
 },[items,questions,points,paused,retry])
 return <section className="card-subtle stack-sm" id="unit-deck">
   <strong>{topics.join('、')} · 可遮字自測 {ready.length} 張 · 暫不出題 {held.length} 張</strong>
   <small>已檢查 {done} / {items.length} 張 · 依來源推測單元 {items.filter(i=>i.inferred).length} 張。僅在本機檢查，未核對的圖片不計分。</small>
   {done<items.length&&<progress style={{width:'100%'}} max={items.length} value={done}/>}
   <div className="row" style={{flexWrap:'wrap',gap:8}}>
     <button className="btn btn-primary" id="unit-practice" disabled={!ready.length}
       onClick={()=>start(chooseRound(ready,count,random))}>
       {ready.length?'開始單元遮字自測 · '+Math.min(count,ready.length)+' 張（不計分）':done===items.length?'目前沒有通過遮罩檢查的圖片':paused?'已停止檢查':'檢查圖片中…'}
     </button>
     {!paused&&done<items.length?<button className="btn" onClick={()=>stop(items)}>停止檢查</button>:
       <button className="btn" onClick={()=>{stop(undefined);reset(x=>x+1)}}>重新檢查</button>}
   </div>
   {done<items.length&&ready.length<count&&<small>等候檢查可補足本輪張數，或先用已通過的圖片開始。</small>}
   {!!held.length&&<details><summary>查看排除原因與修正入口（{held.length}）</summary>
     {held.map(({s,reason},i)=><div className="row" key={s.id} style={{gap:8,flexWrap:'wrap'}}>
       <span>第 {i+1} 張 · {reason}</span>
       {review&&<button className="btn btn-sm" onClick={()=>review(s.id)}>核對此圖</button>}
     </div>)}
   </details>}
 </section>
}
