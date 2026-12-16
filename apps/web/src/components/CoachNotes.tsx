import {useState,useEffect,useRef} from 'react'
import {liveQuery} from 'dexie'
import {blank,events,replay,write,reasons,subjects,toggle,type Change,type Note,type Journal,type Tag} from '../engines/coach'
import {db} from '../db/medatlasDb'
import {formats,send,type Card} from '../engines/coachExport'
import './coach.css'
export type Save=(change:Change)=>Promise<void>
export function useJournal(){
 const [j,set]=useState<Journal>(),[error,say]=useState('')
 useEffect(()=>{const sub=liveQuery(events).subscribe({next:rows=>set(replay(rows)),error:e=>say(String(e))});return()=>sub.unsubscribe()},[])
 return {j,error}
}
export function Exporter({cards}:{cards:()=>Card[]}){
 const [msg,notify]=useState(''),[busy,lock]=useState(false),[kind,choose]=useState(0),ctrl=useRef<AbortController|null>(null)
 async function run(){
  const c=ctrl.current=new AbortController()
  lock(true);notify('準備中…')
  try{await send(cards(),kind,c.signal,notify);notify(kind===2?'已開啟列印':'已產生檔案')}catch(e){notify(c.signal.aborted?'已取消':String(e))}finally{lock(false)}
 }
 return <div className="cbar"><select aria-label="匯出格式" value={kind} onChange={e=>choose(+e.target.value)}>{formats.map((x,i)=><option key={x} value={i}>{x}</option>)}</select>
 <button disabled={busy} onClick={()=>void run()}>匯出複習教材</button>{busy&&<button onClick={()=>ctrl.current?.abort()}>取消</button>}<small>{msg}</small></div>
}
export function Tags({tags,ids,note,save}:{tags:Tag[];ids:string[];note:Note;save:Save}){
 const [name,set]=useState('')
 return <div className="cbar">{tags.map(t=><button className="tag" key={t.id} style={{borderColor:t.color,color:note.manual.includes(t.id)?'white':t.color,background:note.manual.includes(t.id)?t.color:'white'}} aria-pressed={note.manual.includes(t.id)} onClick={()=>void save({ids,toggle:[t.id,!note.manual.includes(t.id)]})}>{t.name}</button>)}
 <input placeholder="自訂標籤" value={name} maxLength={40} onChange={e=>set(e.target.value)}/><button disabled={!name.trim()||tags.some(t=>t.name===name.trim())} onClick={()=>{
 const tag={id:crypto.randomUUID(),name:name.trim(),color:'#255785'};void save({ids,tag,toggle:[tag.id,true]});set('')
 }}>新增並標記</button></div>
}
export function NoteEditor({id,j,save}:{id:string;j:Journal;save:Save}){
 const n=j.notes.get(id)||blank()
 const [text,edit]=useState(n.text),[paths,assign]=useState(n.paths.join('\n')),[saved,status]=useState('')
 return <div className="stack-sm">
 <Tags tags={j.tags} ids={[id]} note={n} save={save}/>
 <div className="cbar">錯因{reasons.map(x=><button className="tag" key={x} aria-pressed={n.why.includes(x)} onClick={()=>void save({ids:[id],note:{why:toggle(n.why,x)}})}>{x}</button>)}</div>
 <label>個人筆記<textarea value={text} onChange={e=>{edit(e.target.value);status('')}}/></label>
 <label>分類 · 每行填寫 科目 / 單元或書名版次 / 章節 / 知識點
 <textarea placeholder="請依手邊的教材版次確認章節" value={paths} onChange={e=>{assign(e.target.value);status('')}}/></label>
 <div className="cbar"><button onClick={async()=>{
 const values=paths.split('\n').map(v=>v.trim()).filter(Boolean)
 if(values.some(v=>v.split('/').filter(s=>s.trim()).length<3)){status('至少填入科目、單元和章節');return}
 await save({ids:[id],note:{text,paths:values}});status('已儲存')
 }}>儲存筆記與分類</button><button onClick={()=>void save({ids:[id],note:{corrected:new Date().toISOString(),text}})}>完成訂正</button>{saved}{n.corrected&&'上次訂正 '+n.corrected.slice(0,10)}</div>
 {!!n.previous?.length&&<details><summary>歷次筆記與同步版本</summary>{n.previous.map((v,i)=><button key={i} onClick={()=>edit(v)}>{v}</button>)}</details>}
 </div>
}
export function QuickNotes({id,station}:{id:string;station?:Note['station']}){
 const [show,open]=useState(false)
 return <div className="coach"><button onClick={()=>open(!show)}>個人標籤與筆記</button>{show&&<Attached id={id} station={station}/>}</div>
}
function Attached({id,station}:{id:string;station?:Note['station']}){
 const {j,error}=useJournal()
 return j?<NoteEditor id={id} j={j} save={async c=>{await write((await db.settings.get('singleton'))?.deviceId||'local',station?{...c,note:{...c.note,station}}:c)}}/>:<p>{error||'載入中…'}</p>
}
export function BatchNotes({j,ids,save}:{j:Journal;ids:string[];save:Save}){
 const [path,set]=useState('')
 return <details><summary>批次標記與分類 · {ids.length} 題</summary>
 <Tags tags={j.tags} ids={ids} note={{...blank(),manual:j.tags.filter(t=>ids.every(id=>j.notes.get(id)?.manual.includes(t.id))).map(t=>t.id)}} save={save}/>
 <p>可自行輸入科目。Lehninger 請一併填入核對過的版次。</p>
 <div className="cbar"><input list="subjectnames" placeholder="科目 / 單元 / 章節 / 知識點" value={path} onChange={e=>set(e.target.value)}/><datalist id="subjectnames">{subjects.map(x=><option key={x} value={x+' / '}/>)}</datalist>
 <button disabled={path.split('/').filter(v=>v.trim()).length<3} onClick={()=>void save({ids,append:path})}>追加章節</button></div></details>
}
