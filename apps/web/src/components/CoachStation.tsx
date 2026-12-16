import {useState} from 'react'
import {db} from '../db/medatlasDb'
import {maskVersion,safeForNewTarget} from '../engines/labReview'
import {type Item,names,usable} from '../engines/atlasTargets'
import {sha} from '../engines/atlasScan'
import {Exporter,QuickNotes} from './CoachNotes'
import {type Journal} from '../engines/coach'

export function StationNotes({item,prompt,answer}:{item:Item;prompt:string;answer:string}){
 const {s,p,original}=item
 const id='ospe-'+s.id+'-'+p.id
 const [image,show]=useState(''),[msg,tell]=useState('')
 async function render(){
  try{
   const spec=await db.labSpecimens.get(s.id)
   if(!spec?.imageBlob||s.sha256!==spec.sha256||spec.updatedAt!==s.updatedAt||maskVersion(s)!==maskVersion(spec)||!safeForNewTarget(spec)||await sha(spec.imageBlob)!==spec.sha256)throw Error('請先核對原圖與遮罩')
   const mat=s.sourceMaterialId&&await db.materials.get(s.sourceMaterialId)
   if(mat?!['personal_authored','open_licensed'].includes(mat.classification||''):s.sourceType!=='local_upload')throw Error('僅開放自製或公開授權教材')
   if(original?(await db.labOspeQuestions.get(p.linkedQuestionId!))?.updatedAt!==p.updatedAt:!usable(spec,p)||(await db.labExtendedSpotterPoints.get(p.id))?.updatedAt!==p.updatedAt)throw Error('請重新核對考點')
   const bitmap=await createImageBitmap(spec.imageBlob)
   const cv=document.createElement('canvas')
   const scale=Math.min(1,1280/Math.max(bitmap.width,bitmap.height))
   const w=cv.width=Math.round(bitmap.width*scale),h=cv.height=Math.round(bitmap.height*scale)
   const ctx=cv.getContext('2d')!
   ctx.drawImage(bitmap,0,0,w,h);bitmap.close()
   ctx.fillStyle='#172332'
   for(const r of spec.annotations)if(r.kind==='answer_mask'&&r.w&&r.h)ctx.fillRect(w*r.u-1,h*r.v-1,w*r.w+2,h*r.h+2)
   if(!prompt.includes('找出'))for(const t of p.points){
    ctx.beginPath();ctx.arc(w*t.u,h*t.v,Math.max(6,w/85),0,Math.PI*2)
    ctx.strokeStyle='white';ctx.lineWidth=6;ctx.stroke();ctx.strokeStyle='#c22a40';ctx.lineWidth=3;ctx.stroke()
   }
   tell('');show(cv.toDataURL('image/jpeg',.9))
  }catch(e){tell(String(e))}
 }
 return <div className="coach"><QuickNotes id={id} station={{image:s.id,point:p.id,title:names(p).join(' / '),course:s.courseId}}/>
 <details><summary>匯出已授權的跑台題</summary>
 <button onClick={()=>void render()}>確認有權製作個人複習教材並預覽</button>{msg}
 {image&&<><img loading="lazy" src={image} style={{maxHeight:260}} alt="遮罩預覽"/>
 <Exporter cards={()=>[{title:'跑台 · '+s.courseId,front:prompt,back:answer+'\n'+(p.identificationClues||'詳解待補充'),image}]}/></>}</details></div>
}
export function TaggedStations({j,tags,exclude,either,open}:{j:Journal;tags:string[];exclude:string[];either:boolean;open:(course:string)=>void}){
 const valid=[...j.notes.entries()].filter(([,n])=>{
  if(!n.station)return false
  const has=(name:string)=>j.tags.some(t=>t.name===name&&n.manual.includes(t.id))
  return !exclude.some(has)&&(!tags.length||(either?tags.some(has):tags.every(has)))
 })
 if(!valid.length)return null
 return <details><summary>已標記的跑台考點 · {valid.length}</summary>{valid.map(([id,n])=><p key={id}><button onClick={()=>open(n.station!.course)}>{n.station!.title} · 前往本科圖庫</button> {n.text}<QuickNotes id={id}/></p>)}</details>
}
