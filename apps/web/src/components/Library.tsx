import {ChapterOverview} from './ChapterOverview'
import {StemLinks} from './StemLinks'
import {ChevronDown,FolderSync} from 'lucide-react'
import {ExamTransfer,rememberPack} from './ExamTransfer'
import {StatusBadge} from './Design'
import {readExamPack,storeExamPack} from '../engines/privateExam'
import {applyEdition} from '../engines/studyEdition'
import {recordBookAnswer} from '../engines/bookAnswer'
import {studyIndex} from '../engines/studyIndex'
import {exchangeBooks} from '../engines/bookDrive'
import {sprint} from '../engines/bookSprint'
import {useRef,useEffect,useMemo,useState} from 'react'
import Dexie from 'dexie'
import {owner} from '../engines/occlusion'
import {compose,extract,hash,type Book,type Passage,type Origin,type ShortLesson} from '../engines/privateBook'
import {db} from '../db/medatlasDb'
import {pagesOf,qText} from '../engines/pageEvidence'
import {chapterBank,schoolAudit,questionMatch} from '../engines/chapterBank'
import {evaluateAnswer} from '../engines/scoringEngine'
import type {Question} from '../types/models'
import type {UnitProps} from './HostDefense'

const shelf=new Dexie('MedAtlasPrivateChapters')
shelf.version(1).stores({books:'id,account'})
const books=shelf.table<Book,string>('books')
function Quiz({q,ctx}:{q:Question;ctx:UnitProps}){
 const [confidence,rate]=useState<1|2|3|null>(null)
 const [feedback,tell]=useState('')
 const [busy,lock]=useState(false)
 const event=useRef(crypto.randomUUID()),start=useRef(Date.now())
 async function submit(){
  if(done||busy)return
  lock(true)
  try{
   const message=await recordBookAnswer(db,q,ctx.device,labels,confidence,undefined,event.current,start.current)
   check(true);tell(message)
   await ctx.refresh().catch(()=>tell(message+' · 重新開啟以更新清單'))
  }catch(e){tell(String(e))}finally{lock(false)}
 }
 const [labels,mark]=useState<string[]>([]),[done,check]=useState(false)
 return <details><summary>{q.yearSessionLabel} #{q.originalNumber} {q.studyPaths?.at(-1)} · 書庫練習 · 記入錯題與複習</summary>
 <p>{q.stem}</p>{q.imageDataUrl?.startsWith('data:image/')&&<img style={{maxWidth:'100%'}} src={q.imageDataUrl} alt="試題附圖"/>}
 <div className="chooser">{q.options.map(o=><button disabled={done||busy} key={o.optionId} aria-pressed={labels.includes(o.label)} onClick={()=>mark(labels.includes(o.label)?labels.filter(a=>a!==o.label):[...labels,o.label])}>{o.label} {o.text}</button>)}</div>
 <div className="chooser">{([1,2,3] as const).map(n=><button key={n} aria-pressed={confidence===n} disabled={done||busy} onClick={()=>rate(n)}>{['低','中','高'][n-1]}信心</button>)}</div>
 {q.sourceCategory==='school_past'&&q.scoringRule.sourceRef?.startsWith('https://drive.google.com/file/d/')&&<a href={q.scoringRule.sourceRef} target="_blank" rel="noreferrer">核對 Drive 原卷與答案表</a>}<output>{feedback}</output>
 {!done?<button disabled={busy||!labels.length} onClick={()=>void submit()}>送出並記錄練習</button>:<><p>{evaluateAnswer(q.scoringRule,labels).isCorrectForScore?'得分':'未得分'} · 採計 {q.scoringRule.acceptedOptionLabels.join(' / ')}</p>
 {q.options.map(o=><p key={o.optionId}>{o.label}　{o.explanation||'尚無逐項解析'}</p>)}<button onClick={()=>{mark([]);rate(null);tell('');event.current=crypto.randomUUID();start.current=Date.now();check(false)}}>遮答重練</button></>}
 </details>
}
export function Library({ctx}:{ctx:UnitProps}){
 const account=owner()
 const [ocr,enableOcr]=useState(true)
 const [history,load]=useState<Book[]>([]),[files,select]=useState<File[]>([]),[ids,pick]=useState<string[]>([])
 const [title,name]=useState(''),[parts,set]=useState<Passage[]>([]),[i,go]=useState(0),[msg,say]=useState('')
 const [job,run]=useState<AbortController>(),[mode,read]=useState(0),[term,search]=useState('')
 const [phrase,findText]=useState('')
 const restoreMode=new URLSearchParams(location.search).get('restore')==='1'
 function prepareDrive(){
  void import('../engines/googleDriveSync').then(m=>m.ensureGisLoaded()).catch(()=>say('無法載入 Google 登入，請確認網路'))
 }
 useEffect(()=>{if(restoreMode)document.getElementById('chapter-drive')?.scrollIntoView()},[restoreMode])
 const [sending,send]=useState(false)
 async function transfer(book?:Book,verify=false){
  if(['local','default_account'].includes(account)&&parts.length)return say('請先儲存本機草稿，再重新開啟書庫接收章節')
  if(verify&&['local','default_account'].includes(account))return say('請先接收章節，完成裝置連線')
  if(sending)return
  send(true);say('正在核對私人 Drive…')
  try{
   let added=0,checked=0
   const result=await exchangeBooks(account,async b=>{
    if(owner()!==b.account)throw Error('帳號已切換')
    if(verify){
     const trial=new Dexie('MedAtlasRestoreTrial-'+crypto.randomUUID())
     trial.version(1).stores({books:'id,account'})
     try{
      await trial.table('books').add(b)
      trial.close()
      await trial.open()
      const copy=await trial.table('books').get(b.id)
      if(JSON.stringify(copy)!==JSON.stringify(b))throw Error('重新開啟章節核對失敗')
      checked+=copy.parts.length
     }finally{await trial.delete()}
     return
    }
    await shelf.transaction('rw',books,async()=>{
     const prior=await books.get(b.id)
     if(!prior){await books.add(b);added++}
     else if(JSON.stringify(prior)!==JSON.stringify(b))throw Error('版本衝突，保留兩端資料，未覆寫')
    })
   },book)
   say(verify?(checked?'已在空白本機資料庫還原並重開核對 '+checked+' 段，未驗證實體第二裝置':'沒有可驗證的雲端章節'):book?result:result+' · 新增 '+added+' 章')
  }catch(e){say(String(e))}finally{send(false)}
 }
 const [limit,cap]=useState(10)
 const [source,base]=useState('')
 useEffect(()=>{let live=true;const sub=Dexie.liveQuery(()=>books.where('account').equals(account).reverse().sortBy('time')).subscribe({next:v=>{if(live)load(v)},error:()=>say('私人書庫無法開啟')});return()=>{live=false;sub.unsubscribe()}},[account])
 useEffect(()=>{
  const wanted=new URLSearchParams(location.search).get('chapter')
  const found=history.find(b=>b.id===wanted)
  if(found&&!parts.length&&!job)open(found)
 },[history])
 const bank=useMemo(()=>chapterBank(ctx.questions,ctx.papers),[ctx.questions,ctx.papers])
 const study=useMemo(()=>studyIndex(parts),[parts])
 const part=parts[i],old=history.find(b=>b.id===source)
 const audit=useMemo(()=>schoolAudit(ctx.questions,ctx.papers),[ctx.questions,ctx.papers])
 const [reviewOnly,review]=useState(false)
 const keyword=term.trim().toLowerCase()
 const [school,filterSchool]=useState(false)
 const scope=school?bank.filter(q=>q.sourceCategory==='school_past'):bank
 const matches=keyword.length>=2?scope.filter(q=>questionMatch(qText(q),keyword)||q.studyPaths?.some(t=>questionMatch(t,keyword))):reviewOnly||school?scope:[]
 const [notice,report]=useState('')
 async function importFile(f:File){
  try{
   if(f.size>4000000||job||sending)throw Error('檔案太大或正在處理其他工作')
   const text=await f.text()
   if(JSON.parse(text).format==='school-key-v1'){
    const pack=await readExamPack(text)
    if(owner()!==account||!confirm(pack.papers.map(p=>p.title).join('、')+'，共 '+pack.questions.length+' 題。僅限已核對答案的原卷。加入此瀏覽器題庫？'))return
    const count=await storeExamPack(pack)
    await rememberPack(account,text)
    await ctx.refresh()
    report('新增 '+count+' 題 · 檔內 '+pack.points.length+' 個知識點，重複卷已略過')
    filterSchool(true);search('')
   }else{
    const next=await applyEdition(parts,text)
    const id=await hash(JSON.stringify([account,title,next]))
    if(owner()!==account)return
    const b={id,title:title+' · 校訂版',account,time:Date.now(),parts:next}
    if(!await books.get(id))await books.add(b)
    name(b.title);set(next);base(id);go(0);report('另存校訂版 · '+next.length+' 段，保留來源與註記')
   }
  }catch(e){report(String(e))}
 }
 const ranked=useMemo(()=>sprint(matches,ctx.attempts,ctx.srs,Date.now()),[matches,ctx.attempts,ctx.srs])
 const selected=reviewOnly?ranked.filter(x=>x.overdue||x.misses>0):ranked
 const ideas=part?ctx.points.filter(p=>[p.titleZh,p.titleEn].some(t=>t?.trim().length>=2&&part.original.toLowerCase().includes(t.trim().toLowerCase()))).slice(0,12):[]
 const available=ctx.materials.filter(m=>!m.isTestFixture&&m.accessPolicy==='downloadable'&&!['campus_restricted','view_only'].includes(m.classification||''))
 async function build(){
  const ctrl=new AbortController();run(ctrl)
  try{
   const input:{text:string;ref:Origin}[]=[]
   for(const f of files){
    say('讀取 '+f.name);ctrl.signal.throwIfAborted()
    const rows=await extract(f,ctrl.signal,ocr?{owner:account,progress:(n,total)=>say('本機 OCR · '+n+' / '+total+' 頁，已辨識頁面可續用')}:undefined)
    if(!rows.some(r=>r.text.trim()))throw Error(f.name+' 無可用文字')
    input.push(...rows)
   }
   for(const m of available.filter(m=>ids.includes(m.id))){
    const idx=await db.materialKnowledgeIndices.where('materialId').equals(m.id).first()
    const pages=pagesOf(m,ctx.versions.find(v=>v.versionId===m.currentVersionId),idx)
    if(!pages.length)throw Error(m.title+' 缺少可用的目前版本索引')
    for(const p of pages)input.push({text:p.text,ref:{material:p.material,title:p.title,version:p.version,page:p.page,at:'頁 '+p.page+(p.ocr?' · OCR':'')}})
   }
   const next=await compose(input,parts,ctrl.signal,n=>say('整理 '+n+' / '+input.length))
   ctrl.signal.throwIfAborted()
   set(next);go(0);search('');if(!title.trim())name(input[0].ref.title)
   say('草稿已建立 · '+next.length+' 段，OCR '+next.filter(p=>p.refs.some(r=>r.machine&&r.page)).length+' 段，待判讀 '+next.filter(p=>p.original.startsWith('〔待判讀')).length+' 段，原文摘錄待人工核對')
  }catch(e){say(ctrl.signal.aborted?'已取消，保留原稿':String(e))}finally{run(undefined)}
 }
 async function teach(action:'LESSON_WRITE'|'LESSON_OPEN'|'LESSON_READ',batch=false){
  if(job||sending||owner()!==account)return
  const id=localStorage.getItem('ma-eeclass-'+account)
  if(!id)return say('請從 Windows 同步助手開啟自動教材中心並同意本機接收')
  const ctrl=new AbortController()
  run(ctrl)
  const checkpoint=crypto.randomUUID()
  const version=[...parts]
  let count=0,failed=0
  const start=performance.now()
  try{
   const accountHash=await hash(account)
   for(const [n,p] of parts.entries()){
    if(p.original.startsWith('〔待判讀圖片／OCR〕'))continue
    if(batch?((action==='LESSON_OPEN'?p.lesson?.stage:p.lesson)||p.original.trim().length<80||p.original.length>2400):n!==i)continue
    if(owner()!==account||ctrl.signal.aborted)break
    const r=p.refs[0]
    const ref=(r.title.slice(0,90)+' · '+r.at.slice(0,70)+' · '+r.version.slice(0,20))
    say('本機處理第 '+(n+1)+' 段，已完成 '+count+' 段')
    const response=await request(id,undefined,{type:action,ref,source:p.original,account:accountHash}).catch(e=>{
     if(!batch||action!=='LESSON_WRITE'||failed>=2)throw e
     failed++;return null
    })
    if(!response)continue
    const lesson=(response.result as ShortLesson[])[0]
    if(!lesson?.draft||owner()!==account)throw Error('未取得此版本的課堂或草稿')
    version[n]={...p,verified:false,lesson:{...p.lesson,...lesson,draft:p.lesson?.draft||lesson.draft}}
    count++;set([...version])
    if(batch&&owner()===account)await books.put({id:checkpoint,title:(title.trim()||r.title)+' · 自動暫存',account,time:Date.now(),parts:version})
   }
   say((ctrl.signal.aborted?'已停止':'本輪結束')+' · 本機完成 '+count+' 段，失敗 '+failed+' 段，耗時 '+Math.round((performance.now()-start)/1000)+' 秒，請核對並另存私人版本')
  }catch{say(action==='LESSON_READ'?'未能讀回這一段的課堂。請確認已在本機以相同帳號建立短課，並檢查 OpenMAIC 連線。':'已保留完成的 '+count+' 段。請核對同步助手、Ollama 與 OpenMAIC 連線，再繼續。')}finally{run(undefined)}
 }
 function edit(change:Partial<Passage>){set(parts.map((p,n)=>n===i?{...p,...change}:p))}
 async function publish(){
  if(account!==owner())return say('帳號已切換，請重新開啟')
  const id=crypto.randomUUID()
  try{await books.add({id,title:title.trim(),account,time:Date.now(),parts});base(id);say('已儲存在此裝置，可離線開啟')}catch{say('儲存失敗，請檢查空間')}
 }
 function open(b:Book){
  if(parts.length&&JSON.stringify(parts)!==JSON.stringify(old?.parts)&&!confirm('捨棄未儲存的草稿？'))return
  name(b.title);set(b.parts);base(b.id);go(0);search('');say('已載入舊版，可另存新版本')
 }
 function exportLesson(){
  if(!part.verified)return
  const text=[title,part.original,...part.refs.map(r=>r.title+' '+r.at)].join('\n')
  if(text.length>2400){say('超過單次短課上限 2400 字，請改選短段落');return}
  const a=document.createElement('a');a.download='MedAtlas-lesson.txt';a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
 function download(){
  const text=parts.map(p=>[p.original,p.note?'個人註記：'+p.note:'',p.verified?'已核對':'待核對',...p.refs.map(r=>[r.title,r.at,r.version].join(' '))].join('\n')).join('\n\n')
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.download='私人章節.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
 return <article id="library" className="card stack-sm" style={{overflowWrap:'anywhere',lineHeight:1.8}}>
 <h2>私人電子書庫</h2><small>預設存在這台裝置的目前瀏覽器。請只使用可另存的授權教材。原文摘錄在本機產生。</small>
 <details open={history.length===0}><summary>從教材建立或更新章節</summary>
 <p>重新整理將用本次選取的完整來源取代草稿，保留相同段落註記。請先儲存未完成的版本。</p>
 <div className="ma-filters"><label><input type="checkbox" checked={ocr} onChange={e=>enableOcr(e.target.checked)}/>圖片型 PDF 使用本機中英文 OCR（也可選取 Windows .maocr 逐頁索引）</label></div>
 <input style={{maxWidth:'100%'}} type="file" multiple accept=".maocr,.pdf,.txt,.md,.markdown,.docx,.vtt,.srt" onChange={e=>select(Array.from(e.target.files||[]))}/>
 <p>文字、Markdown、DOCX、VTT、SRT。PDF、PPTX 與 OCR 請選取已有逐頁索引的教材。</p>
 {available.map(m=><div key={m.id}><label><input type="checkbox" checked={ids.includes(m.id)} onChange={e=>pick(e.target.checked?[...ids,m.id]:ids.filter(k=>k!==m.id))}/>{m.title}</label></div>)}
 <button disabled={!!job||!(files.length+ids.length)} onClick={()=>void build()}>從選取來源生成</button>{job&&<button onClick={()=>job.abort()}>取消</button>}</details>
 <AutoShelf compact/>{job&&<button onClick={()=>job.abort()}>本段完成後停止</button>}<output aria-live="polite">{msg}</output>
 <details open={restoreMode||undefined}><summary>匯入私人試卷或章節校訂檔</summary>
 <p>校內題庫只保存在這個瀏覽器的題庫中。請選已核對答案的私人 JSON。校訂檔須先開啟原文章節，會另存新版本。</p>
 <label>選取私人資料檔 <input type="file" accept=".json" disabled={!!job||sending} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void importFile(f)}}/></label>
 <output role="status">{notice}</output></details>
 <ExamTransfer account={account} refresh={ctx.refresh}/>
 <details id="chapter-drive"  open={restoreMode||undefined} onToggle={e=>{if(e.currentTarget.open)prepareDrive()}}><summary>私人 Drive · 跨裝置章節</summary>
 <p>僅上傳選定的已儲存版本，包含原文、來源和註記。請確認有權另存，並在另一裝置使用相同帳號接收。首次接收會以已核對的 Google 帳號連結空白裝置。還原測試只使用暫存書庫。</p>
 <div className="chooser"><button disabled={sending} onClick={()=>void transfer()}>接收私人 Drive 章節</button>
 <button disabled={sending||['local','default_account'].includes(account)} onClick={()=>void transfer(undefined,true)}>測試從雲端還原至空白書庫</button>
 {old&&<button disabled={sending} onClick={()=>void transfer(old)}>上傳已儲存版本「{old.title}」</button>}</div></details>
 {history.length>0&&<details><summary>離線章節與版本紀錄 · {history.length}</summary>{history.map(b=><div key={b.id}><button disabled={!!job} onClick={()=>open(b)}>{b.title} · {new Date(b.time).toLocaleString()} · {b.parts.length} 段</button></div>)}</details>}
 {part&&<fieldset className="ma-reading" disabled={!!job} style={{minWidth:0,border:0,padding:0}}>
 <label>章名 <input value={title} onChange={e=>name(e.target.value)}/></label>
 <div className="chooser"><button disabled={!title.trim()} onClick={()=>void publish()}>儲存私人版本</button><button onClick={download}>下載離線文字</button></div>
 {old&&<small>相對載入版本，新增 {parts.filter(p=>!old.parts.some(x=>x.id===p.id)).length} 段，移除 {old.parts.filter(p=>!parts.some(x=>x.id===p.id)).length} 段</small>}
 <ChapterOverview parts={parts} jump={go}/><div className="chooser">{['詳細原文','核心首句','衝刺註記','極速回憶'].map((m,n)=><button key={m} aria-pressed={n===mode} onClick={()=>read(n)}>{m}</button>)}</div>
 {study.guide.length>0&&<details><summary>課前導讀 · 逐頁原文提要</summary>{study.guide.map(g=><p key={g.index}><button onClick={()=>{go(g.index);read(0)}}>{parts[g.index].refs[0].at} · {g.heading}</button></p>)}</details>}
 {study.cards.length>0&&<details><summary>原文詞卡 · 主動回憶</summary><p>依出現段數選取，僅代表章內重複，不代表考頻或教師強調。</p>
 {study.cards.map(c=><details key={c.word}><summary>{c.word} · 在哪個脈絡出現？</summary>
 <p>{parts[c.indices[0]].original.slice(0,360)}</p>
 <div className="chooser">{c.indices.map(n=><button key={n} onClick={()=>{go(n);read(0)}}>{parts[n].refs[0].at}</button>)}</div></details>)}</details>}
 {study.highlights.length>0&&<details><summary>授課重點候選 · 含否定語境，待核對</summary>
 {study.highlights.map((h,n)=><article key={n}><button onClick={()=>{go(h.index);read(0)}}>{h.at}</button><p>{h.context.join(' ／ ')}</p></article>)}</details>}
 <label>搜尋本章原文、字幕或筆記 <input type="search" value={phrase} onChange={e=>findText(e.target.value)}/></label>
 {phrase.trim()&&<div className="chooser">{parts.map((p,n)=>({p,n})).filter(({p})=>(p.original+' '+p.note+' '+(p.correction||'')).toLowerCase().includes(phrase.trim().toLowerCase())).map(({p,n})=><button key={p.id} onClick={()=>{go(n);read(0);search('')}}>{n+1} · {p.refs[0]?.at} · {p.original.slice(0,32)}</button>)}</div>}
 <select aria-label="段落目錄" style={{maxWidth:'100%'}} value={i} onChange={e=>{go(+e.target.value);search('')}}>{parts.map((p,n)=><option key={p.id} value={n}>{n+1} · {p.original.slice(0,36)}</option>)}</select>
 {part.refs.some(r=>r.seconds!=null)&&<CuePlayer key={part.refs[0].material} part={part} change={edit}/>}
 <section className="ma-original" key={part.id+mode}>
 {mode===3?<details><summary>試著接續「{part.original.slice(0,8)}…」</summary><p>{part.original}</p></details>:<p style={{whiteSpace:'pre-wrap'}}>{mode===0?part.original:mode===1?part.original.split(/(?<=[。！？.])\s*|\n/)[0]:part.note||'此段尚無衝刺註記'}</p>}
 {part.refs.map((r,n)=><p key={n}>{r.title} · {r.at} · 版本 {r.version.slice(0,10)} {r.page&&ctx.materials.some(m=>m.id===r.material&&m.currentVersionId===r.version)&&<button onClick={()=>ctx.jump(r.material,r.page!)}>回原頁</button>}</p>)}
 </section>
 <textarea style={{width:'100%'}} aria-label="個人註記" placeholder="個人註記，與來源原文分開保存" value={part.note} onChange={e=>edit({note:e.target.value,verified:false})}/>
 <label><input type="checkbox" checked={part.verified} onChange={e=>edit({verified:e.target.checked})}/>已人工核對</label>
 <div className="chooser"><button disabled={!i} onClick={()=>{go(i-1);search('')}}>上一段</button><span>{i+1} / {parts.length}</span><button disabled={i===parts.length-1} onClick={()=>{go(i+1);search('')}}>下一段</button></div>
 <details className="ma-lesson"><summary>本機 AI 教科書與 OpenMAIC</summary>
 <p>僅在 Windows 本機以原文編寫。單段 80–2400 字，全章依序處理並略過已有草稿及超出長度的段落。每完成一段即更新本輪獨立暫存，可從離線版本重新開啟並繼續。生成內容須人工核對。</p>
 <div className="chooser">
 <button onClick={()=>void teach('LESSON_WRITE',true)}>自動編寫本章</button>
 <button onClick={()=>void teach('LESSON_OPEN',true)}>依序建立分節課堂</button>
 <button disabled={part.original.trim().length<80||part.original.length>2400} onClick={()=>void teach('LESSON_WRITE')}>編寫本段</button>
 <button disabled={part.original.trim().length<80||part.original.length>2400} onClick={()=>void teach('LESSON_OPEN')}>一鍵建立 OpenMAIC 短課</button>
 <button onClick={()=>void teach('LESSON_READ')}>讀回課堂修訂、題目與作答</button>
 <button disabled={!part.verified} onClick={exportLesson}>匯出已核對短教材</button></div>
 {part.lesson&&<article className="ma-copy"><h4>{part.verified?'已人工核對':'AI 草稿 · 待核對'}</h4><strong>{part.lesson.draft.guide}</strong><p>{part.lesson.draft.body}</p>
  {part.lesson.draft.quote&&<blockquote>原文核對 · {part.lesson.draft.quote}</blockquote>}
 <p className="ma-recall">回想 · {part.lesson.draft.recall}</p>
 {part.lesson.draft.term&&<button onClick={()=>search(part.lesson!.draft.term)}>比對原題 · {part.lesson.draft.term}</button>}
 <p>依據 · {part.refs[0].title} · {part.refs[0].at}</p>
 {part.lesson.stage&&/^[a-zA-Z0-9_-]+$/.test(part.lesson.stage)&&<a href={'http://127.0.0.1:3218/classroom/'+part.lesson.stage} target="_blank" rel="noreferrer">開啟 Windows 本機課堂</a>}
 {part.lesson.titles?.map((t,n)=><p key={n}>{n+1} · {t}</p>)}
 {part.lesson.notes?.map((t,n)=><details key={n}><summary>課堂投影片 {n+1} · 回讀內容</summary>{t}</details>)}
 {part.lesson.responseUnavailable?<p>無法取得課堂作答，請檢查本機服務。</p>:part.lesson.responses?.length===0?<p>尚無已送出的課堂回想。</p>:part.lesson.responses?.map((a,n)=><p key={n}>課堂作答 · {a}</p>)}
 {part.lesson.questions?.map((t,n)=><details key={n}><summary>課堂練習 · {t}</summary>
 <textarea aria-label="課堂回想筆記" value={part.lesson?.reflection||''} onChange={e=>edit({lesson:{...part.lesson!,reflection:e.target.value},verified:false})}/>
 <p>另存章節後保留回想。不計入原題分數。</p></details>)}</article>}
 </details>
 {ideas.map(p=><details key={p.id}><summary>{p.titleZh} {p.titleEn}</summary><p>{p.whyItWorks}</p><button onClick={()=>search(p.titleZh||p.titleEn)}>查相關原題</button></details>)}
 <StemLinks bank={bank} points={ctx.points} parts={parts} jump={go} search={v=>{filterSchool(false);review(false);search(v)}}/>
 <details><summary>私人題庫診斷 · 可練習 {bank.length} 題</summary>
 <p>目前載入 {ctx.questions.length} 題，保留已核對、考次一致且有配分答案的原題。排除測試題、保留卷、缺圖、未核對、變化題與重複紀錄。</p>
 <p>校內 {bank.filter(q=>q.sourceCategory==='school_past').length} · 考選部 {bank.filter(q=>q.sourceCategory==='moex_official').length} · 缺知識點 {bank.filter(q=>!q.knowledgePointIds.length).length}</p>
 <p>校內資料 · {audit}</p><p>未連結知識點的題目改用獨立題卡排程，不計入知識點精熟度。</p>
 <div className="chooser">{study.cards.slice(0,10).map(c=><button key={c.word} onClick={()=>search(c.word)}>查 {c.word}</button>)}</div></details>
 <div className="ma-filters"><label><input type="checkbox" checked={school} onChange={e=>filterSchool(e.target.checked)}/>只看校內原題（可搜尋知識點）</label>
 <label>比對已核原題 <input placeholder="至少兩字" value={term} onChange={e=>search(e.target.value)}/></label>
 <label><input type="checkbox" checked={reviewOnly} onChange={e=>review(e.target.checked)}/>只練曾答錯或已到期的題目（清空關鍵字可看全部）</label></div>
 {(keyword.length>=2||reviewOnly||school)&&<><p>{keyword.length>=2?'文字命中':'題庫範圍'} {matches.length} / {bank.length}，關聯待核。完整考次覆蓋率資料不足。</p>
 {(['school_past','moex_official'] as const).map(s=><p key={s}>{s==='school_past'?'校內':'一階'} · {matches.filter(q=>q.sourceCategory===s).length} / {bank.filter(q=>q.sourceCategory===s).length}　{[...new Set(matches.filter(q=>q.sourceCategory===s).map(q=>q.yearSessionLabel))].join('、')}</p>)}
 <h4>個人衝刺順序</h4><small>先排高信心錯答，再依到期、錯答與低信心答對次數。符合練習條件 {selected.length} 題。二階資料不足。</small>
 <div className="chooser">{[5,10,30,70].map(n=><button key={n} aria-pressed={limit===n} onClick={()=>cap(n)}>前 {n} 題</button>)}</div>
 {selected.slice(0,limit).map(({q,n,misses,confident,guesses,overdue})=><article key={q.id}><small>{n?'答錯 '+misses+' / '+n+' · 高信心錯 '+confident+' · 低信心對 '+guesses:'作答資料不足'} {overdue?' · 到期':''}</small><Quiz q={q} ctx={ctx}/></article>)}</>}
 </fieldset>}
 </article>
}

type Receipt={entry:number;total?:number;captionStatus?:string;lastAIAt?:string;course:string;key:string;version:number;title:string;courseName:string;page:string;created:string;sha:string|null}
type Extract={text:string;context?:string[];end?:number;method?:string;page?:number;seconds?:number;cue?:number;candidate?:string}
type Msg={ok:boolean;lastRun?:string;added?:number;states:string[];result:unknown}
function request(id:string,entry?:number|{id:number;offset:number},lesson?:{type:string;source:string;account:string;ref:string}){
 const runtime=(window as unknown as {chrome?:{runtime?:{sendMessage:(id:string,msg:unknown,cb:(response:Msg)=>void)=>void;lastError?:unknown}}}).chrome?.runtime
 return new Promise<Msg>((resolve,reject)=>{
  if(!runtime)return reject(Error('Windows Chrome 才可連接助手'))
  const timer=setTimeout(()=>reject(Error('本機助手逾時')),lesson?240000:20000)
  runtime.sendMessage(id,lesson||{type:'LOCAL_SHELF',entry},r=>{
   clearTimeout(timer)
   if(runtime.lastError||!r?.ok||!Array.isArray(r.result))reject(Error('請確認助手已啟用且允許本機接收'))
   else resolve(r)
  })
 })
}
export function AutoShelf({compact=false}:{compact?:boolean}){
 const account=owner(),key='ma-eeclass-'+account
 const [id,pair]=useState(localStorage.getItem(key)||'')
 const candidate=location.hash.match(/^#eeclass-([a-p]{32})$/)?.[1]
 const [sync,updateSync]=useState<{status:string;time?:string;added?:number}>({status:'等待連線'})
 const [message,report]=useState(''),[rows,show]=useState<(Receipt&{book?:string})[]>([]),[tick,refresh]=useState(0)
 useEffect(()=>{
  if(!id)return
  let alive=true
  async function receive(){
   updateSync({status:'核對清冊中…'});report('正在核對本機清冊…')
   const list=await request(id),received=[]
   let failed=0
   for(const row of list.result as Receipt[]){
    if(!alive||owner()!==account)return
    if(!/^https:\/\/eclass\.ndmutsgh\.edu\.tw\/(media\/doc|course\/material)\/\d+$/.test(row.page))continue
    let book:string|undefined
    if(row.sha)try{
     const material='ee-'+row.course+'-'+row.key
     const bid=material+'-'+row.version+'-'+row.sha+'-'+await hash(account)
     if(!await books.get(bid)){
      const pages:Extract[]=[]
      if(row.total===undefined)pages.push(...(await request(id,row.entry)).result as Extract[])
      else while(pages.length<row.total){
       if(!alive||owner()!==account)return
       const chunk=(await request(id,{id:row.entry,offset:pages.length})).result as Extract[]
       if(!chunk.length)throw Error('章節不完整')
       pages.push(...chunk)
      }
      if(pages.some(p=>p.text.trim())){
       const previous=(await books.where('account').equals(account).reverse().sortBy('time')).find(b=>b.parts.some(p=>p.refs.some(r=>r.material===material)))
       const parts=await compose(pages.map((p,n)=>({text:p.text,ref:{material,title:row.title,version:row.sha!,...(p.cue?{seconds:p.seconds,end:p.end,machine:p.method==='local_whisper',...(p.candidate?{context:p.context||pages.slice(Math.max(0,n-1),n+2).map(x=>x.text)}:{})}:{}),at:p.page?'頁 '+p.page:p.cue?(p.method==='local_whisper'?'機器轉錄待核對 ':'字幕 ')+p.cue+' · '+p.seconds+' 秒 '+(p.candidate?' · '+p.candidate+'（待核對）':''):'段落 '+(n+1)}})),previous?.parts)
       if(!alive||owner()!==account)return

       if(!await books.get(bid))await books.add({id:bid,account,time:Date.parse(row.created),title:row.courseName+' · '+row.title+' v'+row.version,parts})
      }
     }
     if(await books.get(bid))book=bid
    }catch{failed++}
    received.push({...row,book})
   }
   if(!alive)return
   show(received)
   const errors=list.states.filter(s=>s==='failed'||s==='auth_required')
   updateSync({status:errors.includes('auth_required')?'請重新登入':failed||errors.length?'需要核對':list.states.includes('queued')?'待同步':list.states.length?'已連線':'未追蹤課程',time:list.lastRun,added:list.added})
   report('本機原文章節 '+received.filter(x=>x.book).length+' · 只看連結 '+received.filter(x=>!x.sha).length+' · 待處理 '+list.states.filter(s=>s==='queued').length+' · 需核對 '+(failed+errors.length)+(errors.includes('auth_required')?' · 請重新登入':'')+'。未確認跨裝置同步。')
  }
  void receive().catch(e=>{if(alive){report(String(e));updateSync({status:'連線失敗'})}})
  return ()=>{alive=false}
 },[id,tick,account])
 const last=sync.time||rows.map(r=>r.created).sort().at(-1)
 const time=last&&Number.isFinite(Date.parse(last))?new Date(last).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'尚無紀錄'
 return <details className="ma-shelf" id="auto-materials"  open={!!candidate||location.hash==='#auto-materials'}>
 <summary><span className="ma-shelf-name"><FolderSync size={20}/>自動教材中心 <small>ee-class</small></span>
 <StatusBadge>{id&&sync.added!==undefined?'新增 '+sync.added:'已接收 '+rows.length}</StatusBadge>
 <span className="ma-sync">{id?sync.status:'未連接助手'}　{sync.time?'上次同步':last?'最近接收':'上次同步'} {time}</span><ChevronDown size={18}/></summary>
 <div className="chooser"><a href="https://eclass.ndmutsgh.edu.tw/dashboard" target="_blank" rel="noreferrer">登入 ee-class</a>
 {!compact&&<a href="?unit=BINF#library">私人電子書庫</a>}<a href="./MedAtlas-eeClass-15.zip">取得同步助手</a></div>
 {!id&&<p>在 Windows Chrome 的同步助手勾選課程及允許本機接收，從助手開啟此頁。iPad 可讀取本機已儲存的書庫版本。</p>}
 {candidate&&candidate!==id&&<button onClick={()=>{localStorage.setItem(key,candidate);pair(candidate)}}>同意在此私人瀏覽器接收追蹤課程原文</button>}
 {id&&<div className="chooser"><button onClick={()=>refresh(tick+1)}>重新核對本機清冊</button><button onClick={()=>{localStorage.removeItem(key);pair('');show([]);report('已停止接收，保留書庫')}}>停止接收</button></div>}
 <p role="status">{message}</p>
 {rows.map(r=><p key={r.entry}>{r.version>1?'更新':'新增'} · {r.courseName} · {r.title}　<a href={r.page} target="_blank" rel="noreferrer">原始教材</a> {r.captionStatus&&<small> · {({draft:'機器字幕待核對',queued:'本機字幕排隊中',failed:'字幕處理失敗',official:'另有官方字幕',pause:'已暫停',cancel:'已取消',no_captions:'未辨識到語音'} as Record<string,string>)[r.captionStatus]} {r.lastAIAt&&new Date(r.lastAIAt).toLocaleString()}</small>} {r.book?<a href={'?unit=BINF&chapter='+encodeURIComponent(r.book)+'#library'}>閱讀與回想</a>:r.sha?'已保存，尚無可讀章節':'僅觀看'}</p>)}
 </details>
}

function CuePlayer({part,change}:{part:Passage;change:(patch:Partial<Passage>)=>void}){
 const player=useRef<HTMLVideoElement>(null)
 const [src,attach]=useState(''),[stop,until]=useState<number>(),[status,say]=useState('')
 useEffect(()=>()=>{if(src)URL.revokeObjectURL(src)},[src])
 useEffect(()=>{player.current?.pause();until(undefined)},[part.id])
 return <section>
 <label>選取已獲授權的對應本機影音，不會上傳 <input type="file" accept="video/*,audio/*" style={{maxWidth:'100%'}} onChange={e=>{
  const file=e.target.files?.[0]
  if(file){attach(URL.createObjectURL(file));until(undefined);say('請核對檔案與字幕是否同一講次')}
 }}/></label>
 {src&&<video ref={player} src={src} controls playsInline style={{display:'block',width:'100%',maxHeight:360}} onTimeUpdate={e=>{
  if(stop!==undefined&&e.currentTarget.currentTime>=stop){e.currentTarget.pause();until(undefined)}
 }}/>}
 {part.refs.filter(r=>r.seconds!=null).map((r,n)=><button key={n} disabled={!src} onClick={()=>{
  const v=player.current
  if(!v||!Number.isFinite(v.duration)||r.seconds!>=v.duration){say('請核對影音長度或稍候載入');return}
  v.currentTime=r.seconds!;until(r.end);void v.play().catch(()=>say('瀏覽器無法播放這個格式'))
 }}>重播 {r.seconds} 秒{r.end!=null?' 至 '+r.end+' 秒':''}</button>)}
 <p>{status}</p><label>字幕修訂（另存私人版本，保留原稿）<textarea style={{width:'100%'}} value={part.correction||''} onChange={e=>change({correction:e.target.value,verified:false})}/></label>
 </section>
}
