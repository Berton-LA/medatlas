import {TraceBack} from './PracticalCoach'
import {skillId,type Saved} from '../engines/smartDeck'
import {useEffect,useRef,useState} from 'react'
import {gradeChoice,answers,formats,grade,imgKey,key,level,levels,markKind,names,type XY,type Target,type Station,type Item,type Attempt,type Spec,type Verdict} from '../engines/atlasTargets'
import {patch} from '../engines/atlasScan'
import {Lens,selection} from './AtlasLens'
import {StationNotes} from './CoachStation'
import {ExplanationCard} from './ExplanationCard'
import {db} from '../db/medatlasDb'
import {usable} from '../engines/atlasTargets'
import {maskVersion} from '../engines/labReview'
export const reasons=['知識不足','概念混淆','空間定位錯誤','影像特徵辨認錯誤','英文名稱錯誤','粗心','時間不足','完全不認識','相似構造混淆','組織層次錯誤','器官判斷錯誤','定位錯誤','英文拼字問題','作答時間不足','題目或答案存在爭議']
type Response={confidence?:1|2|3;text:string;loc:XY[];note?:string;form?:string}
type Result={a:Item;kind:Station['kind'];answer:Response;reason:Verdict;prompt:string;attempt:Attempt}
const blank=():Response=>({text:'',loc:[]})
const reverse=(k:string)=>k==='reverse'||k==='seek'
function ask(a:Item,kind:Station['kind']){
 const l=levels[level(a.p)]||level(a.p)
 if(reverse(kind))return '請在圖中找出 '+names(a.p)[0]
 if(kind==='function')return a.s.courseId==='neuro_anatomy'&&/病灶|損傷|受損|缺損|損害|麻痺|lesion|injury|deficit|paralys/i.test(a.p.functionAndExtension||'')?'標示部位受損時，依教材預測功能缺損與側別。':'此構造的相關功能為何？'
 if(kind==='stain')return '請判斷染色方法並說明所見形態。'
 if(kind==='context')return '從這個局部視野推測所屬的'+l
 if(kind==='contrast')return '請分別辨認並寫出兩者的鑑別依據。'
 if(kind==='compare'&&a.p.atlas?.state)return '辨認考點，並在形態依據說明此視野屬正常或病理及其理由。'
 if(kind==='compare')return '辨認兩個視野的共同考點，分別記錄辨識線索。'
 return (markKind(a.p)==='whole'||kind==='organ'&&level(a.p)==='organ'?'辨認整張影像的':'辨認標示的')+(l==='課程自訂'?'考點':l)
}
function Debrief({r,official,go}:{r:Result;official:boolean;go?:(id:string,page:number)=>void}){
 const {a:{s,p,rank},answer,kind,reason,prompt}=r
 const [depth,read]=useState(1),[override,change]=useState(''),[error,set]=useState('')
 const [reveal,raw]=useState(false)
 const tip=p.points[0],terms=answers(r.a,kind).join(' / ')
 const response=answer.text||answer.loc.map(t=>[t.u,t.v].map(n=>n.toFixed(3)).join(',')).join(' → ')||'空白'
 const clue=p.identificationClues||'沒有另行記錄'
 const label=rank===1?'教材核對':rank===2?'人工核對':'AI 候選 · 不計分'
 const reference=[p.atlas?.typical,p.functionAndExtension,p.differentialPoints].filter((x):x is string=>!!x)
 const flags=async(v:string)=>{
  if(official)await db.labPracticeAttempts.update(r.attempt.id,{errorReason:v})
  set(v)
 }
 return <article className="card stack-sm">
  <div className="atl-row"><b>{reason.label}　{terms}</b><small>L{rank} · {label}</small></div>
  <div>我的答案　{response} {answer.note}　{(r.attempt.durationMs/1000).toFixed(1)} 秒</div>
  <div className="atl-row">{['快速','標準','深入'].map((v,i)=><button key={v} aria-pressed={depth===i} onClick={()=>read(i)}>{v}解析</button>)}
   <button onClick={()=>raw(!reveal)}>{reveal?'恢復遮罩':'揭露原始標示'}</button></div>
  <div className="atl-grid">
   <Lens s={s} targets={[p]} areas raw={reveal} cursor={answer.loc} shape={answer.form}/>
   <div className="stack-sm"><b>{names(p).join(' / ')}</b>
    <p>{rank>=3?'候選線索，尚待確認':'已記錄的影像線索'}　{clue}</p>
    {depth>=1&&tip&&<Lens s={s} compact raw={reveal} clip={patch(s.width||1000,s.height||1000,tip)}/>}
    {depth>=1&&<><div>教材或核對筆記　{p.atlas?.typical||'未提供'}</div><div>易混與鑑別　{[p.atlas?.confused?.join('、'),p.differentialPoints].filter(Boolean).join(' · ')||'未提供'}</div>
     <div>功能　{p.functionAndExtension||'未提供'}</div></>}
    {depth===2&&<><div>結構關係　{[p.atlas?.parents?.join('、'),names(p)[0],p.atlas?.children?.join('、')].filter(Boolean).join(' → ')}</div>
     <div>觀察條件　{[p.atlas?.condition,p.atlas?.sites,p.atlas?.stain,p.atlas?.tip].filter(Boolean).join(' · ')||'未記錄'}</div>
     {p.atlas?.note&&<small>{p.atlas.note}</small>}</>}
    {go&&s.sourceMaterialId&&s.sourcePageOrSlideNum&&<button onClick={()=>go(s.sourceMaterialId!,s.sourcePageOrSlideNum!)}>回到教材原頁</button>}
    {p.atlas?.state&&<div>{p.atlas.state}　{p.atlas.lesion}</div>}
    <small>來源　{p.sourceRef||'未連結'} {p.sourcePageNum?'· 標註頁 '+p.sourcePageNum:''}</small>
   </div>
  </div>
  <TraceBack s={s} p={p}/>
  {rank<3&&<StationNotes item={r.a} prompt={prompt} answer={terms}/>}
  <ExplanationCard lesson={{id:[s.id,s.sha256,s.updatedAt,p,kind],answer:rank>=3?'模型推測，尚待確認 '+terms:terms,selection:response,prompt,source:label+' · '+p.sourceRef,
   principle:rank>=3?'暫定推測，不是標準答案。':clue,contrast:reference,pin:tip,spec:s,accepted:names(p),material:s.sourceMaterialId,terms:names(p)[0],
   practiceObservation:rank>=3?'模型候選（待核對） '+clue:undefined}} jump={go}/>
  <div className="atl-row">
   <select aria-label="錯因" value={error} onChange={e=>void flags(e.target.value)}><option value="">標記錯因</option>{reasons.map(t=><option key={t}>{t}</option>)}</select>
   <select aria-label="當輪自評" value={override} onChange={e=>change(e.target.value)}><option value="">申覆或自評（僅當輪）</option><option>自評正確</option><option>自評部分正確</option><option>自評錯誤</option></select>
   {override&&<b>{override} · 不更動原始成績</b>}
  </div>
 </article>
}
export function AtlasRun({deck,mode,seconds,record,attempts,all,onExit,go,journal,sync}:{journal?:Saved;sync?:(r:Saved)=>Promise<void>;deck:Station[];mode:string;seconds:number;attempts:Attempt[];all:Target[];
 record:(a:Attempt,s:Spec)=>Promise<void>;onExit:()=>void;go?:(id:string,page:number)=>void}){
 const [i,step]=useState(journal?.step||0),[time,tick]=useState(seconds),[values,write]=useState<Response[]>(journal?.rows[journal.step]||[])
 const history=useRef<Response[][]>(journal?.rows.slice()||[])
 const [rest,freeze]=useState(false)
 const [result,save]=useState<Result[]>(()=>deck.slice(0,journal?.step||0).flatMap((st,i)=>st.items.map((a,j)=>{
  const answer=journal?.rows[i]?.[j]||blank()
  return {a,answer,kind:st.kind,prompt:ask(a,st.kind),reason:grade(a,st.kind,answer.text,answer.loc,all),
   attempt:{id:'self-'+i+'-'+j,durationMs:0} as Attempt}
 })))
 const [shape,setShape]=useState('point'),[done,finish]=useState(false),[pause,hold]=useState(false),[message,tell]=useState('')
 const started=useRef(Date.now()-(journal?.elapsed||0)),guard=useRef(false)
 const official=['正式模擬','限時跑台','考前衝刺','錯題複習','主動回憶'].includes(mode)&&deck.every(x=>x.items.every(a=>a.rank<=2))
 const st=deck[i],k=st.kind,group=['many','contrast'].includes(k),rev=reverse(k),choices=st.choices
 const pickPin=(index:number)=>{
  const t=choices?.[index]?.p.points[0]
  if(t)put(0,{loc:[{u:t.u,v:t.v}],form:'pin',text:'針點 '+String.fromCharCode(65+index)})
 }
 const teaching=mode==='教學'||mode==='自由探索'
 const put=(j:number,a:Partial<Response>)=>write(v=>st.items.map((_,n)=>({...blank(),...v[n],...(j===n?a:{})})))
 useEffect(()=>{
  if(!journal||!sync||done||pause||official)return
  history.current[i]=values
  const row={...journal,rows:history.current.slice(),step:i,elapsed:Math.max(0,Date.now()-started.current),rev:Date.now()}
  const send=()=>void sync(row).catch(()=>tell('暫存失敗，請保持本頁開啟'))
  const timer=setTimeout(send,450)
  const hide=()=>{if(document.hidden)send()}
  document.addEventListener('visibilitychange',hide)
  return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',hide)}
 },[values,i,rest,done,pause])
 async function submit(timeout=false){
  if(done||pause||rest||guard.current)return
  guard.current=true
  const rows=st.items.map((a,j)=>{
   const answer=values[j]||blank(),p=a.p,s=a.s,prompt=(choices?'請選擇已標示的針點。':'')+ask(a,k)
   const reason=choices?gradeChoice(st,answer.loc,timeout):grade(a,k,answer.text,answer.loc,all,timeout)
   const attempt:Attempt={id:journal?'ospe-'+journal.id+'-'+i+'-'+j:crypto.randomUUID(),specimenId:s.id,originImageGroupId:imgKey(s),structureKey:s.courseId+'::'+key(p),courseId:s.courseId,unitName:p.topic||s.unitName,
    mode:mode==='正式模擬'?'ospe_exam':'ospe_practice',origin:p.origin,extendedSpotterPointId:a.original?undefined:p.id,questionId:choices?'pin-choice:'+p.id:skillId(a),
    assessmentKind:rev?'reverse_locate':'naming',isUnseenImage:!attempts.some(t=>t.originImageGroupId===imgKey(s))&&!result.some(r=>imgKey(r.a.s)===imgKey(s))&&!st.items.slice(0,j).some(t=>imgKey(t.s)===imgKey(s)),
    userAnswer:answer.text||answer.loc.map(z=>[z.u,z.v].join(',')).join(' / '),expectedAnswer:answers(a,k)[0],
    confusedWithLabel:reason.outcome==='incorrect'&&!choices?answer.text:undefined,outcome:reason.outcome,needsManualReview:reason.review,confidence:answer.confidence??null,usedHintsCount:0,
    durationMs:Math.round((Date.now()-started.current)/st.items.length),createdAt:new Date().toISOString(),
    reviewSnapshot:{sha:s.sha256,pins:p.points,click:answer.loc[0],explanation:p.identificationClues,regions:p.acceptedRegions,prompt}}
   return {answer,reason,prompt,a,kind:k,attempt}
  })
  const allRows=[...result,...rows]
  save(allRows)
  if(i<deck.length-1){
   if(teaching){hold(true);return}
   advance();return
  }
  finish(true)
  if(journal&&sync&&!official)await sync({...journal,rows:[],done:true,rev:Date.now()}).catch(()=>tell('練習已交卷，但進度尚未同步'))
  if(official){
   tell('儲存中…')
   let skipped=0
   for(const r of allRows){
    try{
     const s=await db.labSpecimens.get(r.a.s.id)
     if(!s||s.updatedAt!==r.a.s.updatedAt||s.sha256!==r.a.s.sha256||maskVersion(s)!==maskVersion(r.a.s)){skipped++;continue}
     const options=deck.find(x=>x.choices&&x.items[0].p.id===r.a.p.id)?.choices
     if(options){
      const latest=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
      if(options.some(x=>!latest.some(p=>p.id===x.p.id&&p.updatedAt===x.p.updatedAt&&usable(s,p)&&JSON.stringify(x.p.points)===JSON.stringify(p.points)))){skipped++;continue}
     }
     if(!r.a.original){
      const p=await db.labExtendedSpotterPoints.get(r.a.p.id)
      if(!p||p.updatedAt!==r.a.p.updatedAt||!usable(s,p)){skipped++;continue}
     }else if((await db.labOspeQuestions.get(r.a.p.linkedQuestionId!))?.updatedAt!==r.a.p.updatedAt){skipped++;continue}
     await record(r.attempt,s)
    }catch{skipped++}
   }
   tell(skipped?skipped+' 筆圖版、考點變更或儲存失敗，請重新核對':'已保存作答與複習排程')
  }
 }
 function advance(){started.current=Date.now();guard.current=false;hold(false);write([]);step(n=>n+1);tick(seconds)}
 useEffect(()=>{
  if(done||pause||rest||!seconds)return
  const timer=setInterval(()=>{const left=Math.max(0,seconds-Math.floor((Date.now()-started.current)/1000));tick(left);if(!left)void submit(true)},300)
  return()=>clearInterval(timer)
 },[i,done,pause,rest,values])
 const stopped=useRef(0)
 if(rest)return <section className="card"><b>練習暫停</b> {message}
 <button onClick={()=>{started.current+=Date.now()-stopped.current;freeze(false)}}>繼續作答</button>
 {sync&&journal&&<button onClick={()=>void sync({...journal,rows:history.current.slice(),step:i,elapsed:stopped.current-started.current,rev:Date.now()}).then(onExit).catch(()=>tell('儲存失敗，請重試'))}>儲存進度並離開</button>}</section>
 if(done||pause)return <section className="stack-md">
  <div className="card atl-row"><b>{done?'整卷完成':'即時訂正'} · {official?'正確 '+result.filter(r=>r.reason.outcome==='correct').length+' / '+result.length:'練習不計分'}</b>
   <span>{message}</span><button disabled={message==='儲存中…'} onClick={done?onExit:advance}>{done?'返回出題設定':'下一站'}</button></div>
  {(done?result:result.slice(-st.items.length)).map(r=><Debrief key={r.attempt.id} r={r} official={official} go={go}/>)}
 </section>
 return <div className="card stack-sm" key={i}>
  <div className="atl-row"><b>第 {i+1} / {deck.length} 站</b><span>{choices?'反向定位 · 選針點':formats[k]} · {official?'交卷後記錄':'練習不計分'}</span>
   {!official&&<button onClick={()=>{stopped.current=Date.now();freeze(true)}}>暫停</button>}{message}
   <strong>{seconds?time+' 秒':'不限時'}</strong><button onClick={()=>{if(confirm('確定放棄本輪作答？')){if(sync&&journal&&!official)void sync({...journal,done:true,rows:[],rev:Date.now()});onExit()}}}>離開</button></div>
  {choices&&<small>請點箭尖或選字母。只評量已標示的針點，未標示區域不列入判分。</small>}
  {rev&&!choices&&<div className="atl-row">{['點選','框選','圈選'].map((v,j)=><button key={v} aria-pressed={shape===['point','box','circle'][j]} onClick={()=>{setShape(['point','box','circle'][j]);write([])}}>{v}</button>)}</div>}
  <div className={k==='compare'?'atl-grid':'stack-sm'}>
   {st.items.map(({s,p},j)=>{
    const hidden=rev||k==='context'||k==='organ'&&level(p)==='organ'
    return <section key={j} className="stack-sm">
     <b>{st.items.length>1?String.fromCharCode(65+j)+'　':''}{ask(st.items[j],k)}</b>
     {(!group||!j)&&<Lens key={i} s={s} locked targets={choices?choices.map(x=>x.p):hidden?[]:group?st.items.map(z=>z.p):[p]} forceMany={group||!!choices} shape={shape} clip={k==='context'?p.atlas?.proposed:undefined}
      cursor={values[j]?.loc} onDraw={rev?(a,b)=>{
       if(choices){
        const near=choices.findIndex(({p})=>Math.hypot(p.points[0].u-b.u,p.points[0].v-b.v)<.02)
        if(near<0){tell('沒有選到針點，請點箭尖或使用字母按鈕');return}
        tell('');pickPin(near);return
       }
       const box=selection(a,b)
       const loc=shape==='point'?[b]:Array.from({length:12},(_,m)=>{
        const angle=m*Math.PI/6,x=Math.cos(angle),y=Math.sin(angle),f=shape==='circle'?1:Math.max(Math.abs(x),Math.abs(y))
        return {u:box.u+box.w*(1+x/f)/2,v:box.v+box.h*(1+y/f)/2}
       })
       put(j,{loc,form:shape})
      }:undefined}/>}
     {choices&&<div className="atl-row">{choices.map((x,n)=><button key={x.p.id} aria-pressed={values[0]?.text==='針點 '+String.fromCharCode(65+n)} onClick={()=>{tell('');pickPin(n)}}>針點 {String.fromCharCode(65+n)}</button>)}</div>}
     <div className="atl-row">信心 {(['猜測','有印象','非常確定'] as const).map((v,n)=><button key={v} aria-pressed={values[j]?.confidence===n+1} onClick={()=>put(j,{confidence:values[j]?.confidence===n+1?undefined:(n+1) as 1|2|3})}>{v}</button>)}</div>
     {!rev&&<input className="input" aria-label={'答案 '+(j+1)} autoComplete="off" placeholder="輸入中文或英文名稱" value={values[j]?.text||''} onChange={e=>put(j,{text:e.target.value})}/>}
     {['compare','contrast','stain'].includes(k)&&<textarea aria-label="形態依據" placeholder="記下可見依據，交卷後對照自評，名稱獨立判分" value={values[j]?.note||''} onChange={e=>put(j,{note:e.target.value})}/>}
    </section>
   })}
  </div>
  <button className="btn-primary" onClick={()=>void submit()}>{i===deck.length-1?'交卷並查看解析':teaching?'送出並訂正':'送出並進入下一站'}</button>
 </div>
}
