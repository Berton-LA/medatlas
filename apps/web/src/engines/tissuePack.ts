import {fields,dot,version,weights,type Ref,type Library} from './tissueMatch'
import {questionCaption,sensitiveType} from './histologyEvidence'

// Reference packs contain descriptive features only. No code, paths to open,
// user identity, answer keys, coordinates or images are restored.
export function parsePack(raw:unknown):Ref[]{
 const invalid=()=>{throw Error('參考特徵檔無效，原索引已保留')}
 const obj=raw as {format:string;weights:string;refs:(Pick<Ref,'file'|'page'|'book'|'hash'|'perceptual'|'label'>&{values:string})[]}
 if(obj?.format!=='MedAtlas-DINOv2-1'||obj.weights!==weights||!Array.isArray(obj.refs)||!obj.refs.length||obj.refs.length>200)return invalid()
 const seen=new Set<string>()
 return obj.refs.map(item=>{
  if(!item||typeof item!=='object')return invalid()
  const {file,page,book,hash,perceptual,label,values}=item
  if(typeof file!=='string'||!file||file.length>140||/[\\/<>\x00-\x1f]/.test(file)||!Number.isSafeInteger(page)||page<1||page>10000||
   ![hash,book].every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h))||typeof perceptual!=='string'||!/^[a-f0-9]{16}$/.test(perceptual)||
   typeof label!=='string'||!/^[-\p{L}\d() .]{2,64}$/u.test(label)||questionCaption(label)||sensitiveType(label)||seen.has(hash)||
   typeof values!=='string'||values.length!==22*768*4/3*4)return invalid()
  seen.add(hash)
  const all=new Float32Array(Uint8Array.from(atob(values),c=>c.charCodeAt(0)).buffer)
  if(all.length!==22*768)return invalid()
  const views=Array.from({length:22},(_,i)=>{
   const vec=all.slice(i*768,(i+1)*768)
   if(![0,384].every(j=>Math.abs(dot(vec,vec,j,j+384)-1)<.001))return invalid()
   return {vec,rect:fields[i%11]}
  })
  return {id:'pack-'+hash,book,file,page,hash,perceptual,label,views}
 })
}
export function mergePack(scope:string,old:Library|undefined,pack:Ref[],digest:string):Library{
 if(old&&(old.scope!==scope||old.version!==version))throw Error('請先更新講義索引')
 const base=old?.refs.filter(r=>!r.id.startsWith('pack-'))||[]
 const baseByHash=new Map(base.map(r=>[r.hash,r]))
 // An explicitly disabled PPTX page must stay excluded, even if reimported.
 const refs=pack.filter(r=>!baseByHash.has(r.hash)||baseByHash.get(r.hash)?.label===r.label)
 return {...old||{scope,version,book:digest,id:digest,file:'本機講義參考集',pages:[]},
  refs:[...base,...refs],pack:digest,revision:crypto.randomUUID()}
}
