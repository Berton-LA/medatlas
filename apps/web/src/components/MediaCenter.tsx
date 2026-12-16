import {useEffect,useRef,useState} from 'react'
import type {VideoAsset,VideoBookmark,Material,Question,SrsState,KnowledgePoint} from '../types/models'
import {getInMemoryMaterialReadToken,requestDriveMaterialReadToken} from '../engines/driveMaterialLibrary'
import {formatTimestamp as time,createQuickBookmark} from '../engines/videoBookmarkEngine'
import {type Lecture,type Job,readyIndex,clean,normalize,digest,emptyLecture,saveLecture,parseText,exportText,worker,pair,disconnect,watchStream,sourceLink} from '../engines/media15'
import {matches,valid,origin,pageAt,cueAt} from '../engines/lectureStudy'
import {Study,activity,useActivities} from './LectureStudy'
import {catalogue} from '../engines/m125'
import {searchCues,profile,onPhone,lectureKey,returnSearch} from '../engines/lectureNavigation'
import {LectureSource,bindSource} from './LectureSource'
import './media15.css'
type Props={videos:VideoAsset[];marks:VideoBookmark[];materials:Material[];questions:Question[];points:KnowledgePoint[];device:string;refresh:()=>Promise<void>;saveMark:(b:VideoBookmark)=>Promise<void>;update:(s:SrsState)=>Promise<void>
 jump:{id:string;at:number};reader:(id:string,page:number,from:{id:string;at:number})=>void;bank:(bookmark:string)=>void}
const states:Record<string,string>={ready:'已完成',running:'處理中',queued:'排隊',failed:'失敗',paused:'暫停',cancelled:'已取消'}
function key(v:Lecture){return 'medatlas.play.'+lectureKey(v)}
function read(k:string){try{return sessionStorage.getItem(k)||''}catch{return ''}}
function write(k:string,s:string){try{sessionStorage.setItem(k,s)}catch{/* optional */}}
function local(v:VideoAsset):v is Lecture{return !!v.lecture&&v.id.startsWith('lecture-')}
function download(v:Lecture,format:string,edited:boolean){
 const a=document.createElement('a'),data=exportText(v,format,edited)
 a.href=URL.createObjectURL(new Blob([data],{type:'text/plain;charset=utf-8'}));a.download='MedAtlas-'+(edited?'edited':'original')+'.'+format;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
export function MediaCenter(props:Props){
 const [account,identify]=useState(profile)
 useEffect(()=>{
  const change=()=>{
   if(account===profile())return
   disconnect();returnSearch.clear();identify(profile())
  }
  window.addEventListener('storage',change)
  const t=setInterval(change,500)
  return ()=>{clearInterval(t);window.removeEventListener('storage',change)}
 },[account])
 return <Library key={account} {...props} account={account}/>
}
function Library(props:Props&{account:string}){
 const {rows,busy}=useActivities()
 const back=returnSearch.get(props.account)
 const pane=useRef<HTMLElement>(null)
 const [limits,expand]=useState<Record<string,number>>(back?.limits||{})
 const mobile=onPhone()
 const [id,select]=useState(props.jump.id||back?.id||''),[jobs,queue]=useState<Job[]>(),[msg,tell]=useState(''),[url,paste]=useState('')
 const [term,search]=useState(back?.query||''),[tick,bump]=useState(0),[at,set]=useState<number|undefined>(props.jump.id?props.jump.at:undefined)
 const pin=useRef<HTMLInputElement>(null)
 const list=props.videos.filter(local)
 const v=list.find(x=>x.id===id)||list[0]
 useEffect(()=>{if(!busy&&pane.current)pane.current.scrollTop=back?.offset||0},[busy])
 useEffect(()=>{
  if(!busy&&profile()===props.account)returnSearch.set(props.account,{query:term,id:v?.id||'',limits,offset:pane.current?.scrollTop||0})
 },[busy,term,id,limits,v?.id])
 const guard=(fn:()=>Promise<unknown>)=>void fn().catch(e=>tell(e instanceof TypeError?'無法連線，請檢查助手版本與本機網路權限。':String(e)))
 const refresh=async()=>queue(await worker<Job[]>('/jobs'))
 const connected=!!jobs
 useEffect(()=>{
  if(!connected)return
  const t=setInterval(()=>guard(refresh),5000)
  return ()=>clearInterval(t)
 },[connected])
 async function save(next:Lecture){
  const stored=await saveLecture(next,props.device)
  await props.refresh();select(stored.id);tell('已保存 · '+stored.title)
 }
 async function job(j:Job,attach?:Lecture){
  const info=await readyIndex(j)
  const old=attach||list.find(x=>x.id==='lecture-'+j.id)||list.find(x=>!x.lecture.hash&&x.title===j.title)
  const next=old||emptyLecture(j.title,j.id)
  if(old?.lecture.version===j.revision){select(old.id);tell('已是相同版本，保留人工訂正。');return}
  set(0)
  await save({...next,durationSec:info.durationSec||undefined,
   segments:info.segments.length?info.segments.map(s=>({...s,source:info.source,needsReview:true})):(old?.segments||[]),
   lecture:{...next.lecture,version:j.revision,hash:j.hash,worker:info.playable?j.id:undefined,clock:info.clock,workerRevision:j.revision,frames:info.frames,pages:info.pages,pageKind:info.pageKind,changed:!!j.changed,chapters:info.chapters.length?info.chapters:next.lecture.chapters}})
 }
 async function links(input:string){
  const unique=[...new Set(input.split(/\s+/).filter(Boolean))]
  if(unique.length>100||unique.some(x=>!sourceLink(x)))throw Error('只接受校方已核實的 ee-class 來源頁。其他連結請使用識別碼或本機檔。')
  for(const raw of unique){
   const link=sourceLink(raw),hash=await digest(link)
   const next=list.find(x=>x.id==='lecture-'+hash)||emptyLecture('ee-class '+link.split('/').filter(Boolean).at(-1),hash)
   bindSource(next,link)
   await save({...next,platform:'campus_link'})
  }
  paste('');tell('僅建立影片連結，尚未取得授課內容。請開啟原頁，在已勾選的課程使用擴充功能檢查字幕。')
 }
 async function files(files:File[]){
  const same=new Map(list.map(x=>[x.title,x]))
  for(const f of files){
   if(f.size>8000000)throw Error('只接受小型字幕或章節，影片請交給 Windows 助手。')
   const raw=await f.text(),name=f.name.replace(/(\.chapters)?\.[^.]+$/,'')
   if(/\.json$/i.test(f.name)){
    const data=JSON.parse(raw)
    if(data.format==='MedAtlas-Links-15'&&Array.isArray(data.items)){
     for(const item of data.items.slice(0,100)){
      const link=sourceLink(item.url||''),source=link||clean(item.id)
      if(!source)throw Error('缺少來源識別')
      const hash=await digest(source)
      const next=list.find(x=>x.id==='lecture-'+hash)||emptyLecture(clean(item.title)||'待補講次',hash)
      if(link)bindSource(next,link)
      await save({...next,platform:'campus_link',durationSec:next.durationSec||Number(item.duration)||undefined,lecture:{...next.lecture,
       availability:clean(item.available||''),course:next.lecture.course||clean(item.course||''),lesson:next.lecture.lesson||clean(item.lesson||''),block:next.lecture.block||clean(item.block||''),date:next.lecture.date||clean(item.date||''),teacher:next.lecture.teacher||clean(item.teacher||''),
       chapters:next.lecture.chapters.length?next.lecture.chapters:item.chapters||[],clock:item.clock==='recording'?'recording':'video'}})
     }
    }else if(data.lecture&&data.id?.startsWith('lecture-'))await save(normalize(data))
    else{
     const next=same.get(name)||v
     if(!next)throw Error('請先加入講次')
     const updated={...next,lecture:{...next.lecture,chapters:data.chapters||data}}
     await save(updated);same.set(name,updated)
    }
    continue
   }
   const next=same.get(name)||emptyLecture(name)
   if(/\.txt$/i.test(f.name)&&!raw.includes('-->')){
    await save({...next,lecture:{...next.lecture,untimed:clean(raw,500000)}});continue
   }
   const segments=parseText(raw),version=await digest(raw)
   if(next.lecture.version===version){select(next.id);continue}
   const updated={...next,lecture:{...next.lecture,version},segments}
   await save(updated);same.set(name,updated)
  }
 }
 if(busy)return <p>正在確認測驗狀態。正式作答期間暫停開啟影音。</p>
 return <section className="media-center stack-md">
 <header><h1>課程影音中心</h1><p>匯入授權字幕，或配對 Windows 助手。影片只在播放時分段讀取。</p></header>
 <details className="guide145" open={!list.length}><summary>加入講次與本機工作佇列</summary>
 <div className="grid-2">
 <div className="stack-sm"><label>ee-class 來源頁 · 每行一筆<textarea value={url} placeholder="https://eclass.ndmutsgh.edu.tw/…" onChange={e=>paste(e.target.value)}/></label>
 <div className="chooser"><button disabled={!url.trim()} onClick={()=>guard(()=>links(url))}>加入 MedAtlas</button><button onClick={()=>guard(()=>save(emptyLecture('待補講次')))}>手動建立</button></div>
 <label>匯入 VTT、SRT、逐字稿 TXT、章節或擴充功能 JSON<input type="file" multiple accept=".vtt,.srt,.txt,.json" onChange={e=>{const f=Array.from(e.target.files||[]);e.target.value='';guard(()=>files(f.sort((a,b)=>Number(a.name.endsWith('.json'))-Number(b.name.endsWith('.json')))))}}/></label>
 <small>先用同名字幕配對。連結預設只在目前分頁使用。符合格式的課程識別碼可選擇留在本機。網址參數與登入憑證不保存。</small>
 <div className="install-links"><a download href="./MedAtlas-eeClass-15.zip">Chrome 擴充功能</a><a href="./MedAtlas-eeClass-15.zip.sha256">SHA-256</a></div></div>
 {mobile?<p>行動裝置無法透過 127.0.0.1 配對 Windows。請在電腦處理後同步字幕或選擇已獲授權的 Drive 影片。</p>:<div className="stack-sm"><label>Windows 助手 8765 · 本機配對碼<input autoComplete="off" type="password" ref={pin}/></label>
 <div className="chooser"><button onClick={()=>guard(async()=>{const code=pin.current!.value;tell('正在檢查影音助手…');await pair(code);pin.current!.value='';await refresh();tell('已配對 · 只在此分頁暫存授權')})}>配對影音助手</button>
 {jobs&&<><button onClick={()=>guard(async()=>{await worker('/scan','');await refresh()})}>重掃核准目錄</button><button onClick={()=>{disconnect();queue(undefined)}}>中斷連線</button></>}</div>
 <small>影片、錄音、配套 PDF 或 PPTX 與同名字幕放在授權資料夾。若原生專案無法解析，請從 EverCam 匯出 MP4 和簡報 PDF。</small>
 <div className="install-links"><a download href="./MedAtlas-Media-15.zip">Windows 影音助手</a><a href="./MedAtlas-Media-15.zip.sha256">SHA-256</a></div></div>}</div>
 {jobs?.map(j=><div className="media-item" key={j.id}><b>{j.title} · {states[j.status]}</b> {j.progress}% {j.eta?'約 '+j.eta+' 秒':''} {j.error}
 {j.status==='ready'?<><button onClick={()=>guard(()=>job(j))}>載入本機講次</button>{v&&v.platform==='campus_link'&&<button onClick={()=>{if(confirm('綁定 '+j.title+' 至「'+v.title+'」？原稿將保留，改版後請核對時間。'))guard(()=>job(j,v))}}>補影音至目前連結</button>}</>:<div className="chooser">{(j.status==='running'||j.status==='queued'?['pause','cancel']:['resume','retry','cancel']).map(a=><button key={a} onClick={()=>guard(async()=>{await worker('/jobs/'+j.id+'/'+a,'');await refresh()})}>{{pause:'暫停',cancel:'取消',resume:'接續',retry:'重試'}[a]}</button>)}</div>}</div>)}
 </details>
 <output>{msg}</output>
 <div className="media-layout"><aside ref={pane} className="stack-sm" onScroll={e=>{const m=returnSearch.get(props.account);if(m)m.offset=e.currentTarget.scrollTop}}><input type="search" placeholder="搜尋講次與中英文字幕" aria-label="影音搜尋" value={term} onChange={e=>{search(e.target.value);expand({})}}/>
 {list.map(x=>{
 const hits=searchCues(x,term),limit=limits[x.id]||60
 if(term&&!hits.length&&!matches(x.title+x.lecture.course+(x.lecture.untimed||''),term))return null
 const ready=rows.findLast(r=>r.videoId===x.id&&r.version===x.lecture.version&&(r.items||r.queued!==undefined))
 return <div key={x.id} className="stack-sm"><button aria-pressed={x.id===v?.id} onClick={()=>{select(x.id);set(undefined)}}>{x.title}<small>{x.lecture.worker||x.lecture.drive?'已綁定來源，待連線':x.segments.length||x.lecture.untimed?x.segments.length?'可搜尋字幕':'僅逐字稿，缺時間碼':x.platform==='campus_link'?'僅連結':'待匯入'} · {x.lecture.changed?'版本待核對':ready?.queued?'待分析':ready?.items?.some(r=>r.note)?'已完成分析，待核對':x.captionStatus==='verified_by_user'?'已核對':'待核對'}</small></button>
 {term&&<small>字幕共 {hits.length} 段 · 已顯示 {Math.min(hits.length,limit)} 段</small>}
 {hits.slice(0,limit).map(({s,version,snippet})=><button key={s.id} onClick={()=>{select(x.id);set(s.startSec);bump(a=>a+1)}}>跳轉影片 {time(s.startSec)}.{String(Math.round(s.startSec*1000)%1000).padStart(3,'0')} · {version} · {snippet}</button>)}
 {hits.length>limit&&<button onClick={()=>expand({...limits,[x.id]:limit+60})}>顯示更多命中</button>}</div>
 })}</aside>
 {v?<Player key={v.id+v.lecture.version} {...props} v={v} rows={rows} at={at} tick={tick} save={save} tell={tell} guard={guard}/>:<section className="card">尚未加入講次。僅有網址時不會生成授課摘要。</section>}</div>
 </section>
}
type PlayerProps=Props&{v:Lecture;rows:ReturnType<typeof useActivities>['rows'];at?:number;tick:number;save:(v:Lecture)=>Promise<void>;tell:(s:string)=>void;guard:(fn:()=>Promise<unknown>)=>void}
function Player({v,save,at,tick,rows,tell,guard,device,reader,materials,marks,saveMark,questions,points,bank,update}:PlayerProps){
 const [sec,set]=useState(at??(Number(read(key(v)))||0))
 const [follow,track]=useState(true),[ready,show]=useState(false),[drive,choose]=useState(onPhone)
 const [draft,edit]=useState(v),[target,link]=useState(''),[search,filter]=useState('')
 const player=useRef<HTMLVideoElement>(null),stream=useRef<ReturnType<typeof watchStream>|undefined>(undefined)
 const [notice,report]=useState('')
 const goal=useRef(sec)
 const bound=materials.find(m=>m.id===v.lecture.material)
 const outdated=v.lecture.material&&(!bound||v.lecture.changed||v.lecture.boundVersion&&v.lecture.boundVersion!==bound.currentVersionId)
 const pageLabel=v.lecture.pageKind==='pptx'?'PPTX 投影片 ':'p.'
 const l=v.lecture,current=cueAt(v,sec),chapter=pageAt(v,sec),active=rows.filter(x=>x.videoId===v.id&&x.version===l.version)
 const mobile=onPhone()
 function position(n:number){set(n);goal.current=n;write(key(v),String(n))}
 function seek(n:number){position(n);if(player.current?.readyState)player.current.currentTime=n}
 useEffect(()=>{if(at!==undefined)seek(at)},[at,tick])
 useEffect(()=>()=>stream.current?.stop(),[])
 useEffect(()=>{edit(v)},[v.lastCheckedAt])
 useEffect(()=>{if(follow&&current){const el=document.getElementById('cue-'+current.id);if(el?.parentElement)el.parentElement.scrollTop=Math.max(0,el.offsetTop-60)}},[current?.id,follow])
 async function connect(){
  if(!drive&&mobile)throw Error('請改用授權 Drive 影片')
  if(l.changed)throw Error('請先核對新版時間')
  if(drive&&!getInMemoryMaterialReadToken())await requestDriveMaterialReadToken(import.meta.env.VITE_GOOGLE_CLIENT_ID||'')
  stream.current?.stop()
  const channel=stream.current=watchStream(v,drive,s=>{report(s);show(false)})
  const video=player.current!
  video.src=channel.src;video.load();report('正在建立已授權串流…')
 }
 function note(tag:VideoBookmark['tag']){
  const timestampSec=player.current?.readyState?player.current.currentTime:sec
  const b=createQuickBookmark({tag,videoId:v.id,timestampSec,materialId:outdated?undefined:l.material,pageNum:outdated?undefined:pageAt(v,timestampSec)?.page})
  return {...b,timestampSec,version:l.version}
 }
 function correction(s:Lecture['segments'][number]){
  const text=prompt('校正版 · 保留原稿',s.textEdited||s.textOriginal)
  if(!text)return
  const why=prompt('訂正依據，例如簡報頁碼')
  if(!why)return
  guard(async()=>{
   const after=clean(text,4000)
   await activity(device,v,{correction:{segment:s.id,before:s.textEdited||s.textOriginal,after,why:clean(why)}})
   await save({...v,segments:v.segments.map(t=>t.id===s.id?{...t,textEdited:after,needsReview:false}:t)})
  })
 }
 const candidates=questions.filter(q=>q.reviewStatus==='approved'&&search&&matches(q.stem,search))
 const found=points.filter(p=>search&&matches(p.titleZh+' '+p.titleEn,search))
 return <div className="stack-md">
 <section className="card stack-sm">
 <h2>{v.title}</h2>
 <small>{v.segments.length?'可搜尋字幕':l.untimed?'逐字稿未定時':v.platform==='campus_link'?'僅有連結':'無字幕'} · {ready?'實際可播放':'尚未連線播放'} · {active.some(r=>r.items?.some(i=>i.note&&valid(v,i)))?'已完成分析，待核對':'尚未完成分析'}</small>
 {l.changed&&<div>來源已改版，舊書籤與時間暫停自動套用。<button onClick={()=>guard(()=>save({...v,lecture:{...l,changed:false}}))}>我已核對新版時間</button></div>}
 {v.platform==='campus_link'&&!l.worker&&!l.drive&&!v.segments.length&&!l.untimed&&<div>{l.availability}　僅建立影片連結，尚未取得授課內容。請開啟原頁重試或補字幕、補影音。</div>}
 {v.platform==='campus_link'&&<LectureSource key={v.id+v.lastCheckedAt} v={v} sec={sec} account={profile()}/>}
 <details><summary>講次資料、簡報與播放來源</summary>
 <div className="grid-2">{(['course','block','lesson','teacher','date','drive'] as const).map((key,i)=><label key={key}>{['課程','區段','講次','教師','日期','個人 Drive 影片檔案 ID'][i]}<input list={i===1?'course-block':undefined} value={draft.lecture[key]||''} onChange={e=>edit({...draft,lecture:{...draft.lecture,[key]:e.target.value}})}/></label>)}
 <datalist id="course-block">{catalogue.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</datalist>
 <label>片長（秒）<input type="number" min="0" step="0.001" value={draft.durationSec||''} onChange={e=>edit({...draft,durationSec:Number(e.target.value)||undefined})}/></label>
 <label>標題<input value={draft.title} onChange={e=>edit({...draft,title:e.target.value})}/></label>
 <label>教材<select value={draft.lecture.material||''} onChange={e=>edit({...draft,lecture:{...draft.lecture,material:e.target.value,boundVersion:materials.find(m=>m.id===e.target.value)?.currentVersionId}})}><option value="">尚未指定</option>{materials.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
 <button onClick={()=>guard(()=>save(draft))}>儲存講次資料</button></div></details>
 <video ref={player} controls playsInline preload="metadata" onLoadedMetadata={e=>{e.currentTarget.currentTime=goal.current;show(true);report('可播放')}} onTimeUpdate={e=>{if(e.currentTarget.readyState)position(e.currentTarget.currentTime)}} onError={()=>{show(false);report('無法播放，請重新配對、核對版本或允許本機網路。')}}/>
 <div className="chooser"><select aria-label="播放來源" value={drive?'drive':'pc'} onChange={e=>choose(e.target.value==='drive')}>{!mobile&&<option value="pc">這台 Windows</option>}<option value="drive">Google Drive 唯讀</option></select>
 <button disabled={drive?!l.drive:!l.worker} onClick={()=>guard(connect)}>連線播放</button><button onClick={()=>track(!follow)}>{follow?'暫停跟隨':'恢復跟隨'}</button>
 <output data-time={sec}>{time(sec)} · {sec.toFixed(3)} 秒 {l.clock==='recording'?'錄音時間，非原片時間':''}</output></div>
 <small>{notice} {!ready&&(mobile?'需授權 Drive 來源。電腦關機仍可查已保存的字幕與時間碼。':'需連線至本機助手或 Google Drive 以播放影片。已保存的字幕與時間碼可離線使用。')}</small>
 <div className="chooser">{(['teacher_emphasized','confused','make_question'] as const).map((tag,i)=><button key={tag} onClick={()=>guard(()=>saveMark(note(tag)))}>{['老師強調','沒聽懂','想出題'][i]}</button>)}
 {outdated?<small>教材缺件或版本已變更，請核對原檔與頁碼，重新選取教材並儲存。</small>:l.material&&<button onClick={()=>reader(l.material!,chapter?.page||1,{id:v.id,at:sec})}>開啟教材 {chapter?.page?pageLabel+chapter.page:'首頁'}</button>}</div>
 <details open><summary>章節與簡報 {follow&&chapter?.page?'· '+pageLabel+chapter.page:''}</summary>
 {l.chapters.map((m,i)=><div className="chooser" key={i}><button aria-current={follow&&m===chapter} onClick={()=>seek(m.startSec)}>{time(m.startSec)} · {m.title} {m.page?pageLabel+m.page:''}</button>
 <small>{m.basis}</small><button onClick={()=>{const page=Number(prompt('核對頁碼',String(m.page||'')));if(page)guard(()=>save({...v,lecture:{...l,chapters:l.chapters.map(a=>a===m?{...a,page,basis:'人工核對'}:a)}}))}}>修正頁碼</button></div>)}
 <button onClick={()=>{const title=prompt('新章節名稱');if(title)guard(()=>save({...v,lecture:{...l,chapters:[...l.chapters,{startSec:sec,title,basis:'手動'}]}}))}}>新增此刻章節</button></details>
 <details open><summary>書籤與個人筆記</summary>
 {marks.filter(b=>b.videoId===v.id).map(b=><div key={b.id} className="chooser"><button disabled={!!b.version&&b.version!==l.version} onClick={()=>seek(b.timestampSec)}>{time(b.timestampSec)} {b.tag} · {b.note} {b.pageNum?'p.'+b.pageNum:''}</button>
 <button onClick={()=>{const n=prompt('私人筆記',b.note);if(n!==null)guard(()=>saveMark({...b,eventId:crypto.randomUUID(),createdAt:new Date().toISOString(),note:clean(n,2500)}))}}>編輯書籤</button>
 <button onClick={()=>bank(b.id)}>相關題庫</button></div>)}</details></section>
 <section className="card stack-sm"><h3>逐字稿 · {v.segments.length} 段</h3>
 <div className="chooser">{['json','vtt','srt'].map(ext=><button key={ext} onClick={()=>download(v,ext,true)}>匯出 {ext.toUpperCase()}</button>)}<button onClick={()=>download(v,'vtt',false)}>原稿 VTT</button>
 <label>補字幕<input type="file" accept=".vtt,.srt" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)guard(async()=>{if(f.size>8000000)throw Error('檔案過大');const raw=await f.text(),version=await digest(raw);if(version!==l.version)await save({...v,lecture:{...l,version},segments:parseText(raw)})})}}/></label></div>
 {l.untimed&&<details open><summary>文字原稿 · 缺少可靠時間碼，請補字幕再定位或出題</summary><p>{l.untimed}</p></details>}
 <div className="media-cues">{v.segments.map(s=><div key={s.id} id={'cue-'+s.id} aria-current={follow&&s===current}>
 <button onClick={()=>seek(s.startSec)}>{time(s.startSec)} · {s.textEdited||s.textOriginal}</button>
 <small>{s.needsReview?'待核':'已核對'} {s.source==='local_whisper_authorized'?'本機語音辨識':'授權字幕'} {s.textEdited&&s.textEdited!==s.textOriginal?'原稿 · '+s.textOriginal:''}</small>
 <button onClick={()=>correction(s)}>訂正</button>
 {active.filter(x=>x.correction?.segment===s.id).map(x=><p key={x.id}>{x.correction!.before} → {x.correction!.after} · {x.correction!.why}</p>)}</div>)}</div>
 <details><summary>關聯知識點、共筆與歷屆題</summary><input placeholder="搜尋已匯入的題目或知識點" value={search} onChange={e=>filter(e.target.value)}/>
 <select value={target} onChange={e=>link(e.target.value)}><option value="">選擇關聯目標</option>{found.map(p=><option key={p.id} value={'k'+p.id}>{p.titleZh}</option>)}{candidates.slice(0,60).map(q=><option key={q.id} value={'q'+q.id}>{q.yearSessionLabel} #{q.originalNumber} {q.stem.slice(0,55)}</option>)}</select>
 <button disabled={!current||!target} onClick={()=>guard(async()=>{
 const b=note('make_question'),question=target.startsWith('q')
 const ref={...origin(v,current!),type:'video_segment' as const,target:target.slice(1),relation:question?'question' as const:'knowledge' as const,verificationStatus:'verified' as const,confidence:'已人工核對'}
 await activity(device,v,{link:ref})
 await saveMark({...b,knowledgePointIds:question?[]:[ref.target]})
 if(question)await (await import('../engines/coach')).write(device,{ids:[ref.target],note:{video:b.id}})
 tell('已關聯')
 })}>核對並連結當前片段</button>
 {[...new Map(active.filter(x=>x.link&&valid(v,x.link)).map(x=>[x.link!.target+'|'+x.link!.segment,x])).values()].filter(x=>x.link!.verificationStatus!=='rejected').map(x=><p key={x.id}>{x.link!.verificationStatus} · {x.link!.transcriptSnippet} <button onClick={()=>seek(x.link!.startSec)}>回看</button><button onClick={()=>guard(()=>activity(device,v,{link:{...x.link!,verificationStatus:'rejected'}}))}>撤回</button></p>)}</details>
 </section>
 <Study v={v} rows={rows} seek={seek} device={device} update={update}/>
 </div>
}
