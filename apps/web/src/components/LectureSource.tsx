import {useEffect,useState} from 'react'
import {sourceLink,type Lecture} from '../engines/media15'
import {sourceKey,profile,stableCode,fromCode} from '../engines/lectureNavigation'
import {formatTimestamp} from '../engines/videoBookmarkEngine'

const key=(v:Lecture)=>'ma-tab-source-'+JSON.stringify([profile(),v.id])
export function bindSource(v:Lecture,url:string){
 const safe=sourceLink(url)
 if(!safe)throw Error('請使用可核對的 ee-class 原頁')
 sessionStorage.setItem(key(v),safe)
}
export function LectureSource({v,sec,account}:{v:Lecture;sec:number;account:string}){
 const [input,paste]=useState(''),[status,say]=useState(''),[stored,change]=useState('')
 const [src,set]=useState(()=>{try{return sourceLink(sessionStorage.getItem(key(v))||'')}catch{return ''}})
 const code=stableCode(src)
 useEffect(()=>{
  let live=true
  void sourceKey(v,account).then(k=>{
   if(live&&account===profile())change(fromCode(localStorage.getItem(k)||''))
  }).catch(()=>say('這台裝置無法讀取本機保存資料'))
  return ()=>{live=false}
 },[account,v.id])
 async function act(mode:'save'|'remove'|'restore'|'bind'){
  const k=await sourceKey(v,account)
  if(account!==profile())throw Error('身分已變更，請重新選取')
  if(mode==='remove'){localStorage.removeItem(k);change('');say('已移除本機恢復設定');return}
  if(mode==='save'){
   if(!code||!confirm('確認目前身分與「'+v.title+'」相符，僅在本機保存識別碼 '+code+'？'))return
   localStorage.setItem(k,code);change(fromCode(code));say('識別碼只存於本機，重新開啟須核對身分');return
  }
  const page=mode==='restore'?fromCode(localStorage.getItem(k)||''):sourceLink(input)
  if(!page||mode==='restore'&&page!==stored)throw Error('無法確認來源，請重新綁定')
  if(!confirm('請確認目前登入的校方帳號有權存取「'+v.title+'」，且原頁相符。\n'+page))return
  if(account!==profile())throw Error('身分已變更')
  if(mode==='bind'&&stored!==page){localStorage.removeItem(k);change('')}
  bindSource(v,page);set(page);paste('');say('已綁定原頁，尚未驗證影片播放權限')
 }
 const run=(a:Parameters<typeof act>[0])=>()=>void act(a).catch(e=>say(String(e)))
 return <div className="stack-sm">
 {src?<a href={src} target="_blank" rel="noreferrer">開啟原頁重試 · 請自行定位 {formatTimestamp(sec)}</a>:<small>{stored?'本機有原頁識別碼，請先核對身分。':'未保存可恢復的原頁，請重新綁定。'}</small>}
 <div className="chooser">
 {!src&&stored&&<button onClick={run('restore')}>核對身分並恢復原頁</button>}
 {code&&stored!==fromCode(code)&&<button onClick={run('save')}>僅此裝置記住課程識別碼</button>}
 {stored&&<button onClick={run('remove')}>移除本機識別碼</button>}</div>
 {src&&!code&&<small>缺少可安全保存的識別碼，關閉後需重新綁定。</small>}
 <details><summary>重新綁定原頁</summary><input aria-label="重新綁定網址" autoComplete="off" type="url" value={input} onChange={e=>paste(e.target.value)}/>
 <button disabled={!input.trim()} onClick={run('bind')}>確認原頁</button></details>
 {status&&<output>{status}</output>}
 </div>
}
