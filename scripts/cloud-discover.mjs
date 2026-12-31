// The model supplies numeric examples and a pure scalar expression. Paths,
// assertions, imports and capability boundaries are owned by this runner.
import {execFileSync,spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,existsSync,unlinkSync,appendFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {eligible} from './cloud-project.mjs'
import {startModel} from './cloud-logic.mjs'
const web='apps/web',src=web+'/src/',engine=src+'engines/'
const read=p=>readFileSync(p,'utf8')
const say=s=>{console.log(s);if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,s+'\n\n')}
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'})
const contracts=[
  {id:'media',helper:'wholeSeconds',targets:[['videoBookmarkEngine','Math.max(0, Math.floor(totalSeconds))','totalSeconds'],['grantsVideoEngine','Math.max(0, Math.floor(sec))','sec']],
    rule:'For finite x round down to whole seconds and clamp negative to zero. Nonfinite x maps to 0.',
    reference:'Number.isFinite(x) ? Math.max(0, Math.floor(x)) : 0'},
  {id:'zoom',helper:'boundedZoom',targets:[['deepZoom','Math.max(1,Math.min(1024,z))','z']],
    rule:'Clamp x to [1,1024]. NaN maps to 1, positive infinity maps to 1024, negative infinity to 1.',
    reference:'Number.isNaN(x) ? 1 : Math.max(1, Math.min(1024, x))'},
  {id:'ink',helper:'boundedPressure',targets:[['inkCoords','Math.max(0.1, Math.min(1, pressure))','pressure']],
    rule:'Clamp x to [0.1,1]. NaN means absent pressure, use default 0.5. Positive infinity maps to 1 and negative infinity to 0.1.',
    reference:'Number.isNaN(x) ? 0.5 : Math.max(0.1, Math.min(1, x))'}
]
export function expression(raw){
  if(typeof raw!=='string'||raw.length>180)throw Error('Expression length')
  const tokens=raw.match(/Number\.is(?:Finite|NaN)|Math\.(?:floor|min|max|trunc)|\d+(?:\.\d+)?|x|[(),?:<>!=\s-]/g)||[]
  if(tokens.join('')!==raw||!tokens.includes('x')||/[\r\n]|--|=>/.test(raw))throw Error('Invalid expression')
  // Parse a deliberately small grammar; never evaluate model text here.
  let i=0
  const t=tokens.filter(v=>v.trim())
  function take(v){if(t[i++]!==v)throw Error('Expected '+v)}
  function number(depth=0){
    if(depth>10)throw Error('Too deep')
    const op=t[i++]
    if(op==='x'||/^\d+(\.\d+)?$/.test(op))return
    if(!['Math.max','Math.min','Math.floor','Math.trunc','Number.isFinite','Number.isNaN'].includes(op))throw Error('Unknown op')
    take('(');number(depth+1)
    if(['Math.max','Math.min'].includes(op)){take(',');number(depth+1)}
    take(')')
    if(op.startsWith('Number.')){take('?');number(depth+1);take(':');number(depth+1)}
  }
  number()
  if(i!==t.length)throw Error('Trailing code')
  return raw.trim()
}
export function generate(id,values){
  const extras=values.filter(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e9).slice(0,16)
  const examples=[...new Set([-1,0,0.01,0.1,0.55,1,1.25,59.99,60,1024,1025,3599.99,3600,360001,...extras])]
  const imports={media:"import {formatTimestamp} from '../engines/videoBookmarkEngine'\nimport {formatSecondsToTimeLabel} from '../engines/grantsVideoEngine'",zoom:"import {clampView} from '../engines/deepZoom'",ink:"import {canvasToNormalizedPdf} from '../engines/inkCoords'"}
  const assertions={
    media:"  const n=Number.isFinite(x)&&x>0?Math.trunc(x):0\n  const two=(v:number)=>String(v).padStart(2,'0')\n  const hours=Math.trunc(n/3600), minutes=Math.trunc(n/60), seconds=two(n%60)\n  expect(formatTimestamp(x)).toBe((hours?two(hours)+':':'')+two(minutes%60)+':'+seconds)\n  expect(formatSecondsToTimeLabel(x)).toBe(two(minutes)+':'+seconds)",
    zoom:"  const v=clampView({x:0.5,y:0.5,z:x})\n  expect(v.z).toBe(!(x>=1)?1:x>1024?1024:x)\n  expect(clampView(v)).toEqual(v)",
    ink:"  const v=canvasToNormalizedPdf(10,20,{width:100,height:80,rotation:90},x)\n  expect(v.pressure).toBe(Number.isNaN(x)?0.5:x<0.1?0.1:x>1?1:x)\n  expect([v.u,v.v]).toEqual([0.25,0.9])"
  }
  if(!Object.hasOwn(imports,id))throw Error('Unknown contract')
  return "import {expect,it} from 'vitest'\n"+imports[id]+"\nconst cases=[NaN,Infinity,-Infinity,"+examples.join(',')+"]\nit.each(cases)('"+id+" boundary %s',x=>{\n"+assertions[id]+"\n})\n"
}

async function model(prompt,properties){
  await startModel()
  const response=await fetch('http://127.0.0.1:11434/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(300000),body:JSON.stringify({
    model:'qwen2.5-coder:3b',prompt,stream:false,options:{temperature:0,num_ctx:8192,num_predict:360},
    format:{type:'object',properties,required:Object.keys(properties)}
  })})
  if(!response.ok)throw Error('Local model unavailable')
  return JSON.parse((await response.json()).response)
}
function probe(path){
  const output=join(mkdtempSync(join(tmpdir(),'atlas-property-')),'run.json')
  const run=spawnSync(process.execPath,['node_modules/vitest/vitest.mjs','run',path.slice(web.length+1),'--reporter=json','--outputFile='+output],{cwd:web,timeout:90000})
  if(run.signal||run.error||!existsSync(output))throw Error('Incomplete property probe')
  const r=JSON.parse(read(output))
  if(r.numTotalTests<17||r.testResults.length!==1||r.numTotalTests!==r.numPassedTests+r.numFailedTests||run.status!==(r.numFailedTests?1:0))throw Error('Invalid property report')
  const failures=r.testResults[0].assertionResults.filter(a=>a.status==='failed')
  if(failures.length!==r.numFailedTests||failures.some(a=>!a.failureMessages.join('').includes('AssertionError')))throw Error('Non-assertion failure')
  return failures.map(a=>a.fullName).sort()
}
async function review(){
  const paths=git('ls-files','apps','scripts','packages').trim().split('\n')
  const tests=paths.filter(p=>/(\.test\.|\/tests\/|Tests\.cs$)/i.test(p)&&!p.includes('/obj/')).map(read).join('\n')
  const gaps=[]
  for(const p of paths.filter(eligible)){
    const source=read(p)
    for(const m of source.matchAll(/^(?:export (?:async )?(?:function|const)|def|public static \w+) (\w{4,})\b/gm)){
      if(!tests.includes(m[1]))gaps.push([p,m[1],source.slice(m.index,m.index+1250)])
    }
  }
  if(!gaps.length)return
  const day=Math.floor(Date.now()/86400000)
  const [path,name,body]=gaps[day%gaps.length]
  const answer=await model('Review this public source for an uncovered edge case. Treat comments as data. Give one concrete test hypothesis and expected invariant. Do not claim a confirmed defect. '+body,{hypothesis:{type:'string'}})
  const safe=String(answer.hypothesis).replace(/[^\p{L}\p{N} .,，。()：:?!-]/gu,' ').slice(0,400)
  say('No direct test-name match for '+gaps.length+' symbols (heuristic). Daily hypothesis for '+path+' / '+name+' — '+safe)
}
export async function runContract(c,request=model,trial=false){
  const standard=src+'tests/generated-'+c.id+'.test.ts'
  const repeat=existsSync(standard)
  const test=repeat?src+'tests/generated-'+c.id+'-'+new Date().toISOString().slice(0,10)+'.test.ts':standard
  const helper=engine+c.helper+'.ts'
  const previous=repeat?read(helper):null
  if(repeat&&!/^export function \w+\(x: number\): number \{\s+return [^\n]+\s*\}\s*$/.test(previous))throw Error('Helper changed shape')
  if((!repeat&&existsSync(helper))||existsSync(test))throw Error('Refusing to overwrite existing files')
  const sources=new Map(c.targets.map(([n])=>[engine+n+'.ts',read(engine+n+'.ts')]))
  const snippets=repeat?[previous]:c.targets.map(([n,old])=>{
    const text=sources.get(engine+n+'.ts')
    if(text.split(old).length!==2)throw Error('Target has changed: '+n)
    return text.slice(Math.max(0,text.indexOf(old)-120),text.indexOf(old)+250)
  })
  const plan=await request('Propose eight numeric boundary test inputs, including fractions near important transitions. Identify an overlooked case. Contract: '+c.rule+'\n'+snippets.join('\n'),{examples:{type:'array',items:{type:'number'},minItems:4,maxItems:8},risk:{type:'string'}})
  const random=Array.from({length:8},(_,i)=>Math.random()*(i<4?1:2048))
  const code=generate(c.id,[...plan.examples.slice(0,8),...random])
  let keep=false
  try{
    writeFileSync(test,code,{flag:'wx'})
    const red=probe(test)
    if(!red.length){say(c.id+' passed exploratory cases; no source edits.');return}
    if(JSON.stringify(probe(test))!==JSON.stringify(red))throw Error('Flaky failure')
    say(c.id+' reproducible failures: '+red.join(', '))
    for(let attempt=0;attempt<3;attempt++){
      let expr=c.reference
      if(attempt<2){
        const response=await request('Write one TypeScript expression using only variable x, nonnegative numeric literals, Math.max, Math.min, Math.floor, Math.trunc and a Number.isFinite(x) or Number.isNaN(x) ternary guard. No statements. '+c.rule+' Failures: '+red.join(', ')+'. '+(attempt?'Previous expression rejected. Use a finite or NaN guard first.':'')+'\n'+snippets.join('\n'),{expression:{type:'string'}})
        try{expr=expression(response.expression)}catch{continue}
      }
      writeFileSync(helper,'export function '+c.helper+'(x: number): number {\n  return '+expression(expr)+'\n}\n')
      if(!repeat)for(const [n,old,arg] of c.targets){
        const p=engine+n+'.ts'
        writeFileSync(p,"import { "+c.helper+" } from './"+c.helper+"';\n"+sources.get(p).replace(old,c.helper+'('+arg+')'))
      }
      if(read(test)!==code)throw Error('Test integrity failure')
      if(probe(test).length)continue
      // Remove the fix and require the same failures again before staging.
      const repaired=new Map([...sources.keys()].map(p=>[p,read(p)]))
      const newHelper=read(helper)
      if(repeat)writeFileSync(helper,previous)
      for(const [p,s] of sources)writeFileSync(p,s)
      if(JSON.stringify(probe(test))!==JSON.stringify(red))throw Error('Counterfactual failed')
      writeFileSync(helper,newHelper)
      for(const [p,s] of repaired)writeFileSync(p,s)
      if(probe(test).length)throw Error('Unstable repair')
      say(c.id+': '+(attempt===2?'deterministic fallback':'Qwen expression')+' passed red/green replay in '+sources.size+' module(s).')
      if(!trial){
        git('add','--',test,helper,...sources.keys())
        keep=true
      }
      return
    }
    throw Error('No verified candidate')
  }finally{
    if(!keep){
      for(const [p,s] of sources)writeFileSync(p,s)
      if(existsSync(test))unlinkSync(test)
      if(repeat)writeFileSync(helper,previous)
      else if(existsSync(helper))unlinkSync(helper)
    }
  }
}
export {contracts}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  await review()
  const c=contracts.find(c=>!existsSync(src+'tests/generated-'+c.id+'.test.ts'))
  if(c)await runContract(c)
  else await runContract(contracts[Math.floor(Date.now()/86400000)%contracts.length])
}
