import {featureBank} from './imageLayers'
import {runtimeAsset} from './runtimeAsset'
import {reviewNuclei} from './nucleus'
import {parallelViews} from './parallelViews'
import {stableStain} from './stainConsensus'
import {corroborated,multiReference} from './multiReference'
import {cellReview,fieldConsensus} from './fieldConsensus'
import {sourceFor,compatibleSource} from './tissuePack'
import {microFocus} from './microFocus'
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import {models,libraries,findings} from './tissueStore'
import {matchSlides} from './atlasReference'
import {sha,partition,citations,texture,fingerprint} from './atlasScan'
import {computeImageDHash64} from './labAtlasEngine'
import {inspectFrame} from './practiceAudit'
import {isHeld} from './practiceMasks'
import {safeForNewTarget,covers,allowedImage} from './labReview'
import {validBox} from './ospeScope'
import {db} from '../db/medatlasDb'
import type {Spec,Rect} from './atlasTargets'
import {weights,url,version,type Library,type View,type Finding,fields,vector,titleLabels,excludeRefs,rank,supplement,candidate,currentFinding} from './tissueMatch'

type Progress=(message:string)=>void
let session:ort.InferenceSession|undefined
async function verify(blob:Blob){
 if(blob.size!==24451943||await sha(blob)!==weights)throw Error('模型版本或檔案校驗不符')
}
export async function install(signal:AbortSignal,file?:File){
 let blob:Blob
 if(file)blob=file
 else{
  const r=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(120000)]),credentials:'omit',referrerPolicy:'no-referrer'})
  if(!r.ok)throw Error('下載失敗，請改從檔案載入')
  blob=await r.blob()
 }
 await verify(blob);signal.throwIfAborted()
 await models.put({id:weights,blob})
}
let preparing:Promise<ort.InferenceSession>|undefined
function model(){
 if(!preparing)preparing=loadModel().finally(()=>{preparing=undefined})
 return preparing
}
async function verifiedWeights(){
 const local=await models.get(weights)
 if(!local)throw Error('請先準備模型')
 await verify(local.blob)
 return local.blob
}
export async function preflight(signal:AbortSignal,show:Progress){
 const url=new URL(wasm,document.baseURI).href
 show('驗證已安裝權重 24.45 MB')
 await verifiedWeights()
 const data=await runtimeAsset(url,signal,show,true)
 signal.throwIfAborted()
 show('正在初始化本機運算，無需上傳圖片')
 const ok=await parallelViews(3,()=>new Float32Array(224*224*3),verifiedWeights,url,signal,async()=>data)
 signal.throwIfAborted()
 if(!ok)await model()
 signal.throwIfAborted()
 return '離線運算檔已就緒 · '+(ok?'並行':'循序')+' · 另需本機講義索引，請在離線前重開實測'
}
async function loadModel(){
 if(session)return session
 const blob=await verifiedWeights()
 ort.env.wasm.numThreads=1
 ort.env.wasm.wasmBinary=await (await runtimeAsset(wasm,AbortSignal.timeout(60000))).arrayBuffer()
 session=await ort.InferenceSession.create(new Uint8Array(await blob.arrayBuffer()),{executionProviders:['wasm']})
 return session
}
async function describe(img:ImageBitmap,rects:Rect[],signal:AbortSignal,masks:Rect[]=[]){
 const n=224,size=n*n,cv=document.createElement('canvas')
 cv.width=cv.height=n
 const ctx=cv.getContext('2d',{willReadFrequently:true})!
 ctx.imageSmoothingQuality='high'
 const pixels=(rect:Rect)=>{
  signal.throwIfAborted()
  const {u,v,w,h}=rect
  ctx.fillStyle='#808080';ctx.fillRect(0,0,n,n)
  ctx.drawImage(img,u*img.width,v*img.height,w*img.width,h*img.height,0,0,n,n)
  for(const m of masks)ctx.fillRect(n*(m.u-u)/w,n*(m.v-v)/h,n*m.w/w,n*m.h/h)
  const x=ctx.getImageData(0,0,n,n).data,data=new Float32Array(3*size)
  for(let c=0;c<3;c++)for(let i=0;i<size;i++)data[c*size+i]=(x[i*4+c]/255-[.485,.456,.406][c])/[.229,.224,.225][c]
  return data
 }
 const tensors=await parallelViews(rects.length,i=>pixels(rects[i]),verifiedWeights,new URL(wasm,document.baseURI).href,signal)
 if(tensors)return rects.map((rect,i)=>({rect,vec:vector(tensors[i])}))
 const net=await model()
 const out:View[]=[]
 for(const rect of rects){
  const t=new ort.Tensor('float32',pixels(rect),[1,3,n,n])
  try{
   const y=await net.run({pixel_values:t})
   try{signal.throwIfAborted();out.push({rect,vec:vector(y.last_hidden_state.data as Float32Array)})}
   finally{Object.values(y).forEach(v=>v.dispose())}
  }finally{t.dispose()}
  await new Promise(r=>setTimeout(r,0))
 }
 return out
}
export async function indexBook(file:File,images:Spec[],signal:AbortSignal,progress:Progress){
 const scope=partition(images[0].courseId),book=await sha(file)
 const lib:Library={id:book,scope,book,file:file.name,version,pages:[],refs:[],revision:crypto.randomUUID()}
 const lines:{page:number;lines:string[]}[]=[],cache=new Map<string,View[]>()
 const matched=await matchSlides(file,images,progress,async p=>{
  signal.throwIfAborted()
  lines.push({page:p.page,lines:p.lines})
  lib.pages.push({page:p.page,title:p.lines.slice(0,2).join(' ').slice(0,100),label:'',images:p.images.map(({hash,spots})=>({hash,spots}))})
  for(const {hash,blob} of p.images){
   const img=await createImageBitmap(blob).catch(()=>null)
   if(!img)continue
   try{
    if(Math.min(img.width,img.height)<190)continue
    const perceptual=await computeImageDHash64(blob)
    if(!perceptual)continue
    const views=cache.get(hash)||await describe(img,fields.slice(0,2),signal)
    cache.set(hash,views)
    lib.refs.push({id:hash+'-'+p.page,book,file:file.name,page:p.page,hash,perceptual,views,label:''})
   }finally{img.close()}
  }
 })
 if(!lib.refs.length)throw Error('未找到可供比對的圖片')
 const labels=titleLabels(lines)
 lib.pages.forEach((p,i)=>{p.label=labels[i]})
 lib.refs.forEach(r=>{r.label=lib.pages.find(p=>p.page===r.page)!.label})
 signal.throwIfAborted()
 await libraries.put(lib)
 await citations.bulkPut(matched)
 return lib
}
// Reuse only completed, ungraded findings for identical pixels, annotations and
// reference revision. No source image, GPU tensor or approved score in this cache.
const recent=new WeakMap<Library,Map<string,Pick<Finding,'match'|'citation'|'targets'|'recheck'|'reason'>>>()
export async function scan(s:Spec,lib:Library,signal:AbortSignal,f:Finding){
 signal.throwIfAborted()
 const blob=s.imageBlob!,hash=await sha(blob)
 if(!allowedImage(s)||s.sha256?.toLowerCase()!==hash)throw Error('原圖版本或用途不符')
 signal.throwIfAborted()
 const key=JSON.stringify([weights,lib.revision,s.id,hash,fingerprint(s),s.hasEmbeddedAnswerText,s.answerMaskConfirmed,s.isReferenceOnly,s.spotterSafety,s.annotations,s.updatedAt])
 const pool=recent.get(lib)??new Map()
 recent.set(lib,pool)
 const saved=pool.get(key)
 if(saved){Object.assign(f,structuredClone(saved));return}
 await infer(s,lib,signal,f,blob,hash)
 signal.throwIfAborted()
 if(pool.size>=48)pool.delete(pool.keys().next().value!)
 const {match,citation,targets,recheck,reason,algorithm}=f
 pool.set(key,structuredClone({match,citation,targets,recheck,reason,algorithm}))
}
async function infer(s:Spec,lib:Library,signal:AbortSignal,f:Finding,blob:Blob,hash:string){
 const img=await createImageBitmap(blob),original=new Image(),src=URL.createObjectURL(blob)
 try{
  original.src=src;await original.decode()
  // Keep the embedding preprocessing matched to the frozen reference vectors.
  // Display-only letter heuristics are deliberately not diagnostic features.
  const {frame,result}=inspectFrame(s,original,undefined,false),q=texture(frame,fields[0])
  if((isHeld(result.issue)&&!safeForNewTarget(s))||s.spotterSafety?.safe===false||q.contrast<7||Math.min(img.width,img.height)<190){
   f.reason='請檢查遮罩、影像品質及解析度';return
  }
  const masks:Rect[]=[...s.annotations.filter(m=>m.kind==='answer_mask') as Rect[],...(safeForNewTarget(s)?[]:result.masks),
   ...result.arrows.map(a=>({u:a.x,v:a.y,w:a.w,h:a.h}))].filter(validBox)
  const auto=safeForNewTarget(s)?[]:result.masks
  const hard=masks.filter(m=>!auto.includes(m))
  const localOnly=q.edge<1.4
  const stain=!s.hasEmbeddedAnswerText&&lib.refs.some(r=>r.auxiliary)?
   stableStain(frame,hard,auto):{cells:[],blue:false}
  const qualityReason='請檢查遮罩、影像品質及解析度'
  // Quiet background: only a locally sharp, multiply corroborated smear
  // can be considered. No change to the underlying safety/marking gate.
  if(localOnly&&(stain.cells.length<2||masks.length||isHeld(result.issue)||q.contrast<15)){
   f.reason=qualityReason;return
  }
  const dh=await computeImageDHash64(blob)
  if(!dh)throw Error('無法確認影像指紋')
  const bank=excludeRefs(lib,hash,dh),all=bank.filter(r=>!r.auxiliary),refs=all.filter(r=>!r.extension)
  const views=await featureBank(hash,fields,masks,signal,()=>describe(img,fields,signal,masks))
  let match=rank(views,refs),dual=false
  // Class retrieval only. A detached PPTX with no declared embedded labels can
  // corroborate an unusually strong masked consensus. Never use this as a pin.
  if(match?.reason==='相似度不足'&&match.score>=.72&&match.score-match.other>=.1&&match.votes===views.length&&
    !s.hasEmbeddedAnswerText&&!s.annotations.some(m=>m.kind==='answer_mask')&&masks.length&&
    lib.pages.some(p=>p.images.some(im=>im.hash===hash&&im.spots.some(a=>a.kind==='arrow')))){
   const check=rank(await describe(img,fields,signal),refs)
   if(check&&!check.reason&&check.label===match.label&&check.votes===views.length&&check.score-check.other>=.1){
    match={...check,rect:match.rect};dual=true
   }
  }
  // Resolve an ambiguous lead only after a separate multiscale review of three matrix regions.
  const allowZoom=lib.pack&&match?.label==='Hyaline cartilage'&&match.reason==='前兩類過於接近'&&
   match.votes>=10&&match.score>=.8&&!s.hasEmbeddedAnswerText
  let zoomed=false
  if(allowZoom&&match){
   const seeds=microFocus(frame,match.label,masks)
   if(seeds.length===3){
    const rois=seeds.flatMap(({rect:r})=>[.32,.46,.6].map(d=>{
     const w=d*Math.min(img.height/img.width,1),h=d*Math.min(img.width/img.height,1)
     return {u:Math.max(0,Math.min(1-w,r.u+r.w/2-w/2)),v:Math.max(0,Math.min(1-h,r.v+r.h/2-h/2)),w,h}
    }))
    const check=rank(await describe(img,rois,signal,masks),refs,true)
    f.recheck=check
    if(check&&!check.reason&&check.label===match.label&&check.votes>=8){
     match=check;zoomed=true
    }
   }
  }
  let ref=refs.find(r=>r.id===match?.ref)
  // Additional views of one photograph never constitute independent specimens.
  let peaks=match&&!match.reason&&ref&&!s.hasEmbeddedAnswerText?microFocus(frame,match.label,masks):[]
  if(match&&!match.reason&&lib.pack){
   const extra=ref?.id.startsWith('pack-')
   if(extra&&!['Hyaline cartilage','Elastic cartilage','Ground bone'].includes(match.label)&&(match.votes<10||match.score-match.other<.05))match.reason='跨講義需更多組織特徵支持'
   else if(match.votes<8)match.reason='跨講義視野共識不足'
   else if(extra&&match.label==='Hyaline cartilage'&&!peaks.length)match.reason='未確認密集軟骨陷窩形態'
   else if(extra&&match.label==='Decalcified bone')match.reason='脫鈣骨與其他組織需人工鑑別'
  }
  const extra=supplement(views,all)??(match?.reason?fieldConsensus(views,all):undefined)
  if(extra){
   if(match&&!match.reason&&match.label!==extra.label)match.reason='兩組特徵判讀衝突，須人工確認'
   else if(!match||match.reason){
    const next=s.hasEmbeddedAnswerText?[]:microFocus(frame,extra.label,masks)
    if(extra.label!=='Hyaline cartilage'||next.length){
     match=extra;peaks=next;ref=all.find(r=>r.id===extra.ref);zoomed=false;dual=false
    }
   }
  }
  if(match&&!match.reason&&!corroborated(views,bank,match.label)){
   match.reason='擴充參考圖無法支持原判讀，請人工確認'
  }else if((localOnly||!match||match.reason)&&match?.reason!=='兩組特徵判讀衝突，須人工確認'){
   const review=multiReference(views,bank,stain.cells.length,localOnly)
   if(review){
    match=review;ref=bank.find(r=>r.id===review.ref);peaks=[];zoomed=false;dual=false
   }
  }
  if(localOnly&&match?.review!=='local'){f.reason=qualityReason;return}
  f.match=match
  f.reason=match?.reason??'排除同頁與近重複圖片後，參考類別未滿三種'
  if(match&&!f.reason){
   const note=(match.review==='local'?'全圖細節不足，限多處清晰染色區交叉複核 · ':match.review?'多張影像與中央視野一致 · ':'')+(match.consensus?'全圖分類 · 特徵中心化複核 '+match.consensus.votes+'/11 視野，領先 '+match.consensus.gap.toFixed(3)+' · ':'')+(zoomed?'全圖類別接近，另以三處基質各三個視野的最佳分數取平均複核 · ':'')+(dual?'遮罩版與講義原圖各 11/11 視野一致 · 原圖指標 · ':'')+'DINOv2 跨頁相似視野 · '+(ref?.file||lib.file)+(ref?.file==='BCCD training set'?' 訓練集序號 ':' p.')+match.page+' · 相似度 '+match.score.toFixed(3)+' · 領先 '+(match.score-match.other).toFixed(3)+' · '+match.votes+(zoomed?'/9':'/11')+' 個視野支持。相似度不代表正確率。'
   f.targets.push(candidate(s,lib,match.label,match.page,match.rect,'view',note,ref))
   for(const peak of peaks){
    const title=peak.name==='Cartilage lacuna'?'軟骨陷窩':'中央管'
    const pos=peak.rect
    const tip=title+'候選 · 由本張像素在亮區、周邊暗環和基質對比定位。中心 '+((pos.u+pos.w/2)*100).toFixed(2)+'% × '+((pos.v+pos.h/2)*100).toFixed(2)+'%。講義僅支持組織類別，請放大核對。'
    f.targets.push(candidate(s,lib,peak.name,match.page,pos,'focus',tip,ref))
   }
  }
  // Lookup happens after retrieval, never as part of independent scoring.
  const page=sourceFor(lib,hash)
  f.citation=page
  const conflict=page&&!f.reason&&match&&!compatibleSource(match.label,page.label)
  if(conflict){
   f.reason='同圖出處與跨頁分類不同，請核對原頁'
   f.targets=[]
  }
  if(page&&f.reason&&!conflict){
   f.targets.push(candidate(s,lib,page.label,page.page,fields[0],'label','同圖教材頁面分類，僅供查找。不能確認圖內特定構造或細胞。',page))
  }
  const blood=!f.reason&&match?.label==='Blood smear'?ref:page?.label==='Blood smear'&&!conflict?page:undefined
  if(blood&&!s.hasEmbeddedAnswerText){
   const stable=localOnly||stain.blue||stain.cells.length>0&&match?.review
   const visible=stable?stableStain(frame,masks,[]).cells:cellReview(frame,masks,[])
   const baseline=stable?stain.cells:cellReview(frame,hard,auto)
   const refined=blood===ref&&!f.reason&&match?.label==='Blood smear'
   if(refined)f.algorithm=6
   for(const rect of refined?reviewNuclei(frame,masks,baseline):baseline){
    const flag=visible.some(r=>r.u===rect.u&&r.v===rect.v)?'':'自動遮字可能與染色區重疊，僅供對照原圖，遮罩與計分均不變。'
    const t=candidate(s,lib,'Leukocyte',blood.page,rect,'focus',
     flag+(!baseline.includes(rect)?'雙尺度染色密度峰值，僅為待核區。':stable?'雙閾值複核染色區與局部清晰度。':'')+(blood===page?'同圖教材':'跨頁相似圖')+'支持血液抹片背景。依本圖染色區自動定位白血球候選，請人工核對。無法判定亞型或細胞邊界。',blood)
    t.atlas!.levels=['cell']
    f.targets.push(t)
   }
  }
  for(const p of lib.pages)for(const a of p.images.filter(im=>im.hash===hash))for(const {rect,name,kind} of a.spots){
   if(kind!=='arrow'||masks.some(m=>covers(m,{u:rect.u+rect.w/2,v:rect.v+rect.h/2},.006)))continue
   const hit=candidate(s,lib,name,p.page,rect,kind,'同圖講義箭尖 · p.'+p.page+' · 鄰近文字配對待確認，不列入跨頁辨識。')
   if(!f.targets.some(t=>t.id===hit.id))f.targets.push(hit)
  }
 }finally{img.close();URL.revokeObjectURL(src)}
}
export async function compare(src:Spec[],lib:Library,signal:AbortSignal,progress:Progress){
 let failed=0
 for(const [i,s] of src.entries()){
  signal.throwIfAborted()
  const start=performance.now(),id=JSON.stringify([lib.scope,s.id])
  if(lib.scope!==partition(s.courseId)||(await libraries.get(lib.scope))?.revision!==lib.revision)throw Error('索引或帳號已變更')
  progress('正在比對 '+(i+1)+' / '+src.length+(i?'':' · 首次使用會載入本機運算檔，完成後可離線複用'))
  const old=await findings.get(id)
  if(old&&currentFinding(old,s,lib))continue
  const f:Finding={algorithm:5,id,scope:lib.scope,specimen:s.id,fingerprint:fingerprint(s),library:lib.revision,reason:'',targets:[],seconds:0}
  try{
   await scan(s,lib,signal,f);signal.throwIfAborted()
   const now=await db.labSpecimens.get(s.id)
   if(!now||!currentFinding(f,now,lib))throw Error('原圖已變更')
   f.seconds=(performance.now()-start)/1000
   signal.throwIfAborted()
   if(lib.scope!==partition(s.courseId)||(await libraries.get(lib.scope))?.revision!==lib.revision)throw Error('索引或帳號已變更')
   await findings.put(f)
  }catch(e){signal.throwIfAborted();failed++;if(src.length===1)throw e}
 }
 return failed
}
