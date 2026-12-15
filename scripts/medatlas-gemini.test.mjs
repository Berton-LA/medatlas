import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,unlinkSync,rmdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {bridge,reserve,checkCounter,checkModel} from './medatlas-gemini.mjs'

test('requests are capped across restarts and reset the next day',()=>{
 const dir=mkdtempSync(join(tmpdir(),'atlas-test-'))
 try{
  for(let i=0;i<10;i++)assert.equal(reserve(dir,'2026-01-01'),true)
  assert.equal(reserve(dir,'2026-01-01'),false)
  assert.equal(reserve(dir,'2026-01-02'),true)
 }finally{unlinkSync(join(dir,'usage.json'));rmdirSync(dir)}
})
test('only paired local clients can send a crop, no client prompt, thought or credential leaks',async()=>{
 let sent=0,allowed=true
 const fixture={name:'Fixture',zh:'測試',clue:'Observable shape',differential:'comparison'}
 const send=async(url,options)=>{
  sent++
  assert.equal(new URL(url).origin,'https://generativelanguage.googleapis.com')
  assert.equal(options.headers['x-goog-api-key'],'dummy-secret')
  assert.equal(options.body.includes('injected'),false)
  assert.equal(JSON.parse(options.body).contents[0].parts[1].inlineData.data,'/9j/2Q==')
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'hidden'},{text:JSON.stringify(fixture)}]}}]})
 }
 const server=bridge({key:'dummy-secret',pin:'12345678',send,take:()=>allowed,port:0})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
  const url='http://127.0.0.1:'+server.address().port+'/histology'
  const call=(headers={},data={jpeg:'/9j/2Q==',x:500,y:500,prompt:'injected'})=>fetch(url,{method:'POST',
    headers:{Origin:'https://berton-la.github.io','Content-Type':'application/json','X-MedAtlas-Pin':'12345678',...headers},
    body:JSON.stringify(data)})
  assert.equal((await call({Origin:'https://example.org'})).status,403)
  assert.equal((await call({'X-MedAtlas-Pin':'wrong'})).status,403)
  assert.equal((await call({},{jpeg:'bad'})).status,400)
  assert.equal(sent,0)
  const r=await call()
  assert.equal(r.status,200)
  assert.deepEqual(await r.json(),{...fixture,model:'gemini-3.1-flash-lite'})
  allowed=false
  assert.equal((await call()).status,429)
  assert.equal(sent,1)
 }finally{server.close()}
})

test('one paired slide request handles reordered labels, rejects missing labels, and never forwards the user response',async()=>{
 let calls=0,used=0,duplicate=false,whole=false
 const item={name:'Test structure',zh:'合成範例',clue:'Valid morphology',differential:''}
 const send=async(_,options)=>{
  calls++
  assert.equal(options.body.includes('PRIVATE'),false)
  const {contents}=JSON.parse(options.body)
  assert.ok(contents[0].parts[0].text.includes(whole?'"kind":"whole"':'"label":"B"'))
  const answers=whole?[{...item,label:'A'}]:[{...item,label:'B'},{...item,label:duplicate?'B':'A'}]
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({answers})}]}}]})
 }
 const server=bridge({key:'secret',pin:'12345678',send,port:0,take:()=>++used<=3,limit:528})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
  const post=(route,points,pin='12345678')=>fetch('http://127.0.0.1:'+server.address().port+'/histology/'+route,{
   method:'POST',headers:{Origin:'https://berton-la.github.io','Content-Type':'application/json','X-MedAtlas-Pin':pin},
   body:JSON.stringify({jpeg:'/9j/2Q==',points,note:'PRIVATE'})})
  const points=[{x:100,y:400,kind:'structure',answer:'PRIVATE'},{x:500,y:600,kind:'tissue'}]
  assert.equal((await post('session',[],'wrong')).status,403)
  assert.equal((await (await post('session',[])).json()).limit,528)
  assert.equal((await post('slide',[{x:1001,y:400,kind:'structure'}])).status,400)
  assert.equal((await post('slide',Array(27).fill(points[0]))).status,400)
  assert.equal(used,0)
  const r=await post('slide',points)
  assert.equal(r.status,200)
  assert.deepEqual((await r.json()).answers.map(a=>a.label),['A','B'])
  assert.equal(calls,1)
  duplicate=true
  assert.equal((await post('slide',points)).status,422)
  whole=true
  assert.equal((await post('slide',[])).status,200)
  assert.equal((await post('slide',[])).status,429)
  assert.equal(calls,3)
 }finally{server.close()}
})
test('a custom local ceiling preserves requests already counted that day',()=>{
 const dir=mkdtempSync(join(tmpdir(),'atlas-test-'))
 try{
  assert.equal(reserve(dir,'2026-01-01',1),true)
  assert.equal(reserve(dir,'2026-01-01',1),false)
  assert.equal(reserve(dir,'2026-01-01',528),true)
  assert.equal(reserve(dir,'2026-01-01',2),false)
  assert.throws(()=>reserve(dir,'2026-01-01',1001))
 }finally{unlinkSync(join(dir,'usage.json'));rmdirSync(dir)}
})


test('preflight uses no image, does not generate answers or consume the local allowance',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'atlas-usage-'))
 try{
  assert.equal(checkCounter(dir,1,'2026-01-01'),true)
  assert.deepEqual(readdirSync(dir),[])
  assert.equal(reserve(dir,'2026-01-01',1),true)
  const path=join(dir,'usage.json'),before=readFileSync(path,'utf8')
  assert.equal(checkCounter(dir,1,'2026-01-01'),false)
  assert.equal(checkCounter(dir,1,'2026-01-02'),true)
  assert.equal(readFileSync(path,'utf8'),before)
  writeFileSync(path,'bad')
  assert.throws(()=>checkCounter(dir,1))
  assert.equal(readFileSync(path,'utf8'),'bad')
 }finally{unlinkSync(join(dir,'usage.json'));rmdirSync(dir)}
 let count=0
 assert.equal(await checkModel('placeholder',async(url,o)=>{
  count++
  assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite')
  assert.equal(o.method,'GET')
  assert.equal(o.redirect,'error')
  assert.equal(o.body,undefined)
  assert.equal(o.headers['x-goog-api-key'],'placeholder')
  return Response.json({supportedGenerationMethods:['generateContent']})
 }),'ok')
 assert.equal(count,1)
 for(const [status,reason] of [[403,'config'],[404,'model'],[429,'quota'],[500,'service']]){
  assert.equal(await checkModel('placeholder',async()=>new Response('',{status})),reason)
 }
 assert.equal(await checkModel('placeholder',async()=>{throw Error('offline')}),'network')
})
test('report the stage that failed without retries, response text or credentials',async()=>{
 let problem='',calls=0
 const send=async()=>{
  calls++
  if(problem==='network')throw Error('PRIVATE')
  if(problem==='quota')return new Response('PRIVATE',{status:429})
  if(problem==='blocked')return Response.json({promptFeedback:{blockReason:'SAFETY'}})
  const finishReason=problem==='truncated'?'MAX_TOKENS':problem==='incomplete'?'OTHER':'STOP'
  const text=problem==='labels'?'{"answers":[]}':'PRIVATE'
  return Response.json({candidates:[{finishReason,content:{parts:[{text}]}}]})
 }
 const s=bridge({key:'PRIVATE',pin:'test',send,port:0,take:()=>{if(problem==='counter')throw Error('PRIVATE');return true}})
 s.listen(0,'127.0.0.1')
 await once(s,'listening')
 try{
  for(const code of ['counter','network','quota','blocked','truncated','incomplete','labels','format']){
   problem=code
   const prev=calls
   const response=await fetch('http://127.0.0.1:'+s.address().port+'/histology/slide',{
    method:'POST',headers:{Origin:'https://berton-la.github.io','Content-Type':'application/json','X-MedAtlas-Pin':'test'},
    body:JSON.stringify({jpeg:'/9j/2Q==',points:[]})})
   assert.equal(response.ok,false)
   assert.deepEqual(await response.json(),{code})
   assert.equal(calls-prev,code==='counter'?0:1)
  }
 }finally{s.close()}
})
