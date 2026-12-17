import {it,expect} from 'vitest'
import {manualBoxes,paintMask,polygonBands,replaceManual,restoreBoxes} from '../engines/maskVersioning'
import {tier,type Card} from '../engines/studio'
import type {Spec} from '../engines/atlasTargets'
const rect={u:.1,v:.1,w:.2,h:.4}
const polygon=[{u:.1,v:.1},{u:.3,v:.2},{u:.25,v:.5},{u:.1,v:.4}]
it('保留原版手繪遮罩，只能復原同版原圖',()=>{
 const s={sha256:'x',annotations:[paintMask(rect)]} as Spec
 const updated=replaceManual(s,{masks:[],boxes:{},excluded:[],replacement:polygonBands(polygon,[]).map(paintMask)})
 expect(manualBoxes(s)).toHaveLength(1)
 expect(manualBoxes(updated)).toHaveLength(12)
 expect(restoreBoxes(updated)).toEqual(s.annotations)
 expect(restoreBoxes({...updated,sha256:'y'})).toBeUndefined()
})
it('阻止塗過針尖或退化的多邊形',()=>{
 expect(()=>polygonBands(polygon,[{u:.15,v:.3}])).toThrow()
 expect(()=>polygonBands(polygon.slice(1,3),[])).toThrow()
})
it('隔離項或無練習視野者不得晉級',()=>{
 expect(tier({issue:'衝突'} as Card)).toBe('D')
 expect(tier({} as Card)).toBe('D')
})
