import {seal} from '../engines/examPixels'
import {useState,useMemo,useEffect,useCallback} from 'react'
import {citations,analysis,entries,partition,fingerprint,type Analysis,type Entry} from '../engines/atlasScan'
import {names,levels,distinct,stations,choose,formats,key,checked,emptyFilter,scoped,validCandidate,closeImage,emptyPoint,classify,type Criteria,type Priority,type Format,type Station,type Target,type Spec,type Question,type Attempt,type Item} from '../engines/atlasTargets'
import {keyFor,norm,safeForNewTarget} from '../engines/labReview'
import {practiceImage} from '../engines/ospeCourses'
import {drafts,usableDraft} from '../engines/slidePractice'
import type {LabCourseConfig,LabVisualSrsState} from '../types/labModels'
import {matchSlides,type Citation} from '../engines/atlasReference'
import {resultsFor} from '../engines/tissueStore'
import {Batch} from './AtlasBatch'
import {ReviewEditor} from './AtlasReview'
import {Catalogue,Coverage} from './AtlasInsights'
import {AtlasRun} from './AtlasRun'
import './atlasDesk.css'
const pages=['批次分析','考點複核','動態跑台','考點覆蓋率','教材清單'] as const
export type DeskPage=typeof pages[number]
type Props={page:DeskPage;course:LabCourseConfig;images:Spec[];chosen:string[];active?:Spec;points:Target[];questions:Question[];attempts:Attempt[];srs:LabVisualSrsState[]
 update:()=>Promise<void>;record:(a:Attempt,s:Spec)=>Promise<void>;go?:(id:string,page:number)=>void;gallery:(s:Spec)=>void;classic:()=>void;free:(s:Spec[])=>void}
const modes=['正式模擬','限時跑台','教學','主動回憶','AI 延伸練習','反向定位','鑑別辨識','錯題複習','考前衝刺','自由探索']
const sourceTypes=['已確認題目','只選原題','只選延伸','已核對 AI 延伸','容許 AI 暫定（全輪不計分）','只練 AI 草稿']
const priorities:Record<Priority,string>={random:'隨機',new:'優先未練',wrong:'只練錯題',weak:'優先弱點',frequent:'優先高頻',due:'優先到期'}
function Fields({label,values,select,change,lookup={}}:{label:string;values:string[];select:string[];change:(v:string[])=>void;lookup?:Record<string,string>}){
 if(!values.length)return null
 return <details><summary>{label} · {select.length?select.map(k=>lookup[k]||k).join('、'):'全部'}</summary><div className="atl-tags">
 <button onClick={()=>change([])}>不限</button>
 {distinct([...select,...values]).map(k=><button key={k} aria-pressed={select.includes(k)} onClick={()=>change(select.includes(k)?select.filter(x=>x!==k):[...select,k])}>{lookup[k]||k}</button>)}
 </div></details>
}
export function AtlasDesk(props:Props){
 const {images,course,attempts,questions,chosen,record,go}=props,scope=partition(course.id)
 const [page,tab]=useState<DeskPage>(props.page),[active,pick]=useState(props.active?.id||''),[which,edit]=useState(''),[reviewFilter,status]=useState('全部')
 const [saved,load]=useState<Analysis[]>([]),[changes,change]=useState<Entry[]>([]),[legacy,older]=useState<Target[]>([]),[warning,tell]=useState('')
 const [f,filter]=useState<Criteria>(()=>{try{return {...emptyFilter,...JSON.parse(localStorage.getItem('ospe-scope-'+scope)||'{}')}}catch{return emptyFilter}})
 const [format,type]=useState<Format>('single'),[source,select]=useState(0),[mode,setMode]=useState('正式模擬'),[priority,setPriority]=useState<Priority>('random'),[count,size]=useState(10),[seconds,clock]=useState(30),[balanced,balance]=useState(true)
 const [notice,notify]=useState(''),[testing,check]=useState(false)
 async function preflight(){
  if(testing)return
  check(true)
  try{
   for(const st of selected)for(const a of st.items)await seal(a.s,a.p.points)
   notify('');begin(selected)
  }catch(e){notify('未開卷 · '+(e as Error).message+'，請回圖庫修正後重測。')}
  finally{check(false)}
 }
 const [session,begin]=useState<Station[]>([])
 const [assisted,assist]=useState<Target[]>([])
 const [refs,setRefs]=useState<Citation[]>([]),[ppt,progress]=useState(''),[reading,busy]=useState(false)
 const [query,search]=useState('')
 const files=useMemo(()=>images.filter(practiceImage),[images])
 const points=useMemo(()=>props.points.filter(p=>p.courseId===course.id),[course.id,props.points])
 const byId=useMemo(()=>new Map(files.map(s=>[s.id,s])),[files])
 const reload=useCallback(async()=>{
  const [a,b,c,d]=await Promise.all([analysis.where('scope').equals(scope).toArray(),entries.where('scope').equals(scope).toArray(),drafts.bulkGet(files.map(keyFor)),citations.where('scope').equals(scope).toArray()])
  if(scope!==partition(course.id))return
  load(a);change(b);setRefs(d)
  if(course.id==='histology')assist((await resultsFor(scope,files)).flatMap(f=>f.targets))
  older(c.flatMap((pack,i)=>{
   const s=files[i]
   return usableDraft(s,pack).map((h,n)=>{
    const id='prior-'+s.id+'-'+n+'-'+h.name
    return {...emptyPoint(s),id,nameEn:h.name,nameZh:h.zh||'',origin:'ai_suggested' as const,identificationClues:h.clue||'',points:[{id,u:h.pin![0],v:h.pin![1]}],
     atlas:{levels:['other'],tier:(h.status==='來源衝突'?4:5) as 4|5,model:pack?.model,originKey:JSON.stringify([id,keyFor(s),h.pin]),note:'舊版模型草稿 · 請重新核對'}}})
  }))
 },[files,scope,course.id])
 useEffect(()=>{void reload().catch(e=>tell(String(e)))},[reload])
 useEffect(()=>{try{localStorage.setItem('ospe-scope-'+scope,JSON.stringify(f))}catch{tell('無法記住篩選條件')}},[scope,f])
 const results=useMemo(()=>saved.filter(a=>byId.has(a.specimenId)&&a.fingerprint===fingerprint(byId.get(a.specimenId)!)),[saved,byId])
 const hist=useMemo(()=>new Map(results.map(a=>[a.specimenId,a])),[results])
 const formal=useMemo(()=>files.flatMap(s=>checked(s,points.filter(p=>p.specimenId===s.id),questions)),[files,points,questions])
 const terms=changes.filter(x=>x.status==='term').map(x=>x.point)
 const replaced=new Set(changes.map(c=>c.id)),keyOf=(p:Target)=>scope+'/'+(p.atlas?.originKey||p.id)
 const pending=[...assisted,...results.flatMap(a=>a.targets),...legacy,...points.filter(p=>p.verificationStatus==='pending')].filter(p=>!replaced.has(keyOf(p))).concat(
  changes.filter(c=>c.status==='edit'||c.status==='high').map(c=>c.point)).filter(p=>byId.get(p.specimenId)?.sha256===p.imageVersionHash)
 const unique=distinct([...Object.keys(levels),...points.concat(terms,pending).flatMap(p=>p.atlas?.levels||[])])
 const allLevels=Object.fromEntries(unique.map(k=>[k,levels[k]||k]))
 const s=byId.get(active)||files[0],scan=s?hist.get(s.id):undefined
 const rowpts=s?points.filter(p=>p.specimenId===s.id&&p.imageVersionHash===s.sha256):[]
 const all=[...points,...terms,...pending]
 const filtered=files.filter(s=>(!f.units.length||f.units.includes(s.unitName)||all.some(t=>t.specimenId===s.id&&f.units.includes(t.topic||'')))&&
  (!f.scopes.length||f.scopes.includes(s.examScopeId||s.examNumberTag||'')||all.some(t=>t.specimenId===s.id&&f.scopes.includes(t.atlas?.scope||''))))
 const allowed=(p:Target)=>!!byId.get(p.specimenId)&&scoped(f,byId.get(p.specimenId)!,p)
 const pool=formal.filter(a=>allowed(a.p))
 const suggestions:Item[]=[]
 for(const p of pending.filter(allowed)){
  const im=byId.get(p.specimenId)!,a=hist.get(im.id)
  if(!a?.complete||!validCandidate(im,p)||!safeForNewTarget(im)&&a.masks.length>0||im.spotterSafety?.safe===false)continue
  if(formal.some(t=>t.s.id===im.id&&(key(t.p)===key(p)||t.p.points.some(q=>p.points.some(r=>Math.hypot(r.u-q.u,r.v-q.v)<.015)))))continue
  suggestions.push({s:{...im,annotations:[...im.annotations,...a.masks.map((m,i)=>({...m,kind:'answer_mask' as const,id:'auto-'+i,color:'#172332'}))]},p,rank:3})
 }
 const candidates=[...(source===5?[]:pool.filter(a=>source===1?a.original:source===2?!a.original:source===3?a.p.origin==='ai_suggested':true)),...(source>=4?suggestions:[])]
 const available=page==='動態跑台'?stations(candidates,format):[]
 const selected=choose(available,count,priority,attempts,props.srs.filter(r=>Date.parse(r.dueAt)<=Date.now()).map(r=>r.specimenId),balanced)
 const labels=Object.fromEntries(all.map(p=>[key(p),names(p)[0]]))
 const termsIn=terms.filter(p=>(!f.units.length||f.units.includes(p.unitName))&&(!f.levels.length||p.atlas?.levels.some(x=>f.levels.includes(x)))&&(!f.systems.length||f.systems.includes(p.atlas?.system||''))&&(!f.structures.length||f.structures.includes(key(p))))
 const update=async()=>{await props.update();await reload()}
 async function linkSlides(file:File){
  busy(true)
  try{
   const matched=await matchSlides(file,filtered,progress)
   await citations.bulkPut(matched)
   await reload()
   progress('相同原圖 '+distinct(matched.map(a=>a.hash)).length+' 張 · 圖頁對應 '+matched.length+' 筆 · 待人工核對')
  }catch(e){progress(String(e))}finally{busy(false)}
 }
 const jump=(v:Spec,id='')=>{pick(v.id);edit(id);tab('考點複核')}
 const reviewable=[...pending,...points.filter(p=>p.verificationStatus!=='pending'),...changes.filter(c=>c.status==='reject'&&!points.some(p=>p.id===c.point.id)).map(c=>c.point)]
 const matches=reviewable.filter(p=>allowed(p)&&byId.get(p.specimenId)?.sha256===p.imageVersionHash&&
  (reviewFilter==='全部'||reviewFilter==='排除'?reviewFilter==='全部'||p.verificationStatus==='revoked'||changes.some(c=>c.status==='reject'&&c.point.id===p.id):'L'+classify(p)===reviewFilter)&&
  (!query||norm(names(p).join(' ')+' '+byId.get(p.specimenId)?.sourceMaterialTitle).includes(norm(query))))
 const editing=reviewable.find(p=>p.specimenId===s?.id&&p.id===which)
 const next=()=>{const list=matches.filter(p=>p.id!==which&&p.verificationStatus==='pending');const p=list[0]
  if(p)jump(byId.get(p.specimenId)!,p.id);else{edit('');tell('目前範圍已無其他待核點')}}
 const options=(k:keyof Omit<Criteria,'difficulty'>,label:string,values:(string|undefined)[],lookup?:Record<string,string>)=><Fields label={label} values={distinct(values.filter(Boolean) as string[])} select={f[k]} change={v=>filter({...f,[k]:v})} lookup={lookup}/>
 if(session.length)return <div className="atl"><AtlasRun deck={session} mode={source>=4?'AI 延伸練習':mode} seconds={seconds} record={record} all={formal.map(x=>x.p)} attempts={attempts} go={go} onExit={()=>begin([])}/></div>
 return <div className="atl stack-md">
  <div className="card stack-sm">
   <div className="atl-row">{pages.map(v=><button key={v} aria-pressed={page===v} onClick={()=>tab(v)}>{v}</button>)}<button onClick={props.classic}>原有 OSPE 跑台</button></div>
   <div className="atl-row"><b>{course.titleZh} · 範圍內 {filtered.length} 張</b>已核對 {pool.length} 項 · 可練 AI 草稿 {suggestions.length} 項<button onClick={()=>filter(emptyFilter)}>重設範圍</button></div>
   <div className="atl-scope">
    {options('units','章節',files.map(s=>s.unitName).concat(all.map(p=>p.topic||p.unitName)))}
    {options('scopes','考試範圍',[...files.map(s=>s.examScopeId||s.examNumberTag),...all.map(p=>p.atlas?.scope)],Object.fromEntries(course.examScopes.map(e=>[e.id,e.name])))}
    {options('levels','層級與類別',unique,allLevels)}
    {options('systems','器官系統',all.map(p=>p.atlas?.system))}
    {options('structures','指定構造',Object.keys(labels),labels)}
   </div>
   <small>章節及考試範圍決定待分析原圖。器官系統、層級與指定構造用來篩選考點，不會誘導模型。範圍記在這台裝置。</small>
   {warning&&<output>{warning}</output>}
  </div>
  <div hidden={page!=='批次分析'}><Batch reload={reload} jump={jump} course={course.id} images={images} chosen={chosen} active={s} filtered={filtered} results={results} formal={formal} pending={pending} attempts={attempts} ai={suggestions.length} change={a=>load(prev=>[...prev.filter(v=>v.id!==a.id),a])} go={()=>{const a=matches.find(p=>p.verificationStatus==='pending');if(a)jump(byId.get(a.specimenId)!,a.id);else tab('考點複核')}}/></div>
  {page==='考點複核'&&<section className="card stack-sm">
   <div className="atl-row"><b>AI 考點複核中心</b><select aria-label="可靠度" value={reviewFilter} onChange={e=>status(e.target.value)}>{['全部','L1','L2','L3','L4','L5','排除'].map(v=><option key={v}>{v}</option>)}</select>
   <input value={query} placeholder="搜尋檔名、構造或別名" onChange={e=>search(e.target.value)}/><span>{matches.length} 點</span></div>
   <small>L1 教材核對 · L2 人工核對 · L3 AI 輔助，仍須檢查遮罩 · L4 來源衝突 · L5 證據不足或舊點待核</small>
   <div className="atl-tags">{matches.slice(0,150).map((p,i)=><button key={i} aria-pressed={p.id===which} onClick={()=>jump(byId.get(p.specimenId)!,p.id)}>L{classify(p)} · {names(p)[0]||'未命名'} · {byId.get(p.specimenId)?.sourcePageOrSlideNum||p.unitName}</button>)}</div>
   {matches.length>150&&<small>先列出 150 點，請搜尋檔名或考點縮小範圍。</small>}
   {s?<><div className="atl-row"><select aria-label="核對影像" value={s.id} onChange={e=>jump(byId.get(e.target.value)!)}>{files.map((im,i)=><option key={im.id} value={im.id}>{i+1} · {im.sourceMaterialTitle} {im.sourcePageOrSlideNum}</option>)}</select>
    <button onClick={()=>edit('')}>新增考點</button><button onClick={()=>tab('批次分析')}>重新分析</button><button onClick={()=>props.gallery(s)}>回原圖庫</button></div>
    {editing&&<small>相同或近似圖的已核對參考　{formal.filter(t=>t.s.id!==s.id&&closeImage(t.s,s)).slice(0,5).map(t=><button key={t.p.id} onClick={()=>jump(t.s,t.p.id)}>{names(t.p)[0]}</button>)}
     {terms.filter(t=>names(t).some(n=>names(editing).map(norm).includes(norm(n)))).map(t=><span key={t.id}>範圍清單 · {t.unitName} {t.atlas?.typical} {t.sourceRef}</span>)}</small>}
    <ReviewEditor citations={refs.filter(a=>a.hash===s.sha256?.toLowerCase())} key={s.id+which+s.updatedAt} s={s} points={rowpts} scan={scan} initial={editing} allLevels={allLevels} next={next} onDone={update}/>
   </>:<p>此課程尚無可讀的原圖。請先在圖庫匯入教材或使用原圖庫的自由練習。</p>}
  </section>}
  {page==='動態跑台'&&<section className="card stack-md">
   <h3>動態出題</h3>
   <div className="atl-row">{modes.map(m=><button key={m} aria-pressed={mode===m} onClick={()=>{setMode(m);select(m==='AI 延伸練習'?5:0);setPriority(m==='錯題複習'?'wrong':m==='考前衝刺'?'weak':'random');clock(m==='考前衝刺'?15:m==='正式模擬'||m==='限時跑台'?30:0);type(m==='反向定位'?'reverse':m==='鑑別辨識'?'contrast':'single')}}>{m}</button>)}</div>
   {mode==='自由探索'?<button disabled={!filtered.length} onClick={()=>props.free(filtered)}>遮字觀察範圍內 {filtered.length} 張 · 不計分</button>:<>
    <div className="atl-row">
     <label>題型<select value={format} onChange={e=>type(e.target.value as Format)}>{Object.entries(formats).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
     <label>題源<select value={source} onChange={e=>select(+e.target.value)}>{sourceTypes.map((v,i)=><option value={i} key={v}>{v}</option>)}</select></label>
     <label>排序<select value={priority} onChange={e=>setPriority(e.target.value as Priority)}>{Object.entries(priorities).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
     <label>難度<select value={f.difficulty} onChange={e=>filter({...f,difficulty:e.target.value})}>{['','基礎','進階','挑戰'].map(x=><option key={x} value={x}>{x||'全部'}</option>)}</select></label>
     <label>站數<input type="number" value={count} min={1} max={200} onChange={e=>size(Math.max(1,Math.min(200,+e.target.value)))}/></label>
     <label>秒／站，0 不限<input type="number" min={0} max={3600} value={seconds} onChange={e=>clock(Math.max(0,Math.min(3600,+e.target.value)))}/></label>
     <label><input type="checkbox" checked={balanced} onChange={e=>balance(e.target.checked)}/>平衡層級</label>
    </div>
    <b>可用 {available.length} 站 · 本輪 {selected.length} 站 · {source>=4||['教學','AI 延伸練習','鑑別辨識','反向定位'].includes(mode)?'全輪練習不計分':'整份交卷後記錄成績'}</b>
    {selected.length<count&&<p>不足 {count-selected.length} 站。不補入範圍外題目。{({reverse:'需已確認且不被遮罩擋住的區域。',seek:'需已確認區域。',transfer:'同一構造須有至少兩張非近似圖。',compare:'同一構造須有至少兩張非近似圖。',ladder:'同圖須有兩種不同的已標層級。',swap:'同圖至少兩個不同構造。',many:'需兩個可分辨的局部位置。',contrast:'需同圖兩個互有鑑別關係與說明的構造。',function:'需逐一核對教材來源與功能。',stain:'需逐一核對教材來源與染色。',context:'需教材核對器官或組織及指定裁切區。'} as Partial<Record<Format,string>>)[format]||'請檢查範圍、排序、來源、位置、圖版與遮罩。'}</p>}
    <button className="btn-primary" disabled={!selected.length||testing} onClick={preflight}>開始動態跑台</button>{testing?'檢查遮字中…':notice}
   </>}
   <p>有完整原考卷題幹、題號或共用箭頭的題目，請從「原有 OSPE 跑台」選原題模式。此處的原題針點只抽已綁定相同圖版的已核對位置。</p>
  </section>}
  {page==='考點覆蓋率'&&<Coverage images={filtered} items={pool} pending={pending.filter(allowed)} attempts={attempts} terms={termsIn} done={filtered.filter(s=>hist.get(s.id)?.complete).length} available={stations(pool,'mix').length} review={jump}/>}
  {page==='教材清單'&&<section className="card stack-sm">
   <h3>用講義找回原圖出處</h3>
   <p>選取 PPTX，自動比對本次範圍內完全相同的圖檔。僅將相符頁碼與文字存於本機。多圖頁可能同時提到其他構造，需在複核中心逐一比對。</p>
   <label>選擇講義 PPTX<input type="file" accept=".pptx" disabled={reading||!filtered.length} onChange={e=>{const file=e.target.files?.[0];if(file)void linkSlides(file);e.target.value=''}}/></label>
   <output>{ppt}</output>
   <div className="atl-tags">{filtered.filter(im=>refs.some(a=>a.hash===im.sha256?.toLowerCase())).map(im=><button key={im.id} onClick={()=>jump(im)}>{im.sourceMaterialTitle} · 對照講義</button>)}</div>
  </section>}
  {page==='教材清單'&&<Catalogue course={course} images={filtered} questions={questions.filter(q=>filtered.some(s=>s.id===q.specimenId))} known={[...pool.map(x=>x.p),...termsIn]} save={reload} go={go}/>}
 </div>
}
