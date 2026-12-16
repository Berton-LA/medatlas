// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {it,expect,vi,afterEach} from 'vitest'
import {conflict} from '../components/BlindDesk'
import {fragments,joinWords} from '../engines/maskSource'
import {save,pages,historyTable,uid,owner,type Sheet,fact} from '../engines/occlusion'
import {visionPost} from '../components/VisionConnection'

afterEach(()=>vi.unstubAllGlobals())
it('keeps native term offsets on the line and preserves context',()=>{
 const w={u:.1,v:.1,w:.7,h:.03,text:'Compare CD74 and HLA-DM with TAP1/2',why:'PDF'}
 const rows=fragments(w,'BINF',[],[],s=>s.length)
 expect(rows.map(t=>t.text)).toEqual(['CD74','HLA-DM','TAP1/2'])
 expect(rows.every(r=>r.w<w.w/2)).toBe(true)
 expect(joinWords([{...w,w:.05,text:'HLA-'},{...w,w:.03,v:.13,text:'DM'}]).map(t=>t.text)).toEqual(['HLADM','HLADM'])
})
it('blocks glass, book and visual duplicates even after renaming',()=>{
 const g={id:'a',book:'a',glass:'s',dh:'0000000000000000',sha:'one',group:'A',name:'',level:'組織',role:'開發',image:new Blob()}
 const h={...g,id:'b',role:'保留',group:'B',book:'b',glass:'other',sha:'two',dh:'ffffffffffffffff'}
 expect(conflict([g,h])).toBe(false)
 for(const patch of [{book:'a'},{glass:'s'},{group:'A'},{dh:'000000000000000f'}])expect(conflict([g,{...h,...patch}])).toBe(true)
})
it('preserves approved history, rejects stale draft writes and isolates account changes',async()=>{
 const m={name:'CD74',reason:'manual',verified:true,id:uid(),u:.1,v:.2,w:.2,h:.2}
 const a=await save({id:uid(),owner:owner(),revision:0,sealed:true,marks:[m,{...m,id:uid(),name:'Ii'}]} as Sheet)
 expect(fact(a,a.marks[0])).toEqual(fact(a,a.marks[1]))
 await save({...a,sealed:false})
 await expect(save(a)).rejects.toThrow('更新')
 await expect(save({...a,owner:'different'})).rejects.toThrow('帳號')
 expect((await historyTable.get(a.id+'/1'))?.sealed).toBe(true)
 expect((await pages.get(a.id))?.revision).toBe(2)
})
it('bounds lock waiting, cancels before fetch, and ignores a late grant',async()=>{
 let request!:()=>Promise<unknown>
 const fetch=vi.fn()
 vi.stubGlobal('fetch',fetch)
 vi.stubGlobal('navigator',{locks:{request:(_:string,opt:{signal:AbortSignal},cb:()=>Promise<unknown>)=>new Promise((_,fail)=>{
  request=cb;opt.signal.addEventListener('abort',()=>fail(opt.signal.reason))
 })}})
 await expect(visionPost('qwen3-vl:2b','generate',{},undefined,undefined,10)).rejects.toThrow('排隊')
 await expect(request()).rejects.toBeTruthy()
 expect(fetch).not.toHaveBeenCalled()
})
it('does not wait on a disconnected capability check after navigation',async()=>{
 vi.stubGlobal('fetch',()=>new Promise(()=>{}))
 const c=new AbortController()
 const res=visionPost('qwen3-vl:2b','show',{},c.signal)
 c.abort()
 await expect(res).rejects.toMatchObject({name:'AbortError'})
})
