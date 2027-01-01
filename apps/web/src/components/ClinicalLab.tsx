import {useEffect,useState} from 'react'
import {ClinicalScene} from './ClinicalScene'
import {muscles,nerves,poses,poseFor,stations,texts,textbook,type Station} from '../engines/clinicalLab'
import {parsePlan,planKey,taipeiDay} from '../engines/studyPlan'
import {catalogue,officialSlots} from '../engines/m125'
import './clinicalLab.css'

type Mode='BMUS'|'BNEU'|'ANAT_LAB'
const modeNames={BMUS:'左上肢',BNEU:'頭模與腦神經',ANAT_LAB:'計時跑台'}
function Sessions({mode}:{mode:Mode}){
 const match=(e:typeof officialSlots[number])=>mode==='ANAT_LAB'?e.title.includes('解剖學實驗'):
   (e.block===mode||e.block===catalogue.find(c=>c.id===mode)?.title)&&e.title.includes('解剖')
 let personal:typeof officialSlots=[]
 try{personal=parsePlan(localStorage.getItem(planKey)||'').entries.filter(match)}catch{/* No local timetable */}
 const rows=personal.length?personal:officialSlots.filter(match)
 const today=taipeiDay()
 const next=rows.filter(e=>e.date>=today)
 if(!rows.length)return null
 return <details className="cl-credit"><summary>{personal.length?'個人課表':'M125 預設週課表'} · {next.length?'接下來的解剖課':'解剖課回顧'}　{(next[0]||rows[rows.length-1]).date}</summary>
 {(next.length?next:rows).slice(0,6).map((e,i)=><div key={i}>{e.date}　{e.start}–{e.end}　{e.title}</div>)}
 <small>依區段列出相關課次，實際授課主題依教師公告。</small></details>
}
function reading(key:string){
 const [subject,title]=texts[key]
 return <a className="cl-read" href={textbook(key)} target="_blank" rel="noopener noreferrer">二階 · {subject} ↗<br/>{title}</a>
}
function answer(q:Station,i:number){return q.kind==='head'?'CN '+nerves[i][0]+'　'+nerves[i][1]:muscles[i][1]}
function detail(q:Station){
 const a=q.kind==='head'?nerves[q.index]:muscles[q.index]
 return <><p>{a.slice(2,-1).join(' · ')}</p>{reading(a[a.length-1])}</>
}
function Circuit(){
 const [round,start]=useState<Station[]>([])
 const [responses,save]=useState<number[]>([])
 const [at,go]=useState(0)
 const [ready,load]=useState(false)
 const [seconds,tick]=useState(30)
 const q=round[at],done=responses.length>at
 const correct=responses.filter((r,i)=>round[i]?.index===r).length
 function begin(set:Station[]){
  start(set);save([]);go(0);load(false);tick(30)
 }
 useEffect(()=>{
  if(!ready||done||!q)return
  const end=Date.now()+30000
  const timer=setInterval(()=>{
   const sec=Math.max(0,Math.ceil((end-Date.now())/1000))
   tick(sec)
   if(!sec)save(prev=>prev.length===at?[...prev,-1]:prev)
  },200)
  return ()=>clearInterval(timer)
 },[at,ready,done,q])
 if(!round.length)return <div className="cl-intro"><h3>8 站 · 每站 30 秒</h3>
 <p>辨認 4 個左上肢構造，再從 4 個頭面部情境回想腦神經。順序隨機，模型載入後才計時。切換學習模式會結束本輪。</p>
 <button onClick={()=>begin(stations())}>開始跑台</button></div>
 if(!q){
  const missed=round.filter((s,i)=>responses[i]!==s.index)
  return <div className="cl-intro"><h3>答對 {correct} / {round.length}</h3>
   {missed.map(s=><details key={s.kind+s.index}><summary>複習 · {answer(s,s.index)}</summary>{detail(s)}</details>)}
   {missed.length>0&&<button onClick={()=>begin(missed)}>重練錯題</button>} <button onClick={()=>begin(stations())}>新的一輪</button></div>
 }
 return <div className="cl-grid">
 <ClinicalScene key={at} head={q.kind==='head'} focus={q.kind==='arm'?q.index:0} pose={q.pose} strength={1} layer="bones" back={q.kind==='arm'&&[1,2,4].includes(q.index)} onReady={()=>load(true)}/>
 <div className="cl-info">
 <b>第 {at+1} / {round.length} 站　{ready?seconds+' 秒':'等待模型'}</b>
 <progress value={seconds} max={30}/>
 <h3>{q.prompt}</h3>
 {q.choices.map(i=><button className="cl-opt" key={i} disabled={!ready||done}
 aria-pressed={done&&q.index===i} onClick={()=>save(old=>old.length===at?[...old,i]:old)}>{answer(q,i)}</button>)}
 {done&&<div aria-live="polite"><b>{responses[at]===q.index?'答對了':responses[at]===-1?'時間到':'再想一下'} · {answer(q,q.index)}</b>
 {detail(q)}<button onClick={()=>{load(false);tick(30);go(at+1)}}>{at+1===round.length?'查看成績':'下一站'}</button></div>}
 {!ready&&<small>若模型無法載入，本題不計時。可切回教學再重新開始。</small>}
 </div></div>
}
export default function ClinicalLab({initial}:{initial:Mode}){
 const [mode,choose]=useState<Mode>(initial)
 const [focus,pick]=useState(0)
 const [nerve,select]=useState(6)
 const [pose,show]=useState(1)
 const [strength,adjust]=useState(1)
 const [layer,change]=useState('bones')
 const [back,turn]=useState(false)
 const head=mode==='BNEU',m=muscles[focus],n=nerves[nerve]
 const course=catalogue.find(c=>c.id===mode)!
 function muscle(i:number){pick(i);turn([1,2,4].includes(i))}
 return <section className="cl">
  <div className="cl-heading"><div><b>M125　/　{course.term}　{mode}</b><h2>{course.title}</h2></div>
   <div className="cl-pills">{(Object.keys(modeNames) as Mode[]).map(k=><button key={k} aria-pressed={mode===k} onClick={()=>choose(k)}>{modeNames[k]}</button>)}</div>
  </div>
  {mode==='ANAT_LAB'?<Circuit/>:<div className="cl-grid">
   <div>
    <ClinicalScene key={mode} head={head} focus={head?0:focus} pose={pose} strength={strength} layer={layer} back={!head&&back} onPick={muscle} onReady={()=>{}}/>
    {head?<><div className="cl-pills">{poses.map((p,i)=><button key={p} aria-pressed={i===pose} onClick={()=>{show(i);adjust(1);if(i)select(i===6?11:i===5?4:6)}}>{p}</button>)}</div>
    {pose!==0&&<label>表情幅度　{Math.round(strength*100)}% <input type="range" min={0} max={1} step={.05} value={strength} onChange={e=>adjust(Number(e.target.value))}/></label>}
    <small>Google GNM Head · 表情僅示意外觀，不呈現神經走向或病灶。</small></>:<>
    <div className="cl-pills">{[['all','全部肌群'],['bones','肌肉與骨骼'],['solo','單獨顯示']].map(([k,v])=><button key={k} aria-pressed={layer===k} onClick={()=>change(k)}>{v}</button>)}
    <button onClick={()=>turn(!back)}>{back?'看正面':'看背面'}</button></div>
    <small>珊瑚色為目標肌肉。選「全部肌群」可直接點選模型，切換觀察目標。</small></>}
   </div>
   {head?<div className="cl-info">
    <b>十二對腦神經</b>
    <div className="cl-nerves">{nerves.map(([roman,title],i)=><button key={roman} title={title} aria-label={roman+' '+title} aria-pressed={i===nerve} onClick={()=>{select(i);show(poseFor(i));adjust(1)}}>{roman}</button>)}</div>
    <h3>CN {n[0]}　{n[1]}</h3><strong>{n[2]}</strong><p>{n[3]}</p>
    <small>{poseFor(nerve)===0?'此卡以中性頭模輔助定位，未模擬這對神經的功能。':'切換表情會同步顯示相關神經，動作可涉及多組肌群。'}</small>
    {reading(n[4])}
   </div>:<div className="cl-info"><b>左肩與上臂 · 6 個目標</b>
    <div className="cl-pills">{muscles.map(([k,name],i)=><button key={k} aria-pressed={i===focus} onClick={()=>muscle(i)}>{name}</button>)}</div>
    <h3>{m[1]} <small>{m[2]}</small></h3><p>{m[3]}</p>
    <details key={focus}><summary>先回想，再看神經支配</summary><strong>{m[4]}</strong></details>
    {reading(m[5])}
   </div>}
  </div>}
  <Sessions mode={mode}/>
  <details className="cl-credit"><summary>教學來源、模型授權與使用限制</summary>
  <p>跑台是自編練習。二階連結開啟外部 AI 複習教材，請對照指定課本，不列為官方考題或答案。</p>
  <a href="https://www.merckmanuals.com/professional/neurologic-disorders/neurologic-examination/how-to-assess-the-cranial-nerves" target="_blank" rel="noreferrer">Merck 腦神經</a> · <a href="https://www.ncbi.nlm.nih.gov/books/NBK536933/" target="_blank" rel="noreferrer">肩部</a> · <a href="https://www.ncbi.nlm.nih.gov/books/NBK532942/" target="_blank" rel="noreferrer">上肢</a>
  <p><a href="https://huggingface.co/google/gnm-v4">Google GNM v4.0</a> · OpenXR Head 轉製及著色 · <a href={import.meta.env.BASE_URL+'anatomy/gnm/LICENSE.txt'}>Apache 2.0</a><br/>
  <a href="https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html">BodyParts3D</a> © The Database Center for Life Science · CC BY 4.0 · 模型轉檔及重著色</p></details>
 </section>
}
