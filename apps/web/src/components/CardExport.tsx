import {useState} from 'react'
import {plan,owner,save,valid,type Mark,type Sheet} from '../engines/occlusion'
import {Face} from './MaskStudy'
export function download(blob:Blob,name:string){
 const a=document.createElement('a'),url=URL.createObjectURL(blob)
 a.href=url;a.download=name;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),60000)
}
export function CardExport({data,refresh}:{data:Sheet[];refresh:()=>Promise<unknown>}){
 const [ok,agree]=useState(false),[i,pick]=useState(0),[msg,tell]=useState(''),[busy,lock]=useState(false)
 const {cards,pending}=plan(data,0),card=cards[i]
 async function apkg(){
  lock(true)
  try{
   const {anki}=await import('../engines/ankiExport')
   download(await anki(cards),'MedAtlas.apkg');tell('已產生本機 Anki 套件')
  }catch{tell('匯出失敗，請確認原圖完整、儲存空間與本機匯出元件')}
  finally{lock(false)}
 }
 function transfer(){
  const list=data.map(({image,marks,page,sha,kind,revision})=>({image,marks,page,sha,kind,revision}))
  download(new Blob([JSON.stringify({format:'ma-private-masks-1',list})]),'MedAtlas-private.json')
 }
 async function load(f:File){
  let accepted=0
  try{
   if(f.size>10000000)throw Error()
   const input=JSON.parse(await f.text())
   if(input.format!=='ma-private-masks-1')throw Error()
   for(const row of input.list){
    const current=data.find(x=>x.image===row.image&&x.sha===row.sha&&x.page===row.page)
    if(!current||current.owner!==owner()||current.sealed||current.revision!==1||current.marks.some(m=>m.verified)||row.marks.length>500)continue
    const marks:Mark[]=row.marks.map((m:Mark)=>{
     if(!valid(m)||typeof m.name!=='string'||typeof m.id!=='string'||m.target&&!valid(m.target))throw Error()
     return {...m,verified:false,reason:'私人移轉，請重新核對',concept:undefined}
    })
    await save({...current,marks,sealed:false,kind:String(row.kind)})
    accepted++
   }
   tell('移轉 '+accepted+' 頁 · 缺原圖、不同版本或有訂正的項目已保留')
  }catch{tell('無法匯入，請選本機遮罩檔')}
  await refresh()
 }
 return <article><b>正反面預覽 · 已核准 {cards.length} 張 · 待核或異常排除 {pending} 頁</b>
 {card&&<><Face key={card.items[0].id} s={card.s} items={card.items} mode={0}/><p>{card.items[0].name} · {card.items[0].clue}</p>
 <button onClick={()=>pick((i+1)%cards.length)}>下一張預覽</button></>}
 <label><input type="checkbox" checked={ok} onChange={e=>agree(e.target.checked)}/>本人有權匯出這些圖像、答案及註記，僅限私人使用</label>
 <button disabled={!ok||busy||!cards.length} onClick={apkg}>匯出 .apkg</button>
 <details><summary>裝置間私人移轉</summary>
 <p>僅供本人離線移轉，包含未核草稿、答案和座標，不包含影像。請在另一台先匯入相同原圖，僅套用於未訂正初稿，仍須重核。</p>
 <button disabled={!ok} onClick={transfer}>下載私人遮罩 JSON</button>
 <input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f)}}/></details>
 {msg}</article>
}
