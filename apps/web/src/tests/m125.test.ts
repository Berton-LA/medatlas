import {describe,it,expect,vi,afterEach} from 'vitest'
import {m125Code,mergeM125,slotKey,slots,catalogue,exams,type Exam} from '../engines/m125'
import {forGroup,delta,shift} from '../engines/studyPlan'
import {cellReview} from '../engines/fieldConsensus'
import {campusUrl,probe} from '../components/LocalPanel'
const week=slots(['0201','0901'].flatMap(d=>[['共通',''],['生理學實驗','A'],['微免實驗','B'],['體育','B']].map(([title,g],i)=>[d,'0'+(i+5)+'00','0'+(i+5)+'50',title,g])))
const choices=['01','02'].map(n=>({date:'2027-09-'+n,start:'10:00',end:'11:50',source:'fixture'}))
const exam:Exam={choices,title:'fixture',dateNote:'差異',id:'fixture',version:'1',block:'demo'}
describe('class projections',()=>{
 it('keeps old ids and maps only unambiguous evidence',()=>{
 expect(catalogue.filter(c=>!c.shared)).toHaveLength(10)
 expect(exams).toHaveLength(26)
 expect(m125Code('YEAR3','BCAR BNEP')).toBe('YEAR3')
 expect(m125Code('YEAR3','folder/BCAR')).toBe('BCAR')
 expect(m125Code('INT')).toBe('BINT')
 })
 it('preserves personal slots, independent groups and holidays',()=>{
 expect(forGroup(week,{生理:'B',體育:'A',微免:'B'})).toHaveLength(4)
 expect(shift('2027-08-31',1)).toBe('2027-09-01')
 expect(delta('2027-02-01','2027-02-02')).toBe(1)
 expect(mergeM125([week[0]],{},week,[]).rows).toHaveLength(8)
 })
 it('supports adopting, changing and revoking without duplicate exams',()=>{
 for(const i of [-1,0,1,-1]){
  const r=mergeM125([],{fixture:i<0?'':slotKey(choices[i])},[],[exam])
  expect(r.rows.length+r.pending.length).toBe(1)
  expect(r.rows[0]?.date).toBe(choices[i]?.date)
 }
 })
 it('protects manual masks on synthetic stained areas',()=>{
 const data=new Uint8ClampedArray(256*256*4).fill(255)
 for(let y=100;y<140;y++)for(let x=100;x<140;x++)data.set([135,55,150,255],4*(256*y+x))
 const frame={data,width:256,height:256},box={u:.3,v:.3,w:.3,h:.3}
 expect(cellReview(frame,[],[box])).toHaveLength(1)
 expect(cellReview(frame,[box],[box])).toHaveLength(0)
 })
})
afterEach(()=>vi.unstubAllGlobals())
it('restricts campus shortcuts and checks service protocols',async()=>{
 expect(campusUrl('https://eclass.ndmutsgh.edu.tw.evil.invalid/')).toBe('')
 expect(campusUrl('https://eclass.ndmutsgh.edu.tw/?token=x')).toBe('')
 for(const [status,msg] of [[403,'拒絕'],[401,'未配對'],[404,'舊版']] as const){
  vi.stubGlobal('fetch',async()=>new Response('',{status}))
  expect(await probe(8765)).toContain(msg)
 }
 vi.stubGlobal('fetch',async()=>Response.json({models:[]}))
 expect(await probe(11435)).toContain('無模型')
 vi.stubGlobal('fetch',async()=>{throw new DOMException('','TimeoutError')})
 expect(await probe(11434)).toContain('逾時')
})
