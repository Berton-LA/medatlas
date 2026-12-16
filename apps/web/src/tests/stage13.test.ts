import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {afterEach,expect,it,vi} from 'vitest'
import {plan,cases,verified,matchVideo,type Region} from '../engines/stage13'
import {checkLocal,localRequest} from '../components/qwenPractice'
import {buildBaselineGrantsCatalog} from '../engines/grantsVideoEngine'
import {visionPost} from '../components/VisionConnection'
import {checkedTranslation} from '../components/practiceCache'

const root=join(process.cwd(),'public','anatomy')
const catalog=JSON.parse(readFileSync(join(root,'atlas-catalog.json'),'utf8'))
const regions:Region[]=catalog.regions.map((r:{region_id:string})=>JSON.parse(readFileSync(join(root,'regions',r.region_id+'.json'),'utf8')))
afterEach(()=>vi.unstubAllGlobals())
it('reads split vision frames, reports progress and rejects interrupted streams',async()=>{
 const model='qwen3-vl:2b'
 const a=JSON.stringify({model,response:'前',done:false})+'\n'
 const b=JSON.stringify({model,response:'後',done:true,done_reason:'stop'})
 const progress=vi.fn()
 for(const last of [b,'']){
  const raw=new TextEncoder().encode(a+last)
  vi.stubGlobal('fetch',async()=>new Response(new ReadableStream({start(c){
   c.enqueue(raw.slice(0,8));c.enqueue(raw.slice(8));c.close()
  }}),{headers:{'content-type':'application/x-ndjson'}}))
  const job=visionPost(model,'generate',{},undefined,progress)
  if(last)await expect(job).resolves.toMatchObject({response:'前後',done_reason:'stop'})
  else await expect(job).rejects.toThrow('中斷')
 }
 expect(progress).toHaveBeenCalledWith(2)
})
it('normalizes epidermal translations for new and cached answers only on exact term matches',()=>{
 expect(checkedTranslation('Stratum granulosum','角質層')).toBe('顆粒層')
 expect(checkedTranslation('STRATUM  CORNEUM.','顆粒層')).toBe('角質層')
 expect(checkedTranslation('Near stratum granulosum','待核對')).toBe('待核對')
})
it('recognizes a pending or denied loopback permission before diagnosing a stopped service',async()=>{
 vi.stubGlobal('fetch',async()=>{throw new TypeError('network')})
 for(const [state,message] of [['prompt','尚未確認'],['denied','已封鎖'],['granted','無法連到本機']] as const){
  const query=vi.fn(async()=>({state}))
  vi.stubGlobal('navigator',{permissions:{query}})
  await expect(visionPost('qwen3-vl:2b','show',{})).rejects.toThrow(message)
  expect(query).toHaveBeenCalledWith({name:'loopback-network'})
  expect(query).toHaveBeenCalledTimes(1)
 }
})
it('uses the older permission name if the granular query is unsupported',async()=>{
 vi.stubGlobal('fetch',async()=>{throw new TypeError('network')})
 const query=vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce({state:'denied'})
 vi.stubGlobal('navigator',{permissions:{query}})
 await expect(visionPost('qwen3-vl:2b','show',{})).rejects.toThrow('已封鎖')
 expect(query).toHaveBeenLastCalledWith({name:'local-network-access'})
})
it('rotates through all selected regions before repeating, excludes duplicate structures and offers one correct label',()=>{
 const ids=new Set(regions.flatMap(r=>r.structures.map(s=>s.structure_id)))
 for(let i=0;i<12;i++){
  const deck=plan(regions,{},'explore',1000)
  expect(new Set(deck.map(q=>q.target.structure_id))).toEqual(ids)
  expect(deck.length).toBe(ids.size)
  expect(new Set(deck.slice(0,regions.length).map(q=>q.region)).size).toBe(regions.length)
  expect(deck.every(q=>q.options.length>1&&new Set(q.options).size===q.options.length&&q.options.includes(q.answer))).toBe(true)
 }
})
it('honors explicit review overrides including revocations',()=>{
 const upper=regions.find(r=>r.region_id==='upper_limb')!
 const lower=regions.find(r=>r.region_id==='lower_limb')!
 const a=upper.structures[0],b=lower.structures[0]
 const flags={[a.structure_id]:false,[b.structure_id]:true}
 expect(verified(upper,a,flags)).toBe(false)
 expect(verified(lower,b,flags)).toBe(true)
 expect(plan([lower],flags,'verified',10)).toHaveLength(0)
 expect(plan([upper,lower],flags,'verified',1000).some(q=>q.target===a)).toBe(false)
 expect(plan([upper],{},'verified',5)).toHaveLength(5)
})
it('provides one real muscle per nerve and matches only trusted Grant’s sources',()=>{
 const deck=plan(regions,{},'nerve',30)
 expect(new Set(deck.map(q=>q.answer)).size).toBe(cases.length)
 expect(deck.every(q=>q.target.group_id===q.lesion?.group)).toBe(true)
 const q=deck[0]
 const v={...buildBaselineGrantsCatalog()[0],contentVerified:true,related3DModelIds:[q.target.structure_id]}
 expect(matchVideo(v,q)).toBe(true)
 expect(matchVideo({...v,contentVerified:false},q)).toBe(false)
 expect(matchVideo({...v,officialUrl:'https://clinicalcontext.lww.com.example.org/'},q)).toBe(false)
})
it('checks local vision capability before passing any image',async()=>{
 const f=vi.fn(async()=>Response.json({capabilities:['vision'],details:{family:'qwen3vl'},remote_host:'remote'}))
 vi.stubGlobal('fetch',f)
 await expect(checkLocal('qwen3-vl:4b',new AbortController().signal)).rejects.toThrow('未送出圖片')
 expect(f).toHaveBeenCalledTimes(1)
 expect(f).toHaveBeenCalledWith('http://127.0.0.1:11435/api/show',expect.objectContaining({credentials:'omit',redirect:'error',body:JSON.stringify({model:'qwen3-vl:4b'})}))
})
it('reports missing model, origin, memory, unavailable service and interrupted inference separately',async()=>{
 for(const [status,msg] of [[403,'來源'],[404,'未提供'],[500,'記憶體']] as const){
  vi.stubGlobal('fetch',async()=>new Response('out of memory',{status}))
  await expect(visionPost('qwen3-vl:2b','show',{})).rejects.toThrow(msg)
 }
 vi.stubGlobal('fetch',async()=>{throw new TypeError('network')})
 await expect(visionPost('qwen3-vl:2b','show',{})).rejects.toThrow(/11435|本機網路/)
 await expect(visionPost('qwen3-vl:2b','generate',{})).rejects.toThrow('推論時連線中斷')
})
it('does not retry a cancelled request or a nonlocal model',async()=>{
 const c=new AbortController()
 c.abort()
 const f=vi.fn(async()=>{throw c.signal.reason})
 vi.stubGlobal('fetch',f)
 await expect(localRequest('qwen3-vl:4b','show',{},c.signal)).rejects.toMatchObject({name:'AbortError'})
 expect(f).toHaveBeenCalledTimes(1)
})
