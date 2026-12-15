import {expect,it,vi} from 'vitest'
import {chapters,queryCatalog,singleLink} from '../components/grantCatalog'
import {decodeVision,readHints,checkVision} from '../components/labVision'
it('keeps chapter identities distinct and preserves the printed running times',()=>{
 expect(new Set(chapters.map(c=>c.id)).size).toBe(77)
 expect(chapters.reduce((t,c)=>t+Number(c.time.slice(0,2))*60+Number(c.time.slice(3)),0)).toBe(51658)
 expect(queryCatalog('heart').map(c=>c.id)).toEqual(['3.5','3.6'])
 expect(queryCatalog('heart',3)).toEqual([])
 expect(queryCatalog('7.1')).toHaveLength(1)
})
it('rejects a portal, offsite origin and tokens',()=>{
 for(const s of ['https://clinicalcontext.lww.com/en/grants-dissection-videos','https://other.invalid/en/grants-dissection-videos/test','https://clinicalcontext.lww.com/en/grants-dissection-videos/test?token=x'])expect(singleLink(s)).toBe('')
})
it('rejects duplicate pages and illegal positions',()=>{
 const p={sha:'a'.repeat(64),unit:'test',file:'a.webp',page:1,labels:[{name:'a',pin:[.5,.3]}]}
 const read=(pages:unknown[])=>readHints(JSON.stringify({format:'MedAtlasLabels1',pages}))
 expect(read([p])).toHaveLength(1)
 expect(()=>read([p,p])).toThrow()
 expect(()=>read([{...p,labels:[{name:'b',pin:[1.1,0]}]}])).toThrow()
 expect(decodeVision(JSON.stringify({points:[{name:'x',x:20,y:1001}]}))).toEqual([])
})
it('keeps images away from text-only and remote models',async()=>{
 for(const meta of [{capabilities:['completion']},{capabilities:['vision'],remote_host:'remote.invalid'}]){
 const f=vi.fn(async()=>({ok:true,json:async()=>meta}))
 vi.stubGlobal('fetch',f)
 try{await expect(checkVision({} as HTMLImageElement)).rejects.toThrow()
 expect(f).toHaveBeenCalledTimes(1)}finally{vi.unstubAllGlobals()}
 }
})
