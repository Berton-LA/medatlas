// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {afterEach,expect,it,vi} from 'vitest'
import {eligiblePoints} from '../engines/labReview'
import {correctedFrame,layoutKey,redundantMasks,explainMasks} from '../engines/pinCorrections'
import {prepare,type Decision,type Group,type Preview} from '../engines/pinQueue'
import {workerCount,parallelViews} from '../engines/parallelViews'
import type {Point,Spec} from '../engines/atlasTargets'
import type {AuditResult} from '../engines/practiceMasks'
import {owner} from '../engines/occlusion'

const s={id:'sample',courseId:'histology',sha256:'v',annotations:[],imageBlob:new Blob(['input']),
 unitName:'test',verificationStatus:'mask_confirmed_exam_ready',answerMaskConfirmed:true} as unknown as Spec
const pin={id:'old',courseId:s.courseId,specimenId:s.id,imageVersionHash:'v',points:[{id:'tip',u:.4,v:.5}],
  verificationStatus:'verified',nameZh:'構造甲',nameEn:'',aliases:[],acceptedRegions:[],origin:'ai_suggested'} as unknown as Point
const pts:Point[]=[pin,{...pin,id:'blocked'},{...pin,id:'candidate',verificationStatus:'pending'}]
const group:Group={scope:owner(),s,points:pts,numbers:[],bank:[],revision:0}
const masks=[{u:.3,v:.3,w:.2,h:.3},{u:.65,v:.1,w:.2,h:.1}]
const scan:AuditResult={issue:'check',masks,arrows:[],coverage:8,extra:2}
const view:Preview={revision:JSON.stringify([undefined,[],[]]),scan,layout:layoutKey(scan),errors:new Map([['blocked','遮到箭尖或針點']]),blob:new Blob(['safe']),problem:'',correction:undefined}
const choice:Decision={masks:[],boxes:{},excluded:[],picked:[],topic:'上皮組織',inspected:true,noText:true}
const run=(d:Partial<Decision>={},image=s,points=pts,preview=view)=>prepare(group,{...choice,...d},preview,image,points,[],'now')
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
it('keeps old answers and quarantines only the failed tips without promoting suggestions',()=>{
 const {updated,changes}=run()
 expect(changes).toHaveLength(0)
 expect(updated.spotterSafety?.held).toEqual(['blocked'])
 expect(eligiblePoints(updated,pts)).toEqual([pin])
 expect(pts[2].verificationStatus).toBe('pending')
 expect(run({picked:['candidate']}).changes.map(p=>p.verificationStatus)).toEqual(['verified'])
})
it('rejects unsigned, stale, blocked, erased or concurrently edited reviews',()=>{
 expect(()=>run({inspected:false})).toThrow()
 expect(()=>run({},s,pts,{...view,blob:undefined})).toThrow()
 expect(()=>run({},s,pts,{...view,errors:new Map([['candidate','error']]),problem:'failed'})).toThrow()
 expect(()=>run({picked:['blocked']})).toThrow()
 expect(()=>run({noText:false})).toThrow()
 expect(()=>run({},{...s,sha256:'other'})).toThrow()
 expect(()=>run({},s,pts.slice(1))).toThrow()
 expect(()=>run({},s,[{...pin,nameEn:'new'},...pts.slice(1)])).toThrow()
})
it('reverse needs a hand drawn box around this specific admitted tip',()=>{
 expect(()=>run({boxes:{old:masks[1]}})).toThrow()
 expect(()=>run({boxes:{candidate:masks[0]}})).toThrow()
 const result=run({boxes:{old:masks[0]}})
 expect(result.changes[0].acceptedRegions[0]).toMatchObject({box:masks[0],confirmedByUser:true})
 expect(pin.acceptedRegions).toEqual([])
})
const frame={data:new Uint8ClampedArray(100*100*4),width:100,height:100}
function reviewed(r:AuditResult,excluded=[0]):Spec{
 return {...s,spotterSafety:{sha:s.sha256,safe:true,masks:'[]',correction:{layout:layoutKey(r),excluded}}}
}
it('permits individually excluded false positives on the exact same layout only',()=>{
 expect(correctedFrame(reviewed(scan),frame,scan).masks).toEqual([masks[1]])
 expect(()=>correctedFrame(reviewed(scan),frame,{...scan,masks:masks.slice().reverse()})).toThrow()
 expect(()=>correctedFrame(reviewed(scan),frame,{...scan,retry:true})).toThrow()
 expect(()=>correctedFrame(reviewed(scan,[0,1]),frame,scan)).toThrow()
 expect(()=>correctedFrame(reviewed(scan,[2]),frame,scan)).toThrow()
 expect(()=>correctedFrame({...reviewed(scan),sha256:'new'},frame,scan)).toThrow()
})
it('never overrides manual masks, arrow conflicts or residual excessive coverage',()=>{
 const a={...reviewed(scan),annotations:[{...masks[0],id:'m',kind:'answer_mask' as const,color:'#000'}]}
 a.spotterSafety!.masks=JSON.stringify([[.3,.3,.2,.3]])
 expect(()=>correctedFrame(a,frame,scan)).toThrow()
 const overlap={...scan,arrows:[{u:.7,v:.15,x:.5,y:.1,w:.2,h:.1}]}
 expect(()=>correctedFrame(reviewed(overlap),frame,overlap)).toThrow()
 const dense={...scan,masks:[...masks,{u:0,v:0,w:.9,h:.7}]}
 expect(()=>correctedFrame(reviewed(dense),frame,dense)).toThrow()
})
it('limits memory and preserves all view positions on parallel completion, abort or worker error',async()=>{
 expect([workerCount(2),workerCount(8,4),workerCount(4,8),workerCount(16,8)]).toEqual([0,0,2,3])
 const stopped=vi.fn()
 let mode='ok'
 class Fake{
  terminate=stopped
  onmessage?:((e:{data:Float32Array|null})=>void)
  postMessage({pixels}:{pixels:Float32Array}){
   if(mode==='hang')return
   const data=new Float32Array(257*384)
   data[0]=pixels[0]
   setTimeout(()=>this.onmessage?.({data:mode==='ok'?data:null}),pixels[0]===0?9:0)
  }
 }
 vi.stubGlobal('Worker',Fake)
 vi.stubGlobal('navigator',{hardwareConcurrency:8,deviceMemory:8})
 const read=vi.fn(async()=>new Blob())
 const evaluate=(c=new AbortController())=>parallelViews(5,i=>new Float32Array([i]),async()=>new Blob(),'',c.signal,read)
 const result=await evaluate()
 expect(read).toHaveBeenCalledTimes(1)
 expect(result?.map(t=>t[0])).toEqual([0,1,2,3,4])
 mode='hang'
 const c=new AbortController(),p=evaluate(c)
 c.abort()
 await expect(p).rejects.toThrow()
 expect(stopped).toHaveBeenCalledTimes(3)
 mode='fail'
 expect(await evaluate()).toBeUndefined()
 expect(stopped).toHaveBeenCalledTimes(6)
})
it('requires a new preview for each move and never admits a moved suggestion by itself',()=>{
 const moves={old:{u:.8,v:.6}}
 expect(()=>run({moves})).toThrow()
 const moved=run({moves},s,pts,{...view,revision:JSON.stringify([moves,[],[]])})
 expect(moved.changes[0].points[0].u).toBe(.8)
 expect(pin.points[0].u).toBe(.4)
 const other={candidate:moves.old}
 expect(()=>run({moves:other},s,pts,{...view,revision:JSON.stringify([other,[],[]])})).toThrow()
})
it('keeps all manual rectangles and the uncovered edge of partial overlaps',()=>{
 const x={u:.31,v:.31,w:.1,h:.1}
 const r={...scan,masks:[masks[0],masks[0],x,{...x,u:.41},masks[1],masks[1]],obstruction:{u:.33,v:.33}}
 expect(redundantMasks(r,1,[])).toEqual([1,2,5])
 expect(redundantMasks(r,1,[4])).toEqual([1,2])
 expect(explainMasks(r,1,[])).toContain('手繪第 1 框')
 expect(explainMasks(r,1,[1,2])).not.toContain('自動')
})
