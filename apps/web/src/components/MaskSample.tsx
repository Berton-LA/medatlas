import {useState,useEffect} from 'react'
import {blindTable,owner,type Sheet} from '../engines/occlusion'
import {paint} from './MaskStudy'
import {useURL} from './MaskEditor'
const names=['答案標籤','漏遮標籤','需保留構造','誤遮構造','必要箭尖','被遮箭尖']
type Sample={id:string;owner:string;sample:true;values:number[];time:number;revision:number}
const key=(s:Sheet)=>'audit-'+s.id+'-'+s.revision
import {flags} from '../engines/reviewQueue'
export function MaskSample({data,hold}:{data:Sheet[];hold:(s:Sheet)=>void}){
 const [chosen,set]=useState<Sheet>(),[blob,mask]=useState<Blob>(),[scores,score]=useState<Sample[]>([]),[values,input]=useState<string[]>([])
 const [note,tell]=useState('')
 const src=useURL(chosen?.blob),face=useURL(blob)
 useEffect(()=>{void blindTable.where('owner').equals(owner()).toArray().then(rows=>score(rows.filter(a=>a.sample)))},[])
 const [risk,filter]=useState(true)
 const sorted=data.slice().sort((a,b)=>a.image.localeCompare(b.image))
 const anomaly=(x:Sheet)=>flags(x).some(f=>/過多|紋理|殘字|箭尖|待查|無效/.test(f))
 const sample=risk?sorted.filter(anomaly):sorted.filter(x=>!anomaly(x)).filter((_,i)=>!(i%5))
 const list=scores.filter(x=>sample.some(s=>key(s)===x.id))
 const next=sample.find(s=>!list.some(a=>a.id===key(s)))
 const sum=(i:number)=>list.reduce((n,r)=>n+r.values[i],0)
 async function open(){
  if(!next)return
  tell('');mask(undefined);input([]);set(next)
  try{mask(await paint(next,[],0))}catch{tell('版本失效，請先更新教材')}
 }
 async function save(){
  if(!chosen||!blob||owner()!==chosen.owner)return
  const nums=names.map((_,i)=>values[i]?.trim()?Number(values[i]):-1)
  if(nums.some((n,i)=>!Number.isInteger(n)||n<0||i%2&&n>nums[i-1])){tell('請填寫全部整數，錯誤數不可超過分母');return}
  const row:Sample={id:key(chosen),owner:chosen.owner,sample:true,values:nums,time:chosen.elapsed||0,revision:chosen.revision}
  await blindTable.put(row)
  const failed=nums[1]+nums[3]+nums[5]>0
  if(failed&&chosen.sealed)hold({...chosen,sealed:false,review:undefined})
  score(prev=>[...prev.filter(x=>x.id!==row.id),row]);tell(failed?'已保存，問題圖版暫停出題，請修正後重核':'已保存本機抽查');set(undefined)
 }
 return <details><summary>人工抽查 · {list.length} / {sample.length}</summary>
 <button onClick={()=>{filter(!risk);set(undefined)}}>{risk?'異常全查 · 切換一般抽查':'一般抽查 · 切換異常全查'}</button><p>異常全查，另將其餘圖版依影像雜湊排序，從第 1 張起每 5 張取 1 張。改版後須重測。先用文字標籤、必要構造和原圖箭尖分別計數，每處計一次。</p>
 {[0,2,4].map(i=><div key={i}>{names[i+1]} {sum(i+1)} / {sum(i)} · {sum(i)?(100*sum(i+1)/sum(i)).toFixed(1)+'%':'無法估計'}</div>)}
 <button disabled={!next} onClick={open}>下一筆抽查</button>
 {chosen&&<><p>{chosen.title} · p.{chosen.page} · 編輯累計 {chosen.elapsed?.toFixed(1)||'待測'} 秒</p>
 <div className="oc-pair"><img alt="原圖" src={src}/><img alt="遮罩" src={face}/></div>
 {names.map((name,i)=><label key={i}>{name} <input style={{maxWidth:'6em'}} min={0} type="number" value={values[i]||''} onChange={e=>{const v=values.slice();v[i]=e.target.value;input(v)}}/></label>)}
 <button disabled={!blob} onClick={save}>保存本筆抽查</button></>}
 {note}</details>
}
