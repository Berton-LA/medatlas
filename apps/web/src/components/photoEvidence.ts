import Dexie from 'dexie'
import {Reader} from '../engines/maskSource'
import {decoded} from '../engines/examPixels'
import {owner} from '../engines/occlusion'
import {unitKey} from '../engines/unitExam'
import {closeImage} from '../engines/atlasTargets'
import {inferUnit} from '../engines/fieldRepair'
import type {Indexed} from './fieldIndex'

const cache=new Dexie('MedAtlasPrintedEvidence')
cache.version(1).stores({pages:'key'})
const pages=cache.table<{key:string;text:string;count:number},string>('pages')
export const textEvidence=(rows:Indexed[])=>pages.bulkGet(rows.map(r=>r.a.key)).catch(()=>[])
export async function readEvidence(list:Indexed[],signal:AbortSignal,tell:(msg:string)=>void){
 const reader=new Reader(),scope=owner()
 let found=0,failed=0
 try{
  for(const [i,{s,a}] of list.entries()){
   signal.throwIfAborted()
   if(!s.imageBlob||scope!==owner()||a.hash!==s.sha256.toLowerCase())continue
   tell('本機圖中文字 '+(i+1)+' / '+list.length+' · 有單元詞 '+found+' · 失敗 '+failed)
   try{
    const saved=await pages.get(a.key)
    if(saved){if(inferUnit(saved.text).length)found++;continue}
    const words=await decoded(s.imageBlob,im=>reader.read(im,signal,false,true),48000)
    const text=words.map(x=>x.text).join(' ').slice(0,1800)
    signal.throwIfAborted()
    if(scope!==owner())throw Error()
    await pages.put({key:a.key,text,count:words.length})
    if(inferUnit(text).length)found++
   }catch{signal.throwIfAborted();reader.close();failed++}
  }
 }finally{reader.close()}
 tell('文字處理結束 · '+list.length+' 張 · 有單元詞 '+found+' · 失敗 '+failed)
}
function distribution(r:Indexed){
 const f=r.a.feature
 // Order-free colour, density and detail help compare embedded images to photos.
 return [0,1,2].flatMap(i=>f.filter((_,j)=>j%3===i).sort((a,b)=>a-b))
}
export function neighbours(list:Indexed[],set:Set<Indexed['s']>){
 const refs=list.filter(r=>set.has(r.s)).map(r=>({r,values:distribution(r)}))
 return (row:Indexed)=>{
  if(set.has(row.s)||!row.a.feature.length)return []
  const z=distribution(row)
  const near=refs.filter(({r})=>r.s.courseId===row.s.courseId&&!closeImage(r.s,row.s)&&r.a.hash!==row.a.hash)
   .map(({r,values})=>({id:r.s.id,unit:unitKey(r.s),distance:values.reduce((n,x,i)=>n+Math.abs(x-z[i]),0)/z.length})).sort((a,b)=>a.distance-b.distance)
  const seen=new Set<string>()
  const distinct=near.filter(x=>!seen.has(x.unit)&&seen.add(x.unit))
  return distinct.slice(0,3)
 }
}
