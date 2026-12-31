import {execFileSync,spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,appendFileSync,lstatSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {posix} from 'node:path'
import {ask} from './cloud-logic.mjs'
const git=(...a)=>execFileSync('git',a,{encoding:'utf8',maxBuffer:64*1024*1024})
const read=p=>readFileSync(p,'utf8')
const note=s=>{console.log(s);if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,s+'\n\n')}
export function eligible(p){
  return /^(apps\/web\/src|apps\/windows-sync\/MedAtlas\.WindowsSync\.Core|packages\/(eeclass-extension|win-worker|anatomy-pipeline))\/[\w./-]+\.(ts|tsx|js|mjs|cs|py)$/.test(p)
    && !/(^|[./_-])(tests?|spec|fixtures?|data|bin|obj|generated|migrations?|db|auth|privacy|security)([./_-]|$)|\.\.|\.d\.ts$|credential|password|secret|token|login|policy|permission|encrypt|oauth/i.test(p)
    || p==='scripts/medatlas-gemini.mjs'
}
const sensitive=/password|secret|access.token|authorization|credential|session.cookie|api.key|postmessage|localstorage|indexeddb|innerhtml|child_process|subprocess|eval\(|exec\(|fetch\(|https?:|dangerously|disable|@ts-|eslint|oxlint|authenticat|permission|cors|sanitiz|crypto|process\.env/i
export function hunks(file,diff){
  if(!eligible(file))return []
  const out=[]
  for(const block of diff.split(/^@@ /m).slice(1)){
    const [head,...body]=block.replace(/\n$/,'').split('\n')
    const m=head.match(/^-\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if(!m||sensitive.test(block)||block.length>3000)continue
    const before=body.filter(x=>x.startsWith('-')).map(x=>x.slice(1))
    const after=body.filter(x=>x.startsWith('+')).map(x=>x.slice(1))
    if(before.length!==Number(m[1]??1)||after.length!==Number(m[3]??1)||Math.max(before.length,after.length)>32)continue
    const start=Number(m[2])-(after.length?1:0)
    out.push({file,start,after,before,label:file+':'+(start+1)+' replace '+after.join(' ').slice(0,260)+' WITH '+before.join(' ').slice(0,260)})
  }
  return out
}
export function imports(file,source,modules){
  const result=[]
  if(!eligible(file)||!file.startsWith('apps/web/src/'))return result
  source.split('\n').forEach((line,start)=>{
    const m=line.match(/^\s*import\b.*?\bfrom\s*['"](\.{1,2}\/[\w./-]+)['"]/)
    if(!m||sensitive.test(line))return
    const target=posix.normalize(posix.join(posix.dirname(file),m[1]))
    if(modules.includes(target)||modules.includes(target+'/index'))return
    const matches=modules.filter(p=>posix.basename(p)===posix.basename(target)&&p!==file.replace(/\.tsx?$/,'')&&eligible(p+'.ts'))
    if(matches.length!==1)return
    let next=posix.relative(posix.dirname(file),matches[0])
    if(!next.startsWith('.'))next='./'+next
    result.push({file,start,after:[line],before:[line.replace(m[1],next)],label:file+' redirect '+m[1]+' to '+next})
  })
  return result
}
export function compose(original,choices,ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>8||new Set(ids).size!==ids.length)throw Error('Invalid proposal')
  const edits=ids.map(i=>{
    if(!Number.isInteger(i)||!choices[i]||!eligible(choices[i].file))throw Error('Invalid ID')
    return choices[i]
  }).sort((a,b)=>b.start-a.start)
  const changes=new Map(),limits=new Map()
  for(const {file,start,after,before} of edits){
    const lines=(changes.get(file)??original.get(file)).split('\n')
    if(start<0||start>lines.length||start+after.length>(limits.get(file)??Infinity)||start===limits.get(file)
        ||JSON.stringify(lines.slice(start,start+after.length))!==JSON.stringify(after))throw Error('Stale or overlapping proposal')
    lines.splice(start,after.length,...before)
    changes.set(file,lines.join('\n'));limits.set(file,start)
  }
  return changes
}
function check(names){
  const failures=[]
  for(const name of names){
    const r=spawnSync('bash',['scripts/cloud-check.sh',name],{timeout:300000,encoding:'utf8',maxBuffer:16*1024*1024})
    if(r.error||r.signal)throw Error('Incomplete suite: '+name)
    console.log(name,'exit',r.status)
    if(r.status){
      const log=(r.stdout+'\n'+r.stderr).replace(/\x1b\[[0-9;]*m/g,'')
      failures.push([name,log.slice(0,750)+'\n'+log.slice(-1600)])
      console.log(JSON.stringify(failures.at(-1)))
    }
  }
  return failures
}
const restore=map=>map.forEach((s,p)=>writeFileSync(p,s))
const drillFiles=['studyPlan','studyIndex'].map(n=>'apps/web/src/engines/'+n+'.ts')
async function main(){
  if(git('status','--porcelain').trim())throw Error('Expected clean checkout')
  const all=['node','python','sync','types','web']
  const baseline=check(all)
  const drill=!baseline.length && process.env.AI_DRILL==='true'
  if(!drill&&!baseline.length){note('All project probes passed.');return}
  const clean=new Map(drill?drillFiles.map(p=>[p,read(p)]):[])
  let original=new Map(),keep=false
  try{
    if(drill){
      writeFileSync(drillFiles[0],clean.get(drillFiles[0]).replace('ms(to)-ms(from)','ms(to)+ms(from)'))
      writeFileSync(drillFiles[1],clean.get(drillFiles[1]).replace('indices.length>=2','indices.length>=3'))
    }
    const names=drill?['web']:baseline.map(x=>x[0])
    const failed=check(names)
    if(!failed.length)throw Error('Failure not reproducible')
    const base=drill?'HEAD':process.env.REPAIR_BASE||'HEAD^'
    if(!/^(HEAD\^?|[0-9a-f]{40})$/.test(base))throw Error('Bad base')
    const files=git('diff','--name-only','--diff-filter=M',base,'--','apps','packages','scripts').split('\n').filter(eligible)
    const candidates=[]
    for(const file of files){
      if(!lstatSync(file).isFile()||lstatSync(file).size>500000)continue
      const parts=hunks(file,git('diff','--no-color','--no-ext-diff','-U0',base,'--',file))
      if(parts.length){original.set(file,read(file));candidates.push(...parts)}
    }
    if(names.includes('types')){
      const tracked=git('ls-files','apps/web/src').split('\n').filter(p=>/\.tsx?$/.test(p))
      const modules=tracked.map(p=>p.replace(/\.tsx?$/,''))
      for(const p of tracked.filter(eligible)){
        if(!lstatSync(p).isFile())continue
        const source=read(p)
        const edits=imports(p,source,modules)
        if(edits.length){original.set(p,source);candidates.unshift(...edits)}
      }
    }
    const logs=failed.map(x=>x[1]).join('\n')
    candidates.sort((a,b)=>Number(logs.includes(posix.basename(b.file)))-Number(logs.includes(posix.basename(a.file))))
    const choices=candidates.slice(0,24)
    if(drill && (choices.length!==2||new Set(choices.map(x=>x.file)).size!==2))throw Error('Incomplete drill')
    if(!choices.length){
      if(!drill&&names.length===1&&names[0]==='web'){
        note('No recent source hunks. Trying bounded operator repair.')
        execFileSync(process.execPath,['scripts/cloud-logic.mjs'],{stdio:'inherit',env:{...process.env,AI_DRILL:'false'}})
        if(check(names).length)throw Error('Web failures remain')
        return
      }
      throw Error('No applicable source edits')
    }
    let feedback=logs.slice(-2600)
    const tried=new Set()
    for(let attempt=0;attempt<4;attempt++){
      const ids=attempt===3 && choices.length<=4 && choices.every(c=>c.label.includes(' redirect ')||drill) ? choices.map((_,i)=>i) :
        await ask(choices,[feedback],[],true)
      let changes
      try{changes=compose(original,choices,ids)}catch{feedback='Invalid or empty selection. '+logs.slice(-1500);continue}
      const key=[...ids].sort().join(',')
      if(tried.has(key))continue
      tried.add(key)
      restore(changes)
      const remaining=check(names)
      if(!remaining.length && (!drill||drillFiles.every(p=>read(p)===clean.get(p)))){
        keep=!drill
        note((attempt===3?'Bounded fallback':'Qwen selection')+' passed: '+[...changes.keys()].join(', ')+(drill?' (drill restored)':' (pending release checks)'))
        return
      }
      restore(original)
      feedback='Rejected IDs '+key+'. Reconsider all linked edits. '+remaining.map(x=>x[1]).join('\n').slice(-2000)
    }
    throw Error('No cross-file candidate passed')
  }finally{
    if(!keep)restore(original)
    restore(clean)
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main()
