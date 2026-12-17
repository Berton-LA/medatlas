import {describe,expect,it} from 'vitest'
import {unitKey,unitRenderSafe,distinctUnits,balanced,visiblePointers} from '../engines/unitExam'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import type {AuditResult,PracticeMask} from '../engines/practiceMasks'
const slide=(id='1',unitName='軟骨與骨')=>({id,sha256:id.repeat(64),unitName,courseId:'histology',imageAssetRole:'handout_figure',imageBlob:new Blob(['x']),annotations:[]} as unknown as Spec)
describe('mixed unit scoring',()=>{
 it('requires explicit eligible labels and current images',()=>{
  expect(unitKey(slide())).toBe('軟骨與骨')
  for(const patch of [{isReferenceOnly:true},{sha256:'bad'},{unitName:'未分類／待核對'},{imageAssetRole:'answer_sheet'}])
   expect(unitKey({...slide(),...patch} as Spec)).toBe('')
 })
 it('requires rendered masks on embedded labels without changing approval',()=>{
  const s={...slide(),hasEmbeddedAnswerText:true,answerMaskConfirmed:false}
  expect(unitRenderSafe(s,[])).toBe(false)
  expect(unitRenderSafe(s,[{u:.1,v:.1,w:.2,h:.1}])).toBe(true)
  expect(s.answerMaskConfirmed).toBe(false)
 })
 it('does not count duplicates or conflicting labels',()=>{
  expect(distinctUnits([slide(),slide()])).toHaveLength(1)
  expect(distinctUnits([slide(),slide('1','皮膚')])).toHaveLength(0)
 })
 it('requires different sources and different units',()=>{
  const a=slide(),b=slide('2','皮膚')
  expect(balanced([a,slide('2')],2)).toHaveLength(0)
  expect(balanced([a,b].map(s=>({...s,originImageGroupId:'one'})),2)).toHaveLength(0)
  expect(balanced([a,b,slide('3')],2).map(unitKey).sort()).toEqual([unitKey(a),unitKey(b)].sort())
 })
 it('removes only compromised targets while retaining all masks',()=>{
  const m=[{u:.2,v:.2,w:.1,h:.1}] as PracticeMask[]
  const r={issue:'overlap',coverage:1,arrows:[{u:.3,v:.3},{u:.305,v:.25},{u:.6,v:.6}]} as unknown as AuditResult
  expect(visiblePointers(r,m)).toEqual([r.arrows[2]])
  expect(m).toEqual([{u:.2,v:.2,w:.1,h:.1}])
  expect(visiblePointers({...r,coverage:48},m)).toBeUndefined()
  expect(visiblePointers(r,[])).toBeUndefined()
 })
})
