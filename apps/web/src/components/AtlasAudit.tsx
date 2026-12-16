import {useEffect,useRef,useState} from 'react'
import {type Analysis,sha} from '../engines/atlasScan'
import {distinct,key,type Spec,type Item,type Target} from '../engines/atlasTargets'
import {allowedImage} from '../engines/labReview'

type Row={file:string;hash?:string;status:string;size?:string;vision:string;drafts:number;verified:number}
export function Audit({images,results,formal,pending}:{images:Spec[];results:Analysis[];formal:Item[];pending:Target[]}){
 const [rows,save]=useState<Row[]>([]),[progress,show]=useState(''),[busy,run]=useState(false)
 const token=useRef(0)
 useEffect(()=>()=>{token.current++},[])
 async function audit(){
  const id=++token.current,seen=new Set<string>(),list:Row[]=[]
  run(true);save([])
  for(const s of images){
   if(token.current!==id)return
   show('讀取中 '+(list.length+1)+' / '+images.length)
   const a=results.find(v=>v.specimenId===s.id)
   const row:Row={file:s.sourceMaterialTitle,status:'缺圖',vision:a?.error?'失敗':a?.complete?a.targets.length?'有候選':'無候選':a?'未完成':'未分析',
    drafts:pending.filter(p=>p.specimenId===s.id).length,verified:distinct(formal.filter(v=>v.s.id===s.id).map(v=>key(v.p))).length}
   if(s.imageBlob){
    const im=new Image(),url=URL.createObjectURL(s.imageBlob)
    try{
     im.src=url;await im.decode()
     row.size=im.naturalWidth+' × '+im.naturalHeight
     const hash=await sha(s.imageBlob)
     row.hash=hash
     row.status=hash!==s.sha256?.toLowerCase()?'版本不符':!allowedImage(s)?'不適合出題':seen.has(hash)?'重複':'可讀'
     seen.add(hash)
    }catch{row.status='無法讀取'}finally{URL.revokeObjectURL(url);im.removeAttribute('src')}
   }
   list.push(row)
  }
  if(token.current!==id)return
  save(list);run(false)
  show('共 '+list.length+' 筆 · 可解碼 '+list.filter(v=>v.size).length+' 張 · 不重複圖檔 '+seen.size+' 張 · 無候選 '+list.filter(v=>v.vision==='無候選').length+' 張 · 未分析 '+list.filter(v=>v.vision==='未分析').length+' 張')
 }
 function download(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'}))
  const a=document.createElement('a');a.href=url;a.download='MedAtlas-gallery-audit.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000)
 }
 return <details><summary>原圖完整性與候選清單</summary>
  <p>依上方選取的圖庫逐張解碼，比對 SHA-256。清單只含檔名、版本及統計，不含原圖。結果為按下檢查時的快照。</p>
  <div className="atl-row"><button disabled={!images.length||busy} onClick={()=>void audit()}>檢查圖庫 {images.length} 筆</button>
   {busy&&<button onClick={()=>{token.current++;run(false);show('已停止')}}>停止檢查</button>}
   {!!rows.length&&<button onClick={download}>下載本機檢查清單</button>}
   <output>{progress}</output></div>
  {!!rows.length&&<div style={{overflow:'auto',maxHeight:'24rem'}}><table><thead><tr><th>檔名</th><th>原圖</th><th>分析</th><th>待核</th><th>已核對構造</th></tr></thead>
   <tbody>{rows.map((r,i)=><tr key={i}><td>{r.file}</td><td>{r.status} {r.size}</td><td>{r.vision}</td><td>{r.drafts}</td><td>{r.verified}</td></tr>)}</tbody></table></div>}
 </details>
}
