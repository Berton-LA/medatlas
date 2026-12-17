import {useState} from 'react'
import {db} from '../db/medatlasDb'
import {archiveLab,unpackLab,rehearse,restoreLab} from '../engines/labVault'

export function LabVault(){
 const [busy,lock]=useState(false),[msg,report]=useState(''),[file,choose]=useState<File>(),[read,count]=useState(0)
 async function run(mode:'archive'|'verify'|'restore'|'self'){
  lock(true);count(0);report('處理中，請保持開啟')
  try{
   const update=(i:number)=>{if(i%10===0)count(i)}
   if(mode==='self'){
    const {blob}=await archiveLab(db,update)
    const n=await rehearse(await unpackLab(blob,update))
    report('自動隔離還原通過 · 七表 '+n.join(' / '))
   }else if(mode==='archive'){
    const {blob,counts,images}=await archiveLab(db,update)
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob);a.download='MedAtlas-private-lab-'+Date.now()+'.zip'
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
    report('已建立私人 ZIP · 圖檔 '+images+' · 標記 '+counts[2]+' · 請選取下載檔驗證')
   }else if(file){
    const data=await unpackLab(file,update)
    if(mode==='verify'){
     const n=await rehearse(data)
     report('隔離還原通過 · 圖庫 '+n[0]+' · 標記 '+n[2]+' · 作答 '+n[3]+' · 七表筆數及影像檢查相符')
    }else if(confirm('只限本人原始未修改的備份，確認還原到空白圖庫？')){
     await restoreLab(data,db);report('還原完成，請重新整理')
    }else report('取消還原')
   }
  }catch(e){report(e instanceof Error?e.message:'操作失敗')}finally{lock(false)}
 }
 return <main className="main-content"><section className="card stack-md pin-desk">
 <div className="chooser"><h2>私人跑台備份</h2><a href="?audit=studio">構造練習與核對</a><a href="?audit=finish">已核答案快轉</a><a href="?audit=library">圖庫清冊</a></div>
 <p>包含原圖、圖上標註、延伸標記、跑台原題、成績、複習、課程及離線包清單。另存的智慧遮字工作區與一般題庫請用原備份功能。檔案未加密，請存放於本人私人裝置，切勿公開。</p>
 <button disabled={busy} onClick={()=>void run('archive')}>下載含原圖的私人 ZIP</button>
 <button disabled={busy} onClick={()=>void run('self')}>重新打包並隔離驗證七表</button>
 <label>選取本人跑台備份 <input type="file" disabled={busy} accept=".zip" onChange={e=>choose(e.target.files?.[0])}/></label>
 <button disabled={busy||!file} onClick={()=>void run('verify')}>隔離還原測試，不更動日用圖庫</button>
 <p role="status">{msg} {busy&&read>0?read:''}</p>
 <details><summary>僅限空白圖庫復原</summary><p>需相同帳號。僅使用自己的可信備份。若已有課程設定則沿用，不覆蓋現有圖庫。</p><button disabled={busy||!file} onClick={()=>void run('restore')}>還原到空白圖庫</button></details>
 </section></main>
}
