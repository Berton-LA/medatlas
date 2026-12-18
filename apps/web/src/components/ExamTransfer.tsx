import Dexie from 'dexie'
import {useEffect,useState} from 'react'
import {exchangeFiles} from '../engines/bookDrive'
import {readExamPack,storeExamPack} from '../engines/privateExam'
import {hash} from '../engines/privateBook'
import {owner} from '../engines/occlusion'
import {googleAuthManager} from '../engines/googleAuthManager'

const cache=new Dexie('medatlas-private-paper-outbox')
cache.version(1).stores({packs:'[account+sha],account'})
const packs=cache.table<{account:string;sha:string;raw:string;sent:number},[string,string]>('packs')
const prefix='ma-private-school-v1-'
export async function rememberPack(account:string,raw:string){
 const sha=await hash(raw)
 if(!await packs.get([account,sha]))await packs.put({account,sha,raw,sent:0})
}
export async function decodePack(raw:string,account:string,sha:string){
 if(!account.startsWith('acct_')||await hash(raw)!==sha)throw Error('題庫版本驗證失敗')
 return {account,sha,raw,pack:await readExamPack(raw)}
}
let active=false
export function ExamTransfer({account,refresh}:{account:string;refresh:()=>Promise<void>}){
 const key='ma-school-auto-'+account
 const [auto,set]=useState(()=>localStorage.getItem(key)==='1')
 const [message,say]=useState(''),[busy,run]=useState(false)
 async function sync(background=false,audit=false){
  if(active||owner()!==account||!account.startsWith('acct_'))return
  if(background&&(!navigator.onLine||!googleAuthManager.getValidToken('appdata')))return
  active=true;run(true);say('核對私人題庫版本…')
  let added=0,sent=0,matched=0
  const restored=new Set<string>()
  try{
   const check=()=>{if(owner()!==account)throw Error('帳號已切換')}
   await exchangeFiles(account,async item=>{
    check()
    if(audit){
     for(const q of item.pack.questions)restored.add(q.id)
     matched++
     return
    }
    added+=await storeExamPack(item.pack)
    await packs.put({account,sha:item.sha,raw:item.raw,sent:1})
   },'',prefix,decodePack,async sha=>{
    if(audit)return false
    const found=!!(await packs.get([account,sha]))?.sent
    if(found)matched++
    return found
   })
   if(audit){say('已從私人 Drive 下載並驗證 '+matched+' 份版本，去重後可還原 '+restored.size+' 題，未變更本機資料。');return}
   for(const row of await packs.where('account').equals(account).toArray()){
    check()
    if(row.sent)continue
    await exchangeFiles(account,async()=>{},row.raw,prefix,decodePack)
    await packs.update([account,row.sha],{sent:1});sent++
   }
   check();await refresh()
   say('雲端相同版本 '+matched+' 份，已回讀 '+sent+' 個上傳版本，接收新增 '+added+' 題。重複版本已略過。')
  }catch(e){say('保留本機及雲端版本，請核對後再同步。'+String(e))}
  finally{active=false;run(false)}
 }
 useEffect(()=>{
  if(!auto)return
  const attempt=()=>void sync(true)
  attempt()
  window.addEventListener('online',attempt)
  const timer=setInterval(attempt,300000)
  return ()=>{clearInterval(timer);window.removeEventListener('online',attempt)}
 },[auto,account])
 return <details><summary>私人 Drive · 校內題庫同步</summary>
 {account.startsWith('acct_')?<><p>同步此教材帳號下匯入的原卷。舊卷請在來源裝置重新選取一次。相同考次有差異時停止，不覆寫。</p>
 <div className="ma-filters"><button disabled={busy} onClick={()=>void sync()}>同步私人題庫</button>
 <button disabled={busy} onClick={()=>void sync(false,true)}>驗證雲端題庫備份</button>
 <label><input type="checkbox"  checked={auto} onChange={e=>{localStorage.setItem(key,e.target.checked?'1':'0');set(e.target.checked)}}/>書庫開啟且已授權時，自動同步與離線重連</label></div>
 <output role="status">{message}</output></>:<p>請先連線私人 Drive 並確認教材帳號，再匯入原卷。</p>}</details>
}
