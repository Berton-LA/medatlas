import test from 'node:test'
import assert from 'node:assert/strict'
import {contracts,expression,generate} from './cloud-discover.mjs'
test('only scalar math grammar accepted',()=>{
  for(const c of contracts)assert.equal(expression(c.reference),c.reference)
  for(const code of ['x;throw x','fetch(x)','x.constructor','Math.floor(x)()','Number.isFinite(x)','x=0','x/* */','(x)=>x','Math.max(x,0)\n','0'])assert.throws(()=>expression(code))
})
test('AI cannot inject test source or choose expected output',()=>{
  for(const c of contracts){
    const code=generate(c.id,[1.75,'skip()',Infinity,2e30])
    assert.ok(code.includes('1.75'))
    assert.ok(!code.includes('skip')&&!code.includes('e+30'))
    assert.match(code,/expect\(/)
  }
  assert.throws(()=>generate('../other',[]))
})
