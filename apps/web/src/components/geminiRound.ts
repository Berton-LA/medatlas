import type {LabSlideSpecimen as Spec} from '../types/labModels'
import type {DriveInventoryReport as Inventory} from '../engines/driveMaterialLibrary'
import type {PracticeMask} from '../engines/practiceMasks'
import {canPractice} from '../engines/slidePractice'
import {letter,type Target} from '../engines/practiceTargets'
import {scopeFor,target} from '../engines/practiceAnswers'
import {hasEvidence,isStructure} from '../engines/slideMarks'
import {auditCloudAiEgress} from '../engines/aiTutorEngine'
import {db} from '../db/medatlasDb'
import {bridgeCall,imagePolicy,model} from './slideGemini'

export type License=''|'personal_authored'|'open_licensed'
type Answer={label:string;name:string;zh:string;clue:string;differential:string}
export type Round={pin:string;license:License;allowed:Set<string>;limit:number;answers:Map<string,Answer[]>}
type Input={s:Spec;inventory?:Inventory|null;targets:Target[];masks:PracticeMask[]}
function scope(s:Spec,inv?:Inventory|null){
 return JSON.stringify([scopeFor(s,inv),s.id,s.sha256,s.driveVersion,s.driveFileId,s.sourceType])
}
function classification(s:Spec,inv:Inventory|null|undefined,license:License){
 return s.driveFileId?inv?.items.find(d=>target(d)===s.driveFileId)?.classification:license
}
// Local PDF/Office imports also use the historical gdrive_* source types.
// Only standalone uploads with no remote provenance may use round consent.
export function roundPolicy(s:Spec,inv?:Inventory|null){
 if(!canPractice(s)||!s.sha256||s.sourceMaterialId)return '此來源只能使用本機分析。'
 if(!s.driveFileId&&!s.driveShortcutId&&!s.driveResourceKey&&!s.driveVersion&&!s.driveWebViewLink&&
    !s.driveModifiedTime&&!s.sourceFolderPath&&['local_upload','gdrive_pdf_page','gdrive_pptx_image','gdrive_docx_image'].includes(s.sourceType))return ''
 if(!s.driveFileId||s.sourceType!=='gdrive_image')return '圖片來源未確認，未送出。'
 return imagePolicy(s,inv)
}
export function eligible(s:Spec,inv:Inventory|null|undefined,license:License){
 const cls=classification(s,inv,license)
 return !roundPolicy(s,inv)&&(cls==='personal_authored'||cls==='open_licensed')
}
async function cloudEnabled(){
 if(!(await db.settings.get('singleton'))?.cloudAiEnabled)throw Error('請先在「AI 家教」設定勾選「啟用雲端備援」，再回來配對。')
}
export async function pairRound(pool:Spec[],inventory:Inventory|null|undefined,license:License,confirmed:boolean,pin:string,signal:AbortSignal):Promise<Round>{
 if(!confirmed)throw Error('請先確認本輪圖片授權。')
 const allowed=new Set(pool.filter(s=>eligible(s,inventory,license)).map(s=>scope(s,inventory)))
 if(!allowed.size)throw Error('這個範圍沒有可送往 Gemini 的圖片。')
 await cloudEnabled()
 signal.throwIfAborted()
 const info=await bridgeCall('/session',{},pin,signal)
 if(info?.model!==model||info.version!==2||!Number.isInteger(info.limit)||info.limit<1||info.limit>1000)throw Error('請重新開啟新版 Windows 啟動程式。')
 return {allowed,pin,license,limit:info.limit,answers:new Map()}
}
export function slidePayload(img:HTMLImageElement,masks:PracticeMask[],targets:Target[]){
 const w=img.naturalWidth,h=img.naturalHeight
 if(!w||!h)throw Error('圖片尚未載入。')
 if(targets.length>26)throw Error('偵測到超過 26 個位置，請核對本圖。')
 const points=targets.map(({u,v,kind})=>{
  if(![u,v].every(n=>n>=0&&n<=1)||masks.some(m=>u>=m.u&&u<=m.u+m.w&&v>=m.v&&v<=m.v+m.h))throw Error('針點無效或被遮住，未送出。')
  return {x:Math.round(u*1000),y:Math.round(v*1000),kind:kind==='tissue'?'tissue':'structure'}
 })
 const canvas=document.createElement('canvas'),scale=Math.min(1,1600/Math.max(w,h))
 canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale))
 const ctx=canvas.getContext('2d')
 if(!ctx)throw Error('無法準備遮罩圖片。')
 ctx.drawImage(img,0,0,canvas.width,canvas.height)
 ctx.fillStyle='#152130'
 for(const m of masks){
  if(![m.u,m.v,m.w,m.h].every(Number.isFinite)||m.u<0||m.v<0||m.w<=0||m.h<=0||m.u+m.w>1.0001||m.v+m.h>1.0001)
   throw Error('遮罩座標無效，未送出。')
  ctx.fillRect(m.u*canvas.width-1,m.v*canvas.height-1,m.w*canvas.width+2,m.h*canvas.height+2)
 }
 const jpeg=canvas.toDataURL('image/jpeg',.86).split(',')[1]
 if(!jpeg||jpeg.length>3190000)throw Error('圖片無法轉換或過大，未送出。')
 return {jpeg,points}
}
export async function analyzeSlide(round:Round,{s,inventory,targets,masks}:Input,img:HTMLImageElement,signal:AbortSignal):Promise<Answer[]>{
 await cloudEnabled()
 signal.throwIfAborted()
 const reason=roundPolicy(s,inventory)
 if(reason)throw Error(reason)
 const key=scope(s,inventory)
 if(!round.allowed.has(key))throw Error('這張圖不在本輪授權範圍內，未送出。')
 const cls=classification(s,inventory,round.license)
 if(cls!=='personal_authored'&&cls!=='open_licensed')throw Error('圖片授權尚未確認。')
 const audit=auditCloudAiEgress({cloudAiEnabled:true,material:{id:s.id,classification:cls,accessPolicy:'downloadable',
  cloudEgressConfirmedByUser:true},includesHandwrittenNotes:false,textPayload:''})
 if(!audit.allowed)throw Error(audit.blockedReasons.join(' '))
 const cacheKey=JSON.stringify([key,model,masks,targets.map(({u,v,kind})=>[u,v,kind])])
 const cached=round.answers.get(cacheKey)
 if(cached)return cached
 const payload=slidePayload(img,masks,targets)
 const data=await bridgeCall('/slide',payload,round.pin,signal)
 signal.throwIfAborted()
 const count=Math.max(1,targets.length)
 if(data?.model!==model||!Array.isArray(data.answers)||data.answers.length!==count)throw Error('判讀數量與題目不符，已停止配對。')
 const answers=Array.from({length:count},(_,i)=>{
  const label=letter(i)
  const a=data.answers.find((v:Answer)=>v?.label===label)
  if(!a||!['name','zh','clue','differential'].every(k=>typeof a[k]==='string'&&a[k].length<=300))
   throw Error('判讀代號或格式有誤，已停止配對。')
  if(!isStructure(a.name)||!hasEvidence(a.clue))return {label,name:'',zh:'',clue:'',differential:''}
  return {label,name:a.name,zh:a.zh,clue:a.clue,differential:a.differential} as Answer
 })
 if(scope(s,inventory)!==key||roundPolicy(s,inventory))throw Error('圖片來源已變更，已捨棄回覆。')
 round.answers.set(cacheKey,answers)
 return answers
}
