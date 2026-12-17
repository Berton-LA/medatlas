import {useEffect,useState} from 'react'
import {PageEvidence} from './PageEvidence'
import {checkPage,readLessonFile} from '../engines/unitEvidence'
import {db} from '../db/medatlasDb'
import type {Material,MaterialVersion} from '../types/models'
import {getExpectedMaterialAccountKey} from '../engines/driveAction'
import {useActivities} from './LectureStudy'
import {officePages} from '../engines/prepared'

export function ImportLesson({refresh,initialCourse='BINF'}:{initialCourse?:string;refresh:()=>Promise<void>}){
 const [ok,allow]=useState(false),[msg,tell]=useState(''),[busy,wait]=useState(false)
 const [kind,as]=useState('教授簡報'),[course,assign]=useState(initialCourse)
 async function add(f:File){
  if(!ok||busy)return
  const account=getExpectedMaterialAccountKey()
  wait(true);tell('正在本機校驗檔案與原頁…')
  try{
   const result=await readLessonFile(f,kind,course)
   if(!result){tell('未新增或重複版本，原檔保留');return}
   const {m,v,previous}=result
   await db.transaction('rw',db.materials,db.materialVersions,async()=>{
    if(account!==getExpectedMaterialAccountKey()||(await db.materials.get(m.id))?.currentVersionId!==previous)throw Error('身分或教材版本已變更')
    if(!await db.materialVersions.get(v.versionId))await db.materialVersions.add(v)
    else if(!(await db.materialVersions.get(v.versionId))?.localBlob)await db.materialVersions.put(v)
    await db.materials.put(m)
   })
   await refresh();tell('已建立 '+v.pageCount+' 頁索引 · '+Object.values(v.pageTextIndex||{}).filter(p=>p.charCount).length+' 頁可搜尋。無文字的頁面需人工核對。')
  }catch(e){tell(String(e))}
  finally{wait(false)}
 }
 return <details className="guide145"><summary>新增授權共筆或教授簡報</summary>
 <div className="chooser"><select aria-label="教材所屬課程" value={course} onChange={e=>assign(e.target.value)}><option value="BPUL">BPUL 呼吸系統 I</option><option value="BINF">BINF 宿主防禦 I</option><option value="MICRO">MICRO 微免 · 跨課參考</option></select>
 <select aria-label="單元教材種類" value={kind} onChange={e=>as(e.target.value)}><option>教授簡報</option><option>共筆</option></select></div>
 <p>按原始檔案順序索引文字。同名、同類、同格式檔案可建立新版，先前的核對紀錄保留。校內受限或僅限瀏覽的檔案請勿加入。</p>
 <label><input type="checkbox" checked={ok} onChange={e=>allow(e.target.checked)}/>我有權下載並在 MedAtlas 使用這份教材</label>
 <input type="file" aria-label="加入單元教材" accept=".pdf,.pptx" disabled={!ok||busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void add(f)}}/><output>{msg}</output></details>
}

export function UnitReader({m,v,page,jump}:{m:Material;v:MaterialVersion;page:number;jump:(id:string,n:number)=>void}){
 const [result,set]=useState<{key:string;text:string}>()
 const {busy}=useActivities()
 const account=getExpectedMaterialAccountKey(),key=JSON.stringify([m.id,v.versionId,page,account])
 useEffect(()=>{
  let live=true
  async function read(){
   if(busy)return
   const version=await checkPage(m.id,v.versionId,page)
   const pages=await officePages(new Uint8Array(await version.localBlob!.arrayBuffer()),true)
   if(pages.length!==v.pageCount)throw Error('檔案與索引頁數不符')
   if(live&&account===getExpectedMaterialAccountKey())set({key,text:pages[page-1]||'這張投影片沒有可讀文字，請對照原檔。'})
  }
  void read().catch(e=>{if(live)set({key,text:String(e)})})
  return ()=>{live=false}
 },[busy,key])
 if(busy)return <p>確認測驗狀態中，作答時暫停閱讀。</p>
 return <section className="card stack-md"><h2>{m.title}</h2>
 <div className="chooser"><button disabled={page<=1} onClick={()=>jump(m.id,page-1)}>上一張</button>
 <b>PPTX 投影片 {page} / {v.pageCount}</b>
 <button disabled={page>=v.pageCount} onClick={()=>jump(m.id,page+1)}>下一張</button></div>
 <small>原始簡報文字層 · 版本 {v.versionNum} · {v.sha256.slice(0,12)}。未還原動畫與圖形配置。PDF 頁碼另計。</small>
 <article className="guide145" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{result?.key===key?result.text:'核對原始檔案中…'}</article>
 <PageEvidence expanded at={{id:m.id,version:v.versionId,page}} jump={jump}/></section>
}
