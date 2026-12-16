// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {it,expect,vi,afterEach} from 'vitest'
import {ledger,queueSummary,selfTest,layoutOnly,byBand} from '../engines/reviewQueue'
import {audit,plan,visibleMasks,owner,save,uid,pages,type Sheet,type Mark} from '../engines/occlusion'
import {combine,minimal,stage,inbox,exchange,applyPacket} from '../engines/maskExchange'
import {conflict,locateOne} from '../components/BlindDesk'
import {requireRunner,resume4B,noteTimeout,paused4B} from '../components/VisionConnection'
import {completeFields} from '../components/qwenPractice'
import {readyIndex,pair,type Job} from '../engines/media15'
import {googleAuthManager} from '../engines/googleAuthManager'
import * as lib from '../engines/driveMaterialLibrary'
import * as masks from '../engines/maskSource'

const a:Mark={id:'1',u:.1,v:.2,w:.09,h:.05,name:'Ii|CD74',verified:true,reason:'private OCR'}
const b:Mark={...a,id:'2',u:.3,name:'Other',verified:false}
const img={id:'test',image:'abc',revision:1,checks:[],marks:[a,b],sealed:true,warnings:'',title:'private slide'} as unknown as Sheet
const id='medatlas_drive_account_key_local_v1'
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear()})
it('counts an approved fact once, keeps unfinished entries hidden and isolates the unsafe page',()=>{
 const duplicate={...a,id:'3',name:'CD74',u:.5}
 const s={...img,marks:[a,b,duplicate]}
 expect(ledger(s)).toMatchObject({approved:2,questions:1,masks:3})
 expect(queueSummary([s,s]).at(-1)).toBe(1)
 expect(visibleMasks(s,a,1)).toEqual(s.marks)
 expect(plan([{...s,sealed:false}],0).cards).toHaveLength(0)
 expect(plan([{...s,checks:[{...a,v:.6}]}],0).cards).toHaveLength(0)
 expect(audit([{...a,tip:{u:.11,v:.21}}])).toContain('遮到箭尖')
})
it('permits self comparison only on a checked surface, never grants names',()=>{
 const v={...img,marks:[b]}
 expect(selfTest(v)?.items).toEqual([b])
 expect(plan([v],0).cards).toEqual([])
 expect(selfTest({...v,sealed:false})).toBeUndefined()
})
it('keeps risky ink in place until an explicit non-answer decision',()=>{
 const x={...b,name:'',texture:true,skip:true}
 const s={...img,marks:[a,x,{...b,texture:true,skip:true}]}
 expect(byBand(s.marks,'texture')).toEqual([x])
 expect(byBand([...s.marks,{...b,tip:{u:.31,v:.22}}],'texture')).toEqual([])
 const t=layoutOnly(s,'texture')
 expect(t.marks[1].ignore).toBe(true)
 expect(t.marks[2].ignore).toBeFalsy()
 expect(t.sealed).toBe(false)
 expect(s.sealed).toBe(true)
})
it('strips every field except geometry and merges idempotently without approvals',()=>{
 const data=minimal([{...a,concept:'private',tip:{u:.2,v:.5}},b,{...a,labelOnly:true}])
 expect(Object.keys(data[0])).toEqual(['u','v','w','h'])
 const out=combine([a],data)
 expect(out).toHaveLength(2)
 expect(out[1]).toMatchObject({name:'',verified:false,skip:true})
 expect(combine(out,data)).toBe(out)
 expect(()=>combine(out,[{...a,v:NaN}])).toThrow()
})
it('replays a same-account private upload without duplicate or secret fields, and blocks identity drift',async()=>{
 localStorage.setItem(id,'acct_test')
 const sheet=await save({...img,id:uid(),owner:owner(),revision:0,sha:'abc',version:'v',page:1})
 vi.spyOn(masks,'hash').mockResolvedValue('abc')
 vi.spyOn(googleAuthManager,'getValidToken').mockReturnValue('temporary')
 vi.spyOn(lib,'fetchDriveAccountIdentity').mockResolvedValue({accountKey:owner(),displayName:''})
 const fetch=vi.fn().mockResolvedValueOnce(Response.json({files:[]})).mockResolvedValueOnce(Response.json({id:'x'})).mockResolvedValueOnce(Response.json({files:[]}))
 vi.stubGlobal('fetch',fetch)
 const p=await stage(sheet)
 expect((await inbox()).some(t=>t.pending)).toBe(true)
 expect((await exchange(new AbortController().signal)).sent).toBe(1)
 const packet=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=fail;r.readAsText(fetch.mock.calls[1][1].body.get('file'))})
 expect(packet).not.toMatch(/OCR|private|CD74|name|verified|temporary|acct_test/)
 expect((await exchange(new AbortController().signal)).sent).toBe(0)
 expect(await applyPacket(p,sheet)).toBe(false)
 const revised=await save({...sheet,sealed:false,marks:[a]})
 expect(await applyPacket(p,revised)).toBe(true)
 expect((await pages.get(sheet.id))?.sealed).toBe(false)
 localStorage.setItem(id,'acct_other')
 expect(await inbox()).toEqual([])
 await expect(exchange(new AbortController().signal)).rejects.toThrow('身分')
 expect(fetch).toHaveBeenCalledTimes(3)
})
it('uses one position once with surplus, missing and normalized distance',()=>{
 const g={u:.2,v:.3,w:.2,h:.2}
 expect(locateOne(g,[{u:.2,v:.3},{u:.3,v:.4},{u:.9,v:.9}])).toMatchObject({hit:true,extra:2})
 expect(locateOne(g,[{u:.3,v:.4}]).errorFraction).toBeCloseTo(0)
 expect(locateOne(g,[])).toMatchObject({hit:false,extra:0})
})
it('rejects near duplicates inside the holdout itself',()=>{
 const g={id:'1',book:'a',glass:'s',dh:'0000000000000000',sha:'one',group:'A',name:'',level:'組織',role:'保留',image:new Blob()}
 expect(conflict([g,{...g,id:'2',sha:'other',glass:'x',group:'X',dh:'000000000000000f'}])).toBe(true)
})
it('pauses only 4B after consecutive timeouts and waits for explicit resume',()=>{
 const m='qwen3-vl:4b'
 noteTimeout(m);expect(paused4B()).toBe(false)
 noteTimeout(m);expect(()=>requireRunner(m)).toThrow('暫停')
 expect(()=>requireRunner('qwen3-vl:2b')).not.toThrow()
 resume4B();expect(paused4B()).toBe(false)
})
it('does not accept partial schemas, empty replies, arrays, or wrong labels',()=>{
 const x={name:'',zh:'',clue:''}
 expect(completeFields({A:x},1)).toBe(true)
 for(const v of [{B:x},{A:{}},[x],null,{A:{name:'test',clue:'text'}}])expect(completeFields(v,1)).toBe(false)
})
it('retries readiness reads without replaying pairing codes or accepting another revision',async()=>{
 const send=vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(Response.json({worker_bind:'127.0.0.1',ready:true})).mockResolvedValueOnce(Response.json({token:'mock'}))
 vi.stubGlobal('fetch',send)
 await pair('fixture')
 expect(send.mock.calls.filter(q=>q[0].endsWith('/pair'))).toHaveLength(1)
 send.mockResolvedValueOnce(new Response('',{status:404})).mockResolvedValueOnce(Response.json({revision:'old'}))
 await expect(readyIndex({id:'a',revision:'new'} as Job)).rejects.toThrow('改版')
})
import {marginLabels} from '../engines/marginLabels'
it('adds coverage on tinted margins without following long leader lines',()=>{
 const width=500,height=300,data=new Uint8ClampedArray(width*height*4)
 const paint=(x:number,y:number,c:number[])=>data.set(c,4*(width*y+x))
 for(let i=0;i<width*height;i++)data.set([161,205,194,255],4*i)
 expect(marginLabels({width,height,data})).toEqual([])
 for(let y=21;y<32;y++)for(let x=18;x<100;x+=6)paint(x,y,[24,34,29,255])
 for(let x=100;x<312;x++)paint(x,27,[21,23,29,255])
 const out=marginLabels({width,height,data})
 expect(out.some(b=>b.u<.04&&b.u+b.w>=.195&&b.u+b.w<.31)).toBe(true)
})
it('never selects named marks, reviewed targets or arrow tips in a region',()=>{
 const d={...b,name:'',texture:true,skip:true}
 expect(byBand([d,a,{...d,target:b},{...d,name:'X'}],1)).toEqual([d])
 expect(byBand([d],0)).toEqual([])
})
