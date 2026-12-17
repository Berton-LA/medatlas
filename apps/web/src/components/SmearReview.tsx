import {useEffect,useRef,useState} from 'react'
import {owner} from '../engines/occlusion'
import {fieldPrompt,fieldFormat,fieldResult,type FieldResult} from '../engines/smearReview'
import {decoded} from '../engines/examPixels'
import {modelVersion} from '../engines/atlasScan'
import {visionPost} from './VisionConnection'

const labels={unclear:'證據不足，暫不判定',smear:'血液抹片候選',other:'其他圖種候選'}
type Model='qwen3-vl:2b'|'qwen3-vl:4b'
export function SmearReview(){
 const [scope]=useState(owner)
 const [model,select]=useState<Model>('qwen3-vl:2b')
 const job=useRef<AbortController|null>(null)
 const [file,pick]=useState<File>(),[image,show]=useState(''),[msg,say]=useState('')
 const [answer,set]=useState<FieldResult>(),[busy,lock]=useState(false)
 useEffect(()=>()=>job.current?.abort(),[])
 async function run(){
  if(!file||job.current||scope!==owner())return
  const c=job.current=new AbortController(),{signal}=c
  const start=performance.now()
  set(undefined);show('');lock(true);say('核對本機模型…')
  try{
   if(!/^image\/(png|webp|jpeg)$/.test(file.type)||file.size>25000000)throw Error('請使用 25 MB 內的 PNG、WebP 或 JPEG')
   const digest=await modelVersion(model,signal)
   const {frame,input,preview}=await decoded(file,async im=>{
    const w=im.naturalWidth,h=im.naturalHeight
    if(Math.min(w,h)<190||w*h>36000000)throw Error('圖片尺寸不適合，請改用局部清晰影像')
    const draw=(size:number)=>{
     const cv=document.createElement('canvas'),k=Math.min(1,size/Math.max(w,h))
     cv.width=Math.round(w*k);cv.height=Math.round(h*k)
     const ctx=cv.getContext('2d')!
     ctx.drawImage(im,0,0,cv.width,cv.height)
     return {cv,ctx}
    }
    const {cv,ctx}=draw(1800)
    const frame=ctx.getImageData(0,0,cv.width,cv.height)
    if(Math.min(frame.width,frame.height)<190)throw Error('長寬比例過大，請另選清晰的未標註視野')
    return {frame,input:draw(336).cv.toDataURL().split(',')[1],preview:cv.toDataURL()}
   })
   signal.throwIfAborted()
   if(scope!==owner())throw Error('帳號已切換')
   show(preview);say('本機判讀中…')
   const r=await visionPost(model,'generate',{raw:true,think:false,prompt:fieldPrompt,images:[input],format:fieldFormat,
    options:{temperature:0,num_predict:66,stop:['<|im_end|>'],num_ctx:2048,num_thread:5}},signal,n=>say('已收到 '+n+' 字元，等待完整結果…'))
   if(!r.done||r.model!==model||r.done_reason!=='stop'||!r.response||digest!==await modelVersion(model,signal))throw Error('模型或回應不完整，已拒答')
   const result=fieldResult(JSON.parse(r.response),frame)
   signal.throwIfAborted()
   if(scope!==owner())throw Error('帳號已切換')
   set(result);say('完成 · '+((performance.now()-start)/1000).toFixed(1)+' 秒')
  }catch(e){say(signal.aborted?'已取消，可重試':e instanceof SyntaxError?'回應格式有誤，已拒答':e instanceof Error?e.message:'影像無法判讀')}
  finally{job.current=null;lock(false)}
 }
 if(scope!==owner())return <p>帳號已切換，請重新開啟</p>
 return <section className="card stack-sm">
 <h2>血液抹片 · 本機交叉檢查</h2>
 <p>限無標字單一視野。全圖交由本機 Qwen 分類，另由瀏覽器依染色形態找出疑似白血球區域。小於同一視野最大候選框面積四分之一的區塊不標示，可能漏掉小目標。遇到衝突保留疑問，無法鑑定細胞亞型。僅供練習，不寫入圖庫或成績。</p>
 <label>選取未標註影像<input type="file" accept="image/png,image/webp,image/jpeg" disabled={busy} onChange={e=>{pick(e.target.files?.[0]);set(undefined);show('');say('')}}/></label>
 <div className="study-tools">
 <select aria-label="抹片模型" value={model} disabled={busy} onChange={e=>{select(e.target.value as Model);set(undefined);show('');say('')}}><option>qwen3-vl:2b</option><option>qwen3-vl:4b</option></select>
 <button disabled={!file||busy} onClick={()=>void run()}>送到本機 11435 判讀</button>
 {busy&&<button onClick={()=>job.current?.abort()}>取消判讀</button>}</div>
 <p role="status">{msg}</p>
 {answer&&<div><strong>交叉檢查 · {labels[answer.kind]}</strong>
 <p>Qwen 初判 · {labels[answer.raw]}。染色候選框 {answer.regions.length} 個。{answer.kind==='smear'&&(answer.aligned?'模型座標落在候選區中。':'模型未提供吻合座標，框僅來自染色分析。')}</p></div>}
 {image&&<div style={{position:'relative',maxWidth:760}}><img src={image} style={{display:'block',width:'100%'}} alt="本機視野與疑似區域"/>
 {answer?.regions.map((r,i)=><span key={i} style={{position:'absolute',left:r.u*100+'%',top:r.v*100+'%',width:r.w*100+'%',height:r.h*100+'%',outline:'2px solid #006752',boxShadow:'0 0 0 4px white'}}/>)}</div>}
 </section>
}
