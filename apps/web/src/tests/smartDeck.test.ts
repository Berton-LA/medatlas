import {expect,it} from 'vitest'
import {smartPool,selectDeck,stratify,plan,resume,openRuns,type Saved} from '../engines/smartDeck'
import {shareWork,validVectors} from '../engines/imageLayers'
import {emptyPoint,type Item,type Spec,type Attempt,type Station} from '../engines/atlasTargets'
import {event} from '../engines/coach'
import {proposals,pendingMark} from '../engines/draftActions'
import type {Indexed} from '../components/fieldIndex'

function item(id:string,name:string,u:number,unitName='軟骨與骨'):Item{
 const s={id,courseId:'histology',sha256:id.repeat(64),originImageGroupId:id,unitName,annotations:[]} as unknown as Spec
 return {s,p:{...emptyPoint(s),id:id+name,nameEn:name,verificationStatus:'verified',points:[{id,u,v:.2}]},rank:2}
}
const bank=[item('a','one',.1),item('a','two',.25),item('a','three',.4),item('a','four',.6),item('a','five',.82),item('b','one',.4),item('c','one',.5,'心臟')]
it('never fills a restricted unit with contrast stations',()=>{
 for(const m of ['single','swap','transfer','many','new','all'] as const){
  const t=smartPool(bank,'histology','bone',m,[])
  expect(t.length).toBeGreaterThan(0)
  expect(t.every(st=>st.items.every(a=>a.s.unitName==='軟骨與骨'))).toBe(true)
  if(m==='many')expect(t[0].items.length).toBe(5)
  if(m==='transfer')expect(selectDeck(t,m,1,[])).toEqual([])
 }
 expect(smartPool(bank,'histology','unknown','single',[])).toEqual([])
})
it('does not pair a magnification or stale data with a normal sample',()=>{
 const p=item('z','two',.3)
 p.s.courseId='pathology';p.s.organ='test';p.p.atlas!.condition='400X'
 const n=item('q','one',.2)
 n.s.organ='test';n.p.atlas!.state='正常'
 expect(smartPool([n,p],'histology','','pair',[])).toHaveLength(0)
 p.p.atlas!.state='病理'
 expect(smartPool([n,p],'histology','','pair',[])).toHaveLength(1)
})
it('resumes only a matching revision and respects terminal state',()=>{
 const deck:Station[]=[{kind:'single',items:[bank[0]]}]
 const r:Saved={id:'example',list:plan(deck),step:0,seconds:0,rev:5,rows:[],elapsed:0}
 expect(resume(r,bank)).toEqual(deck)
 expect(resume(r,[{...bank[0],s:{...bank[0].s,sha256:'zzz'}}])).toEqual([])
 expect(openRuns([event('a',{ospe:{...r,done:true}}),event('b',{ospe:{...r,rev:60}})])).toEqual([])
 expect(stratify({questionId:'unit_x',isUnseenImage:true} as Attempt)).toBe('單元分類')
})
it('deduplicates in flight; cancelling one consumer keeps the other alive',async()=>{
 const run=shareWork<string>(),a=new AbortController(),b=new AbortController()
 let n=0
 const job=async(s:AbortSignal)=>{n++;s.throwIfAborted();return 'done'}
 const one=run('img',a.signal,job),two=run('img',b.signal,job)
 a.abort()
 await expect(one).rejects.toThrow()
 expect(await two).toBe('done')
 expect(n).toBe(1)
 expect(validVectors([new Float32Array(768).fill(NaN)],1)).toBe(false)
 expect(validVectors([new Float32Array(767)],1)).toBe(false)
})
it('geometric proposals are never an approved region or answer',()=>{
 const s=bank[0].s,a={hash:s.sha256,ready:true,tips:[{u:.4,v:.6},{u:.1,v:.1}],masks:[{u:0,v:0,w:.2,h:.2}]}
 const hints=proposals({a,s} as unknown as Indexed)
 expect(hints).toHaveLength(1)
 expect(hints[0].polygon).toHaveLength(8)
 const draft=pendingMark(s,hints[0].tip,'cartilage','fixture')
 expect(draft.acceptedRegions.length).toBe(0)
 expect(draft.verificationStatus).toBe('pending')
})
