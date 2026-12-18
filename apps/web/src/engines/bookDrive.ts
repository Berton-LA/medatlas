import {fetchDriveAccountIdentity} from './driveMaterialLibrary'
import {getExpectedMaterialAccountKey,bindFirstBookAccount} from './driveAction'
import {googleAuthManager} from './googleAuthManager'
import {hash,type Book} from './privateBook'

const limit=8*1024*1024
const prefix='medatlas-private-book-v1-'
const api='https://www.googleapis.com/drive/v3/files'
export async function unpackBook(raw:string,account:string,digest:string):Promise<Book>{
 const invalid=()=>{throw Error('私人章節驗證失敗')}
 if(raw.length>limit||await hash(raw)!==digest)invalid()
 const b=JSON.parse(raw) as Book
 if(!b||b.account!==account||typeof b.id!=='string'||!b.id||b.id.length>512||typeof b.title!=='string'||!Number.isFinite(b.time)||
 !Array.isArray(b.parts)||!b.parts.length||b.parts.length>20000)invalid()
 for(const p of b.parts){
  if(p.lesson){
   const {draft,stage,titles,questions}=p.lesson
   if(!draft||(draft.quote!==undefined&&typeof draft.quote!=='string')||[draft.guide,draft.body,draft.term,draft.recall].some(t=>typeof t!=='string'||t.length>800)||
    (stage!==undefined&&!/^[a-zA-Z0-9_-]{3,120}$/.test(stage))||
    (p.lesson.reflection!==undefined&&typeof p.lesson.reflection!=='string')||[titles,questions,p.lesson.notes,p.lesson.responses].some(a=>a!==undefined&&(!Array.isArray(a)||a.some(t=>typeof t!=='string'))))invalid()
  }
  if((p.correction!==undefined&&typeof p.correction!=='string')||typeof p.original!=='string'||typeof p.note!=='string'||typeof p.verified!=='boolean'||typeof p.id!=='string'||
   !Array.isArray(p.refs)||!p.refs.length||p.refs.some(r=>(r.context!==undefined&&(!Array.isArray(r.context)||r.context.length>3||r.context.some(s=>typeof s!=='string')))||[r.seconds,r.end].some(t=>t!==undefined&&(!Number.isFinite(t)||t<0||t>86400))||![r.material,r.at,r.title,r.version].every(x=>typeof x==='string')||(r.page!==undefined&&!Number.isSafeInteger(r.page))))invalid()
 }
 return b
}

// Immutable appData files, separate from the progress backup. Never overwrite either copy.
export async function exchangeBooks(account:string,save:(book:Book)=>Promise<void>,upload?:Book){
 return exchangeFiles(account,save,upload?JSON.stringify(upload):'',prefix,unpackBook)
}

export async function exchangeFiles<T>(account:string,save:(item:T)=>Promise<void>,payload:string,prefix:string,decode:(raw:string,account:string,sha:string)=>Promise<T>,known?:(sha:string)=>Promise<boolean>){
 const upload=!!payload
 const initial=getExpectedMaterialAccountKey()
 let first=!upload&&((account==='local'&&initial===null)||(account==='default_account'&&initial==='default_account'))
 if(!first&&(!account||['local','default_account'].includes(account)||getExpectedMaterialAccountKey()!==account))throw Error('請先連線私人 Drive 與教材帳號')
 if(!googleAuthManager.getValidToken('appdata')){
  const {getConfiguredGoogleClientId,ensureGisLoaded}=await import('./googleDriveSync')
  const clientId=getConfiguredGoogleClientId().trim()
  if(!clientId)throw Error('請先在同步設定連線私人 Drive')
  await ensureGisLoaded()
  try{await googleAuthManager.acquireAccessToken({channel:'appdata',clientId,forceConsent:false,forceRefresh:false})}
  catch{throw Error('無法連線私人 Drive，請確認 Google 授權')}
 }
 const session=googleAuthManager.getValidToken('appdata')
 if(!session||getExpectedMaterialAccountKey()!==(first?initial:account))throw Error('請確認私人 Drive 連線和帳號')
 const who=await fetchDriveAccountIdentity({accessToken:session})
 if(first){
  if(!/^acct_[a-zA-Z0-9_-]+$/.test(who.accountKey))throw Error('無法確認新裝置帳號')
  account=who.accountKey
 }
 function check(){
  if(who.accountKey!==account||getExpectedMaterialAccountKey()!==(first?initial:account)||googleAuthManager.getValidToken('appdata')!==session)throw Error('請核對同步帳號')
 }
 async function send(url:string,body?:FormData){
  check()
  const res=await fetch(url,{method:body?'POST':'GET',body,redirect:'error',credentials:'omit',headers:{Authorization:'Bearer '+session}})
  check()
  if(!res.ok||Number(res.headers.get('content-length'))>limit)throw Error('Drive 無法完成，請核對連線與容量')
  return res
 }
 const digest=await hash(payload)
 if(upload){
  if(new Blob([payload]).size>limit)throw Error('單章上限 8 MiB')
  await decode(payload,account,digest)
 }
 const query=upload?"name = '"+prefix+digest+".json'":"name contains '"+prefix+"'"
 let page='',count=0
 do{
  const params=new URLSearchParams({spaces:'appDataFolder',q:'trashed = false and '+query,fields:'nextPageToken,files(id,name,size)',pageSize:'100'})
  if(page)params.set('pageToken',page)
  const list=await (await send(api+'?'+params)).json()
  if(!Array.isArray(list.files))throw Error('清單不完整')
  for(const f of list.files){
   const sha=String(f.name).slice(prefix.length,-5)
   if(!/^[a-f0-9]{64}$/.test(sha)||f.name!==prefix+sha+'.json'||!/^[\w-]+$/.test(f.id)||!(+f.size>0&&+f.size<=limit))throw Error('書庫檔案異常')
   if(!upload&&known&&await known(sha)){check();continue}
   const book=await decode(await (await send(api+'/'+f.id+'?alt=media')).text(),account,sha)
   check()
   if(upload){if(sha!==digest)throw Error('版本不符');return '雲端已有相同版本，已核對'}
   if(first){bindFirstBookAccount(account,initial);first=false;check()}
   await save(book);count++
  }
  page=list.nextPageToken||''
 }while(page)
 if(!upload)return '已核對私人 Drive 資料 '+count+' 筆，保留本機版本'
 const body=new FormData()
 body.append('metadata',new Blob([JSON.stringify({name:prefix+digest+'.json',parents:['appDataFolder']})],{type:'application/json'}))
 body.append('file',new Blob([payload],{type:'application/json'}))
 const {id}=await (await send('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',body)).json()
 if(!id||!/^[\w-]+$/.test(id))throw Error('Drive 未確認檔案')
 await decode(await (await send(api+'/'+id+'?alt=media')).text(),account,digest)
 check()
 return '已上傳此版本並回讀核對，尚未確認第二裝置'
}
