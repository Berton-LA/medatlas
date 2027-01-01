import {useState,useRef} from 'react'
import {catalogue,exams,chosen,slotKey,mergeM125,type Adoption} from '../engines/m125'
import {planKey,parsePlan,forGroup,shift,type Group,type Plan} from '../engines/studyPlan'
type Pref={enabled:boolean;adopt:Adoption;groups:Record<string,Group>}
const key=planKey+'.M125'
const blank:Pref={enabled:false,adopt:{},groups:{}}
export function useM125(custom:Plan|undefined,today:string,fail:(s:string)=>void,save:(p:Plan)=>void){
 const [p,set]=useState<Pref>(()=>{try{return {...blank,...JSON.parse(localStorage.getItem(key)||'{}')}}catch{return blank}})
 const [file,name]=useState('')
 const input=useRef<HTMLInputElement>(null)
 function edit(change:Partial<Pref>){
  try{const next={...p,...change};localStorage.setItem(key,JSON.stringify(next));set(next);fail('')}catch{fail('儲存失敗，原課表仍在。')}
 }
 const {rows,kept,pending}=mergeM125(custom?.entries||[],p.adopt)
 const plan:Plan|undefined=p.enabled?{version:1,name:'M125 · 115-2 與 116-1'+(custom?' ＋ 個人課表':''),entries:rows}:custom
 const list=forGroup(rows,p.groups)
 const ui=<section className="guide145">
 <b>我的課表 · M125</b>
 <div className="chooser">{catalogue.filter(c=>['BMUS','BNEU','ANAT_LAB'].includes(c.id)).map(c=><a key={c.id} className="btn btn-sm" href={'?unit='+c.id} target="_blank" rel="noreferrer">{c.id} · {c.id==='BMUS'?'左上肢':c.id==='BNEU'?'頭模與腦神經':'3D 跑台'} ↗</a>)}</div>
 <small>先選各科班別，未分班的共同課程會一併顯示。預設課表只在本機合併，重疊時保留個人項目。</small>
 <div className="chooser">{['微免','生理','體育'].map(g=><label key={g}>{g==='體育'?g:g+'實驗'} <select value={p.groups[g]||''} onChange={ev=>edit({groups:{...p.groups,[g]:ev.target.value as Group}})}>
 <option value="">兩班</option><option value="A">A 班</option><option value="B">B 班</option></select></label>)}</div>
 <div className="chooser">
 <button className="btn btn-primary" onClick={()=>edit({enabled:true})}>{p.enabled?'重新比對 M125 課表':'一鍵載入 M125 預設課表'}</button>
 {p.enabled&&<button className="btn" onClick={()=>edit({enabled:false})}>停用預設</button>}
 <button className="btn" onClick={()=>input.current?.click()}>匯入自訂課表 JSON</button>
 <input hidden ref={input} aria-label="匯入課表 JSON" type="file" accept=".json,application/json" onChange={async ev=>{
 const f=ev.target.files?.[0];ev.target.value='';if(!f)return
 name(f.name)
 try{
  if(f.size>3000000)throw Error()
  const next=parsePlan(await f.text())
  if(custom){
   const photos=new Map(custom.entries.map(e=>[JSON.stringify([e.date,e.start,e.end,e.title,e.group]),e]))
   for(const e of next.entries){
    const id=JSON.stringify([e.date,e.start,e.end,e.title,e.group])
    if(!photos.has(id))photos.set(id,e)
   }
   next.entries=[...photos.values()].sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start))
   if(next.entries.length>5000)throw Error()
   next.name=custom.name
  }
  save(next)
 }catch{fail('請選擇有效的 MedAtlas 課表 JSON，原有內容未變更。')}
 }}/>
 <small>{file||'未選擇檔案'}</small></div>
 {p.enabled&&<>
 <div className="grid-2">{[today,shift(today,1)].map((day,i)=>{
 const items=list.filter(e=>e.date===day)
 return <div key={day}><b>{i?'明天':'今天'} · {day}</b>
 {items.length?items.map((e,j)=><div key={j}>{e.start}–{e.end} {e.title}</div>):<div>沒有已確認行程</div>}</div>
 })}</div>
 <details open={pending.some(e=>e.choices.some(s=>s.date>=today))}>
 <summary>考程差異 · {pending.length} 項未決</summary>
 <p>以校方 ee-class 最新公告為準。未決考次不計入倒數。</p>
 {exams.filter(e=>e.choices.length>1).map(e=><div className="guide145" key={e.id}>
 <strong>{e.title} · {chosen(e,p.adopt)?'個人採用':'待核對'}</strong><small>{e.dateNote} · {e.version}</small>
 {e.choices.map(s=><label key={slotKey(s)}><input type="radio" name={e.id} checked={p.adopt[e.id]===slotKey(s)} onChange={()=>edit({adopt:{...p.adopt,[e.id]:slotKey(s)}})}/> {s.date} {s.start}–{s.end} · {s.source}</label>)}
 <button className="btn btn-sm" onClick={()=>edit({adopt:{...p.adopt,[e.id]:''}})}>撤回個人採用</button></div>)}
 </details>
 <details><summary>課程結構、來源與缺漏 · 保留個人覆寫 {kept.length} 筆</summary>
 <p>手冊 1216 版第 25 頁、115-2 與 116-1 週課表及行事曆。共通課表僅列課程層級，分班依週表。未確認的臨時調課與場地待補官方課表。解剖學實驗原則週二 09:00–17:00，個別週依表列節次。</p>
 {kept.map((x,i)=><div key={i}>{x}</div>)}
 {catalogue.map(c=><p key={c.id}>{c.term} · {c.shared?'貫穿課程':'區段'} {c.id} {c.title} · {c.en} · 週數／學分 {c.credits}</p>)}
 </details>
 </>}
 </section>
 return {ui,plan,enabled:p.enabled,groups:p.groups,conflict:pending.length>0}
}
