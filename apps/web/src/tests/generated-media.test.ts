import {expect,it} from 'vitest'
import {formatTimestamp} from '../engines/videoBookmarkEngine'
import {formatSecondsToTimeLabel} from '../engines/grantsVideoEngine'
const cases=[NaN,Infinity,-Infinity,-1,0,0.01,0.1,0.55,1,1.25,59.99,60,1024,1025,3599.99,3600,360001,-1.5,-0.5,-0.1,-0.01,-0.001,-0.0001,0.0001111111111111,0.020987834110444803,0.9124574719302667,0.7833035161298154,0.08047952760917454,1546.7395298895144,1267.9724843001468,2019.4435150871627,1909.8158079796408]
it.each(cases)('media boundary %s',x=>{
  const n=Number.isFinite(x)&&x>0?Math.trunc(x):0
  const two=(v:number)=>String(v).padStart(2,'0')
  const hours=Math.trunc(n/3600), minutes=Math.trunc(n/60), seconds=two(n%60)
  expect(formatTimestamp(x)).toBe((hours?two(hours)+':':'')+two(minutes%60)+':'+seconds)
  expect(formatSecondsToTimeLabel(x)).toBe(two(minutes)+':'+seconds)
})
