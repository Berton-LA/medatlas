import JSZip from 'jszip'
import {db,MedAtlasDatabase} from '../db/medatlasDb'
import {owner} from './occlusion'
import {computeBytesSha256 as hash} from './materialBlobSync'
import type {Spec} from './atlasTargets'

export const tables=['labSpecimens','labOspeQuestions','labExtendedSpotterPoints','labPracticeAttempts','labVisualSrs','labCourseConfigs','labOfflinePacks'] as const
const schema='MedAtlas-local-lab-1'
const digest=(s:string)=>hash(new TextEncoder().encode(s))
export async function archiveLab(database=db,progress=(i:number)=>{void i}){
 const user=owner(),zip=new JSZip()
 const rows=await database.transaction('r',tables.map(t=>database.table(t)),async()=>Promise.all(tables.map(t=>database.table(t).toArray())))
 const specs=rows[0] as Spec[]
 const images:string[]=[]
 for(const [i,s] of specs.entries()){
  if(user!==owner())throw Error('帳號已變更')
  if(s.imageBlob){
   const bytes=new Uint8Array(await s.imageBlob.arrayBuffer())
   const sha=await hash(bytes)
   if(s.sha256&&sha!==s.sha256.toLowerCase())throw Error('圖版不一致，未產生備份')
   zip.file('pixels/'+i,bytes)
   images.push(sha)
   s.mimeType=s.imageBlob.type||s.mimeType
   delete s.imageBlob
  }else images.push('')
  progress(i+1)
 }
 const json=JSON.stringify({schema,created:new Date().toISOString(),user:await digest(user),tables,rows,images})
 zip.file('lab.json',json)
 zip.file('lab.sha256',await digest(json))
 const blob=await zip.generateAsync({type:'blob',compression:'STORE',streamFiles:true})
 if(user!==owner())throw Error('帳號已變更')
 return {blob,counts:rows.map(a=>a.length),images:images.filter(Boolean).length}
}
export async function unpackLab(file:Blob,progress=(i:number)=>{void i}){
 const user=owner()
 if(file.size>1_800_000_000)throw Error('檔案過大')
 const zip=await JSZip.loadAsync(await file.arrayBuffer(),{checkCRC32:true})
 const json=await zip.file('lab.json')?.async('string')
 if(!json||await digest(json)!==await zip.file('lab.sha256')?.async('string'))throw Error('清單不完整')
 const data=JSON.parse(json)
 if(data.schema!==schema||JSON.stringify(data.tables)!==JSON.stringify(tables)||data.user!==await digest(user)||
   !Array.isArray(data.rows)||data.rows.length!==tables.length||data.rows.some((r:unknown)=>!Array.isArray(r))||data.images?.length!==data.rows[0].length)
   throw Error('格式或本機帳號不符')
 const specs=data.rows[0] as Spec[]
 for(const [i,s] of specs.entries()){
  if(s.imageBlob)throw Error('圖檔格式錯誤')
  if(data.images[i]){
   const bytes=await zip.file('pixels/'+i)?.async('uint8array')
   if(!bytes||await hash(bytes)!==data.images[i]||s.sha256&&s.sha256.toLowerCase()!==data.images[i])throw Error('影像驗證失敗')
   s.imageBlob=new Blob([new Uint8Array(bytes)],{type:s.mimeType})
  }
  progress(i+1)
 }
 if(user!==owner())throw Error('帳號已切換')
 return {user,rows:data.rows as {id:string}[][]}
}
// This routine never updates a record. Conflicts abort the entire transaction.
export async function restoreLab(data:Awaited<ReturnType<typeof unpackLab>>,database:MedAtlasDatabase){
 await database.transaction('rw',tables.map(t=>database.table(t)),async()=>{
  for(const [i,name] of tables.entries()){
   const table=database.table(name)
   if(await table.count()){
    if(name==='labCourseConfigs')continue
    throw Error('目標圖庫已有紀錄，不覆蓋任何資料')
   }
   await table.bulkAdd(data.rows[i])
  }
  if(data.user!==owner())throw Error('帳號已切換')
 })
}
export async function rehearse(data:Awaited<ReturnType<typeof unpackLab>>){
 const test=new MedAtlasDatabase('MedAtlas-restore-test-'+crypto.randomUUID())
 try{
  await restoreLab(data,test)
  const counts=await Promise.all(tables.map(t=>test.table(t).count()))
  if(counts.some((n,i)=>n!==data.rows[i].length))throw Error('還原筆數不符')
  for(const s of data.rows[0] as Spec[]){
   const a=await test.labSpecimens.get(s.id)
   if(!a||a.sha256!==s.sha256||a.imageBlob?.size!==s.imageBlob?.size)throw Error('還原影像不符')
  }
  return counts
 }finally{await test.delete()}
}
