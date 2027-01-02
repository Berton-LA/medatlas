import {expect,it} from 'vitest'
import {canvasToNormalizedPdf} from '../engines/inkCoords'
const cases=[NaN,Infinity,-Infinity,-1,0,0.01,0.1,0.55,1,1.25,59.99,60,1024,1025,3599.99,3600,360001,0.5,0.9,-0.1,0.7418177377824242,0.028490493474918166,0.3499814137846884,0.5592423463129435,654.7005685749473,1001.4357031041945,200.0991725646927,1927.0099075389744]
it.each(cases)('ink boundary %s',x=>{
  const v=canvasToNormalizedPdf(10,20,{width:100,height:80,rotation:90},x)
  expect(v.pressure).toBe(Number.isNaN(x)?0.5:x<0.1?0.1:x>1?1:x)
  expect([v.u,v.v]).toEqual([0.25,0.9])
})
