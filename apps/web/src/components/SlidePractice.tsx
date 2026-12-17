import {raster,reviewedMasks} from '../engines/examPixels'
import {eligiblePoints} from '../engines/labReview'
import {useEffect,useMemo,useState,useRef} from 'react'
import type {LabSlideSpecimen as Spec,LabOspeQuestion,LabExtendedSpotterPoint} from '../types/labModels'
import {ExplanationCard} from './ExplanationCard'
import {ospeCourses} from '../engines/ospeCourses'
import {keyFor} from '../engines/labReview'
import {questionCaption} from '../engines/histologyEvidence'
import {LocalSetup,LocalResults,type Choice,type PracticeReading} from './LocalPractice'
import {inspectCard,readPrintedLabel,type Card} from './qwenPractice'
import {type PracticeMask,type AuditIssue} from '../engines/practiceMasks'
import type {SlideArrow} from '../engines/slideMarks'
import {StartPractice,GeminiAnswers} from './GeminiAnswers'
import type {Round} from './geminiRound'
import {SlideAnalysis} from './SlideAnalysis'
import {PracticeAnswers} from './PracticeAnswers'
import type {DriveInventoryReport as Inventory} from '../engines/driveMaterialLibrary'
import {letter,type Target} from '../engines/practiceTargets'
import {canPractice,groupNumbers,usableDraft,type SessionKey} from '../engines/slidePractice'
import {drafts} from '../engines/slidePractice'

type Props={unitLimit?:number;fromGallery?:boolean;points?:LabExtendedSpotterPoint[];inventory?:Inventory|null;mode:'free'|'ai';specimens:Spec[];questions:LabOspeQuestion[];answerSheet?:SessionKey;exit:()=>void}

const emptyPoints:LabExtendedSpotterPoint[]=[]
export function SlidePractice({unitLimit,fromGallery=false,points=emptyPoints,inventory,mode,specimens,questions,answerSheet,exit}:Props){
 const top=useRef<HTMLElement>(null)
 useEffect(()=>{if(fromGallery)top.current?.scrollIntoView?.({block:'start'})},[fromGallery])
 const pool=useMemo(()=>specimens.filter(canPractice),[specimens])
 const [prepared,setPrepared]=useState<{pool:Spec[];cards:Card[];error:string}>()
 const loading=prepared?.pool!==pool
 const cards=loading?[]:prepared.cards
 const error=loading?'':prepared.error
 const [deck,start]=useState<Card[]>(()=>fromGallery&&mode==='free'?pool.map(s=>({s})):[]),[i,go]=useState(0)
 const [limit,setLimit]=useState(unitLimit??30),[unit,setUnit]=useState(''),[random,shuffle]=useState(true)
 const [skipped,skip]=useState(0)
 const ai=mode==='ai'
 useEffect(()=>{
  let live=true
  async function prepare(){
   if(!ai)return pool.map(s=>({s}))
   const rows=await drafts.bulkGet(pool.map(keyFor))
   return pool.flatMap<Card>((s,i)=>{
    if(eligiblePoints(s,points).length||questions.some(q=>q.specimenId===s.id&&q.subQuestions.some(sq=>sq.verifiedByUser)))return [{s}]
    const list=usableDraft(s,rows[i])
    return list.length?list.map(hint=>({s,hint})):[{s}]
   })
  }
  void prepare().then(list=>{if(live)setPrepared({pool,cards:list,error:''})})
   .catch(()=>{if(live)setPrepared({pool,cards:[],error:'本機草稿讀取失敗，仍可使用自由練習。'})})
  return ()=>{live=false}
 },[pool,ai,questions,points])
 const [search,filterTitle]=useState('')
 const query=search.trim().toLowerCase()
 const filtered=cards.filter(c=>(!unit||c.s.unitName===unit)&&(!query||c.s.sourceMaterialTitle?.toLowerCase().includes(query)))
 const [useText,setText]=useState(false)
 const [model,choose]=useState<Choice>('qwen3-vl:2b')
 const [busy,lock]=useState(false)
 const [round,pair]=useState<Round>()
 const finish=()=>{pair(undefined);start([])}
 const begin=(session?:Round)=>{
  pair(session)
  const list=filtered.slice()
  if(random)for(let k=list.length-1;k>0;k--){
   const j=Math.floor(Math.random()*(k+1))
   ;[list[k],list[j]]=[list[j],list[k]]
  }
  go(0);skip(0);start(list)
 }
 const title=unitLimit!==undefined?'單元遮字自測':fromGallery?'圖庫遮字練習':ai?'AI 模擬 · 待核對':'全圖庫自由練習'
 return <section className="card stack-md" ref={top} style={{scrollMarginTop:90}}>
  <div className="row-between" style={{flexWrap:'wrap',gap:8}}>
   <h2 className="section-title">{title}</h2>
   <button className="btn" onClick={exit}>{fromGallery&&unitLimit===undefined?'返回切片圖庫':'返回跑台設定'}</button>
  </div>
  <small>{ai?'優先已核對答案，再用本機草稿，缺答案可自行對照。模型可能判錯，請以教材為準。':'同圖多支箭頭一起作答。沒有原始箭頭時，優先標出已核對的構造，其次標出組織觀察區。'} 按「查看對照」後仍保留遮罩，另按「顯示原圖標字」才揭露原圖。自由練習不計分。</small>
  {!!deck.length&&skipped>0&&<small role="status">已自動略過 {skipped} 張疑似大綱或空白頁。可在全圖庫遮罩檢查中對照原圖。</small>}
  {!deck.length?<div className="stack-sm">
   <div className="row" style={{flexWrap:'wrap',gap:12}}>
    <label>單元 <select disabled={busy} value={unit} onChange={e=>setUnit(e.target.value)}><option value="">全部單元</option>
     {[...new Set(pool.map(s=>s.unitName))].filter(Boolean).map(t=><option key={t}>{t}</option>)}
    </select></label>
    <label>搜尋檔名 <input type="search" aria-label="搜尋檔名" value={search} disabled={busy} onChange={e=>filterTitle(e.target.value)} placeholder="輸入部分檔名或頁碼"/></label>
    <label>每站 <select value={limit} onChange={e=>setLimit(+e.target.value)}>
     {[0,15,30,45,60,90].map(t=><option key={t} value={t}>{t?t+' 秒':'不限時'}</option>)}
    </select></label>
    <label><input type="checkbox" checked={random} onChange={e=>shuffle(e.target.checked)}/> 隨機順序</label>
   </div>
   {!ai&&<small>{answerSheet?'已讀取 '+answerSheet.name+'，僅同資料夾按題號試配。':'按「查看對照」會先查本機。已登入唯讀教材庫時可直接讀取相符的解答，或當場選擇 DOCX。'}</small>}
   <StartPractice batchBusy={busy} key={unit} pool={filtered.map(c=>c.s)} inventory={inventory} begin={begin}
    disabled={loading||!filtered.length||!!error} title={loading?'準備中…':'開始練習 · '+filtered.length+(ai?' 個候選':' 張圖')}>
    <LocalSetup useText={useText} setText={setText} cards={filtered} disabled={loading||!filtered.length||!!error} questions={questions} points={points}
     model={model} choose={choose} busy={busy} lock={lock}/>
   </StartPractice>
   {!ai&&<a className="btn" href="?maskAudit=1" target="_blank" rel="noopener noreferrer">檢查全圖庫遮罩</a>}
   {!loading&&!filtered.length&&<p>{error||(ai?'沒有符合條件的新版草稿。可先到切片圖庫分析，或改用自由練習。':'此範圍尚無可讀的切片圖片。')}</p>}
  </div>:i>=deck.length?<div className="stack-sm">
   <strong>本輪結束 · 已走完 {deck.length-skipped} {ai?'個候選':'張圖片'}</strong>
   <button className="btn" onClick={unitLimit===undefined?finish:exit}>重新設定</button>
  </div>:<>
   <div className="row-between"><strong>{ai?'候選':'圖片'} {i+1} / {deck.length}</strong>
    <button className="btn btn-sm" onClick={fromGallery?exit:finish}>結束本輪</button>
   </div>
   {round&&<div className="row-between"><small>Gemini 自動判讀已啟用 · 本機每日上限 {round.limit} 次</small>
    <button className="btn btn-sm" onClick={()=>pair(undefined)}>關閉自動判讀</button></div>}
   <PracticeImage useText={useText} model={model} round={round} points={points} inventory={inventory} key={i} card={deck[i]} limit={limit} questions={questions} sheet={answerSheet} next={()=>go(i+1)} skipPage={()=>{skip(n=>n+1);go(i+1)}}/>
  </>}
 </section>
}

function PracticeImage({useText,model,round,points,inventory,card,questions,sheet,next,skipPage,limit}:{useText:boolean;model:Choice;round?:Round;points:LabExtendedSpotterPoint[];skipPage:()=>void;inventory?:Inventory|null;card:Card;questions:LabOspeQuestion[];sheet?:SessionKey;next:()=>void;limit:number}){
 const {s,hint}=card
 const image=useRef<HTMLImageElement>(null)
 const [correction,correct]=useState<Record<number,string>>({})
 const [ready,setReady]=useState(false),[bad,failed]=useState(false)
 const inputs=useRef<(HTMLInputElement|null)[]>([])
 const [targets,setTargets]=useState<Target[]>([]),[index,select]=useState(0)
 const [zoom,enlarge]=useState(false),[reveal,show]=useState(false),[answers,write]=useState<Record<number,string>>({})
 const [numbers,change]=useState<string[]>(['']),[left,tick]=useState(limit)
 const expired=limit>0&&left<=0
 const [autoMasks,cover]=useState<PracticeMask[]>([])
 const [arrows,remember]=useState<SlideArrow[]>([])
 const [blocked,block]=useState(false)
 const [issue,flag]=useState<AuditIssue>('ok')
 const skippedPage=useRef(false)
 const [paused,pause]=useState(false)
 const [preview,see]=useState('')
 useEffect(()=>{
  const raw=new Image(),u=URL.createObjectURL(s.imageBlob!)
  let live=true,loaded=false,baked=''
  image.current=raw
  raw.src=u
  void raw.decode().then(async()=>{
   if(!live)return
   loaded=true
   const result=inspectCard(card,raw,{questions,points})
   if(result.issue==='textPage'){
    if(!skippedPage.current){skippedPage.current=true;skipPage()}
    return
   }
   const reviewed=await reviewedMasks(s)
   const masks=[...result.masks,...reviewed.masks]
   if(result.targets.some(t=>reviewed.masks.some(b=>t.u>=b.u&&t.v>=b.v&&t.u<=b.u+b.w&&t.v<=b.v+b.h)))throw Error()
   const blob=result.blocked?null:await raster(raw,masks)
   if(!live)return
   if(blob){baked=URL.createObjectURL(blob);see(baked)}
   flag(result.issue);block(result.blocked);cover(masks);remember(result.blocked?[]:result.arrows)
   const list=result.targets
   setTargets(list);change(list.length?list.map(t=>!s.isReferenceOnly&&t.number?String(t.number):''):[''])
   setReady(true)
  }).catch(()=>{if(live){flag('error');block(true);failed(!loaded);setReady(true)}})
  return ()=>{live=false;URL.revokeObjectURL(u);if(baked)URL.revokeObjectURL(baked)}
 },[s])
 useEffect(()=>{
  if(!ready||blocked||reveal||expired||!limit||paused)return
  const timer=window.setTimeout(()=>tick(t=>t-1),1000)
  return ()=>clearTimeout(timer)
 },[left,ready,blocked,reveal,expired,paused,limit])
 function focusPoint(j:number){
  select(j)
  inputs.current[j]?.focus({preventScroll:true})
 }
 const target=targets[index]
 const multiple=targets.length>1
 const fields=multiple?targets.map((_,j)=>letter(j)):['']
 const [original,toggleOriginal]=useState(false)
 const [reading,report]=useState<PracticeReading>()
 const local=!!model&&!round&&!blocked&&!bad
 const [compare,requestComparison]=useState(false)
 const useKey=local&&!hint&&!compare&&targets.length>0&&targets.every(t=>!!t.answer?.trim())
 const waiting=local&&!useKey&&!reading?.result&&!reading?.error
 const visual=local?reading?.result?.answers[index]:undefined
 const entry=correction[index]?.trim(),stem=s.courseId==='histology'&&!!entry&&questionCaption(entry)
 const corrected=stem?'':entry
 const observation=corrected?'使用自行訂正的名稱，未採用模型看圖推測。':target?.answer?'使用已核對的名稱，未採用模型看圖推測。':
  visual?.name?'本機推測（待核對） · '+[visual.zh,visual.name].filter(Boolean).join(' / ')+' · '+visual.clue:
  local&&reading?.result?'資料不足 · 本次沒有可用的圖像線索。':undefined
 const expose=reveal&&original
 const toggleLabels=<button type="button" className="btn btn-sm" aria-pressed={original} onClick={()=>toggleOriginal(v=>!v)}>{original?'重新遮字':'顯示原圖標字'}</button>
 const hidden=!ready||(blocked&&!expose)
 const tags:Record<number,string>={}
 const nums=[...new Set(numbers.flatMap((v,j)=>{
  const ns=groupNumbers(v)
  for(const n of ns)tags[n]=[tags[n],fields[j]].filter(Boolean).join('、')
  return ns
 }))]
 return <>
  <div className="row-between" style={{flexWrap:'wrap',gap:6}}>
   <strong>{multiple?fields.join('、')+' 分別指的是什麼構造或組織？':s.courseId==='histology'?'針指構造或組織為何？':'請辨認圖中標示的目標'}</strong>
   <div className="row">
    {!!limit&&!expired&&!blocked&&<button className="btn btn-sm" disabled={!ready||reveal} onClick={()=>pause(!paused)}>{left} 秒 · {paused?'繼續':'暫停'}</button>}
    {reveal&&!bad&&toggleLabels}
    <button className="btn btn-sm" onClick={()=>enlarge(!zoom)}>{zoom?'縮回':'放大兩倍'}</button>
   </div>
  </div>
  {expired&&!reveal&&<strong role="status">時間到，按「查看對照」核對本題。</strong>}
  {!ready&&!bad&&<small role="status">正在檢查圖上文字…</small>}
  {blocked&&!expose&&<p role="alert">{issue==='error'?'圖片或遮罩檢查失敗':issue==='overlap'?'遮罩可能蓋到箭尖或針點':issue==='excess'?'遮罩可能蓋住過多組織':'無法可靠遮住圖上文字'}，已隱藏本圖。可跳過或在查看對照後按「顯示原圖標字」。</p>}
  {bad?<p role="alert">圖片無法讀取，請跳過本張。</p>:<div style={{overflow:'auto',maxHeight:'58vh',display:hidden?'none':'block'}}>
   <div style={{width:zoom?'200%':'100%',position:'relative'}}>
    <img draggable={false} onContextMenu={e=>{if(!expose)e.preventDefault()}} alt="實驗課練習圖片" style={{display:'block',width:'100%'}} src={expose?image.current?.src:preview||undefined} onError={()=>failed(true)}/>
    {!expose&&autoMasks.map((a,i)=><span key={'mask-'+i} data-practice-mask="" aria-hidden="true"
      style={{display:'block',position:'absolute',zIndex:1,background:'#152130',pointerEvents:'none',left:a.u*100+'%',top:a.v*100+'%',width:(a.w||0)*100+'%',height:(a.h||0)*100+'%'}}/>)}
    {targets.map((t,j)=><Pointer key={j} target={t} index={j} multiple={multiple} active={j===index} select={()=>focusPoint(j)}/>)}
   </div>
  </div>}
  {ready&&!bad&&!blocked&&!targets.length&&<small>此圖找不到可靠針點，請判讀整張圖。</small>}
  {targets[0]?.kind==='tissue'&&<small>組織辨識 · 待核對。箭頭標示觀察區，未指定單一細胞。</small>}
  {fields.map((tag,j)=><div key={j} className="row" style={{gap:8,flexWrap:'wrap'}}>
   {multiple&&<button className="btn btn-sm" aria-pressed={index===j} onClick={()=>focusPoint(j)}>{tag}</button>}
   <input ref={el=>{inputs.current[j]=el}} value={answers[j]||''} disabled={reveal||expired||blocked||!ready} style={{flex:'1 1 15em',minWidth:0}} onFocus={()=>select(j)}
    onChange={e=>write({...answers,[j]:e.target.value})} placeholder={multiple?tag+' 指的是…':'先回想，再輸入你的答案（選填）'} aria-label={multiple?tag+' 作答':'練習作答'}/>
   {!hint&&!s.isReferenceOnly&&!blocked&&(!targets[j]||targets[j].kind==='original'||targets[j].originalId)&&<label>{multiple?tag+' 題號':'對照題號'} <input style={{width:'7em'}} value={numbers[j]||''} onFocus={()=>select(j)}
    onChange={e=>change(numbers.map((v,k)=>j===k?e.target.value:v))} placeholder="例如 55,56"/></label>}
  </div>)}
  {reveal&&<div className="card-subtle stack-xs" role="status">
   {!bad&&<div>{toggleLabels} 可直接對照教材，不必等模型。</div>}
   {expose&&!bad&&!blocked&&image.current&&<SourceLabels image={image.current} targets={targets} arrows={arrows} masks={autoMasks}/>}
   {expose&&local&&model&&s.courseId==='histology'&&image.current&&autoMasks.length>0&&
    <ReadLabel key={index} image={image.current} model={reading?.model||model} masks={autoMasks}
     tag={letter(index)} waiting={waiting} apply={text=>correct(prev=>({...prev,[index]:text}))}/>}
   {useKey&&<div>本圖已有核對答案，直接顯示，不必等待 AI。 <button type="button" className="btn btn-sm" onClick={()=>requestComparison(true)}>另用本機 AI 判讀</button></div>}
   {!useKey&&!round&&model&&ready&&!bad&&!blocked&&<LocalResults report={report} key={model} useText={useText} model={model} s={s} image={image} targets={targets} masks={autoMasks} inventory={inventory}/>}
   {round&&(blocked||bad?<small>此圖的遮罩或影像檢查未通過，未傳給 Gemini。</small>:
    <GeminiAnswers s={s} inventory={inventory} round={round} image={image} targets={targets} masks={autoMasks}/>)}
   {hint?<><strong>AI 候選（{hint.status||'待核對'}） · {hint.name}</strong><div>{hint.clue}</div></>:<>
    {fields.map((tag,j)=>{
     const t=targets[j],num=numbers[j]
     if(local&&!t?.answer&&!num&&!(t?.kind==='tissue'&&s.tissueType))return null
     return <div key={j}><strong>{multiple?tag+' · ':''}</strong>
      {t?.answer&&<span>已核對構造 · {t.answer}</span>}
      {num&&!groupNumbers(num).length&&<span>題號格式不符，請更正。</span>}
      {!t?.answer&&!num&&(!round||!!s.tissueType)&&<span>{t?.kind==='tissue'&&['answer_verified','mask_confirmed_exam_ready'].includes(s.verificationStatus)&&s.tissueType?'原圖組織 · '+s.tissueType:'請以教材核對本圖。'}</span>}
     </div>
    })}
    {!!nums.length&&<PracticeAnswers pointers={Object.fromEntries(nums.map(n=>[n,targets.filter((_,j)=>groupNumbers(numbers[j]||'').includes(n))]))} tags={tags} s={s} nums={nums} questions={questions} sheet={sheet} inventory={inventory} manual={reveal}/>}
    {(s.teacherNotes||s.highYieldExamSpots)&&<div>{s.teacherNotes||s.highYieldExamSpots}</div>}
   </>}
   {!round&&!model&&target&&!hint&&ready&&!bad&&!blocked&&<div>
    {multiple&&<strong>目前判讀 {letter(index)}，點選其他字母可切換。</strong>}
    <SlideAnalysis key={index} point={target} image={image} s={s} inventory={inventory}/>
   </div>}
   {!blocked&&!bad&&<div className="stack-xs">
    <label>自行訂正{multiple?' · '+letter(index):''} <input placeholder="本輪訂正，不計分" value={correction[index]||''} onChange={e=>correct({...correction,[index]:e.target.value})}/></label>
    {stem?<small role="alert">此欄需要已核對的構造名稱，不能用題號或提問生成解析。</small>:waiting&&!target?.answer&&!corrected?<small>完成看圖後即可展開中文解析。若原圖已有標字，可取消判讀，直接填入「自行訂正」後解析。</small>:
    local&&!visual?.name&&!corrected&&!target?.answer&&!hint?<small>沒有可靠的判讀結果。請按「顯示原圖標字」，把要解釋的名稱填入「自行訂正」，即可產生中文解析。</small>:
    <ExplanationCard initialModel={reading?.model||model||undefined} lesson={{
     practiceObservation:observation,
     id:[keyFor(s),target,hint,correction[index]],prompt:ospeCourses[s.courseId].task,
     answer:corrected?'自行訂正 · '+corrected:target?.answer?'已核對 · '+target.answer:hint?'待核對 · '+hint.name:'無標準答案 · 待核對',
     selection:answers[index]||'',source:s.sourceMaterialTitle,principle:corrected?'只解釋訂正的名稱、辨識要點與易混構造，不判定針點是否正確。':hint?.clue||'自由練習不計分。',
     contrast:[],material:s.sourceMaterialId,spec:s,pin:target,accepted:target?.answer?.split(' / '),guide:ospeCourses[s.courseId].guide
    }}/>}
   </div>}
   <small>來源 · {s.sourceMaterialTitle} {s.sourcePageOrSlideNum}</small>
  </div>}
  <div className="row" style={{flexWrap:'wrap',gap:10}}>
   {!reveal&&!bad&&<button className="btn btn-primary" disabled={!ready} onClick={()=>show(true)}>查看對照</button>}
   <button className="btn" onClick={next}>下一張／完成</button>
  </div>
 </>
}

function ReadLabel({image,masks,tag,waiting,apply,model}:{image:HTMLImageElement;masks:PracticeMask[];tag:string;waiting:boolean;apply:(s:string)=>void;model:Exclude<Choice,''>}){
 const [status,set]=useState(''),[draft,offer]=useState(''),[busy,lock]=useState(false)
 const job=useRef<AbortController|null>(null)
 useEffect(()=>()=>{job.current?.abort();job.current=null},[model])
 const w=image.naturalWidth,h=image.naturalHeight
 async function read(canvas:HTMLCanvasElement){
  if(job.current||waiting)return
  const c=new AbortController()
  job.current=c;lock(true);offer('');set('正在本機讀取所選標字，最多 2 分鐘…')
  try{
   const text=await readPrintedLabel(model,canvas,c.signal)
   if(job.current===c){offer(text);set('請和原圖核對後再套用。')}
  }catch(e){if(job.current===c)set(c.signal.aborted?'已取消':e instanceof Error&&e.message.includes('題幹')?e.message:'讀取失敗，請確認模型連線或直接輸入原圖標字。')}
  finally{if(job.current===c){job.current=null;lock(false)}}
 }
 return <details style={{padding:'6px 0'}}><summary>用原圖標字解析 {tag}（僅限本機）</summary>
  <p>{waiting?'請先取消上方判讀或等它完成。':''}沿箭頭找到正確標字，再點下方對應的小圖。只送選取區域到本機模型。也可以直接在「自行訂正」輸入名稱。</p>
  <div style={{display:'flex',flexWrap:'wrap',gap:6,maxHeight:210,overflow:'auto'}}>
   {masks.map((m,i)=>m.w*m.h<=.12&&m.h<.22&&m.w<.78&&<button type="button" key={i} disabled={busy||waiting} className="btn btn-sm"
    aria-label={'讀取標字區域 '+(i+1)} onClick={e=>void read(e.currentTarget.querySelector('canvas')!)}>
    <canvas width={Math.ceil(w*m.w)} height={Math.ceil(h*m.h)} style={{maxWidth:204,maxHeight:48,objectFit:'contain'}}
     ref={el=>{if(el)el.getContext('2d')?.drawImage(image,m.u*w,m.v*h,m.w*w,m.h*h,0,0,el.width,el.height)}}/>
   </button>)}
  </div>
  <span role="status">{status}</span>
  {busy&&<button className="btn btn-sm" onClick={()=>job.current?.abort()}>取消讀取</button>}
  {draft&&<button className="btn btn-sm" onClick={()=>{apply(draft);offer('');set('已填入自行訂正，請按下方「AI 解題解析」。')}}>將「{draft}」填入 {tag} 的訂正</button>}
 </details>
}

// Only after explicit reveal, show the source pixels near each arrow's tail.
// A spatial match is a reading aid, never an answer key or a scoring input.
function SourceLabels({image,targets,arrows,masks}:{image:HTMLImageElement;targets:Target[];arrows:SlideArrow[];masks:PracticeMask[]}){
 const w=image.naturalWidth,h=image.naturalHeight
 const labels=targets.flatMap((t,i)=>{
  const a=arrows.find(p=>t.kind==='original'&&p.u===t.u&&p.v===t.v)
  if(!a)return []
  const x=a.x*2+a.w-t.u,y=a.y*2+a.h-t.v
  const near=masks.filter(m=>m.w<.52&&m.h<.18&&Math.hypot(
   Math.max(m.u-x,x-m.u-m.w,0)*w,Math.max(m.v-y,y-m.v-m.h,0)*h
  )<Math.min(m.h*h*.55,Math.max(w,h)*.025))
  if(near.length!==1)return []
  return [{i,m:near[0]}]
 })
 if(!labels.length)return null
 return <div><small>原圖箭尾附近的標字 · 請沿原圖箭頭核對，配對可能有誤。</small>
  <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>{labels.map(({i,m})=>
   <div key={i} style={{display:'flex',alignItems:'center',gap:6}}>
    <b>{letter(i)}</b>
    <canvas aria-label={letter(i)+' 的原圖標字'} width={Math.ceil(w*m.w)} height={Math.ceil(h*m.h)}
     style={{maxWidth:220,maxHeight:52,objectFit:'contain'}} ref={el=>{
      if(el)el.getContext('2d')?.drawImage(image,m.u*w,m.v*h,m.w*w,m.h*h,0,0,el.width,el.height)
     }}/>
   </div>)}</div></div>
}

function Pointer({target,index,multiple,active,select}:{target:Target;index:number;multiple:boolean;active:boolean;select:()=>void}){
 const {u,v}=target
 const side=u<.5?1:-1,up=v>.5?-1:1
 const color=['#ed1018','#0039ee','#008555','#a328c8'][index%4]
 const dy=(index%2===0||v<.2||v>.8)?up:-up
 const tx=side===1?'0':'-100%',ty=dy===1?'0':'-100%'
 return <button type="button" aria-label={multiple?'針點 '+letter(index):'本題針點'} aria-pressed={active}
   onClick={select} style={{position:'absolute',left:u*100+'%',top:v*100+'%',transform:'translate('+tx+','+ty+')',padding:0,
    width:'clamp(40px, 6vw, 78px)',filter:'drop-shadow(0 1px 2px #0008)',aspectRatio:'1',background:'transparent',border:0,cursor:'pointer',zIndex:active?2:1}}>
  <svg viewBox="0 0 60 60" style={{display:'block',overflow:'visible',width:'100%'}} aria-hidden="true">
   <g transform={'translate('+(side===1?0:60)+' '+(dy===1?0:60)+') scale('+side+' '+dy+')'}>
    <path d="M0 0 L6 21 L11 15 L42 46 L46 42 L15 11 L21 6 Z" fill={color} stroke="white" strokeWidth="1.25" strokeLinejoin="round"/>
   </g>
   {multiple&&<g transform={'translate('+(side===1?45:15)+' '+(dy===1?45:15)+')'}>
    <circle r="15" fill={color} stroke={active?'#ffe979':'white'} strokeWidth={active?3:2}/>
    <text textAnchor="middle" y="6.5" fill="white" fontSize={index>=26?14:19} fontWeight="bold">{letter(index)}</text>
   </g>}
  </svg>
 </button>
}
