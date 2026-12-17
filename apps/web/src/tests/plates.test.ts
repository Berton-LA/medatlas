import {it,expect} from 'vitest'
import {mapToPlate,comparePixels} from '../engines/plates'
it('轉換裁切座標並拒絕範圍外的針尖',()=>{
 const box={u:.25,v:.25,w:.25,h:.5}
 expect(mapToPlate({u:.375,v:.5},box)).toEqual({u:.5,v:.5})
 expect(()=>mapToPlate({u:.1,v:.2},box)).toThrow()
})
it('空白及不同視野不能拿來配對標籤',()=>{
 const a=new Uint8ClampedArray(4096)
 expect(comparePixels(a,a)).toBeFalsy()
 for(let i=0;i<a.length;i++)a[i]=i%255
 expect(comparePixels(a,a)).toBeTruthy()
 expect(comparePixels(a,a.map(v=>255-v))).toBeFalsy()
})
