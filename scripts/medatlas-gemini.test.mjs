import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {bridge,reserve} from './medatlas-gemini.mjs'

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
