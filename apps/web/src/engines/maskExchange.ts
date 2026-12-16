import Dexie from 'dexie'
import {db} from '../db/medatlasDb'
import {fetchDriveAccountIdentity} from './driveMaterialLibrary'
import {googleAuthManager} from './googleAuthManager'
import {digest} from './pageEvidence'
import {readable} from './unitEvidence'
import {owner,pages,pipeline,save,historyTable,uid,valid,type Sheet,type Shape,type Mark} from './occlusion'
import {hash} from './maskSource'

const format='ma-outline-v1'
const api='https://www.googleapis.com/drive/v3/files'
const hex=/^[0-9a-f]{64}$/
const side=new Dexie('medatlas-mask-exchange')
side.version(1).stores({packets:'id,scope'})
export type Packet={id:string;scope:string;key:string;boxes:Shape[];pending:boolean;sent?:boolean}
const packets=side.table<Packet>('packets')
export function outline(m:Shape):Shape{
 const v:Shape={u:m.u,v:m.v,w:m.w,h:m.h}
 if(m.shape==='橢圓')v.shape=m.shape
 if(m.path){
  if(!Array.isArray(m.path)||m.path.length>2000)throw Error('路徑長度異常')
  v.path=m.path.map(({u,v})=>({u,v}))
 }
 if(!valid(v)||![v.u,v.v,v.w,v.h,...(v.path||[]).flatMap(p=>[p.u,p.v])].every(Number.isFinite))throw Error('座標異常')
 return v
}
export function minimal(marks:Mark[]){
 return marks.filter(m=>!m.ignore&&!m.labelOnly).map(outline)
}
export const sheetKey=(s:Sheet)=>digest([format,pipeline,s.owner,s.sha,s.page,s.image,s.version])
async function permitted(s:Sheet){
 const scope=owner()
 if(['local','default_account'].includes(scope)||s.owner!==scope||await hash(s.blob)!==s.image)throw Error('缺本人帳號或同版原圖')
 if(s.spec){
  const spec=await db.labSpecimens.get(s.spec)
  if(spec?.sourceType!=='local_upload'||spec.isReferenceOnly||spec.sha256!==s.sha)throw Error('受限圖版只留本機')
 }
 if(s.material){
  const m=await db.materials.get(s.material),v=await db.materialVersions.get(s.version)
  if(!m||!v||m.currentVersionId!==s.version||!readable(m,v)||v.sha256!==s.sha||m.accessPolicy!=='downloadable')throw Error('教材權限不足或版本不符')
 }
 if((await pages.get(s.id))?.revision!==s.revision)throw Error('有新版，請重新核對')
}
async function packet(scope:string,key:string,boxes:Shape[],pending=false):Promise<Packet>{
 if(!hex.test(key)||!Array.isArray(boxes)||!boxes.length||boxes.length>500)throw Error('無有效遮罩或超出單頁上限')
 const safe=boxes.map(outline)
 if(JSON.stringify(safe).length>250000)throw Error('遮罩過大，請用本機移轉')
 return {id:await digest([format,scope,key,safe]),scope,key,boxes:safe,pending}
}
export async function stage(s:Sheet){
 await permitted(s)
 const p=await packet(s.owner,await sheetKey(s),minimal(s.marks),true)
 if(p.scope!==owner())throw Error('帳號已切換')
 if(!(await packets.get(p.id))?.sent)await packets.put(p)
 return p
}
export async function inbox(){
 return packets.where('scope').equals(owner()).toArray()
}
export async function drop(id:string){
 const p=await packets.get(id)
 if(p?.scope===owner()&&p.pending&&!p.sent)await packets.delete(id)
}
export function combine(marks:Mark[],boxes:Shape[]){
 const keys=new Set(marks.filter(m=>!m.ignore&&!m.labelOnly).map(m=>JSON.stringify(outline(m))))
 const added:Mark[]=[]
 for(const box of boxes.map(outline)){
  const key=JSON.stringify(box)
  if(keys.has(key))continue
  keys.add(key)
  added.push({...box,id:uid(),skip:true,verified:false,name:'',reason:'私人同步 · 待核遮罩'})
 }
 return added.length?[...marks,...added]:marks
}
export async function applyPacket(p:Packet,s:Sheet){
 await permitted(s)
 const check=await packet(owner(),await sheetKey(s),p.boxes)
 if(p.id!==check.id||p.scope!==owner()||p.key!==check.key)throw Error('非同帳號或非同一圖版')
 const marks=combine(s.marks,check.boxes)
 if(marks===s.marks)return false
 if(!s.sealed)await historyTable.put({...s,id:s.id+'/exchange-'+s.revision})
 await save({...s,marks,sealed:false,sourceReview:false,review:undefined})
 return true
}
// Immutable, content-addressed sidecars. No remote update, delete, or
// implicit acceptance. A different edit is a second file and stays visible.
export async function exchange(signal:AbortSignal){
 const token=googleAuthManager.getValidToken('appdata'),scope=owner()
 if(!token||['default_account','local'].includes(scope))throw Error('請先在同步設定連結同帳號的私人同步與唯讀教材')
 const who=await fetchDriveAccountIdentity({accessToken:token})
 function check(){
  signal.throwIfAborted()
  if(who.accountKey!==scope||scope!==owner()||token!==googleAuthManager.getValidToken('appdata'))throw Error('工作階段或 Drive 身分已變更')
 }
 check()
 const prefix='ma-outline-'+(await digest([scope,format])).slice(0,20)+'-'
 async function drive(url:string,body?:FormData){
  check()
  const r=await fetch(url,{method:body?'POST':'GET',body,redirect:'error',credentials:'omit',signal,headers:{Authorization:'Bearer '+token}})
  if(!r.ok)throw Error('私人空間暫不可用，已保留進度')
  const text=await r.text()
  check()
  if(text.length>1000000)throw Error('同步資料過大')
  return JSON.parse(text)
 }
 const seen=new Set<string>()
 let page='',received=0,sent=0
 const pagesSeen=new Set<string>()
 do{
  if(pagesSeen.has(page))throw Error('重複的 Drive 分頁')
  pagesSeen.add(page)
  const q=new URLSearchParams({q:"name contains '"+prefix+"' and trashed = false",spaces:'appDataFolder',fields:'nextPageToken,files(id,name,size)',pageSize:'100'})
  if(page)q.set('pageToken',page)
  const list=await drive(api+'?'+q)
  for(const file of list.files){
   if(!file.name.startsWith(prefix)||!file.name.endsWith('.json')||Number(file.size)>300000)continue
   const id=file.name.slice(prefix.length,-5)
   if(!hex.test(id)||!/^[A-Za-z0-9_-]+$/.test(file.id)||seen.has(id))continue
   const old=await packets.get(id)
   if(!old||old.pending){
    const data=await drive(api+'/'+file.id+'?alt=media')
    if(data.format!==format)continue
    const p=await packet(scope,data.key,data.boxes)
    if(p.id!==id)throw Error('私人遮罩校驗不符')
    check();await packets.put({...p,sent:true});received++
   }
   seen.add(id)
  }
  page=list.nextPageToken||''
 }while(page)
 const all=await pages.where('owner').equals(scope).toArray()
 const keys=await Promise.all(all.map(sheetKey))
 for(const p of await inbox()){
  if(!p.pending||seen.has(p.id))continue
  const s=all[keys.indexOf(p.key)]
  if(!s)continue
  await permitted(s)
  const current=await packet(scope,await sheetKey(s),minimal(s.marks))
  if(current.id!==p.id)continue
  const form=new FormData()
  const json=(v:unknown)=>new Blob([JSON.stringify(v)],{type:'application/json'})
  form.append('metadata',json({name:prefix+p.id+'.json',parents:['appDataFolder']}))
  form.append('file',json({format,key:current.key,boxes:current.boxes}))
  await drive('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',form)
  check();await packets.put({...current,sent:true});sent++
 }
 return {sent,received}
}
