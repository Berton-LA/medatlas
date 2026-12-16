import {expect,it,vi,afterEach} from 'vitest'
import {smearCells} from './cellFocus'
import {parseSources,sourceFor} from './tissuePack'
import type {Library} from './tissueMatch'
import {visionPost} from '../components/VisionConnection'

const source={file:'one.pdf',book:'e'.repeat(64),page:4,hash:'d'.repeat(64),label:'Blood smear'}
it('isolates exact-source context and excludes ambiguous, overridden or unsafe source labels',()=>{
 const lookup=(citations:unknown[],pages:unknown[]=[])=>sourceFor({pages,citations:parseSources({citations})} as Library,source.hash)
 expect(parseSources({})).toEqual([])
 expect(lookup([source])).toEqual(source)
 expect(lookup([{...source,hash:'c'.repeat(64)}])).toBeUndefined()
 expect(lookup([source,{...source,page:5}])).toBeUndefined()
 expect(lookup([source],[{images:[source],label:''}])).toBeUndefined()
 for(const patch of [{page:0},{label:'neuroblast'},{file:'../a'},{hash:'a'}])expect(()=>lookup([{...source,...patch}])).toThrow()
})
it('returns only isolated stain regions and excludes masks, tiny and highly stained images',()=>{
 const data=new Uint8ClampedArray(300*200*4).fill(255),frame={width:300,height:200,data}
 for(let i=0;i<60000;i++)if(Math.hypot(i%300-95,Math.floor(i/300)-120)<15)data.set([151,58,160,255],i*4)
 const [a]=smearCells(frame,[])
 expect(a.u+a.w/2).toBeCloseTo(95/300,2)
 expect(a.v+a.h/2).toBeCloseTo(.6,2)
 expect(smearCells(frame,[{u:.31,v:.6,w:.1,h:.08}])).toEqual([])
 expect(smearCells({...frame,height:50},[])).toEqual([])
 for(let i=0;i<60000;i++)data.set([151,58,160,255],i*4)
 expect(smearCells(frame,[])).toEqual([])
})
afterEach(()=>vi.unstubAllGlobals())
it('rejects duplicate work without web locks and releases on abort and malformed final records',async()=>{
 vi.stubGlobal('navigator',{})
 const model='qwen3-vl:2b',ctrl=new AbortController()
 const fresh=(done:unknown)=>new Response(JSON.stringify({model,done,response:'new'}),{headers:{'content-type':'application/x-ndjson'}})
 const serve=vi.fn().mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValueOnce(fresh('yes')).mockResolvedValueOnce(fresh(true))
 vi.stubGlobal('fetch',serve)
 const inFlight=visionPost(model,'generate',{},ctrl.signal)
 await expect(visionPost(model,'generate',{})).rejects.toThrow('上一張')
 ctrl.abort()
 await expect(inFlight).rejects.toThrow()
 await expect(visionPost(model,'generate',{})).rejects.toThrow('中斷')
 await expect(visionPost(model,'generate',{})).resolves.toMatchObject({response:'new'})
 expect(serve).toHaveBeenCalledTimes(3)
})
