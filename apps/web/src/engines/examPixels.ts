import {correctedFrame} from './pinCorrections'
import {pages,owner,pipeline,contains,audit,type Shape} from './occlusion'
import {digest} from './pageEvidence'
import {inspectFrame,labels} from './practiceAudit'
import {isHeld,type PracticeMask} from './practiceMasks'
import {keyFor} from './labReview'
import type {Spec,XY} from './atlasTargets'
import {computeBytesSha256} from './materialBlobSync'

export function toBlob(canvas:HTMLCanvasElement){
 return new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('無法建立遮字圖')),'image/png'))
}
export async function reviewedMasks(s:Spec){
 if(!/^[a-f0-9]{64}$/i.test(s.sha256))return {masks:[] as Shape[],revision:0}
 const id=await digest([owner(),s.sha256,1,pipeline]),entry=await pages.get(id)
 if(!entry||entry.image!==s.sha256||entry.owner!==owner())return {masks:[] as Shape[],revision:0}
 if(!entry.sealed||audit(entry.marks,entry.checks).length)throw Error('遮字草稿尚待核對，請在智慧遮字修正後重測')
 return {revision:entry.revision,masks:entry.marks.filter(m=>!m.ignore&&!m.labelOnly),corrected:entry.sourceReview?entry.marks:undefined}
}
export function fillShape(g:CanvasRenderingContext2D,m:Shape){
 const w=g.canvas.width,h=g.canvas.height
 g.beginPath()
 if(m.path){m.path.forEach(p=>g.lineTo(p.u*w,p.v*h));g.closePath()}
 else if(m.shape==='橢圓')g.ellipse((m.u+m.w/2)*w,(m.v+m.h/2)*h,m.w*w/2,m.h*h/2,0,0,2*Math.PI)
 else g.rect(m.u*w,m.v*h,m.w*w,m.h*h)
 g.strokeStyle=g.fillStyle='#152130';g.lineWidth=3;g.stroke();g.fill()
}
export async function raster(img:HTMLImageElement,masks:PracticeMask[]){
 const c=document.createElement('canvas')
 c.width=img.naturalWidth;c.height=img.naturalHeight
 const g=c.getContext('2d')!
 g.drawImage(img,0,0)
 g.fillStyle='#152130'
 for(const m of masks)fillShape(g,m)
 return toBlob(c)
}
export async function decoded<T>(blob:Blob,fn:(im:HTMLImageElement)=>Promise<T>,timeout=30000){
 const url=URL.createObjectURL(blob),im=new Image()
 let timer=0
 try{
  im.src=url
  return await Promise.race([im.decode().then(()=>fn(im)),new Promise<never>((_,fail)=>{timer=window.setTimeout(()=>fail(Error('處理逾時')),timeout)})])
 }finally{clearTimeout(timer);URL.revokeObjectURL(url)}
}
const cache=new WeakMap<Blob,{key:string;value:Promise<{blob:Blob;masks:PracticeMask[]}>}>()
export async function seal(s:Spec,tips:XY[]=[]){
 const b=s.imageBlob
 if(!b)throw Error('缺少原圖')
 const reviewed=await reviewedMasks(s)
 const key=JSON.stringify([owner(),keyFor(s),reviewed.revision,s.spotterSafety,s.hasEmbeddedAnswerText,s.answerMaskConfirmed])
 if(cache.get(b)?.key!==key){
  const value=decoded(b,async im=>{
   if(/^[a-f0-9]{64}$/i.test(s.sha256)&&await computeBytesSha256(new Uint8Array(await b.arrayBuffer()))!==s.sha256.toLowerCase())throw Error('原圖已改版')
   const {frame,result}=inspectFrame(s,im)
   if(s.spotterSafety?.correction&&reviewed.corrected)throw Error('已有智慧遮字核對，請在原編輯器更新')
   const r=correctedFrame(s,frame,result)
   // Only a newly inspected, explicitly signed version may supersede the
   // automatic rectangles. Every detector hit must still be accounted for.
   const adjusted=reviewed.corrected&&!audit(reviewed.corrected,r.masks).length
   if(isHeld(r.issue)&&!(adjusted&&!r.retry&&['excess','overlap','missing'].includes(r.issue)))throw Error(labels[r.issue])
   const manual=s.annotations.filter(m=>m.kind==='answer_mask').map(m=>({u:m.u,v:m.v,w:m.w!,h:m.h!}))
   const masks=adjusted?[...manual,...reviewed.masks]:[...r.masks,...reviewed.masks]
   if(r.arrows.some(a=>reviewed.masks.some(m=>contains(m,a))))throw Error(labels.overlap)
   return {blob:await raster(im,masks),masks}
  })
  cache.set(b,{key,value})
  value.catch(()=>{if(cache.get(b)?.value===value)cache.delete(b)})
 }
 const {masks,blob}=await cache.get(b)!.value
 if(tips.some(t=>masks.some(m=>t.u>=m.u-.003&&t.u<=m.u+m.w+.003&&t.v>=m.v-.003&&t.v<=m.v+m.h+.003)))throw Error(labels.overlap)
 return blob
}
