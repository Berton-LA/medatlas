import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
const source=readFileSync(new URL('background.js',import.meta.url),'utf8').replace("import './capture.js'",'')
function setup(onLine=true){
 const state={},events={addListener(){}}
 const chrome={runtime:{onMessage:events,onInstalled:events,onStartup:events,onMessageExternal:events},
 alarms:{onAlarm:events},downloads:{onChanged:events},storage:{local:{
 get:async()=>state,set:async data=>Object.assign(state,data),remove:async k=>delete state[k]
 }}}
 const api=vm.runInNewContext(source+';({failureReason,materialOrder,finish,validDownload,nextTaipeiTimeMs,sync,unchanged})',{chrome,navigator:{onLine},URL,setTimeout:fn=>fn()})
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
test('skip identical metadata regardless of age, accept changed versions',()=>{
 const {api}=setup(),item={title:'slide',updated:'1'}
 assert.equal(api.unchanged({...item,at:1},item),true)
 assert.equal(api.unchanged(item,{...item,updated:'2'}),false)
 assert.equal(api.unchanged(undefined,item),false)
})
test('blocked response stops all courses and persists across alarms',async()=>{
 const {api,state,chrome}=setup()
 const url='https://eclass.ndmutsgh.edu.tw/course/material/1'
 state.selectedCourses=['a','b'].map(id=>({id,materialsPageUrl:url}))
 state.scheduleMode='low'
 let calls=0
 chrome.runtime.sendNativeMessage=(_h,_m,cb)=>cb({ok:true,version:'35.5.0'})
 chrome.alarms.clear=async()=>true
 chrome.tabs={create:async()=>({id:++calls}),get:async()=>({status:'complete',url}),remove:async()=>{},sendMessage:async()=>({status:'blocked'})}
 await Promise.all([api.sync('manual'),api.sync('manual')])
 assert.equal(state.scheduleMode,'off')
 assert.equal(state.halted,true)
 state.lastAttempt=0
 await api.sync('alarm')
 assert.equal(calls,1)
})
test('manual runs respect the global six-hour minimum',async()=>{
 const {api,state}=setup()
 state.lastAttempt=Date.now()
 state.selectedCourses=[{id:'a'}]
 assert.match((await api.sync('manual')).message,/6/)
})

test('prioritizes dated documents without extra detail requests',()=>{
 const {api}=setup()
 const items=[{title:'PowerCam',documentHint:true},{title:'a.pdf',updated:'2024-01-01'},{title:'b.pdf',updated:'2025-01-01'}]
 assert.deepEqual(items.sort(api.materialOrder).map(i=>i.title),['b.pdf','a.pdf','PowerCam'])
})

test('scan failures distinguish empty lists and unavailable content scripts without storing arbitrary errors',()=>{
 const {api}=setup()
 const reason=m=>api.failureReason('取得清單',Error(m))
 assert.match(reason('empty'),/沒有可辨識/)
 assert.match(reason('Receiving end does not exist.'),/未連線/)
 assert.match(reason('list-format'),/格式不符/)
 assert.equal(reason('https://private.invalid/path'),'取得清單 · 未預期的錯誤，已停排程')
})

test('offline or overdue alarms skip network and preserve cursor, receipt and stop latch',async()=>{
 for(const online of [true,false]){
  const {api,state,chrome}=setup(online)
  Object.assign(state,{selectedCourses:[{id:'course'}],scheduleMode:'low',courseStates:{course:{left:104,lastRunAt:'previous'}}})
  let calls=0
  chrome.tabs={create:()=>{calls++}}
  const result=await api.sync('alarm',Date.now()-(online?7200000:0))
  assert.match(result.message,online?/延遲/:/離線/)
  assert.equal(calls,0)
  assert.equal(state.courseStates.course.left,104)
  assert.equal(state.courseStates.course.lastRunAt,'previous')
  assert.equal(state.lastAttempt,undefined)
  assert.equal(state.cursor,undefined)
  assert.equal(state.scheduleMode,'low')
  state.halted=true
  await api.sync('alarm',Date.now())
  assert.equal(state.halted,true)
  assert.equal(calls,0)
 }
})
