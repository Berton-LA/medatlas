import Dexie from 'dexie'
import {digest} from './pageEvidence'
import {owner} from './occlusion'
import {sha} from './atlasScan'
import {decoded,raster,toBlob} from './examPixels'
import type {Spec,Rect} from './atlasTargets'
const safe=new Dexie('MedAtlasRendered')
safe.version(1).stores({frames:'key,at',plates:'key'})
type Data={key:string;blob:Blob;checksum:string;at:number}
const frames=safe.table<Data,string>('frames'),plates=safe.table<Data,string>('plates')
const plateKey=(s:Spec,checksum:string,user:string)=>digest([user,s.courseId,s.id,s.sha256,checksum])
export const hasPlate=async(s:Spec,checksum:string,user:string)=>!!(await plates.get(await plateKey(s,checksum,user)))
export async function holdPlate(s:Spec,blob:Blob,checksum:string,user:string){
 if(user!==owner()||await sha(blob)!==checksum)throw Error('來源相片版本不符')
 await plates.put({key:await plateKey(s,checksum,user),blob,checksum,at:Date.now()})
}
export async function safeFrame(s:Spec,masks:Rect[],label:string,plate?:string,rect?:Rect){
 const user=owner()
 if(!s.imageBlob||await sha(s.imageBlob)!==s.sha256)throw Error('原圖內容已變更')
 const key=await digest(['pixels-1',user,s.courseId,s.id,s.sha256,s.updatedAt,masks,label,plate,rect])
 const stored=await frames.get(key).catch(()=>undefined)
 const guard=()=>{if(user!==owner())throw Error('帳號已切換')}
 if(stored&&await sha(stored.blob)===stored.checksum){guard();return stored.blob}
 const raw=plate?await plates.get(await plateKey(s,plate,user)):undefined
 if(plate&&(!rect||!raw||await sha(raw.blob)!==plate))throw Error('缺同版教材底圖，請重新匯入定位包')
 const blob=await decoded(s.imageBlob,async im=>{
  if((s.width&&im.naturalWidth!==s.width)||(s.height&&im.naturalHeight!==s.height))throw Error('圖片尺寸不符')
  if(!raw||!rect)return raster(im,masks)
  const c=document.createElement('canvas'),g=c.getContext('2d')!,w=c.width=im.naturalWidth,h=c.height=im.naturalHeight
  // No source text layer, filename, label, overlay or arrow is copied.
  g.fillStyle='#152130';g.fillRect(0,0,w,h)
  await decoded(raw.blob,async photo=>g.drawImage(photo,rect.u*w,rect.v*h,rect.w*w,rect.h*h))
  for(const b of masks)g.fillRect(b.u*w-1,b.v*h-1,b.w*w+2,b.h*h+2)
  return toBlob(c)
 })
 guard()
 try{
  const checksum=await sha(blob)
  await frames.put({key,blob,checksum,at:Date.now()})
  if(await frames.count()>110)await frames.bulkDelete(await frames.orderBy('at').limit(15).primaryKeys())
 }catch{/* optional cache, never fall back to an unmasked original */}
 guard();return blob
}
