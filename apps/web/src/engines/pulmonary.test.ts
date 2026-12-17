import 'fake-indexeddb/auto'
import {it,expect} from 'vitest'
import {acid,gases,ventilate,mechanics,spirometry,vq,winter,gap} from './pulmonary'
import {fresh,history,persist,fact,type Result} from './pulStudy'
import {events,event} from './coach'
import {db} from '../db/medatlasDb'
import {mergeSyncEventLogs} from './syncEngine'

it('uses mL, minutes and explicit oxygen units',()=>{
 expect(ventilate(500,150,12)).toEqual({minute:6,alveolar:4.2})
 expect(ventilate(250,150,24)).toEqual({minute:6,alveolar:2.4})
 expect(ventilate(250,250,24).alveolar).toBe(0)
 const air=gases(.21,'fraction',760,47,40,.8,90)
 expect(air.alveolar).toBeCloseTo(99.73,9)
 expect(air.gradient).toBeCloseTo(9.73,9)
 expect(air).toEqual(gases(21,'%',760,47,40,.8,90))
 expect(gap(140,105,12)).toBe(23)
})
it('checks elastic end-inspiration, time constant and flow direction',()=>{
 const m=mechanics(500,150,12,100,3)
 expect(m.wave[48].v).toBe(500)
 expect(m.wave[48].p).toBeCloseTo(5,8)
 expect(m.wave[120].v).toBeCloseTo(0)
 expect(m.wave[24].flow).toBeGreaterThan(0);expect(m.wave[56].flow).toBeLessThan(0)
 expect(m.tau).toBeCloseTo(.3)
 expect(mechanics(500,150,12,100,12).peak).toBeGreaterThan(m.peak)
 expect(mechanics(500,150,12,50,3).elastic).toBe(10)
})
it('separates the four boundary conditions',()=>{
 expect(vq(4,5).ratio).toBe(.8)
 expect(vq(0,5).label).toBe('分流極限')
 expect(vq(4,0).ratio).toBe(Infinity)
 expect(vq(0,0).ratio).toBeNull()
})
it('uses inclusive limits for Winter',()=>{
 expect(winter(12,24).judgment).toBe('符合預期')
 expect(winter(12,28).judgment).toBe('符合預期')
 expect(winter(12,23.9999).judgment).toBe('低於預期')
 expect(winter(12,28.0001).judgment).toBe('高於預期')
})
it('does not diagnose restriction from low FVC or round first',()=>{
 expect(spirometry(2,2.5,.72,3.1).pattern).toContain('不能確認')
 expect(spirometry(2,2.5,.72,3.1,4.8,4.8).pattern).toContain('非特異')
 expect(spirometry(2,2.5,.72,3.1,4.7999,4.8).pattern).toContain('限制型')
 expect(spirometry(1.5,2.5,.72,3.1,4,4.8).pattern).toContain('混合型')
 expect(spirometry(2.79999,4,.7,3).pattern).toContain('阻塞')
 expect(spirometry(2.8,4,.7,3).pattern).not.toContain('阻塞')
})
it('rejects invalid data, extreme or inconsistent pairs',()=>{
 const bad=[()=>ventilate(20,25,12),()=>ventilate(500,-1,12),()=>ventilate(99999,30,10),
 ()=>mechanics(400,100,10,0,3),()=>vq(-1,2),()=>spirometry(1,0,.7,3),()=>spirometry(2,3,NaN,3),
 ()=>gases(.21,'%',760,47,40,.8,90),()=>gases(21,'fraction',760,47,40,.8,90),
 ()=>gases(21,'%',760,47,40,0,90),()=>gases(21,'%',760,47,40,NaN,90),
 ()=>gases(21,'%',760,47,180,.8,90),()=>acid({ph:7.4,p:80,h:24}),()=>acid({ph:7.3,p:NaN,h:15}),()=>gap(140,NaN,24)]
 bad.forEach(f=>expect(f).toThrow())
})
it('distinguishes teaching vignettes and does not infer normality from pH',()=>{
 const read=(ph:number,p:number,h:number)=>acid({ph,p,h})
 expect(read(7.29,26,12).main).toBe('代謝性酸中毒')
 expect(read(7.49,46,34).main).toBe('代謝性鹼中毒')
 expect(read(7.26,60,26).comp).toContain('較符合急性')
 expect(read(7.55,25,21).main).toBe('呼吸性鹼中毒')
 expect(read(7.1,40,12).comp).toContain('合併呼吸性酸中毒')
 expect(read(7.4,20,12).comp).toContain('合併呼吸性鹼中毒')
 expect(read(7.35,60,32).comp).toContain('較符合慢性')
 expect(read(7.4,40,24).main).toContain('不能唯一')
})
it('persists a single practice result across retries and surfaces offline disagreement',async()=>{
 const result:Result={...fresh(4),predict:0,ok:true,at:new Date().toISOString(),answer:'99.73',given:'99.73',reason:'',explain:''}
 await persist('tablet',{draft:result})
 const ok=await Promise.all([persist('tablet',{result}),persist('phone',{result})])
 expect(ok.filter(Boolean)).toHaveLength(1)
 expect(await persist('phone',{draft:result})).toBe(false)
 const rows=await events(),id='pul-try-'+result.id
 const old=rows.find(e=>e.eventId===id)!
 const incoming=event(old.deviceId==='phone'?'tablet':'phone',{pul:{result:{...result,ok:false}}},id)
 const merge=mergeSyncEventLogs(rows,[incoming])
 expect(merge.conflicts).toHaveLength(1)
 expect(history(merge.mergedEvents).done).toHaveLength(1)
 expect(history(rows).drafts).toHaveLength(0)
 expect(await db.srsStates.get(fact(4))).toBeTruthy()
 expect(await db.attempts.count()).toBe(0)
})
