import {type Row,earned,stat,guess,date,median} from '../engines/coach'
const ratios=(n:number,d:number)=>d?n/d:0
export function Chapter({rows,title,start}:{rows:Row[];title:string;start:(r:Row[])=>void}){
 const a=rows.flatMap(r=>r.history),done=rows.filter(r=>r.last),due=rows.filter(r=>r.due&&Date.parse(r.due)<=Date.now()),eligible=rows.filter(r=>r.usable)
 const t=a.filter(x=>x.measured&&x.durationMs>0).map(x=>x.durationMs)
 return <article><div className="cbar"><b>{title}</b><button disabled={!eligible.length} onClick={()=>start(eligible)}>本章練習 · {eligible.length}</button></div>
 <meter min={0} max={1} value={ratios(a.filter(earned).length,a.filter(x=>x.creditType!=='bonus_all_credit').length)}/>
 <p>共 {rows.length} · 可練 {eligible.length} · 未見 {rows.length-done.length} · 已答 {done.length} · 曾錯 {rows.filter(r=>r.misses.length).length} · 猜對 {rows.filter(r=>r.history.some(guess)).length} · 到期 {due.length}</p>
 <small>正確 {stat(a)}　首次 {stat(done.map(r=>r.history[0]))}　延遲 {stat(rows.flatMap(r=>r.delayed))}　最近 {done.length?date(done.map(r=>r.last!.createdAt).sort().at(-1)!):'—'}　平均／中位 {t.length?(t.reduce((s,n)=>s+n,0)/t.length/1000).toFixed(1)+'／'+(median(t)/1000).toFixed(1)+' 秒':'—'}</small>
 </article>
}
