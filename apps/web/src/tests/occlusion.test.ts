import {it,expect} from 'vitest'
import {adjust,contains,canonical,grade,plan,visibleMasks,audit,reason,type Sheet,type Mark} from '../engines/occlusion'
import {initials} from '../engines/practiceMasks'
const box={u:.2,v:.3,w:.1,h:.4}
const first:Mark={...box,name:'CD74|Ii',id:'1',reason:'test',verified:true,target:{...box,u:.45}}
const second:Mark={...first,id:'2',name:'invariant chain',target:{...box,u:.8}}
const distinct:Mark={...first,id:'3',name:'CLIP'}
const s={course:'BINF',id:'p',marks:[first,second,distinct],sealed:true,sha:'1',image:'i',dh:'ffff0000ffff0000'} as Sheet
it('preserves polygon bounds, boundary hits and ellipse corners',()=>{
 const p={...box,path:[{u:.2,v:.3},{u:.3,v:.3},{u:.2,v:.7}]}
 expect(contains(p,{u:.25,v:.5})).toBe(true)
 expect(contains(p,{u:.29,v:.6})).toBe(false)
 expect(contains({...box,shape:'橢圓'},box)).toBe(false)
 expect(adjust(p,{...box,w:.2}).path?.[1].u).toBeCloseTo(.4)
})
it('does not accept a label center as a structure, accepts both reviewed regions',()=>{
 expect(grade(s,first,'',{u:.25,v:.45})).toBe(false)
 expect(grade(s,first,'',{u:.55,v:.3})).toBe(true)
 expect(grade(s,first,'',{u:.86,v:.45})).toBe(true)
 expect(grade(s,first,'invariant chain')).toBe(true)
})
it('hides aliases and repeated names in hide-one study',()=>{
 expect(visibleMasks(s,first,1)).toEqual([first,second])
 expect(visibleMasks(s,first,0)).toHaveLength(3)
 expect(canonical('TAP1/2')).not.toBe(canonical('TAP1'))
})
it('blocks unsealed sources and unresolved tips or excess occlusion',()=>{
 expect(plan([{...s,sealed:false}],0).cards).toHaveLength(0)
 expect(audit([{...first,tip:box}])).toContain('遮到箭尖')
 expect(audit([{...first,w:.8,h:.7}])).toContain('遮蔽過多')
 expect(audit([],[box])).toContain('疑似殘字，請補遮或明確排除非答案')
})
it('selects by verified regions and refuses near duplicates',()=>{
 expect(plan([s],2).cards[0].items).toHaveLength(3)
 expect(plan([s],3).cards).toHaveLength(2)
 expect(plan([s],4).cards).toHaveLength(2)
 const other={...s,sha:'b',image:'c',dh:'ffff0000ffff0001',marks:[{...distinct,clue:'contrast'}]}
 expect(plan([{...s,marks:[{...first,clue:'source'}]},other],5).cards).toHaveLength(0)
 expect(plan([{...s,marks:[{...first,clue:'source'}]},{...other,dh:'abcdeffffffffff0'}],5).cards).toHaveLength(2)
})
it('prioritizes supported terms and excludes numbering',()=>{
 expect(reason('Ii','BINF',[],[])).toBe('醫學術語表')
 expect(reason('HLA-DM','BINF',['HLA DM'],[])).toBe('教師核對提示')
 expect(reason('receptor','INF',[],[])).toBeTruthy()
 expect(reason('CD8','MICRO',[],['CD8'])).toBe('已核試題關聯')
 expect(reason('page','INF',[],[])).toBe('')
})
it('detects a single printed T without treating all dark objects as text',()=>{
 const width=120,height=90,data=new Uint8ClampedArray(width*height*4).fill(255)
 for(let x=20;x<34;x++)for(let y=20;y<38;y++){
  if(y>23&&(x<25||x>28))continue
  data.fill(0,(y*width+x)*4,(y*width+x)*4+3)
 }
 expect(initials({width,height,data})).toHaveLength(1)
})
