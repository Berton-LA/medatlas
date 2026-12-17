import {useState} from 'react'

const lessons=[
  {name:'軟骨與骨',labels:['透明軟骨','緻密骨'],prompt:'哪側可辨認出骨單位（osteon）？',
   reason:'找中央管和環繞它的同心骨板。另一側的軟骨細胞位在陷窩中，部分成群。兩種組織都有陷窩，不能只靠這一點分辨。',
   links:['https://histology.leeds.ac.uk/home/bone/bone_types/','https://histology.leeds.ac.uk/home/bone/cartilage_types/']},
  {name:'肺泡結構',labels:['正常肺泡','肺氣腫示意'],prompt:'哪側同時出現氣腔擴大與肺泡隔破壞？',
   reason:'比較相同範圍內的氣腔大小，再沿隔壁追蹤是否連續。肺氣腫的特徵包括終末細支氣管遠端氣腔擴大和肺泡壁破壞。',
   links:['https://www.ncbi.nlm.nih.gov/books/NBK559281/']},
  {name:'肝細胞',labels:['一般肝細胞','大泡性脂肪變性示意'],prompt:'哪側可見單一大空泡將細胞核推向周邊？',
   reason:'先確認空泡在細胞內，再找深紫色的細胞核。大泡性脂肪變性可使細胞核偏向細胞邊緣。單一視野不能判定病因。',
   links:['https://www.aasld.org/liver-fellow-network/core-series/pathology-pearls/liver-biopsy-importance-and-interpretation']}
]
const series=(n:number)=>Array.from({length:n},(_,i)=>i)
function Drawing({lesson,b}:{lesson:number;b:boolean}){
  return <svg viewBox="0 0 400 300" width="100%" height="100%" aria-hidden style={{display:'block',background:lesson===0&&!b?'#c9bada':'#f6d2cd'}}>
    {lesson===0&&b&&[[67,56],[243,48],[374,153],[15,218],[166,194],[297,298]].map(([x,y],i)=>
      <g key={i} transform={'translate('+x+' '+y+')'}>
        {series(6).map(j=><circle key={j} r={74-j*11} stroke="#be756a" strokeWidth="2" fill={j%2?'#eeb5a3':'#f7c8ae'}/>)}
        <circle r="12" fill="#fff8e6" stroke="#934643" strokeWidth="2"/>
        {series(29).map(j=><ellipse key={j} transform={'rotate('+j*137+')'} cy={24+(j%5)*11} rx="4.6" ry="1.6" fill="#63364f"/>)}
      </g>)}
    {lesson===0&&!b&&series(26).map(i=><g key={i} transform={'translate('+(32+(i%6)*68+10*Math.sin(i))+' '+(34+Math.floor(i/6)*69+11*Math.cos(i))+') rotate('+i*47+')'}>
      {series(i%2+1).map(j=><g key={j} transform={'translate('+(i%2?j*28-14:0)+' 0)'}>
        <ellipse rx="14" ry="18" fill="#fcf1f1" stroke="#ad8abb" strokeWidth="4"/><ellipse rx="11" ry="14" fill="#a884b6"/><circle r="6" fill="#593665"/>
      </g>)}</g>)}
    {lesson===1&&<g stroke="#b36d8a" strokeWidth="4" fill="#fff6ef">
      {series(42).map(i=><path key={i} transform={'translate('+(i%7*66+(Math.floor(i/7)%2)*33)+' '+Math.floor(i/7)*57+')'}
        d="M0 -38 Q18 -20 33 -19 L33 19 Q10 24 0 38 L-33 19 L-33 -19Z"/>)}
      {b&&<path d="M35 56 Q70 10 118 45 T190 42 Q252 38 245 101 L226 146 L271 160 Q249 226 170 219 L161 255 Q82 255 56 213 L79 172 Q24 131 35 56 M293 14 Q393 24 380 94 L366 132 Q302 151 277 77Z"/>}
      {b&&<path d="M79 172l28 -17 M226 146l-27 -19 M118 45l10 27 M170 219l-18 -33" fill="none"/>}
    </g>}
    {lesson===2&&series(63).map(i=>{
      const vac=b&&i%3!==0
      return <g key={i} transform={'translate('+(i%9*48+Math.floor(i/9)%2*24)+' '+Math.floor(i/9)*44+') rotate('+i*53+')'}>
        <path d="M0 -26 L22 -13 L22 13 L0 26 L-22 13 L-22 -13Z" fill="#eaa3a2" stroke="#bc6e87"/>
        {vac&&<circle cx="-4" r="16" fill="#fff9f2"/>}
        <ellipse cx={vac?16:0} rx={vac?3:7} ry="7" fill="#603268"/>
      </g>})}
  </svg>
}

export function PairQuiz({lesson=0,scale=1}:{lesson?:number;scale?:number}){
  const [right,swap]=useState(()=>Math.random()<.5)
  const [choice,answer]=useState<boolean>()
  const data=lessons[lesson]
  return <div className="stack-sm">
    <small>教學示意圖 · 非真實切片 · 自測不計分</small>
    <strong>{data.prompt}</strong>
    <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:10}}>
      {[false,true].map(side=><div key={String(side)} className="stack-sm">
        <div style={{overflow:'hidden',borderRadius:10}}><div style={{transform:'scale('+scale+')'}}><Drawing lesson={lesson} b={side===right}/></div></div>
        <button className="btn" disabled={choice!==undefined} onClick={()=>answer(side)}>{side?'B':'A'}{choice!==undefined?' · '+data.labels[Number(side===right)]:''}</button>
      </div>)}
    </div>
    {choice!==undefined&&<div className="card-subtle stack-sm" role="status">
      <strong>{choice===right?'答對了':'再觀察一次'} · {right?'B':'A'} 為{data.labels[1]}</strong>
      <p>{data.reason}</p><div className="row">{data.links.map((url,i)=><a href={url} key={url} target="_blank" rel="noreferrer">查閱來源 {i+1}</a>)}
      <button className="btn" onClick={()=>{swap(Math.random()<.5);answer(undefined)}}>重新抽邊</button></div></div>}
  </div>
}
export function PathLessons(){
  const [index,select]=useState(0),[scale,zoom]=useState(1)
  return <div className="stack-sm">
    <div className="row" style={{flexWrap:'wrap'}}>{lessons.map((l,i)=><button key={i} className={'btn '+(i===index?'btn-primary':'')} onClick={()=>{select(i);zoom(1)}}>{l.name}</button>)}
    <button className="btn" onClick={()=>zoom(scale===1?2:1)}>{scale===1?'放大中央 2×':'還原視野'}</button></div>
    <PairQuiz key={index} lesson={index} scale={scale}/>
  </div>
}
