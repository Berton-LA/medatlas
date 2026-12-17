import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
const source=readFileSync(new URL('background.js',import.meta.url),'utf8').replace("import './capture.js'",'')
function setup(){
 const state={},events={addListener(){}}
 const chrome={runtime:{onMessage:events,onInstalled:events,onStartup:events,onMessageExternal:events},
 alarms:{onAlarm:events},downloads:{onChanged:events},storage:{local:{
 get:async()=>state,set:async data=>Object.assign(state,data),remove:async k=>delete state[k]
 }}}
 const api=vm.runInNewContext(source+';({finish,validDownload,nextTaipeiTimeMs})',{chrome,URL,setTimeout})
 return {api,state,chrome}
}
const d={state:'complete',exists:true,fileSize:16,bytesReceived:16,filename:'a.pdf'}
test('download creation and interrupted, missing, HTML or incomplete downloads are not ready',()=>{
 const {api}=setup()
 for(const patch of [{state:'in_progress'},{state:'interrupted'},{exists:false},{bytesReceived:3},{mime:'text/html'},{filename:'x.crdownload'}])assert.equal(api.validDownload({...d,...patch}),false)
 assert.equal(api.validDownload(d),true)
})
test('native reject or wrong receipt never advances import time or cross-device success',async()=>{
 const {api,state,chrome}=setup()
 const job={id:10,course:{id:'course'},item:{itemId:'doc'}}
 chrome.downloads.search=async()=>[d]
 for(const ack of [undefined,{ok:false},{ok:true,version:'35.5.0',result:{saved:true,itemId:'different'}}]){
  chrome.runtime.sendNativeMessage=(_host,_payload,cb)=>cb(ack)
  await assert.rejects(api.finish(job))
  assert.equal(state.courseStates.course.lastImportAt,undefined)
 }
 chrome.runtime.sendNativeMessage=(_host,_payload,cb)=>cb({ok:true,version:'35.5.0',result:{saved:true,itemId:'doc',status:'ready',hash:'a'.repeat(64)}})
 await api.finish(job)
 assert.ok(state.courseStates.course.lastImportAt)
 assert.equal(state.courseStates.course.lastSyncAt,undefined)
 assert.equal(state.courseStates.course.lastSuccessAt,undefined)
})
test('Taipei alarms cross UTC midnight',()=>{
 const {api}=setup()
 assert.equal(new Date(api.nextTaipeiTimeMs(7,0,Date.parse('2026-12-17T22:59:00Z'))).toISOString(),'2026-12-17T23:00:00.000Z')
})
