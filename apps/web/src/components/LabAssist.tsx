import {useState,useRef,useEffect} from 'react'
import {areas,chapters,queryCatalog,catalogSource,singleLink,type Chapter} from './grantCatalog'
import {readHints,checkVision,type Pin,type Sheet,type Hint} from './labVision'
const portal="https://clinicalcontext.lww.com/en/grants-dissection-videos"
const msg=(e:unknown)=>e instanceof Error?e.message:'操作失敗'
export function ChapterShelf({bind,links={}}:{bind?:(c:Chapter,url:string,title:string)=>Promise<void>;links?:Record<string,string>}) {
 const [q,Q]=useState(''),[area,A]=useState(-1),[status,S]=useState(''),[busy,B]=useState(false)
 const result=queryCatalog(q,area)
 return <div className="card stack-sm">
 <strong>Grant’s 解剖影片目錄 · {result.length} / {chapters.length}</strong>
 <p>依出版社章節與片長編目。中文及英文為搜尋詞。單片播放、片內構造與時間點須分別核對。 <a href={catalogSource} target="_blank" rel="noreferrer">目錄原文</a>　<a href={portal} target="_blank" rel="noreferrer">開啟 LWW</a></p>
 <div className="row"><input aria-label="搜尋章節" placeholder="心臟、消化道、heart、3.5" value={q} onChange={e=>Q(e.target.value)}/> <select value={area} aria-label="解剖區" onChange={e=>A(+e.target.value)}><option value={-1}>全部區域</option>{areas.map((v,i)=><option key={v} value={i}>{v}</option>)}</select></div>
 <div role="status">{status}</div>
 <div style={{maxHeight:345,overflow:'auto'}}>{!result.length&&'請改用較短的關鍵字或切換至全部區域。'}
 {result.map(c=><div key={c.id} style={{padding:'10px 4px',borderBottom:'1px solid #9aaab74d',display:'flex',flexWrap:'wrap',gap:10,alignItems:'center'}}>
 <b>{c.id}</b> <span style={{flex:'1 1 200px'}}>{c.zh} · {c.en}</span><span>{c.time}</span>
 {singleLink(links[c.id]||'')?<a href={singleLink(links[c.id])} target="_blank" rel="noreferrer">開啟已綁定連結</a>:bind?<button className="btn btn-sm" disabled={busy} type="button" onClick={async()=>{
 const url=prompt('在 LWW 播放本章後，貼上此章的永久連結。請勿貼登入、授權或分享憑證。')
 if(!url)return
 const safe=singleLink(url)
 if(!safe){S('請使用同一 LWW 專輯下獨立影片的 HTTPS 網址，不含查詢參數。其他格式請用原有手動新增功能。');return}
 const title=prompt('請輸入播放頁所示的正式片名')?.trim()
 if(!title||title.length>180)return
 B(true)
 try{await bind(c,safe,title);S('已綁定 '+c.id+'，內容仍待核對')}catch(e){S(msg(e))}finally{B(false)}
 }}>綁定單片</button>:<span>目錄</span>}</div>)}</div></div>
}
let cache:Sheet[]=[]
export function PinHelper({course,sha,blob,seeds=[],initial,onDraft}:{course?:import("../types/labModels").LabCourseId;sha:string;blob?:Blob;seeds?:Hint[];initial?:Sheet[];onDraft:(h:Hint,p:Pin)=>void}){
 const [pages,P]=useState(initial||cache),[url,U]=useState(''),[ai,V]=useState<Hint[]>([]),[idx,I]=useState(-1),[pos,X]=useState<Pin>(),[busy,B]=useState(false),[note,N]=useState(''),[zoom,Z]=useState(1)
 const img=useRef<HTMLImageElement>(null),req=useRef<AbortController|null>(null)
 useEffect(()=>{if(!blob)return;const u=URL.createObjectURL(blob);U(u);return()=>{URL.revokeObjectURL(u);req.current?.abort()}},[blob])
 const page=pages.find(p=>p.sha===sha)
 const hints=[...seeds,...(page?.labels||[]),...ai],h=hints[idx],b=h?.box
 const test=async(run:boolean)=>{
 if(busy||!img.current)return
 const c=new AbortController();req.current=c;B(true);N(run?'本機分析中…':'檢查視覺能力…')
 const t=setTimeout(()=>c.abort(),run?180000:10000)
 try{const results=await checkVision(run?img.current:undefined,c.signal,course)
 if(run){V(results);I(-1);X(undefined)}
 N(run?'本機提出 '+results.length+' 個待核對位置':'qwen3-vl:2b 支援看圖，尚未傳送圖片')}
 catch(e){N((c.signal.aborted?'已取消或逾時':msg(e))+'。請確認本機 11435、模型及瀏覽器權限。仍可使用標籤。')}
 finally{clearTimeout(t);B(false)}
 }
 return <div className="card stack-sm">
 <strong>切片半自動標註 · 僅產生待核對草稿</strong>
 {!initial&&<label>選擇本機 LabLabels.json（此分頁暫存） <input type="file" accept=".json" onChange={async e=>{
 const f=e.target.files?.[0];if(!f)return
 try{if(f.size>8e6)throw Error('索引過大')
 const a=readHints(await f.text());cache=a;P(a);I(-1);X(undefined);N('載入 '+a.length+' 筆影像索引')
 }catch(err){N(msg(err))}}}/></label>}
 <p>{page?page.unit+' · p.'+page.page+' · '+page.labels.length+' 個文字或位置候選':'尚無相符 SHA-256，請載入標籤索引或使用本機視覺模型。'} 選一個標籤，再點圖調整針尖。藍框只標出文字位置。</p>
 {url?<><div className="row">
 <select style={{maxWidth:'100%'}} aria-label="候選標註" value={idx} onChange={e=>{const i=+e.target.value;I(i);X(hints[i]?.pin)}}><option value={-1}>選擇標籤或針點（{hints.length}）</option>
 {hints.map((v,i)=><option key={i} value={i}>{i+1} · {v.pin?'◎ ':''}{v.zh} {v.name} · {v.from||'PDF'}</option>)}</select>
 <button type="button" className="btn btn-sm" onClick={()=>Z(zoom===1?2:1)}>{zoom===1?'放大 2 倍':'還原'}</button></div>
 <div style={{overflow:'auto',maxHeight:'60vh'}}><div style={{position:'relative',width:zoom*100+'%',cursor:'crosshair'}}><img ref={img} alt="待核對原圖" style={{display:'block',width:'100%'}} src={url} onClick={e=>{if(!h){N('請先選擇標籤');return}const r=e.currentTarget.getBoundingClientRect();X([(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height])}}/>
 {b&&<div style={{pointerEvents:'none',position:'absolute',outline:'2px solid #09f',left:b[0]*100+'%',top:b[1]*100+'%',width:b[2]*100+'%',height:b[3]*100+'%'}}/>}
 {pos&&<span style={{pointerEvents:'none',position:'absolute',left:pos[0]*100+'%',top:pos[1]*100+'%',transform:'translate(-50%,-50%)',width:16,height:16,border:'3px solid #e12b18',borderRadius:50,boxShadow:'0 0 0 2px white'}}/>}
 </div></div>
 <div className="row"><button className="btn btn-primary" type="button" disabled={!h||!pos} onClick={()=>{if(h&&pos)onDraft(h,pos)}}>帶入待核對草稿</button>
 <button type="button" className="btn" disabled={busy} onClick={()=>void test(false)}>測試本機視覺 AI</button>
 <button type="button" className="btn" disabled={busy} onClick={()=>void test(true)}>僅將此圖送至本機 11435</button>
 {busy&&<button type="button" onClick={()=>req.current?.abort()}>停止</button>}</div></>:<p>無本機原圖，請先取得授權檔案。</p>}
 <div role="status">{note}</div></div>
}
