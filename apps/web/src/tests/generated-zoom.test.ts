import {expect,it} from 'vitest'
import {clampView} from '../engines/deepZoom'
const cases=[NaN,Infinity,-Infinity,-1,0,0.01,0.1,0.55,1,1.25,59.99,60,1024,1025,3599.99,3600,360001,256,512,768,0.5,0.7023896286458597,0.7225108181482647,0.05142164512707259,0.8796490826343035,1692.5681758338892,417.7512270010152,980.7228062058357,453.4319973098836]
it.each(cases)('zoom boundary %s',x=>{
  const v=clampView({x:0.5,y:0.5,z:x})
  expect(v.z).toBe(!(x>=1)?1:x>1024?1024:x)
  expect(clampView(v)).toEqual(v)
})
