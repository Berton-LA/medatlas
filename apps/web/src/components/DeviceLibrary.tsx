import {useEffect,useState} from 'react'
import {schedulePriority,officePages,courses,current,direct,library,pauseDirect,readBook,type Prepared} from '../engines/prepared'
import {googleAuthManager} from '../engines/googleAuthManager'
import {boundary} from '../engines/windowsCatalog'
import {saveUserFolderCourseRule,removeUserFolderCourseRule} from '../engines/courseRegistry125'
import {extractPptxSlidesAndImages,extractDocxTextAndImages} from '../engines/labAtlasEngine'

type Books=Awaited<ReturnType<typeof library>>
import type {LabCourseId,LabSlideSpecimen} from '../types/labModels'
import {importRealImageSpecimen} from '../engines/labAtlasEngine'
export function DeviceLibrary({lab,practice}:{lab?:LabCourseId;practice?:(s:LabSlideSpecimen)=>void}={}){
 const [m,setM]=useState<Books>()
 const [text,setText]=useState(''),[q,setQuery]=useState('')
 const [busy,setBusy]=useState(false),[course,setCourse]=useState('')
 const [selection,select]=useState<{row:Prepared;page:number;urls:string[]}>()
 const [cap,limit]=useState(30)
 useEffect(()=>{
   let n=0
   const update=()=>{const j=++n;void library().then(x=>{if(j===n){setM(x);select(s=>x?.rows.some(r=>r.handle===s?.row.handle)?s:undefined)}}).catch(()=>{if(j===n)setText('無法校驗本機教材，請確認瀏覽器儲存空間')})}
   const reset=()=>{setM(undefined);select(undefined);update()}
   update()
   window.addEventListener('ma-shelf',update)
   const change=(e:StorageEvent)=>{if(!e.key||e.key.includes('medatlas_drive_')||e.key.includes('medatlas_windows_')||e.key.includes('private_drive'))reset()}
   window.addEventListener('storage',change)
   window.addEventListener('focus',update)
   const unsub=googleAuthManager.subscribe(()=>{if(!boundary())reset()})
   return ()=>{n++;unsub();window.removeEventListener('ma-shelf',update);window.removeEventListener('storage',change);window.removeEventListener('focus',update)}
 },[])
 useEffect(()=>()=>selection?.urls.forEach(u=>URL.revokeObjectURL(u)),[selection])
 const rows=m&&current(m)?m.rows.filter(row=>!lab||/^image\//.test(row.mime)||row.mime.includes('openxmlformats')):[]
 const priority=schedulePriority()
 const matches=rows.map(row=>({row,labels:courses(row),page:row.pages.findIndex(t=>t.toLowerCase().includes(q.trim().toLowerCase()))}))
   .filter(x=>(!course||x.labels.includes(course))&&(x.page>=0||[...x.labels,...x.row.paths].join(' ').toLowerCase().includes(q.trim().toLowerCase())))
   .sort((a,b)=>priority(b.row.paths.join('/'))-priority(a.row.paths.join('/')))
 async function run(job:()=>Promise<void>){
   setBusy(true);setText('正在核對教材與可用空間…')
   try{await job();setText('已完成本次檢查')}catch(e){setText(e instanceof Error&&/[\u4e00-\u9fff]/.test(e.message)?e.message:'無法完成，請確認連線、授權和剩餘空間後重試')}
   finally{setBusy(false)}
 }
 async function open(row:Prepared,page:number){
   if(!m)return
   const blob=await readBook(m,row)
   let pics:Blob[]=[]
   if(row.mime.includes('openxmlformats')){
     const data=new Uint8Array(await blob.arrayBuffer())
     await officePages(data,row.mime.includes('presentationml'))
     const images=row.mime.includes('presentationml')?await extractPptxSlidesAndImages(data):(await extractDocxTextAndImages(data)).images
     pics=images.filter(i=>!i.pageOrSlideNum||i.pageOrSlideNum===page+1).slice(0,25).map(i=>new Blob([new Uint8Array(i.bytes)],{type:i.mimeType}))
   }
   if(current(m))select({row,page,urls:[blob,...pics].map(b=>URL.createObjectURL(b))})
 }
 function move(row:Prepared){
   const b=boundary()
   if(!b||!m||!current(m))return
   const folderPath=row.paths[0].split('/').slice(0,-1).join('/')
   const label=prompt('同資料夾與子目錄共 '+rows.filter(r=>r.paths.some(p=>p.startsWith(folderPath+'/'))).length+' 份。輸入課名，留白可撤銷此規則。')
   if(label===null||!folderPath)return
   const id=b.scope+'::'+folderPath
   if(!label.trim())removeUserFolderCourseRule(id)
   else saveUserFolderCourseRule({id,scopeKey:b.scope,folderPath,courseId:'CUSTOM_'+label.trim(),courseLabel:label.trim(),updatedAt:new Date().toISOString()})
   setCourse('');setM({...m})
 }
 const offline=rows.filter(r=>r.offline).length
 const snap=googleAuthManager.getSnapshot()
 return <details className="card-subtle" style={{overflowWrap:'anywhere',maxWidth:'100%'}}>
  <summary>{lab?'已連結圖版與簡報 · 全課程':'所有課程與本機教材'}　{rows.length} 份 · 已校驗離線 {offline} 份</summary>
  <p className="small">私人同步 A {snap.appdata.state}　教材 B {snap.materials_readonly.state}。各裝置分開下載。直讀優先準備今明課表中可配對的教材，其餘按最近更新排序，索引及 OCR 待核。</p>
  {m&&current(m)&&<p>上次更新 {new Date(m.time).toLocaleString()} · 新增 {m.added} · 改版 {m.updated} · 沿用 {m.reused} · 略過 {m.skipped} · 失敗 {m.failed} · 未離線 {rows.length-offline}</p>}
  <p className="small">平板或手機首次設定同步 B 後，可啟用直讀。每輪最多 40 份，開站及回到前景時更新。Windows 只帶入索引，開啟原檔後才可離線。</p>
  <button className="btn btn-sm" disabled={busy} onClick={()=>void run(async()=>{await direct(true)})}>繼續更新所有課程 · 啟用 Drive 直讀</button>
  <button className="btn btn-sm" onClick={()=>{pauseDirect();setText('此裝置已停止自動直讀')}}>暫停直讀</button>
  <p role="status">{text}</p>
  <input type="search" className="input" aria-label="搜尋所有本機教材" placeholder="輸入課名、檔名或原文" value={q} onChange={e=>{setQuery(e.target.value);limit(30)}}/>
  <select className="input" aria-label="教材課別" value={course} onChange={e=>setCourse(e.target.value)}><option value="">所有課程</option>{[...new Set(rows.flatMap(courses))].map(label=><option key={label}>{label}</option>)}</select>
  {selection&&m&&current(m)&&<section>
   <button className="btn btn-sm" onClick={()=>select(undefined)}>關閉原文</button>
   <a href={selection.urls[0]} download={selection.row.paths[0].split('/').pop()}>儲存原檔</a>
   {selection.row.mime==='application/pdf'?<iframe style={{width:'100%',height:'55vh'}} title="教材原頁" src={selection.urls[0]+'#page='+(selection.page+1)}/>:
     (selection.row.mime.startsWith('image/')?selection.urls:selection.urls.slice(1)).map(url=><img key={url} src={url} alt="待核圖版" style={{width:'100%'}}/>)}
   {lab&&practice&&!selection.row.paths.some(p=>/解答|答案|統計|頻率|answer|frequency/i.test(p))&&
    (selection.row.mime.startsWith('image/')?selection.urls:selection.urls.slice(1)).map((url,i)=><button className="btn btn-sm" key={url} disabled={busy} onClick={()=>void run(async()=>{
      const blob=await (await fetch(url)).blob()
      if(!/^image\/(png|jpeg|webp)$/.test(blob.type))throw Error('無法安全出題')
      const result=await importRealImageSpecimen({courseId:lab,previewOnly:true,sourceType:selection.row.id.startsWith('local_')?'local_upload':'gdrive_image',
        sourceMaterialTitle:selection.row.paths[0],sourcePageOrSlideNum:selection.page+1,driveVersion:selection.row.version,
        bytes:new Uint8Array(await blob.arrayBuffer()),mimeType:blob.type,hasEmbeddedAnswerText:true})
      if(current(m))practice(result.specimen)
    })}>圖 {i+1} · 本科遮字練習（不計分）</button>)}
   <p>{selection.row.pages[selection.page]}</p>
   {[-1,1].map(i=><button key={i} className="btn btn-sm" disabled={busy||selection.page+i<0||selection.page+i>=selection.row.pages.length} onClick={()=>void run(()=>open(selection.row,selection.page+i))}>{i<0?'上一段':'下一段'}</button>)}
  </section>}
  {matches.slice(0,cap).map(({row,page,labels})=><article key={row.id} style={{borderTop:'1px solid #bac8da',paddingBlock:10}}>
   <strong>{['','明日 · ','今天 · '][priority(row.paths.join('/'))]}{labels.join('、')} · {row.paths[0].split('/').pop()}</strong>
   <p className="small">{row.offline?'已校驗離線':'未離線'} · 版本 {row.version} · {row.paths.length} 條引用　{page<0?'':(row.mime.includes('wordprocessing')?'段落 ':'頁／投影片 ')+(page+1)}</p>
   <button className="btn btn-sm" disabled={busy} onClick={()=>void run(()=>open(row,Math.max(0,page)))}>開啟原文與圖版</button>
   <button className="btn btn-sm" onClick={()=>move(row)}>修正歸類</button>
   <details><summary>查看來源</summary>{row.paths.map((path,i)=><p key={i}>{path}</p>)}</details>
  </article>)}
  {matches.length>cap&&<button className="btn" onClick={()=>limit(cap+30)}>再顯示 30 份</button>}
 </details>
}
