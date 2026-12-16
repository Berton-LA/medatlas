import {useEffect,useMemo,useState} from 'react'
import {library,current,readBook,officePages,type Prepared} from '../engines/prepared'
import {computeBytesSha256} from '../engines/materialBlobSync'
import {locate} from '../engines/pageEvidence'

type Library=Awaited<ReturnType<typeof library>>
const isSlides=(row:Prepared)=>row.mime.includes('presentationml')||row.paths.some(name=>/\.pptx$/i.test(name))

// Search inside the existing account/folder boundary. Never copy the shelf to the general bank.
export function UnitShelf({concept}:{concept:string}){
 const [data,set]=useState<Library>(),[msg,note]=useState(''),[limit,more]=useState(6)
 const [shown,show]=useState<{hash:string;page:number;text:string}>()
 useEffect(()=>{
  let live=true,request=0
  async function update(){
   const n=++request
   try{
    const m=await library()
    if(live&&request===n)set(m)
   }catch{if(live&&request===n)set(undefined)}
  }
  void update()
  const change=()=>{set(undefined);show(undefined);void update()}
  window.addEventListener('storage',change)
  window.addEventListener('ma-shelf',update)
  const t=setInterval(()=>set(old=>old&&current(old)?old:undefined),500)
  return ()=>{live=false;clearInterval(t);window.removeEventListener('storage',change);window.removeEventListener('ma-shelf',update)}
 },[])
 const hits=useMemo(()=>data?.rows.flatMap(row=>row.mime==='application/pdf'||isSlides(row)?
  row.pages.flatMap((s,i)=>{const hit=locate(s,concept);return hit?[{row,page:i+1,excerpt:hit.quote}]:[]}):[])||[],[data,concept])
 if(!data||!current(data))return null
 const m=data
 async function verify(row:Prepared,page:number){
  show(undefined);note('正在確認本機原檔與頁次…')
  const blob=await readBook(m,row)
  const bytes=new Uint8Array(await blob.arrayBuffer())
  if(!current(m)||await computeBytesSha256(bytes)!==row.hash)throw Error('教材版本已變更')
  let text=''
  if(isSlides(row))text=(await officePages(bytes,true))[page-1]||''
  else{
   const {getDocument}=await import('pdfjs-dist')
   const task=getDocument({data:bytes})
   const pdf=await task.promise
   try{
    const p=await pdf.getPage(page)
    text=(await p.getTextContent()).items.map(s=>'str' in s?s.str:'').join(' ')
   }finally{await task.destroy()}
  }
  if(!current(m)||!locate(text,concept))throw Error('原頁無法確認，請重新整理或核對')
  note('');show({hash:row.hash,page,text})
 }
 return <details><summary>自動入庫教材 · {hits.length} 頁候選</summary>
 <p>只使用目前帳號及核准資料夾。請核對課程範圍，不計分。以下顯示原頁文字層，圖形請查原檔。</p>
 {hits.slice(0,limit).map(({row,page,excerpt})=><div className="unit-proof" key={row.id+'-'+page}>
 <b>{row.paths[0].split(/[\\/]/).pop()} · {isSlides(row)?'投影片 ':'PDF p.'}{page}</b>
 <small>版本 {row.hash.slice(0,12)} · {row.offline?'原檔已離線保存':'索引可讀，原檔需重連'}</small>
 <p>{excerpt}</p>
 <button onClick={()=>void verify(row,page).catch(()=>note('無法驗證原頁，請確認連線、版本和授權。'))}>核驗並讀取原頁文字</button>
 {shown?.hash===row.hash&&shown.page===page&&<blockquote>{shown.text}</blockquote>}
 </div>)}
 {hits.length>limit&&<button onClick={()=>more(limit+12)}>更多入庫教材</button>}
 <output>{msg}</output></details>
}
