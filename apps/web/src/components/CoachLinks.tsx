import {useState} from 'react'
import type {Note} from '../engines/coach'
import {db} from '../db/medatlasDb'
import type {Props} from './QuestionBankCenter'
import type {Save} from './CoachNotes'
type Slide={id:string;course:string;hash:string;title:string}
export function CoachLinks({props,id,note,save}:{props:Props;id:string;note:Note;save:Save}){
 const [list,items]=useState<Slide[]>([]),[query,change]=useState(''),[msg,tell]=useState('')
 const marks=props.bookmarks
 const bookmark=marks.find(b=>b.id===note.video)
 const key=query.normalize('NFKC').trim().toLowerCase()
 const slide=note.slide
 async function find(){
  const found:Slide[]=[]
  tell('正在搜尋…')
  try{
   await db.labSpecimens.each(s=>{
    const title=[s.sourceMaterialTitle,s.unitName,s.nameZh,s.nameEn].filter(Boolean).join(' · ')
    if(s.sha256&&found.length<40&&title.normalize('NFKC').toLowerCase().includes(key))found.push({id:s.id,hash:s.sha256,title:title.slice(0,180),course:s.courseId})
   })
   items(found);tell(found.length?'請核對來源與單元，最多列出 40 張。':'沒有符合的切片。')
  }catch{tell('圖庫暫時無法讀取。')}
 }
 async function open(){
  if(!slide)return
  const current=await db.labSpecimens.get(slide.id)
  if(!current||slide.course!==current.courseId||slide.hash!==current.sha256){tell('切片已更換或尚未同步，請重新核對。');return}
  props.stationCourse?.(current.courseId,current.id)
 }
 return <details><summary>影片與切片連結{note.video||slide?' · 已建立':''}</summary>
 <div className="stack-sm">
 <label>本人核對的影片時間點 <select value={note.video||''} onChange={e=>void save({ids:[id],note:{video:e.target.value}})}>
 <option value="">未連結</option>{!bookmark&&note.video&&<option value={note.video}>等待書籤同步</option>}
 {marks.map(b=><option key={b.id} value={b.id}>{b.videoId} · {Math.floor(b.timestampSec/60)} 分 {Math.floor(b.timestampSec%60)} 秒 · {b.note.slice(0,45)}</option>)}
 </select></label>
 {bookmark&&<button onClick={()=>props.onJumpToBookmark(bookmark)}>回看已連結影片</button>}
 {slide&&<div className="cbar"><button onClick={()=>void open()}>前往切片 · {slide.title}</button>
 <button onClick={()=>void save({ids:[id],note:{slide:null}})}>解除切片連結</button></div>}
 <div className="cbar"><input placeholder="切片檔名或單元" value={query} onChange={e=>{change(e.target.value);items([])}}/>
 <button onClick={()=>void find()}>搜尋圖庫</button></div><small role="status">{msg}</small>
 {list.map(s=><button key={s.id} onClick={async()=>{await save({ids:[id],note:{slide:s}});items([]);tell('已連結，可從圖庫回查此題。')}}>核對並連結 · {s.course} · {s.title} · {s.hash.slice(0,7)}</button>)}
 </div></details>
}
