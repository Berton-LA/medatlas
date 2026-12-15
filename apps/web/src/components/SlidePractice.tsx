import {useEffect,useMemo,useState,useRef} from 'react'
import type {LabSlideSpecimen as Spec,LabOspeQuestion} from '../types/labModels'
import {keyFor,type Candidate} from '../engines/labReview'
import {findArrows,slideFrame,type SlideArrow} from '../engines/slideMarks'
import {analyzePractice,isHeld,type PracticeMask,type AuditIssue} from '../engines/practiceMasks'
import {SlideAnalysis} from './SlideAnalysis'
import {PracticeAnswers} from './PracticeAnswers'
import type {DriveInventoryReport as Inventory} from '../engines/driveMaterialLibrary'
import {arrowNumbers,canPractice,groupNumbers,usableDraft,type SessionKey} from '../engines/slidePractice'
import {drafts} from '../engines/slidePractice'

type Props={inventory?:Inventory|null;mode:'free'|'ai';specimens:Spec[];questions:LabOspeQuestion[];answerSheet?:SessionKey;exit:()=>void}
type Card={s:Spec;hint?:Candidate}
export function SlidePractice({inventory,mode,specimens,questions,answerSheet,exit}:Props){
 const pool=useMemo(()=>specimens.filter(canPractice),[specimens])
 const [prepared,setPrepared]=useState<{pool:Spec[];cards:Card[];error:string}>()
 const loading=prepared?.pool!==pool
 const cards=loading?[]:prepared.cards
 const error=loading?'':prepared.error
 const [deck,start]=useState<Card[]>([]),[i,go]=useState(0)
 const [limit,setLimit]=useState(30),[unit,setUnit]=useState(''),[random,shuffle]=useState(true)
 const [skipped,skip]=useState(0)
 const ai=mode==='ai'
 useEffect(()=>{
  let live=true
  async function prepare(){
   if(!ai)return pool.map(s=>({s}))
   const rows=await drafts.bulkGet(pool.map(keyFor))
   return pool.flatMap((s,i)=>usableDraft(s,rows[i]).map(hint=>({s,hint})))
  }
  void prepare().then(list=>{if(live)setPrepared({pool,cards:list,error:''})})
   .catch(()=>{if(live)setPrepared({pool,cards:[],error:'本機草稿讀取失敗，仍可使用自由練習。'})})
  return ()=>{live=false}
 },[pool,ai])
 const filtered=unit?cards.filter(c=>c.s.unitName===unit):cards
 const begin=()=>{
  const list=filtered.slice()
  if(random)for(let k=list.length-1;k>0;k--){
   const j=Math.floor(Math.random()*(k+1))
   ;[list[k],list[j]]=[list[j],list[k]]
  }
  go(0);skip(0);start(list)
 }
 const title=ai?'AI 模擬 · 待核對':'全圖庫自由練習'
 return <section className="card stack-md">
  <div className="row-between" style={{flexWrap:'wrap',gap:8}}>
   <h2 className="section-title">{title}</h2>
   <button className="btn" onClick={exit}>返回跑台設定</button>
  </div>
  <small>{ai?'只練習已篩選的本機草稿。模型可能判錯，請以教材為準。':'可逐一練習箭頭，沒有箭頭時辨識整張圖。'} 作答時自動遮字，可能有漏遮或誤遮。按「查看對照」後才顯示解答，多箭頭圖片到最後一題才顯示原圖文字。不計分，不寫入錯題或複習排程。</small>
  {!!deck.length&&skipped>0&&<small role="status">已自動略過 {skipped} 張疑似大綱或空白頁。可在全圖庫遮罩檢查中對照原圖。</small>}
  {!deck.length?<div className="stack-sm">
   <div className="row" style={{flexWrap:'wrap',gap:12}}>
    <label>單元 <select value={unit} onChange={e=>setUnit(e.target.value)}><option value="">全部單元</option>
     {[...new Set(pool.map(s=>s.unitName))].filter(Boolean).map(t=><option key={t}>{t}</option>)}
    </select></label>
    <label>每站 <select value={limit} onChange={e=>setLimit(+e.target.value)}>
     {[0,15,30,45,60,90].map(t=><option key={t} value={t}>{t?t+' 秒':'不限時'}</option>)}
    </select></label>
    <label><input type="checkbox" checked={random} onChange={e=>shuffle(e.target.checked)}/> 隨機順序</label>
   </div>
   {!ai&&<small>{answerSheet?'已讀取 '+answerSheet.name+'，僅同資料夾按題號試配。':'按「查看對照」會先查本機。已登入唯讀教材庫時可直接讀取相符的解答，或當場選擇 DOCX。'}</small>}
   <button className="btn btn-primary" disabled={loading||!filtered.length||!!error} onClick={begin}>{loading?'準備中…':'開始練習 · '+filtered.length+(ai?' 個候選':' 張圖')}</button>
   {!ai&&<a className="btn" href="?maskAudit=1" target="_blank" rel="noopener noreferrer">檢查全圖庫遮罩</a>}
   {!loading&&!filtered.length&&<p>{error||(ai?'沒有符合條件的新版草稿。可先到切片圖庫分析，或改用自由練習。':'此範圍尚無可讀的切片圖片。')}</p>}
  </div>:i>=deck.length?<div className="stack-sm">
   <strong>本輪結束 · 已走完 {deck.length-skipped} {ai?'個候選':'張圖片'}</strong>
   <button className="btn" onClick={()=>start([])}>重新設定</button>
  </div>:<>
   <div className="row-between"><strong>{ai?'候選':'圖片'} {i+1} / {deck.length}</strong>
    <button className="btn btn-sm" onClick={()=>start([])}>結束本輪</button>
   </div>
   <PracticeImage inventory={inventory} key={i} card={deck[i]} limit={limit} questions={questions} sheet={answerSheet} next={()=>go(i+1)} skipPage={()=>{skip(n=>n+1);go(i+1)}}/>
  </>}
 </section>
}

function PracticeImage({inventory,card,questions,sheet,next,skipPage,limit}:{skipPage:()=>void;inventory?:Inventory|null;card:Card;questions:LabOspeQuestion[];sheet?:SessionKey;next:()=>void;limit:number}){
 const {s,hint}=card
 const image=useRef<HTMLImageElement>(null)
 const [ready,setReady]=useState(false),[bad,failed]=useState(false)
 const [arrows,setArrows]=useState<SlideArrow[]>([]),[index,select]=useState(0)
 const [zoom,enlarge]=useState(false),[reveal,show]=useState(false),[answer,write]=useState('')
 const [numbers,change]=useState(''),[left,tick]=useState(limit)
 const expired=limit>0&&left<=0
 const [autoMasks,cover]=useState<PracticeMask[]>([])
 const [blocked,block]=useState(false)
 const [issue,flag]=useState<AuditIssue>('ok')
 const skippedPage=useRef(false)
 const [paused,pause]=useState(false)
 useEffect(()=>{
  const u=URL.createObjectURL(s.imageBlob!)
  if(image.current)image.current.src=u
  return ()=>URL.revokeObjectURL(u)
 },[s])
 useEffect(()=>{
  if(!ready||blocked||reveal||expired||!limit||paused)return
  const timer=window.setTimeout(()=>tick(t=>t-1),1000)
  return ()=>clearTimeout(timer)
 },[left,ready,blocked,reveal,expired,paused,limit])
 const arrow=arrows[index]
 const pin=hint?.pin|| (arrow?[arrow.u,arrow.v]:undefined)
 const hasNext=index+1<arrows.length
 const expose=reveal&&!hasNext
 const hidden=!ready||(blocked&&!expose)
 const advance=()=>{
  if(!hasNext){next();return}
  select(index+1);change(arrowNumbers(arrows[index+1]));tick(limit);pause(false);show(false);write('')
 }
 return <>
  <div className="row-between" style={{flexWrap:'wrap',gap:6}}>
   <strong>{hint?'請辨識圈選的構造':arrow?'請辨識箭頭所指的構造 · '+(index+1)+' / '+arrows.length:'請辨識切片並說出兩個形態特徵'}</strong>
   <div className="row">
    {!!limit&&!expired&&!blocked&&<button className="btn btn-sm" disabled={!ready||reveal} onClick={()=>pause(!paused)}>{left} 秒 · {paused?'繼續':'暫停'}</button>}
    <button className="btn btn-sm" onClick={()=>enlarge(!zoom)}>{zoom?'縮回':'放大兩倍'}</button>
   </div>
  </div>
  {expired&&!reveal&&<strong role="status">時間到，按「查看對照」核對本題。</strong>}
  {!ready&&!bad&&<small role="status">正在檢查圖上文字…</small>}
  {blocked&&!expose&&<p role="alert">{issue==='overlap'?'遮罩可能蓋到箭尖或針點':issue==='excess'?'遮罩可能蓋住過多組織':'無法可靠遮住圖上文字'}，已隱藏本圖。可跳過或按「查看對照」看原圖。</p>}
  {bad?<p role="alert">圖片無法讀取，請跳過本張。</p>:<div style={{overflow:'auto',maxHeight:'58vh',display:hidden?'none':'block'}}>
   <div style={{width:zoom?'200%':'100%',position:'relative'}}>
    <img ref={image} alt="組織學練習切片" style={{display:'block',width:'100%'}} onError={()=>failed(true)} onLoad={e=>{
     try{
      const frame=slideFrame(e.currentTarget)
      const detected=findArrows(frame,!hint&&!s.isReferenceOnly)
      const result=analyzePractice(s,frame,detected,hint?.pin)
      if(result.issue==='textPage'){
       if(!skippedPage.current){skippedPage.current=true;skipPage()}
       return
      }
      const unsafe=isHeld(result.issue)
      flag(result.issue);block(unsafe);cover(result.masks)
      const list=unsafe||hint||s.isReferenceOnly?[]:result.arrows
      setArrows(list);change(arrowNumbers(list[0]))
     }catch{block(true)}
     setReady(true)
    }}/>
    {!expose&&autoMasks.map((a,i)=><span key={'mask-'+i} data-practice-mask="" aria-hidden="true"
      style={{position:'absolute',background:'#152130',pointerEvents:'none',left:a.u*100+'%',top:a.v*100+'%',width:(a.w||0)*100+'%',height:(a.h||0)*100+'%'}}/>)}
    {!hint&&!reveal&&arrows.map((a,j)=>j===index?null:<span key={j} style={{position:'absolute',background:'#425164',borderRadius:4,left:a.x*100+'%',top:a.y*100+'%',width:a.w*100+'%',height:a.h*100+'%'}}/>)}
    {pin&&<span aria-label="本題針點" style={{position:'absolute',left:pin[0]*100+'%',top:pin[1]*100+'%',transform:'translate(-50%,-50%)',border:'3px solid #007d88',boxShadow:'0 0 0 2px white',width:25,height:25,borderRadius:'50%'}}/>}
   </div>
  </div>}
  {!hint&&!s.isReferenceOnly&&!blocked&&<label>對照題號（可更正，共用箭頭以逗號分隔） <input style={{width:'8em'}} value={numbers} placeholder="例如 55,56" onChange={e=>change(e.target.value)}/></label>}
  <input value={answer} disabled={reveal||expired||blocked||!ready} onChange={e=>write(e.target.value)} placeholder="先回想，再輸入你的答案（選填）" aria-label="練習作答"/>
  {reveal&&<div className="card-subtle stack-xs" role="status">
   {hasNext&&<small>其餘題目仍在練習中，原圖文字維持遮蔽。</small>}
   {hint?<><strong>AI 候選（待核對） · {hint.name}</strong><div>{hint.clue}</div></>:
    groupNumbers(numbers).length?<PracticeAnswers key={index} s={s} nums={groupNumbers(numbers)} questions={questions} sheet={sheet} inventory={inventory} manual={reveal}/>:<div>{numbers?'題號格式不符，請更正。':'請以教材核對本圖。'} {s.teacherNotes||s.highYieldExamSpots}</div>}
   {arrow&&!hint&&ready&&!bad&&<SlideAnalysis key={index} point={arrow} image={image} s={s} inventory={inventory}/>}
   <small>來源 · {s.sourceMaterialTitle} {s.sourcePageOrSlideNum}</small>
  </div>}
  <div className="row" style={{flexWrap:'wrap',gap:10}}>
   {!reveal&&!bad&&<button className="btn btn-primary" disabled={!ready} onClick={()=>show(true)}>查看對照</button>}
   <button className="btn" onClick={advance}>{hasNext?'下一個箭頭':'下一張／完成'}</button>
   {hasNext&&<button className="btn btn-sm" onClick={next}>跳過本圖</button>}
  </div>
 </>
}
