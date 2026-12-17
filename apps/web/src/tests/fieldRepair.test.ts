import {it,expect} from 'vitest'
import {inferUnit,simplify,suggestUnit,unionArea} from '../engines/fieldRepair'
import {canonicalUnit} from '../engines/ospeScope'
import type {Spec} from '../engines/atlasTargets'
it('merges duplicates and adjacent ink without changing inputs',()=>{
 const a={u:.1,v:.1,w:.1,h:.02},b={...a,u:.201},c={...a,w:.05}
 const input=[a,b,c,{...a}]
 const r=simplify(input,[])
 expect(r.unique).toBe(2);expect(r.result).toHaveLength(1)
 expect(unionArea(input)).toBeCloseTo(.4)
 expect(unionArea(r.result)).toBeGreaterThanOrEqual(unionArea(input))
 expect(input[0].w).toBe(.1)
 expect(simplify(input,[{u:.2005,v:.11}]).result).toHaveLength(2)
})
it('suggests units from source text without approving answers',()=>{
 const s={courseId:'histology',unitName:'未分類',sourceMaterialTitle:'ＣＡＲＴＩＬＡＧＥ_01'} as Spec
 const suggestion=suggestUnit(s,[s],[],{page:'bone and cartilage'})
 expect(suggestion.unit).toBe('軟骨與骨')
 expect(suggestion.level).toBe('高')
 expect(s.unitName).toBe('未分類')
 expect(inferUnit('bone marrow')).not.toContain('軟骨與骨')
 expect(canonicalUnit('Ｂｏｎｅ')).toBe('軟骨與骨')
 expect(canonicalUnit('骨骼肌')).not.toBe('軟骨與骨')
})
it('only uses consistent nearby units as low confidence evidence',()=>{
 const s={courseId:'histology'} as Spec
 const peers=Array(3).fill({unit:'心臟',feature:[4,4]})
 expect(suggestUnit(s,[],[],{feature:[3,3],peers}).level).toBe('低或衝突')
 expect(suggestUnit(s,[],[],{feature:[45,4],peers}).unit).toBe('')
})
