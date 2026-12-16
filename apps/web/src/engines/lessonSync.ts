import {fetchDriveAccountIdentity} from './driveMaterialLibrary'
import {getExpectedMaterialAccountKey} from './driveAction'
import {googleAuthManager} from './googleAuthManager'
import {lessonKey,lessons,checkImageLesson,validLessonText,type Lesson,type Reading,type Explanation} from './lesson'
import type {LocalModel} from '../components/labVision'

// Immutable sidecars never merge with, replace or restore the user's grade bundle.
export async function syncLesson(l:Lesson,model:LocalModel,reading:Reading,signal:AbortSignal,upload?:Explanation){
 const token=googleAuthManager.getValidToken('appdata')
 const account=getExpectedMaterialAccountKey()
 if(!account||!token||account==='default_account')throw Error('請先連線教材帳號與私人同步空間')
 const key=await lessonKey(l,model,reading,account)
 const who=await fetchDriveAccountIdentity({accessToken:token})
 const check=()=>{
  signal.throwIfAborted()
  if(account!==who.accountKey||getExpectedMaterialAccountKey()!==account||googleAuthManager.getValidToken('appdata')!==token)
   throw Error('無法確認同一個同步帳號')
 }
 if(upload&&checkImageLesson(l,upload).evidenceOnly)throw Error('影像判讀未通過，不能同步這份解析')
 if(upload&&(upload.key!==key||!reading.shareable))throw Error('僅限已確認可同步的教材解析')
 const api='https://www.googleapis.com/drive/v3/files'
 const name='medatlas-lesson-'+key+'.json'
 async function drive(url:string,body?:FormData){
  check()
  const r=await fetch(url,{method:body?'POST':'GET',body,credentials:'omit',redirect:'error',signal,headers:{Authorization:'Bearer '+token}})
  if(!r.ok)throw Error('私人同步失敗 HTTP '+r.status)
  const value=await r.json()
  check()
  return value
 }
 const params=new URLSearchParams({spaces:'appDataFolder',q:"name = '"+name+"' and trashed = false",fields:'files(id,size)',pageSize:'2'})
 const {files}=await drive(api+'?'+params)
 const pin=l.pin?{u:l.pin.u,v:l.pin.v}:undefined
 if(files?.length){
  if(files.length!==1||Number(files[0].size)>40000)throw Error('同步內容衝突')
  const remote=await drive(api+'/'+encodeURIComponent(files[0].id)+'?alt=media')
  if(remote.key!==key||remote.pin?.u!==pin?.u||remote.pin?.v!==pin?.v||typeof remote.observation!=='string'||remote.observation.length>1200)
   throw Error('版本、位置或解析內容不符')
  const row=checkImageLesson(l,{key,text:validLessonText(remote.text),observation:remote.observation})
  if(row.evidenceOnly){
   if(upload)throw Error('遠端解析尚待核對，未覆寫')
   return row
  }
  if(upload&&(row.text!==upload.text||row.observation!==upload.observation))throw Error('已有不同解析，保留雙方資料')
  await lessons.put(row)
  return row
 }
 if(!upload)throw Error('尚無相同版本與模型的同步解析')
 const body=new FormData()
 body.append('metadata',new Blob([JSON.stringify({name,parents:['appDataFolder']})],{type:'application/json'}))
 body.append('file',new Blob([JSON.stringify({key,pin,text:upload.text,observation:upload.observation})],{type:'application/json'}))
 await drive('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',body)
 return upload
}
