import JSZip from 'jszip'
import {spots} from './lectureSpots'
import type {Spot} from './tissueMatch'
import {sha,partition} from './atlasScan'
import {distinct,type Spec} from './atlasTargets'

export type Citation={id:string;scope:string;hash:string;file:string;page:number;lines:string[]}
const parse=(xml:string)=>{
 const doc=new DOMParser().parseFromString(xml,'application/xml')
 if(doc.getElementsByTagName('parsererror').length)throw Error('講義格式無法讀取')
 return doc
}
const nodes=(doc:Document|Element,name:string)=>Array.from(doc.getElementsByTagNameNS('*',name))
const rel=(el:Element,name:string)=>Array.from(el.attributes).find(a=>a.localName===name&&a.namespaceURI?.endsWith('/relationships'))?.value
export type LecturePage={page:number;lines:string[];images:{hash:string;blob:Blob;spots:Spot[]}[]}
export async function matchSlides(file:File,images:Spec[],progress:(label:string)=>void,visit?:(p:LecturePage)=>Promise<void>){
 if(!images.length)throw Error('請先匯入圖庫原圖')
 if(file.size>256*1024**2)throw Error('請先將講義分成小於 256 MB 的檔案')
 const scope=partition(images[0].courseId)
 const known=new Set(images.map(s=>s.sha256?.toLowerCase()).filter(x=>x))
 const zip=await JSZip.loadAsync(file)
 const read=async(path:string)=>parse(await zip.file(path)?.async('string')||'<empty/>')
 const relations=async(path:string)=>new Map(nodes(await read(path),'Relationship').filter(n=>n.getAttribute('TargetMode')!=='External').map(n=>[n.getAttribute('Id'),n.getAttribute('Target')||'']))
 const order=nodes(await read('ppt/presentation.xml'),'sldId')
 const links=await relations('ppt/_rels/presentation.xml.rels')
 if(!order.length||order.length>1500)throw Error('請選擇可讀的 PPTX（最多 1500 頁）')
 const cache=new Map<string,string>(),out:Citation[]=[]
 for(const [index,slide] of order.entries()){
  progress('比對講義 '+(index+1)+' / '+order.length)
  const part=links.get(rel(slide,'id')||'')?.split('/').at(-1)
  if(!part||!/^slide\d+\.xml$/.test(part))continue
  const doc=await read('ppt/slides/'+part)
  const lines=distinct(nodes(doc,'p').map(n=>nodes(n,'t').map(t=>t.textContent).join('').trim().slice(0,300))).slice(0,60)
  const refs=await relations('ppt/slides/_rels/'+part+'.rels')
  const pageHashes=new Set<string>(),marks=visit?spots(doc):undefined,embedded:LecturePage['images']=[]

  for(const picture of nodes(doc,'pic')){
   const blip=nodes(picture,'blip')[0],path=blip?refs.get(rel(blip,'embed')||''):undefined
   if(!path||!/^(\.\.\/|\/ppt\/)media\/[^/]+\.(?:jpe?g|png|webp|gif|bmp|tiff?)$/i.test(path))continue
   const entry=zip.file('ppt/media/'+path.split('/').at(-1))
   if(!entry)continue
   const blob=visit||!cache.has(path)?await entry.async('blob'):undefined
   if(!cache.has(path))cache.set(path,await sha(blob!))
   const hash=cache.get(path)!
   if(visit&&blob)embedded.push({hash,blob,spots:marks?.get(picture)||[]})
   if(known.has(hash))pageHashes.add(hash)
  }
  if(visit)await visit({page:index+1,lines,images:embedded})
  for(const hash of pageHashes)out.push({id:JSON.stringify([scope,hash,file.name,index+1]),scope,hash,file:file.name,page:index+1,lines})
 }
 if(scope!==partition(images[0].courseId))throw Error('帳號已切換')
 return out
}
