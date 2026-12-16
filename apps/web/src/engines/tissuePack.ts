import {fields,dot,version,weights,type Ref,type Library,type Citation} from './tissueMatch'
import {questionCaption,sensitiveType} from './histologyEvidence'

// Reference packs contain descriptive features only. No code, paths to open,
// user identity, answer keys, coordinates or images are restored.
export function parsePack(raw:unknown):Ref[]{
 const invalid=()=>{throw Error('參考特徵檔無效，原索引已保留')}
 const obj=raw as {format:string;weights:string;refs:(Pick<Ref,'file'|'page'|'book'|'hash'|'perceptual'|'label'>&{values:string;extension?:boolean;auxiliary?:boolean})[]}
 if(obj?.format!=='MedAtlas-DINOv2-1'||obj.weights!==weights||!Array.isArray(obj.refs)||!obj.refs.length||obj.refs.length>200)return invalid()
 const seen=new Set<string>()
 return obj.refs.map(item=>{
  if(!item||typeof item!=='object')return invalid()
  const {file,page,book,hash,perceptual,label,values}=item
  if(typeof file!=='string'||!file||file.length>140||/[\\/<>\x00-\x1f]/.test(file)||!Number.isSafeInteger(page)||page<1||page>10000||
   ![hash,book].every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h))||typeof perceptual!=='string'||!/^[a-f0-9]{16}$/.test(perceptual)||
   typeof label!=='string'||!/^[-\p{L}\d() .]{2,64}$/u.test(label)||questionCaption(label)||sensitiveType(label)||seen.has(hash)||
   typeof values!=='string'||values.length!==22*768*4/3*4)return invalid()
  if(item.auxiliary!==undefined&&(typeof item.auxiliary!=='boolean'||(item.auxiliary&&item.extension!==true)))return invalid()
  seen.add(hash)
  const all=new Float32Array(Uint8Array.from(atob(values),c=>c.charCodeAt(0)).buffer)
  if(all.length!==22*768)return invalid()
  const views=Array.from({length:22},(_,i)=>{
   const vec=all.slice(i*768,(i+1)*768)
   if(![0,384].every(j=>Math.abs(dot(vec,vec,j,j+384)-1)<.001))return invalid()
   return {vec,rect:fields[i%11]}
  })
  return {auxiliary:item.auxiliary===true,extension:item.extension===true,id:'pack-'+hash,book,file,page,hash,perceptual,label,views}
 })
}
// This optional table contains document provenance, never model features.
// Never infer an exact page from a filename, a visual neighbour or OCR.
export function parseSources(raw:{citations?:unknown}):Citation[]{
 if(raw.citations===undefined)return []
 const invalid=()=>{throw Error('同圖出處格式不符，原索引已保留')}
 if(!Array.isArray(raw.citations)||raw.citations.length>5000)return invalid()
 return raw.citations.map(row=>{
  if(!row||typeof row!=='object')return invalid()
  const {book,hash,file,page,label}=row
  if(![book,hash].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x))||
   typeof file!=='string'||file.length>140||!file||/[\\/<>\x00-\x1f]/.test(file)||
   !Number.isSafeInteger(page)||page<1||page>10000||typeof label!=='string'||
   !/^[-\p{L}\d() .]{2,64}$/u.test(label)||questionCaption(label)||sensitiveType(label))return invalid()
  return {book,hash,file,page,label}
 })
}
// A source can be more specific than the coarse image prediction. Never
// copy that subtype into the prediction, or bridge conflicting subtypes.
export function compatibleSource(predicted:string,source:string){
 return predicted===source||predicted==='Skin'&&['Thick skin','Axillary skin','Thin skin'].includes(source)
}
export function sourceFor(lib:Library,hash:string){
 const matching=lib.citations?.filter(x=>x.hash===hash)
 if(matching?.length!==1)return
 const source=matching[0]
 if(lib.pages.some(p=>p.images.some(i=>i.hash===hash)&&p.label!==source.label))return
 return source
}
export function mergePack(scope:string,old:Library|undefined,pack:Ref[],digest:string,citations:Citation[]=[]):Library{
 if(old&&(old.scope!==scope||old.version!==version))throw Error('請先更新講義索引')
 const base=old?.refs.filter(r=>!r.id.startsWith('pack-'))||[]
 const baseByHash=new Map(base.map(r=>[r.hash,r]))
 // An explicitly disabled PPTX page must stay excluded, even if reimported.
 const refs=pack.filter(r=>!baseByHash.has(r.hash)||baseByHash.get(r.hash)?.label===r.label)
 return {...old||{scope,version,book:digest,id:digest,file:'本機講義參考集',pages:[]},
  refs:[...base,...refs],citations,pack:digest,revision:crypto.randomUUID()}
}
