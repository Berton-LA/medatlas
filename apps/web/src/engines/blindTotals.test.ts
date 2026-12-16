import {it,expect} from 'vitest'
import {blindTotals} from '../components/VisionBenchmark'

it('includes every attempted target, separating abstention, timeout and error',()=>{
 const results=['correct','wrong',''].map((name,i)=>({label:'',name,expected:'correct',hit:i===0}))
 expect(blindTotals([{count:3,results},{count:2,results:[],error:'deadline',timeout:true},{count:1,results:[],error:'bad'}]))
  .toEqual({n:6,c:1,wrong:1,abstain:1,timeout:2,error:1,accuracy:'50.0%',coverage:'33.3%',overall:'16.7%'})
 expect(blindTotals([]).accuracy).toBe('無法估計')
})
