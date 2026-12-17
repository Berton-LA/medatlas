import {useState} from 'react'
import {Lens} from './AtlasLens'
import {balanced,unitKey,unitChoices} from '../engines/unitExam'
import {type Indexed,indexedRaster} from './fieldIndex'
import {getScope} from './fieldRows'
import {preparePractice} from './qwenPractice'
import {decoded} from '../engines/examPixels'
import {sha} from '../engines/atlasScan'
import type {Spec} from '../engines/atlasTargets'
import {owner} from '../engines/occlusion'
import {db} from '../db/medatlasDb'
export function PhotoStudy({items,unit,back}:{items:Indexed[];unit:boolean;back:()=>void}){
 const [deck,set]=useState<Spec[]>([]),[account]=useState(owner),[i,go]=useState(0),[answers,mark]=useState<string[]>([]),[busy,lock]=useState(false),[msg,say]=useState('')
 const [value,write]=useState('')
 const list=items.filter(r=>unit?r.a.grade:r.a.ready).map(r=>r.s)
 const names=unitChoices(list)
 async function start(n:number){
  lock(true);say('')
  try{
   const chosen=unit?balanced(list,n):list.slice(0,n)
   if(!chosen.length)throw Error('請選所有單元，至少兩個單元才能盲測')
   const scope=await getScope(),d=[]
   for(const s of chosen){
    const b=await db.labSpecimens.get(s.id)
    if(!b?.imageBlob||b.updatedAt!==s.updatedAt||await sha(b.imageBlob)!==s.sha256)throw Error('原圖已改版')
    const blob=unit?await indexedRaster(b,scope):await decoded(b.imageBlob,async im=>{
      const result=await preparePractice({s:b},im,scope)
      if(result.blocked||!result.blob)throw Error('圖面待核')
      return result.blob
    })
    d.push({...s,imageBlob:blob,annotations:[]})
   }
   if(owner()===account)set(d)
  }catch(e){say(e instanceof Error?e.message:'無法出題')}finally{lock(false)}
 }
 if(owner()!==account)return null
 return <section className="card stack-sm"><h2>{unit?'單元辨識':'遮字自測'} · 獨立試做</h2>
 {!deck.length?<div className="study-tools">
 <button disabled={busy} onClick={()=>void start(unit?2:1)}>短回合 · {unit?2:1} 站</button>
 <button disabled={busy} onClick={()=>void start(10)}>最多 10 站</button>
 <span>{busy?'核對圖版中…':msg}</span></div>:i<deck.length?<><Lens s={deck[i]} raw/>
 {unit?<select value={value} onChange={e=>write(e.target.value)}><option value="">選擇單元</option>{names.map(x=><option key={x}>{x}</option>)}</select>:<input value={value} onChange={e=>write(e.target.value)} placeholder="記錄看到的考點"/>}
 <button onClick={()=>{mark([...answers,value]);write('');go(i+1)}}>{i+1===deck.length?'交卷看來源':'下一站'}</button></>:<>
 <h3>{unit?'單元命中 '+deck.filter((s,j)=>answers[j]===unitKey(s)).length+' / '+deck.length:'遮字自評，不計分'}</h3>
 {deck.map((s,j)=><details key={s.id}><summary>第 {j+1} 站 · {answers[j]||'空白'} · {s.unitName} · {s.sourceMaterialTitle}</summary>
 <Lens s={items.find(r=>r.s.id===s.id)!.s} raw/></details>)}</>}
 <button onClick={back}>返回練習</button>
 </section>
}
