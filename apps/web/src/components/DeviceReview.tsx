import {useEffect,useState} from 'react'
import {exchange,inbox,applyPacket,sheetKey,stage,drop,type Packet} from '../engines/maskExchange'
import {owner,type Sheet} from '../engines/occlusion'
import {download} from './CardExport'
const tasks=['核對兩端教材及私人學習帳號相同','兩端檢查同一筆作答，重送不新增精熟度','Windows 關機或服務停止，裝置離線重開圖庫','離線答題、訂正一個遮罩、重開續編','兩端各改一處，回線後接收並保留衝突兩版','缺圖保留提示，補同版原圖後人工重核','切換帳號，原帳戶圖版不可見','實筆畫框、掌觸及雙指平移縮放','橫直向切換，重開後位置不變']
export function DeviceReview({data,refresh}:{data:Sheet[];refresh:()=>Promise<unknown>}){
 const [device,pick]=useState('Windows'),[items,list]=useState<Packet[]>([]),[keys,assign]=useState<string[]>([])
 const [id,select]=useState(''),[ok,allow]=useState(false),[agree,accept]=useState(false),[note,tell]=useState(''),[busy,lock]=useState(false)
 const [scope]=useState(owner),key='ma-device-audit-157-'+scope
 const [results,save]=useState<Record<string,string>>(()=>JSON.parse(localStorage.getItem(key)||'{}'))
 const sheet=data.find(s=>s.id===id)||data[0]
 async function load(){
  const a=await inbox(),k=await Promise.all(data.map(sheetKey))
  if(owner()===scope){list(a);assign(k)}
 }
 useEffect(()=>{void load()},[data])
 useEffect(()=>{accept(false)},[sheet?.id,sheet?.revision])
 async function action(fn:()=>Promise<string>){
  lock(true)
  try{tell(await fn());await refresh();await load()}
  catch(e){tell((e as Error).message)}
  finally{lock(false)}
 }
 const labels=tasks.slice(0,device==='iPad Safari'?9:7)
 return <section>
 <h3>私人遮罩同步 · 選用</h3>
 <p>先在「同步設定」完成學習資料雙向測試。只透過本人 Drive 私人空間交換輪廓及版本指紋。圖像、原文、答案、位置名稱、授權與分數不隨本功能傳送。受限圖片請留在本機。</p>
 <fieldset disabled={busy}>
 <label><input type="checkbox" checked={ok} onChange={e=>allow(e.target.checked)}/>我已實際核對兩端學習事件，啟用本次私人同步</label>
 <div className="oc-row"><select aria-label="待傳圖版" value={sheet?.id||''} onChange={e=>select(e.target.value)}>{data.map(s=><option key={s.id} value={s.id}>{s.title} p.{s.page}</option>)}</select>
 <label><input type="checkbox" checked={agree} onChange={e=>accept(e.target.checked)}/>此頁有權同步遮罩且不受限制</label>
 <button disabled={!ok||!agree||!sheet} onClick={()=>void action(async()=>{await stage(sheet);return '已在本機排隊。連線後按接收及補傳。'})}>加入待傳</button>
 <button disabled={!ok} onClick={()=>void action(async()=>{const a=await exchange(AbortSignal.timeout(90000));return '已送出 '+a.sent+' · 接收 '+a.received+'。若仍有待傳項目，請檢查缺件或改版。'})}>接收及補傳</button></div>
 <p role="status">{note}</p>
 {items.map(p=>{
 const s=data[keys.indexOf(p.key)]
 return <div className="oc-row" key={p.id}>{s?s.title+' p.'+s.page:'缺同版原圖或目前未選入'} · {p.boxes.length} 框 · {p.id.slice(0,8)}
 {p.pending?<button onClick={()=>void action(async()=>{await drop(p.id);return '已移出待傳'})}>取消待傳</button>:
 <button disabled={!ok||!s} onClick={()=>void action(async()=>await applyPacket(p,s)?'已保留兩版。請在編輯核對合併草稿。':'輪廓已存在，未重複新增')}>保留兩版並合併為待核</button>}</div>
 })}
 </fieldset>
 <h3>真機驗收單</h3><p>請在實際裝置逐項操作。此處是本人填報，不能以視窗模擬代替。結果只保留裝置類型與項目狀態。</p>
 <select aria-label="實體裝置" value={device} onChange={e=>pick(e.target.value)}>{['Windows','iPad Safari','iPhone Safari'].map(x=><option key={x}>{x}</option>)}</select>
 {labels.map((label,i)=><label className="oc-row" key={i}>{label}
 <select value={results[device+i]||'待驗'} onChange={e=>{const r={...results,[device+i]:e.target.value};save(r);localStorage.setItem(key,JSON.stringify(r))}}>{['待驗','通過','失敗'].map(v=><option key={v}>{v}</option>)}</select></label>)}
 <button onClick={()=>download(new Blob([JSON.stringify({device,kind:'本人紀錄',items:labels.map((task,i)=>({task,result:['通過','失敗'].includes(results[device+i])?results[device+i]:'待驗'}))})],{type:'application/json'}),'MedAtlas-device-check.json')}>匯出去識別驗收資料</button>
 </section>
}
