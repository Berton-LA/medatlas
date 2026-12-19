import Dexie from 'dexie'
import type {PDFPageProxy} from 'pdfjs-dist'
import {createWorker,type Worker} from 'tesseract.js'
const cache=new Dexie('medatlas-local-page-ocr-v1')
cache.version(1).stores({pages:'[owner+version+page]'})
const pages=cache.table<{owner:string;version:string;page:number;text:string},[string,string,number]>('pages')

export class PageOcr {
 private worker?:Worker
 async close(){await this.worker?.terminate();this.worker=undefined}
 async read(owner:string,version:string,sheet:PDFPageProxy,signal?:AbortSignal){
  const page=sheet.pageNumber
  const saved=await pages.get([owner,version,page])
  if(saved)return saved.text
  signal?.throwIfAborted()
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  const timer=window.setTimeout(cancel,45000)
  signal?.addEventListener('abort',cancel,{once:true})
  try{
   return await Promise.race([
    this.recognize(owner,version,sheet,controller.signal),
    new Promise<string>((_,reject)=>controller.signal.addEventListener('abort',()=>{
     void this.close()
     reject(Error('本頁 OCR 未完成'))
    },{once:true}))
   ])
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
 }
 private async recognize(owner:string,version:string,sheet:PDFPageProxy,signal:AbortSignal){
  const page=sheet.pageNumber
  const base=new URL('./vision156/',location.href).href
  const worker=this.worker??await createWorker(['eng','chi_tra'],1,{workerPath:base+'worker.min.js',corePath:base+'tesseract-core-lstm.wasm.js',langPath:base,workerBlobURL:false,cacheMethod:'none',errorHandler:()=>{}})
  if(signal.aborted){await worker.terminate();signal.throwIfAborted()}
  this.worker=worker
  const original=sheet.getViewport({scale:1})
  const viewport=sheet.getViewport({scale:1200/Math.max(original.width,original.height)})
  const canvas=document.createElement('canvas')
  canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
  try{
   await sheet.render({canvas,viewport}).promise
   const {data}=await worker.recognize(canvas)
   signal?.throwIfAborted()
   const text=data.text.replace(/\s+/g,' ').trim()
   if(data.confidence<45||text.length<40)return ''
   await pages.put({owner,version,page,text})
   return text
  }finally{canvas.width=canvas.height=0}
 }
}
