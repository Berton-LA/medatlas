import {useState} from 'react'
import {mechanics,vq,spirometry,acid,winter,gap,gases,check} from '../engines/pulmonary'
import type {Session} from '../engines/pulStudy'
import {RealAnatomy3DAtlas} from './RealAnatomy3DAtlas'
type Props={s:Session;patch:(x:Partial<Session>)=>void}
export const captions=[
 [],['VT 潮氣量 mL','VD 死腔 mL','頻率 次/min','順應性 mL/cmH₂O','阻力 cmH₂O·s/L'],
 ['FEV₁ L','FVC L','比值 LLN 小數','FVC LLN L','TLC L','TLC LLN L','RV L','DLCO mL/min/mmHg','RV ULN L','DLCO LLN','FEV₁ LLN L'],
 ['A 通氣 L/min','A 灌流 L/min','B 通氣 L/min','B 灌流 L/min'],
 ['FiO₂ %','氣壓 mmHg','水蒸氣壓 mmHg','PaCO₂ mmHg','呼吸交換率 R','PaO₂ mmHg','低血氧機轉'],
 ['pH','PaCO₂ mmHg','HCO₃⁻ mmol/L','PaO₂ mmHg','FiO₂ %','Na⁺ mmol/L','Cl⁻ mmol/L','氣壓 mmHg','水蒸氣壓 mmHg','R']
]
export const cases=[
 [7.29,26,12],[7.49,46,34],[7.26,60,26],[7.55,25,21],[7.10,40,12],[7.40,20,12],[7.30,null,15],[7.35,60,32]
]
const factors=[
 ['低通氣','PaCO₂ 上升，PAO₂ 下降。單純低通氣時 A–a 多正常，增加吸入氧可提高氧合，無法糾正通氣不足。'],
 ['吸入氧分壓降低','高海拔或低吸入氧使 PAO₂ 下降，孤立時 A–a 多正常。提高吸入氧可改善。'],
 ['擴散受限','肺泡到血液平衡不全，A–a 增大。提高氧分壓差通常有幫助。'],
 ['V/Q 不均','低比值區血流未充分氧合，A–a 增大。多數仍有通氣，給氧通常有反應。'],
 ['分流','部分血流沒有接觸通氣肺泡，A–a 增大。大分流對提高吸入氧的反應有限。']
]
const fmt=(v:number)=>Number.isFinite(v)?String(+v.toFixed(3)):'∞'
export function Curve({pts,x,y,close=false,right=0}:{pts:number[][];x:string;y:string;close?:boolean;right?:number}){
 const xs=pts.map(t=>t[0]),ys=pts.map(t=>t[1])
 const xmin=Math.min(0,...xs),xmax=Math.max(.001,right,...xs),ymin=Math.min(0,...ys),ymax=Math.max(.001,...ys)
 const X=(v:number)=>60+(v-xmin)*236/(xmax-xmin),Y=(v:number)=>150-(v-ymin)*112/(ymax-ymin)
 const line=pts.map(([a,b])=>[X(a),Y(b)].join(',')).join(' ')
 return <figure><svg viewBox="0 0 320 206" role="img" aria-label={y+' 對 '+x}>
 <text x="12" y="18">{y}</text>
 {[0,.5,1].map(t=><g key={t}>
 <path stroke="currentColor" opacity=".18" d={'M60 '+(150-112*t)+'h236 M'+(60+236*t)+' 38v112'}/>
 <text textAnchor="end" x="55" y={154-112*t}>{fmt(ymin+(ymax-ymin)*t)}</text>
 <text textAnchor="middle" x={60+236*t} y="168">{fmt(xmin+(xmax-xmin)*t)}</text></g>)}
 <path stroke="currentColor" d={'M60 '+Y(0)+'h236 M'+X(0)+' 38v112'}/>
 <polyline fill="none" stroke="var(--sea)" strokeWidth="3" points={line+(close?' '+line.split(' ')[0]:'')}/>
 <text textAnchor="middle" x="175" y="193">{x}</text>
 </svg></figure>
}
const lobes=['氣管','主支氣管','細支氣管','肺泡']
const tissue=['假複層纖毛柱狀上皮、杯狀細胞、C 形透明軟骨與後壁氣管平滑肌。','肺內支氣管可見不規則軟骨板與平滑肌，仍有纖毛上皮。','無軟骨與黏膜下腺。上皮漸低，平滑肌相對明顯。終末細支氣管仍屬傳導區。','薄壁與毛細血管緊鄰。第一型肺泡細胞有利擴散，第二型分泌表面活性物質。']
function Trace({index}:{index:number}){
 const [response,choose]=useState(-1),[target,station]=useState((index+2)%4)
 return <section className="pul-note"><h3>組織辨識與反向定位</h3>
 <p>{tissue[target]}</p>
 <div className="pul-row">{['支氣管','肺泡','氣管','細支氣管'].map((x,i)=><button key={x} onClick={()=>choose([1,3,0,2][i])}>{x}</button>)}</div>
 {response>=0&&<><p>{response===target?'答對了':'再比較軟骨與上皮'} · {target===1?'肺內支氣管':lobes[target]}。請在上圖點選相對的位置。</p>
 <p>{index===target?'位置相符':'尚未定位到這一站'}</p>
 <button onClick={()=>{station((target+1)%4);choose(-1)}}>換一個組織</button></>}</section>
}
function Loop({fvc,obstructed,small}:{fvc:number;obstructed:boolean;small:boolean}){
 const [guess,pick]=useState('')
 const answer=obstructed?'呼氣支向內凹':small?'迴圈較窄':'參考形狀'
 const make=(total:number,bend:boolean)=>{
  const x=Array.from({length:61},(_,i)=>i/60)
  const curve=x.map(t=>[t*total,t<.1?t*10:((1-t)/.9)**(bend?2.2:1)])
  return curve.concat(x.reverse().map(t=>[t*total,-.55*Math.sin(Math.PI*t)]))
 }
 return <><div className="pul-pair">
 <Curve pts={make(4,false)} x="參考呼出容積 L" y="相對峰流量" close right={Math.max(4,fvc)}/>
 <Curve pts={make(fvc,obstructed)} x="情境呼出容積 L" y="相對峰流量" close right={Math.max(4,fvc)}/></div>
 <p>用力呼吸示意 · 橫軸由吸滿開始累計呼出容積，向上為呼氣，向下為吸氣。以 4 L 和相對峰值 1 作圖形對照。依所選型態繪製代表性形狀，實際波形無法從兩個數值還原。</p>
 <b>對照圖形，哪一項是這張示意圖最突出的特徵？</b>
 <div className="pul-row">{['參考形狀','呼氣支向內凹','迴圈較窄'].map(x=><button key={x} onClick={()=>pick(x)}>{x}</button>)}</div>
 {guess&&<p>{guess===answer?'相符':'請再看橫軸與呼氣支'} · {answer}。阻塞可使呼氣支內凹，低容積可使環變窄。均需回到量測品質與正常下限判讀。</p>}</>
}
function Atlas({s,patch}:Props){
 const [hide,toggle]=useState(false),[layer,show]=useState(true),[open,load]=useState(false)
 const index=s.values[0]||0
 return <div><div className="pul-row"><button onClick={()=>toggle(!hide)}>{hide?'顯示':'隱藏'}標籤</button><button onClick={()=>show(!layer)}>切換肺葉層</button><button onClick={()=>patch({values:[(index+1)%4,0]})}>沿氣流下一站</button></div>
 <div className="pul-pair"><svg viewBox="0 0 350 256" aria-label="正面呼吸道示意圖">
 {layer&&<g stroke="var(--sea)" strokeWidth="2" fill="var(--wash)">
 <path d="M144 45 Q85 31 47 115 Q25 160 25 208 Q61 225 143 204 Q168 189 144 45Z"/>
 <path d="M201 45 Q245 32 283 111 Q310 167 315 215 L218 204 Q232 167 200 143Z"/>
 <path fill="none" d="M39 132L148 126M75 215L149 105M207 110L298 211"/>
 </g>}
 <path d="M174 16V78L102 125M174 78L246 120" stroke="#b0795b" strokeWidth="15" strokeLinecap="round" fill="none"/>
 <path fill="none" stroke="#b0795b" strokeWidth="6" d="M105 123L99 83M105 123L69 177M105 123L113 171M244 117L241 77M244 117L268 161M244 117L235 161"/>
 {[0,1,2,3,4].map(i=><circle key={i} cx={272+14*Math.cos(i*1.26)} cy={177+14*Math.sin(i*1.26)} r="10" fill="#edba94" stroke="#8c5036"/>)}
 {[[174,44],[125,102],[248,131],[273,179]].map(([x,y],i)=><g role="button" tabIndex={0} aria-label={'定位 '+(i+1)} key={i} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();patch({values:[i,0]})}}} onClick={()=>patch({values:[i,0]})}>
 <circle cx={x} cy={y} r="18" stroke="currentColor" strokeWidth={index===i?4:1} fill={index===i?'#fed18d':'white'}/>
 <text x={x} y={y+5} textAnchor="middle" style={{fill:'#123453'}}>{i+1}</text>
 {!hide&&<text x={i===0?201:i===1?52:270} y={i===0?35:i===1?76:i===2?103:217}>{lobes[i]}</text>}</g>)}
 <text x="25" y="249">病人右側　正面示意，非等比例</text>
 </svg><div><h3>第 {index+1} 站 · {hide?'由特徵回想':lobes[index]}</h3><p>{tissue[index]}</p>
 <p>右肺上、中、下三葉，左肺上、下兩葉。主支氣管 → 肺葉支氣管 → 肺段支氣管。臟層胸膜貼肺，壁層貼胸壁。</p>
 <p>右心室 → 肺動脈 → 肺泡周圍毛細血管 → 肺靜脈 → 左心房。</p></div></div>
 {!s.open&&<Trace index={index}/>}<button onClick={()=>load(!open)}>{open?'收合':'開啟'}胸腔 3D 圖譜</button>
 <p>BodyParts3D · 可旋轉、選取及隱藏構造。須先下載胸腔模型才能離線操作，未核對的構造不計分。真實切片請在圖庫核對原頁、遮罩與定位。</p>
 {open&&<RealAnatomy3DAtlas initialRegion="thorax"/>}</div>
}

const ranges=[[],[[100,1200,10],[0,400,10],[4,40,1],[10,200,5],[1,30,1]],[],Array(4).fill([0,10,.1]),[[10,100,1],[350,800,5],[30,60,1],[15,85,1],[.5,1.5,.05],[20,160,1]],[]]
function Zone({v,q,title}:{v:number;q:number;title:string}){
 const r=vq(v,q)
 return <div><b>{title} · {r.label} {r.ratio===null?'':fmt(r.ratio)}</b>
 <svg viewBox="0 0 290 146" role="img" aria-label={title+' 肺泡與血流示意'}>
 <circle cx="148" cy="72" r={25+v*2} fill="var(--wash)" stroke="var(--sea)" strokeWidth="3"/>
 <path d="M148 3v48" stroke="var(--sea)" strokeWidth={v+1} strokeDasharray={v?'':'3 4'}/>
 <path d="M53 78Q140 196 231 78" stroke="#c06747" fill="none" strokeWidth={q+1} strokeDasharray={q?'':'3 4'}/>
 <text x="6" y="26">通氣 {v}</text><text x="205" y="129">灌流 {q}</text>
 <text x="148" y="77" textAnchor="middle">{v?'↓':'×'}　{q?'→':'×'}</text>
 </svg></div>
}
export function dataOf(s:Session){return s.values.map(v=>v??NaN)}
export function result(s:Session){
 const [a,b,c,d,e,f,g,h,i,j,k]=dataOf(s)
 if(s.unit===1){
  const m=mechanics(a,b,c,d,e)
  return <><p>V̇E = {a} × {c} / 1000 = <b>{fmt(m.minute)} L/min</b>　V̇A = ({a} − {b}) × {c} / 1000 = <b>{fmt(m.alveolar)} L/min</b></p>
  <p>吸氣峰壓 {fmt(m.peak)} cmH₂O · 吸氣末彈性壓 {fmt(m.elastic)} cmH₂O · 時間常數 RC = {fmt(m.tau)} s</p>
  <div className="pul-grid">{(['v','flow','p'] as const).map((field,index)=><Curve key={field} pts={m.wave.map(z=>[z.t,z[field]])} x="時間 s" y={['容積 mL','流量 L/s','所需驅動壓 cmH₂O'][index]}/>)}
  <Curve pts={m.wave.map(z=>[z.p,z.v])} x="驅動壓 cmH₂O" y="容積 mL" close/>
  <Curve pts={m.wave.map(z=>[z.v,-z.flow])} x="容積 mL" y="呼氣向上 L/s" close/></div>
  <p>單室示意，指定平滑吸氣與指數呼氣，非用力肺功能實測。相對呼氣末，P = V/C + R × 流量。時間圖吸氣為正，環圖呼氣為正。{d<80?'順應性低，同容積需要較高彈性壓。':''}{e>5?'阻力提高，吸氣所需壓差增加。':''}為使容積回到基線，模型允許負驅動壓。</p></>
 }
 if(s.unit===2){
  const r=spirometry(a,b,c,d,s.values[4]??undefined,s.values[5]??undefined)
  if(g>e)throw Error('RV 不可大於 TLC')
  for(const v of [e,f,g,h,i,j,k])if(!Number.isNaN(v))check(v,'容量、參考值或擴散能力',0,120)
  return <><h3>{r.pattern}</h3><Loop key={JSON.stringify(s.values)} fvc={b} obstructed={r.ratio<c} small={b<4}/><ol>
   <li>FEV₁ {a} L，{k>0?a<k?'偏低':'未低':'未提供正常下限'}。FVC {b} L，{b<d?'偏低':'未低'}。</li>
   <li>FEV₁/FVC = {a} / {b} ≈ {fmt(r.ratio)}，{r.ratio<c?'低於':'未低於'} LLN {c}。依原值判斷。</li>
   <li>TLC {r.reduced===undefined?'資料不足':r.reduced?'低於正常下限，有限制成分':'未低於正常下限'}。</li>
   <li>RV {Number.isFinite(g)&&i>0?g>i?'高於上限，可提示氣體滯留，需再查 RV/TLC':'未高於上限':'資料不足'}。DLCO {h>0&&j>0?h<j?'偏低，需核對血紅素等校正':'未低':'資料不足'}。</li></ol>
   <p>使用符合年齡、身高等條件的參考下限 LLN（第 5 百分位）及上限 ULN。需先確認吹氣品質，數字只描述生理型態。</p></>
 }
 if(s.unit===3)return <><div className="pul-pair">{Zone({v:a,q:b,title:'肺泡 A'})}{Zone({v:c,q:d,title:'肺泡 B'})}</div>
 <p>箭頭代表通氣或血流，× 代表停止。線寬隨數值改變。相對全肺參考 0.8，A 區{!a&&!b?'既無通氣也無血流，無法相除':!a?'氣道完全阻塞，灌流仍在':!b?'灌流中斷，通氣浪費':a/b<.8?'通氣相對不足':a/b>.8?'通氣相對過多':'比例相符'}。區域比值不能直接平均推得 PaO₂。</p></>
 if(s.unit===4){
  const r=gases(a,s.mode?'fraction':'%',b,c,d,e,f)
  return <><h3>PAO₂ {fmt(r.alveolar)} · A–a {fmt(r.gradient)} mmHg</h3>
  <p>PAO₂ ≈ {s.mode?a:a/100} × ({b} − {c}) − {d}/{e}，再減去 PaO₂ {f}。假設肺泡與動脈二氧化碳相近。高吸入氧時簡式誤差增大。{r.gradient<0?'梯度為負，請複查採樣及公式假設。':'梯度需依年齡與吸入氧判讀。'}</p>
  <div className="pul-meter"><span style={{width:Math.min(100,100*r.alveolar/b)+'%'}}>肺泡</span><span style={{width:100*f/b+'%'}}>動脈</span></div>
  <p>條長為各氧分壓占當地氣壓的比例。選擇機轉僅提供定性比較，請自行改變條件觀察算例。</p>
  <p>{factors[g][1]}</p></>
 }
 return null
}

const presets=[
 [],
 [['基準',500,150,12,100,3],['快淺呼吸',250,150,24,100,3],['阻塞傾向',500,150,12,100,18],['限制傾向',350,150,18,40,3]],
 [['基準',3.2,4,.72,3.1,6,4.8,1.3,22,2.5,18,2.4],['阻塞',1.6,3.5,.72,3.1,6.8,4.8,3,20,2.5,18,2.4],['低 FVC',2,2.5,.72,3.1,null,4.8,null,17,2.5,18,2.4],['限制',2,2.5,.72,3.1,4,4.8,1.2,17,2.5,18,2.4]],
 [['基準',4,5],['低比值',1,5],['高比值',4,1],['阻塞氣道',0,5],['中斷灌流',4,0],['皆零',0,0]],
 [],cases.map((row,i)=>['病例 '+(i+1),...row])
]
export function oxygen(s:Session){
 const [,p,,pa,fi,,,pb,w,r]=dataOf(s)
 return gases(fi,s.mode?'fraction':'%',pb,w,p,r,pa)
}
export function steps(s:Session){
 const [ph,p,h,,,na,cl]=dataOf(s)
 const a=acid({ph,p,h})
 const list=[
  {title:'先看 pH',options:['酸血症','鹼血症','接近正常'],answer:a.direction,detail:'以 7.35–7.45 為本例範圍。'+a.why},
  {title:'哪一項最能描述變化？',options:['代謝性酸中毒','代謝性鹼中毒','呼吸性酸中毒','呼吸性鹼中毒','兩項均使 pH 往同向偏移','需比較多種假設'],answer:a.main.includes('合併')?'兩項均使 pH 往同向偏移':/^(代謝|呼吸)性/.test(a.main)?a.main:'需比較多種假設',detail:a.main}
 ]
 if(a.main==='代謝性酸中毒')list.push({title:'依 Winter 公式比較實際 PaCO₂',options:['低於預期','符合預期','高於預期'],answer:winter(h,p).judgment,detail:a.comp})
 else if(a.main.startsWith('呼吸性'))list.push({title:'代償較符合哪個時期？',options:['急性','慢性','無法唯一判斷'],answer:a.comp.includes('較符合急性')?'急性':a.comp.includes('較符合慢性')?'慢性':'無法唯一判斷',detail:a.comp})
 else if(a.main==='代謝性鹼中毒')list.push({title:'依本表估算，PaCO₂ 是否符合預期？',options:['符合預期','偏低','偏高','超出估算範圍'],answer:a.comp.includes('偏低')?'偏低':a.comp.includes('偏高')?'偏高':a.comp.includes('符合預期')?'符合預期':'超出估算範圍',detail:a.comp})
 else list.push({title:'僅憑 pH 能排除混合異常嗎？',options:['能','不能'],answer:'不能',detail:a.comp})
 let detail=''
 try{detail='不含鉀的 AG = '+na+' − ('+cl+' + '+h+') = '+gap(na,cl,h)+' mmol/L，未校正白蛋白。'}catch(e){detail='AG 缺件 · '+String(e)}
 try{
 const g=oxygen(s)
 list.push({title:'簡式下，肺泡與動脈何者較高？',options:['肺泡','動脈','相等'],answer:g.gradient>0?'肺泡':g.gradient<0?'動脈':'相等',
 detail:'PAO₂ ≈ '+(s.mode?dataOf(s)[4]:dataOf(s)[4]/100)+' × ('+s.values[7]+' − '+s.values[8]+') − '+p+'/'+s.values[9]+' = '+fmt(g.alveolar)+' mmHg。減去 PaO₂ 得 A–a '+fmt(g.gradient)+' mmHg，需考量年齡及吸入氧，負值需複查假設。'+detail})
 }catch(e){list.push({title:'能否算出可信的 A–a？',options:['能','缺件或參數錯誤'],answer:'缺件或參數錯誤',detail:String(e)+'。'+detail})}
 return list
}
function Blood({s,review}:{s:Session;review:boolean}){
 const [answers,pick]=useState<string[]>([])
 const all=steps(s)
 return <div>{all.slice(0,review?4:answers.length+1).map(({title,options,answer,detail},i)=>
 <section className="pul-step" key={i}><b>{i+1} · {title}</b>
 {review||answers[i]?<p>{review?'':answers[i]===answer?'命中。':'你選了「'+answers[i]+'」，請對照數值。'}{answer} · {detail}</p>:
 <div className="pul-row">{options.map(x=><button key={x} onClick={()=>pick([...answers,x])}>{x}</button>)}</div>}</section>)}</div>
}
export function Lab({s,patch,review=false}:{review?:boolean}&Props){
 const {unit:u,values:v}=s
 if(!u)return <Atlas s={s} patch={patch}/>
 let out
 try{
  if(u===5){steps(s);out=<Blood key={JSON.stringify([v,s.mode])} s={s} review={review}/>}
  else out=result(s)
 }catch(e){out=<p role="alert">{String(e)}。資料不足時不推論，請補值或改用其他情境。</p>}
 const fi=u===4?0:u===5?4:-1
 return <div>{!review&&<div className="pul-row">{presets[u].map(([name,...values])=>
 <button key={String(name)} onClick={()=>patch({values:[...values as (number|null)[],...v.slice(values.length)]})}>{u===3?'A · ':''}{name}</button>)}
 {fi>=0&&<button onClick={()=>patch({mode:+!s.mode,values:v.map((x,i)=>i===fi&&x!=null?+(x*(s.mode?100:.01)).toFixed(8):x)})}>FiO₂ 換成{s.mode?'百分比':'小數'}</button>}</div>}
 <div className="pul-inputs">{captions[u].map((label,i)=>{
 const update=(n:number|null)=>patch({values:v.map((x,j)=>i===j?n:x)})
 const range=fi===i&&s.mode?[.1,1,.01]:ranges[u][i]
 const title=i===fi&&s.mode?'FiO₂ 小數':label
 if(u===4&&i===6)return <label key={i}>{label}<select disabled={review} value={v[i]??0} onChange={e=>update(+e.target.value)}>{factors.map(([a],j)=><option key={a} value={j}>{a}</option>)}</select></label>
 return <div key={i}><label>{title}<input type="number" aria-label={title} readOnly={review} step="any" value={v[i]??''} onChange={e=>update(Number.isFinite(e.target.valueAsNumber)?e.target.valueAsNumber:null)}/></label>
 {range&&!review&&<input type="range" min={range[0]} max={range[1]} step={range[2]} aria-label={'調整 '+title} value={v[i]??range[0]} onChange={e=>update(+e.target.value)}/>}</div>})}</div>
 <div className="pul-out" aria-live="polite">{out}</div></div>
}
