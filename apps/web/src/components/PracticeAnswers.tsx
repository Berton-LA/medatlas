import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {references,type SessionKey} from '../engines/slidePractice'
import {canLookUp,lookupPracticeDrive,cachedKey,discoverSheets,hasMaterialSession,parsePracticeFile,readPracticeDrive,saveKey,sheetApplies,target} from '../engines/practiceAnswers'
import type {DriveInventoryReport as Inventory,DriveInventoryItem as Item} from '../engines/driveMaterialLibrary'
import type {LabSlideSpecimen as Spec,LabOspeQuestion} from '../types/labModels'

const error=(e:unknown)=>e instanceof Error?e.message:'無法讀取解答'
type Props={pointers?:Record<number,{u:number;v:number}[]>;tags?:Record<number,string>;s:Spec;nums:number[];questions:LabOspeQuestion[];sheet?:SessionKey;inventory?:Inventory|null;manual:boolean}
export function PracticeAnswers({pointers,tags,s,nums,questions,sheet,inventory,manual}:Props){
 const [key,setSheet]=useState<SessionKey>()
 const [busy,wait]=useState(true),[message,report]=useState('')
 const epoch=useRef(0)
 const indexed=useMemo(()=>discoverSheets(s,inventory),[s,inventory])
 const [live,update]=useState<Awaited<ReturnType<typeof lookupPracticeDrive>>>()
 const {automatic,choices}=live||indexed
 const remote=canLookUp(s,inventory)
 const [selected,choose]=useState('')
 const choice=choices.find(d=>target(d)===selected)||automatic||choices.length===1&&choices[0]||undefined
 const need=nums.some(n=>!references(s,n,questions,undefined,pointers?.[n]).length)
 const read=useCallback(async(job:()=>Promise<SessionKey>)=>{
  const id=++epoch.current
  wait(true);report('')
  try{
   const result=await job()
   if(epoch.current!==id)return
   setSheet(result)
   try{await saveKey(result)}
   catch{if(id===epoch.current)report('此答案可在本題查看，但本機儲存失敗。')}
  }catch(e){if(id===epoch.current)report(error(e))}
  finally{if(id===epoch.current)wait(false)}
 },[])
 const drive=useCallback((doc:Item,account?:string)=>read(()=>readPracticeDrive(s,inventory,doc,account)),[s,inventory,read])
 const refresh=useCallback(async()=>{
  const id=++epoch.current
  wait(true);report('');choose('')
  try{
   const found=await lookupPracticeDrive(s,inventory)
   if(id!==epoch.current)return
   update(found)
   if(found.automatic)await drive(found.automatic,found.account)
   else if(!found.choices.length)report('已查過本圖資料夾與可用的上層資料夾，未找到 Word 解答。')
  }catch(e){if(id===epoch.current)report(error(e))}
  finally{if(id===epoch.current)wait(false)}
 },[s,inventory,drive])
 useEffect(()=>{
  const active=epoch
  const id=++active.current
  async function lookup(){
   wait(true);update(undefined);report('');choose('')
   let saved:SessionKey|undefined
   try{saved=await cachedKey(s,inventory)}catch{/* allow manual reading without storage */}
   if(id!==epoch.current)return
   const chosen=saved||(sheetApplies(sheet,s,inventory)?sheet:undefined)
   setSheet(chosen)
   if(!chosen&&need&&manual&&hasMaterialSession()){
    if(indexed.automatic){await drive(indexed.automatic);return}
    if(remote){await refresh();return}
   }
   wait(false)
  }
  void lookup().catch(e=>{if(id===epoch.current){report(error(e));wait(false)}})
  return ()=>{active.current++}
 },[s,inventory,sheet,indexed,need,manual,drive,refresh,remote])
 const matched=nums.every(n=>references(s,n,questions,key,pointers?.[n]).length>0)
 return <div className="stack-xs">
  {nums.map(n=>{
   const refs=references(s,n,questions,key,pointers?.[n])
   return <div key={n}><strong>{tags?.[n]&&tags[n]+' · '}第 {n} 題</strong>
    {refs.length?refs.map((r,j)=><div key={j}>{r.answer} ｜ {r.source}</div>):
     busy?' · 正在查找解答…':
     key?.duplicates?.includes(n)?' · 解答中題號重複，已暫停配對。':
     key?' · 「'+key.name+'」未收錄這個題號，請更正題號或換檔。':
     choices.length>1?' · 找到多份解答，請選擇本次考試的檔案。':
     choices.length?' · 已找到解答，請讀取。':' · 尚未載入這一組切片的解答。'}
   </div>
  })}
  {message&&<small role="alert">{message}</small>}
  {(!matched||key)&&<details open={!matched&&!busy}>
   <summary style={{cursor:'pointer'}}>{key?'更換對照解答':'載入對照解答'}</summary>
   <div className="stack-xs">
    {!!choices.length&&<div className="row" style={{flexWrap:'wrap',gap:6}}>
     <select aria-label="選擇解答" style={{maxWidth:'100%'}} value={choice?target(choice):''} disabled={busy} onChange={e=>choose(e.target.value)}>
      {!choice&&<option value="">請選擇解答</option>}
      {choices.map(d=><option key={target(d)} value={target(d)}>{d.name} · {d.folderPath}</option>)}
     </select>
     <button className="btn btn-primary" disabled={busy||!choice} onClick={()=>choice&&void drive(choice,live?.account)}>從 Drive 讀取解答</button>
    </div>}
     {remote&&<button className="btn" disabled={busy} onClick={()=>void refresh()}>從 Drive 重新查找本圖與上層資料夾解答</button>}
    <label>選擇本機解答 DOCX <input type="file" accept=".docx" disabled={busy} style={{maxWidth:'100%'}} onChange={e=>{
     const file=e.target.files?.[0]
     e.target.value=''
     if(file)void read(async()=>parsePracticeFile(s,inventory,new Uint8Array(await file.arrayBuffer()),file.name,'本機檔案'))
    }}/></label>
    <small>依題號試配，僅存於此瀏覽器。{s.sourceFolderPath?'適用資料夾 · '+s.sourceFolderPath:'此圖片缺少資料夾資訊，僅套用本圖。'} 不變更正式題庫。</small>
   </div>
  </details>}
 </div>
}
