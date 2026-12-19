// MedAtlas ee-class MV3 Service Worker
// Strict compliance: never reads/exports passwords, cookies, tokens, or auth state files.
// Only checks user-selected courses on https://eclass.ndmutsgh.edu.tw/ via normal logged-in pages.

const ECLASS_ORIGIN = 'https://eclass.ndmutsgh.edu.tw';
const ALARM_MORNING = 'medatlas-sync-0700-tpe';
const ALARM_EVENING = 'medatlas-sync-1900-tpe';
const NATIVE_HOST_NAME = 'com.medatlas.winworker';

const EXCLUDED_PATH_PATTERNS = [
  /login/i,
  /signin/i,
  /auth/i,
  /homework/i,
  /assignment/i,
  /exam/i,
  /quiz/i,
  /score/i,
  /grade/i,
  /member/i,
  /student/i,
  /roster/i,
  /forum/i,
  /discuss/i,
];

function sanitizeUrlForLog(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return '[invalid-url]';
  }
}

function isAllowedMaterialUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.origin !== ECLASS_ORIGIN) return false;
    return !EXCLUDED_PATH_PATTERNS.some((re) => re.test(u.pathname));
  } catch {
    return false;
  }
}

/**
 * Compute next timestamp (ms) for HH:MM in Asia/Taipei (UTC+8, no DST).
 */
function nextTaipeiTimeMs(targetHour, targetMinute = 0, nowMs = Date.now()) {
  const UTC_PLUS_8 = 8 * 60 * 60 * 1000;
  const tpeNow = new Date(nowMs + UTC_PLUS_8);
  const candidate = new Date(
    Date.UTC(
      tpeNow.getUTCFullYear(),
      tpeNow.getUTCMonth(),
      tpeNow.getUTCDate(),
      targetHour,
      targetMinute,
      0,
      0
    ) - UTC_PLUS_8
  );
  if (candidate.getTime() <= nowMs) {
    return candidate.getTime() + 24 * 60 * 60 * 1000;
  }
  return candidate.getTime();
}

async function updateCourseState(courseId, patch) {
  const { courseStates = {} } = await chrome.storage.local.get('courseStates');
  const prev = courseStates[courseId] || {};
  courseStates[courseId] = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ courseStates });
}

function sendToNativeWorker(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve({ ok: true, response });
        }
      });
    } catch (err) {
      resolve({ ok: false, error: String(err) });
    }
  });
}

import './capture.js'
const store=chrome.storage.local
const stamp=()=>new Date().toISOString()
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function scheduleDefaultAlarms(){
 for(const n of [ALARM_MORNING,ALARM_EVENING])await chrome.alarms.clear(n)
 await chrome.alarms.clear('continue')
 const {scheduleMode:m='low'}=await store.get('scheduleMode')
 if(m==='low')return chrome.alarms.create(ALARM_MORNING,{when:nextTaipeiTimeMs(7),periodInMinutes:1440})
 if(m==='off'||m==='startup')return
 if(m==='6')return chrome.alarms.create(ALARM_MORNING,{periodInMinutes:360})
 await chrome.alarms.create(ALARM_MORNING,{when:nextTaipeiTimeMs(7),periodInMinutes:m==='weekly'?10080:1440})
 if(m!=='weekly')await chrome.alarms.create(ALARM_EVENING,{when:nextTaipeiTimeMs(19),periodInMinutes:1440})
}
async function worker(message){
 const ack=await sendToNativeWorker(message)
 if(!ack.ok||ack.response?.ok!==true||ack.response.version!=='35.5.0')throw Error('Worker 未確認，請檢查本機助手或檔案')
 return ack.response.result
}
async function scan(url){
 if(!isAllowedMaterialUrl(url)||!/^\/(course\/material|media\/doc)\/\d+$/.test(new URL(url).pathname))throw Error('請重新選擇教材清單')
 const tab=await chrome.tabs.create({url,active:false})
 try{
  for(let n=0;n<30;n++){
   await delay(850)
   const t=await chrome.tabs.get(tab.id)
   if(t.status!=='complete')continue
   if(!t.url||sanitizeUrlForLog(t.url)!==url)return {status:'auth_required'}
   const result=await chrome.tabs.sendMessage(tab.id,{type:'MEDATLAS_SCAN_COURSE_MATERIALS'})
   if(result?.status==='list'&&!result.items.length&&n<4)continue
   return result
  }
  throw Error('平台逾時')
 }finally{await chrome.tabs.remove(tab.id).catch(()=>{})}
}
function validDownload(d){
 return !!d&&d.state==='complete'&&d.exists===true&&d.fileSize>0&&d.bytesReceived===d.fileSize&&
 (!d.finalUrl||isAllowedMaterialUrl(d.finalUrl))&&!/\.crdownload$|\.part$|\.tmp$/i.test(d.filename)&&!/^text\/html/i.test(d.mime||'')
}
async function finish(job){
 const {course,item,id}=job
 let actual=item
 if(!item.viewOnly){
  const [d]=await chrome.downloads.search({id})
  if(d?.state==='in_progress')return false
  if(!validDownload(d))throw Error('下載中斷、檔案不存在或大小不符')
  actual={...item,filename:d.filename,size:d.fileSize}
  await updateCourseState(course.id,{status:'validating'})
 }
 await updateCourseState(course.id,{status:'importing'})
 const r=await worker({type:'EECLASS_IMPORT',courseId:course.id,courseName:course.name,item:actual})
 if(r?.saved!==true||r.itemId!==item.itemId||r.status!==(item.viewOnly?'view_only':'ready')||(!item.viewOnly&&!/^[a-f0-9]{64}$/.test(r.hash)))throw Error('清冊未確認')
 const time=stamp()
 await store.set({['receipt:'+course.id+':'+item.itemId]:{...r,time,title:item.title,page:item.safePageUrl}})
 await updateCourseState(course.id,{status:r.status,lastImportAt:time,...(!item.viewOnly?{lastDownloadAt:time}:{})})
 await store.remove('pendingJob')
 return r
}
async function collect(course,item){
 const {downloadUrl,...safe}=item
 const job={course,item:safe,last:item.last}
 if(!item.viewOnly){
  if(!isAllowedMaterialUrl(downloadUrl)||!/^doc_\d+_[a-z0-9]+_(main|\d+)$/.test(item.itemId))throw Error('無合法下載連結')
  await updateCourseState(course.id,{status:'queued'})
  job.id=await chrome.downloads.download({url:downloadUrl,filename:'MedAtlas_Inbox/'+course.id+'/'+item.itemId+'_document.'+item.ext,conflictAction:'uniquify',saveAs:false})
  if(!Number.isInteger(job.id))throw Error('無下載編號')
  await store.set({pendingJob:job})
  await updateCourseState(course.id,{status:'downloading'})
  for(let n=0;n<30;n++){
   const r=await finish(job)
   if(r)return r
   await delay(1000)
  }
  return false
 }
 return finish(job)
}
async function halt(){
 await store.set({scheduleMode:'off',halted:true})
 await scheduleDefaultAlarms()
}
// Rank the existing list only. Do not open detail pages to determine priority.
function materialOrder(a,b){
 const score=x=>/\.(pdf|pptx?)\b/i.test(x.title||'')?3:
  x.documentHint&&!/影音|影片|錄影|powercam|evercam/i.test(x.title||'')?2:x.documentHint?1:0
 const modified=x=>Date.parse(x.updated)||0
 return score(b)-score(a)||modified(b)-modified(a)
}
function unchanged(prev,entry){
 return !!prev&&prev.title===entry.title&&prev.updated===entry.updated
}
async function pace(c,mode){
 await delay(12000)
 const s=await store.get(['selectedCourses','scheduleMode','halted'])
 if(s.halted||s.scheduleMode!==mode||!s.selectedCourses.some(x=>x.id===c.id))throw Error('paused')
}
// Persist only allowlisted diagnostics, never raw browser errors or URLs.
function failureReason(phase,error){
 const message=error?.message
 const known=new Map([
  ['invalid','追蹤代號無效'],['empty','清單沒有可辨識的教材'],
  ['list-format','清單頁格式不符'],['excluded','不是可讀取的教材頁'],
  ['paused','排程或追蹤設定已變更'],['timeout','檔案尚未完成'],
  ['平台逾時','頁面載入逾時'],['請重新選擇教材清單','清單網址不符'],
  ['Worker 未確認，請檢查本機助手或檔案','本機助手未確認'],
  ['下載中斷、檔案不存在或大小不符','檔案完整性驗證失敗']
 ])
 const reason=known.get(message)||(/Receiving end does not exist|Could not establish connection/i.test(message)?'頁面助手未連線':
 /No tab with id|tab was closed/i.test(message)?'分頁已關閉':'未預期的錯誤')
 return phase+' · '+reason+'，已停排程'
}
let busy=false
async function sync(reason,scheduledTime){
 if(busy)return {ok:false,message:'已有工作執行中'}
 busy=true
 try{
  const {selectedCourses=[],pendingJob,scheduleMode,history=[],halted,lastAttempt=0,cursor=0}=await store.get(['selectedCourses','pendingJob','scheduleMode','history','halted','lastAttempt','cursor'])
  if(halted)return {ok:false,message:'異常已停止。核對後請重新選擇排程'}
  if(reason==='startup'&&scheduleMode!=='startup')return {ok:true}
  if(scheduleMode==='off'&&reason!=='manual')return {ok:false,message:'已暫停'}
  if(pendingJob){
   if(!selectedCourses.some(c=>c.id===pendingJob.course.id)){await store.remove('pendingJob');return {ok:false,message:'已停止追蹤'}}
   try{
    if(!await finish(pendingJob))throw Error('timeout')
    if(pendingJob.last)await store.set({['seen:'+pendingJob.course.id+':'+pendingJob.item.safePageUrl]:{at:Date.now(),title:pendingJob.item.title,updated:pendingJob.item.updated}})
   }catch{
    await halt()
    await updateCourseState(pendingJob.course.id,{status:'failed',lastError:'下載或匯入未確認'})
    const [d]=await chrome.downloads.search({id:pendingJob.id})
    if(!validDownload(d)||pendingJob.retry)await store.remove('pendingJob')
    else await store.set({pendingJob:{...pendingJob,retry:true}})
    return {ok:false,message:'請確認本機助手及檔案'}
   }
  }
  if(pendingJob)return {ok:true,message:'本機驗證完成'}
  if(reason==='resume'||!selectedCourses.length)return {ok:true,message:'無待恢復項目'}
  if(Date.now()-lastAttempt<6*3600000)return {ok:false,message:'兩次同步至少相隔 6 小時'}
  // Do not catch up overdue alarms on wake. No probes, online listeners or retry timers.
  const offline=globalThis.navigator?.onLine===false
  const overdue=Number.isFinite(scheduledTime)&&Date.now()-scheduledTime>30*60_000
  if(offline||overdue){
   const message=(offline?'裝置離線':'排程延遲超過 30 分鐘')+'，本輪未連線，未補跑'
   const id=selectedCourses[cursor%selectedCourses.length].id
   await updateCourseState(id,{status:'skipped',lastError:message,lastSkippedAt:stamp()})
   await store.set({history:[{time:stamp(),reason,summary:[{id,status:'skipped',offline,overdue}]},...history].slice(0,30)})
   return {ok:false,message}
  }
  await worker({type:'HEALTH'})
  await store.set({lastAttempt:Date.now(),cursor:(cursor+1)%selectedCourses.length})
  const summary=[]
  for(const c of [selectedCourses[cursor%selectedCourses.length]]){
   const counts={new:0,updated:0,unchanged:0,viewOnly:0}
   let phase='取得清單'
   try{
    if(!/^[a-zA-Z0-9_-]{1,96}$/.test(c.id))throw Error('invalid')
    const list=await scan(c.materialsPageUrl)
    if(list?.status==='blocked')throw Error('blocked')
    if(list?.status==='auth_required')throw Error('auth')
    if(list?.status!=='list'||!Array.isArray(list.items))throw Error('list-format')
    if(!list.items.length)throw Error('empty')
    await updateCourseState(c.id,{status:'discovered',lastScanAt:stamp(),itemCount:list.items.length,lastError:null})
    phase='比對增量'
    let left=0,used=0
    for(const entry of list.items.sort(materialOrder)){
     const cache='seen:'+c.id+':'+entry.safePageUrl
     const prev=(await store.get(cache))[cache]
     if(unchanged(prev,entry))continue
     if(used++>=1){left++;continue}
     if(!(await store.get('selectedCourses')).selectedCourses.some(x=>x.id===c.id))break
     phase='取得教材頁'
     await pace(c,scheduleMode)
     const detail=await scan(entry.safePageUrl)
     if(detail?.status==='blocked')throw Error('blocked')
     if(detail?.status==='auth_required')throw Error('auth')
     if(detail?.status!=='detail')throw Error('excluded')
     const tasks=detail.items.length?detail.items:[{viewOnly:true,itemId:'doc_'+entry.safePageUrl.split('/').pop()+'_view'}]
     const doneKey='parts:'+c.id+':'+entry.safePageUrl
     const parts=(await store.get(doneKey))[doneKey]
     const done=unchanged(parts,entry)?parts.ids:[]
     const remaining=tasks.filter(t=>!done.includes(t.itemId))
     for(const t of remaining.slice(0,1)){
      if(!t.viewOnly)await pace(c,scheduleMode)
      phase=t.viewOnly?'登記觀看連結':'下載及匯入'
      const r=await collect(c,{...entry,...t,last:remaining.length===1,duration:detail.duration,semester:c.semester})
      if(!r)throw Error('timeout')
      await store.set({[doneKey]:{title:entry.title,updated:entry.updated,ids:[...done,t.itemId]}})
      if(t.viewOnly)counts.viewOnly++
      counts[r.change]++
     }
     if(remaining.length>1){left++;continue}
     await store.set({[cache]:{at:Date.now(),title:entry.title,updated:entry.updated}})
    }
    const status=left?'queued':'ready'
    await updateCourseState(c.id,{status,counts,left,lastRunAt:stamp()})

    summary.push({id:c.id,status,counts,left})
   }catch(e){
    await halt()
    const status=e.message==='auth'?'auth_required':'failed'
    await updateCourseState(c.id,{status,counts,lastRunAt:stamp(),lastError:e.message==='blocked'?'平台異常或限流，已停排程':status==='auth_required'?'請重新登入':failureReason(phase,e)})
    summary.push({id:c.id,status})
    break
   }
  }
  await store.set({history:[{time:stamp(),reason,summary},...history].slice(0,30)})
  return {ok:summary.every(s=>['ready','queued'].includes(s.status)),summary}
 }catch{await halt();return {ok:false,message:'本機助手未回應或未完成驗證'}}
 finally{busy=false}
}
chrome.runtime.onInstalled.addListener(()=>scheduleDefaultAlarms())
chrome.runtime.onStartup.addListener(async()=>{await scheduleDefaultAlarms();await sync('startup')})
chrome.alarms.onAlarm.addListener(a=>{if([ALARM_MORNING,ALARM_EVENING,'continue'].includes(a.name))void sync(a.name,a.scheduledTime)})
chrome.downloads.onChanged.addListener(async d=>{
 if(!d.state||busy)return
 if((await store.get('pendingJob')).pendingJob?.id===d.id)void sync('resume')
})
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id||s.url!==chrome.runtime.getURL('popup.html'))return
 if(m.type==='RUN_SYNC_NOW'){sync('manual').then(reply);return true}
 if(m.type==='UPDATE_SCHEDULE'){
  store.set({scheduleMode:m.scheduleMode,halted:false}).then(scheduleDefaultAlarms).then(()=>reply({ok:true}))
  return true
 }
})
chrome.runtime.onMessageExternal.addListener((msg,sender,reply)=>{
 if(!sender.url||sender.frameId!==0||sender.id)return
 const url=new URL(sender.url)
 if(url.origin!=='https://berton-la.github.io'||url.pathname!=='/medatlas/'||!['LOCAL_SHELF','LESSON_READ','LESSON_OPEN','LESSON_WRITE'].includes(msg?.type))return
 ;(async()=>{
  const {share,selectedCourses=[],courseStates={}}=await store.get(['share','selectedCourses','courseStates'])
  if(!share)return reply({ok:false})
  if(msg.type!=='LOCAL_SHELF'){
   if(typeof msg.source!=='string'||msg.source.length>2400||typeof msg.ref!=='string'||msg.ref.length>220||!/^[a-f0-9]{64}$/.test(msg.account))return reply({ok:false})
   const result=await worker({type:msg.type,source:msg.source,account:msg.account,ref:msg.ref})
   return reply({ok:true,result,states:[]})
  }
  const ids=selectedCourses.map(c=>c.id)
  const result=await worker({type:'LOCAL_SHELF',courses:ids,entry:msg.entry})
  // Only report the latest tracked run. Reading the shelf must never trigger school traffic.
  const runs=ids.map(id=>courseStates[id]).filter(c=>c?.lastRunAt)
  const lastRun=runs.map(c=>c.lastRunAt).sort().at(-1)
  const added=lastRun?runs.filter(c=>c.lastRunAt===lastRun).reduce((sum,c)=>sum+(c.counts?.new||0),0):undefined
  reply({ok:true,result,lastRun,added,states:ids.map(id=>courseStates[id]?.status||'queued')})
 })().catch(()=>reply({ok:false}))
 return true
})
