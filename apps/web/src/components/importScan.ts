import {db} from '../db/medatlasDb'
import {owner} from '../engines/occlusion'
import {indexFields} from './fieldIndex'
import {queue,partition,type Queue} from '../engines/atlasScan'
import {allowedImage} from '../engines/labReview'
import type {Spec} from '../engines/atlasTargets'

// Imports enqueue immediately. Image analysis can run without a model. Only an
// explicit action in the existing Windows batch panel requests local inference.
const pending=new Set<string>()
let timer=0
export function queueImage(s:Spec){
 if(!allowedImage(s)||!s.imageBlob)return
 const account=owner(),id=partition(s.courseId)
 void queue.db.transaction('rw',queue,async()=>{
  const q:Queue=await queue.get(id)||{id,model:'qwen3-vl:2b',ids:[],done:[],failed:[],detail:false,seconds:0}
  if(!q.ids.includes(s.id))q.ids.push(s.id)
  q.done=q.done.filter(x=>x!==s.id);q.failed=q.failed.filter(x=>x!==s.id)
  if(owner()===account)await queue.put(q)
 }).catch(()=>{})
 pending.add(s.id)
 clearTimeout(timer)
 timer=window.setTimeout(()=>void processQueue(account).catch(()=>{}),900)
}
async function processQueue(account:string){
 const ids=[...pending]
 pending.clear()
 const specs=await db.labSpecimens.bulkGet(ids)
 if(account!==owner())return
 const [points,questions]=await Promise.all([db.labExtendedSpotterPoints.toArray(),db.labOspeQuestions.toArray()])
 if(account===owner())await indexFields(specs.filter((s):s is Spec=>!!s),{points,questions},AbortSignal.timeout(180000),()=>{})
}
