import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {options,apply} from './cloud-logic.mjs'
const src=['studyPlan','studyIndex','bookSprint'].map(n=>readFileSync('apps/web/src/engines/'+n+'.ts','utf8'))
const choices=options(src)
test('fixed edit vocabulary excludes import validation',()=>{
  assert.deepEqual([...new Set(choices.map(c=>c.file))],[0,1,2])
  assert.ok(!choices.some(c=>c.file===0&&c.start>=src[0].indexOf('export function parsePlan')&&c.start<src[0].indexOf('export function forGroup')))
})
test('reject arbitrary payloads and conflicting or excessive edits',()=>{
  for(const bad of [[],[0,0],[-1],[choices.length],['0'],[0,1,2,3],[0,choices.length-1],{code:'x'}])
    assert.throws(()=>apply(src,choices,bad))
})
test('repairs two coupled date errors without rewriting surrounding code',()=>{
  const damaged=[src[0].replace('ms(s)+n','ms(s)-n').replace('ms(to)-ms(from)','ms(to)+ms(from)')]
  assert.equal(apply(damaged,options(damaged),[0,1]).result,src[0])
})
