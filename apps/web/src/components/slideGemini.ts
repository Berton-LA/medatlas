import type {LabSlideSpecimen as Spec} from '../types/labModels'
import type {DriveInventoryReport} from '../engines/driveMaterialLibrary'
import {allowedImage,maskBlocks} from '../engines/labReview'
import {hasEvidence,isStructure} from '../engines/slideMarks'
import {target} from '../engines/practiceAnswers'
import {focusBox} from './labVision'

type Point={u:number;v:number}
export type Crop={x:number;y:number;jpeg:string}
export type Guess={name:string;zh:string;clue:string;differential:string;model:string}
export const model='gemini-3.1-flash-lite'
export function imagePolicy(s:Spec,inv?:DriveInventoryReport|null){
 if(!allowedImage(s)||s.sourceMaterialId)return '此來源只能使用本機分析。'
 if(s.sourceType==='local_upload'&&!s.driveFileId&&!s.driveShortcutId)return ''
 const item=inv?.items.find(d=>target(d)===s.driveFileId)
 if(!item||item.indexStatus==='missing_or_revoked'||!item.canDownload||item.viewOnlyRestricted||
    !['personal_authored','open_licensed'].includes(item.classification)||
    (item.version&&item.version!==s.driveVersion)||s.sourceType!=='gdrive_image')
   return '校內受限、僅供檢視或未確認授權的圖片，僅限本機分析。'
 return ''
}
export function cropSlide(img:HTMLImageElement,s:Spec,p:Point):Crop{
 const {naturalWidth:w,naturalHeight:h}=img
 if(!w||!h||![p.u,p.v].every(n=>n>0&&n<1)||maskBlocks(s,p))throw Error('請確認箭尖與遮罩位置')
 const box=focusBox(w,h,p.u,p.v)
 const c=document.createElement('canvas')
 const size=Math.min(768,box.side)
 c.width=c.height=size
 const g=c.getContext('2d')
 if(!g)throw Error('無法擷取局部影像')
 g.drawImage(img,box.x,box.y,box.side,box.side,0,0,size,size)
 g.fillStyle='#152130'
 for(const m of s.annotations.filter(a=>a.kind==='answer_mask')){
   if(!m.w||!m.h||![m.u,m.v,m.w,m.h].every(Number.isFinite))throw Error('遮罩不完整，已停止')
   const scale=size/box.side
   g.fillRect((m.u*w-box.x)*scale-2,(m.v*h-box.y)*scale-2,m.w*w*scale+4,m.h*h*scale+4)
 }
 return {jpeg:c.toDataURL('image/jpeg',.9).split(',')[1],
   x:Math.round((p.u*w-box.x)*1000/box.side),y:Math.round((p.v*h-box.y)*1000/box.side)}
}
export async function bridgeCall(path:''|'/session'|'/slide',payload:unknown,code:string,signal:AbortSignal){

 if(!/^\d{8}$/.test(code))throw Error('請輸入啟動視窗顯示的 8 位配對碼')
 let response:Response
 try{
  response=await fetch('http://127.0.0.1:11437/histology'+path,{method:'POST',credentials:'omit',redirect:'error',
   referrerPolicy:'no-referrer',signal,headers:{'Content-Type':'application/json','X-MedAtlas-Pin':code},
   body:JSON.stringify(payload)})
 }catch{throw Error('無法連線，請在同一台 Windows 開啟 Gemini 服務並允許本機連線。')}
 const data=await response.json()
 if(!response.ok)throw Error(response.status===403?'請核對 8 位配對碼，並確認已重新開啟新版 Windows 啟動程式。':
   response.status===413?'圖片過大，未送至 Google。':
   response.status===409?'上一張仍在分析，請稍後再試。':
   data.code==='daily'?'今天已達本機每日請求上限（'+(data.limit||10)+' 次）。':data.code==='quota'?'Gemini 額度不足或請求過於頻繁。':
   data.code==='config'?'請核對 AI Studio 金鑰與模型權限。':'未取得完整回覆，請以教材為準。')
 return data
}
export async function requestGemini(crop:Crop,code:string,signal:AbortSignal):Promise<Guess>{
 const data=await bridgeCall('',{jpeg:crop.jpeg,x:crop.x,y:crop.y},code,signal)
 if(data?.model!==model||!['name','zh','clue','differential'].every(k=>typeof data[k]==='string'&&data[k].length<=300)
   ||!isStructure(data.name)||!hasEvidence(data.clue))throw Error('沒有足夠的形態證據，請以教材為準。')
 return data
}
