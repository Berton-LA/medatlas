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
const errors=new Map<string,string>([
 ['counter','本機用量紀錄無法讀寫，圖片未送出。請檢查 Windows 啟動視窗及資料夾權限。'],
 ['quota','Google 暫時限制請求或額度已用完。請查看 AI Studio 的用量與速率限制。'],
 ['config','Google 拒絕請求，請檢查 API 金鑰、專案權限與啟動程式版本。'],
 ['model','Google 找不到指定的 Gemini 模型。請更新啟動程式。'],
 ['network','Windows 服務無法連到 Google。請檢查網路，這次嘗試已計入本機上限。'],
 ['service','Google 未能完成請求。請稍後再試。'],
 ['timeout','等待 Google 回覆逾時，這次嘗試已計入本機上限。'],
 ['blocked','Google 已攔下這次請求，未取得可用答案。'],
 ['truncated','Gemini 回覆達到長度上限，未顯示不完整的答案。'],
 ['incomplete','Gemini 未正常完成判讀，請以教材核對。'],
 ['format','Gemini 的答案格式無法讀取，未顯示答案。'],
 ['labels','Gemini 的答案數量或代號與箭頭不符，未顯示可能配錯的答案。']
])
import {onPhone,remoteOnly} from '../engines/platform'
export async function bridgeCall(path:''|'/session'|'/slide',payload:unknown,code:string,signal:AbortSignal){
 if(onPhone())throw Error(remoteOnly)
 if(!/^\d{8}$/.test(code))throw Error('請輸入啟動視窗顯示的 8 位配對碼')
 let response:Response
 try{
  response=await fetch('http://127.0.0.1:11437/histology'+path,{method:'POST',credentials:'omit',redirect:'error',
   referrerPolicy:'no-referrer',signal,headers:{'Content-Type':'application/json','X-MedAtlas-Pin':code},
   body:JSON.stringify(payload)})
 }catch{throw Error('無法連線，請在同一台 Windows 開啟 Gemini 服務並允許本機連線。')}
 const data=await response.json().catch(()=>null)
 if(!response.ok){
  if(response.status===403)throw Error('請核對 8 位配對碼，並確認已重新開啟新版 Windows 啟動程式。')
  if(response.status===413)throw Error('圖片過大，未送至 Google。')
  if(response.status===409)throw Error('上一張仍在分析，請稍候。')
  if(response.status===400)throw Error('本機服務無法讀取圖片或座標，未送至 Google。')
  if(data?.code==='daily')throw Error('今天已達本機每日請求上限（'+data.limit+' 次）。')
  throw Error(errors.get(data?.code)??'本機服務回傳 HTTP '+response.status+'，請確認已更新 Windows 啟動程式。')
 }
 if(!data)throw Error('本機服務回覆格式異常，請重新啟動。')
 return data
}
export async function requestGemini(crop:Crop,code:string,signal:AbortSignal):Promise<Guess>{
 const data=await bridgeCall('',{jpeg:crop.jpeg,x:crop.x,y:crop.y},code,signal)
 if(data?.model!==model||!['name','zh','clue','differential'].every(k=>typeof data[k]==='string'&&data[k].length<=300)
   ||!isStructure(data.name)||!hasEvidence(data.clue))throw Error('沒有足夠的形態證據，請以教材為準。')
 return data
}
