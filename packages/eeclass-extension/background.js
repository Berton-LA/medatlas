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
 const {scheduleMode:m='daily_07_19'}=await store.get('scheduleMode')
 if(m==='off'||m==='startup')return
 if(['2','4','6'].includes(m))return chrome.alarms.create(ALARM_MORNING,{periodInMinutes:Number(m)*60})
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
let busy=false
async function sync(reason){
 if(busy)return {ok:false,message:'已有工作執行中'}
 busy=true
 try{
  const {selectedCourses=[],pendingJob,scheduleMode,history=[]}=await store.get(['selectedCourses','pendingJob','scheduleMode','history'])
  if(scheduleMode==='off'&&reason!=='manual')return {ok:false,message:'已暫停'}
  if(pendingJob){
   if(!selectedCourses.some(c=>c.id===pendingJob.course.id)){await store.remove('pendingJob');return {ok:false,message:'已停止追蹤'}}
   try{
    if(!await finish(pendingJob))return {ok:false,message:'下載尚未完成'}
    if(pendingJob.last)await store.set({['seen:'+pendingJob.course.id+':'+pendingJob.item.safePageUrl]:{at:Date.now(),title:pendingJob.item.title,updated:pendingJob.item.updated}})
   }catch{
    await updateCourseState(pendingJob.course.id,{status:'failed',lastError:'下載或匯入未確認'})
    const [d]=await chrome.downloads.search({id:pendingJob.id})
    if(!validDownload(d)||pendingJob.retry)await store.remove('pendingJob')
    else await store.set({pendingJob:{...pendingJob,retry:true}})
    return {ok:false,message:'請確認本機助手及檔案'}
   }
  }
  if(reason==='resume'&&pendingJob)await chrome.alarms.create('continue',{delayInMinutes:5})
  if(reason==='resume'||!selectedCourses.length)return {ok:true,message:'無待恢復項目'}
  await worker({type:'HEALTH'})
  const summary=[]
  for(const c of selectedCourses){
   const counts={new:0,updated:0,unchanged:0,viewOnly:0}
   let current=''
   try{
    if(!/^[a-zA-Z0-9_-]{1,96}$/.test(c.id))throw Error('invalid')
    const list=await scan(c.materialsPageUrl)
    if(list?.status==='auth_required')throw Error('auth')
    if(list?.status!=='list'||!list.items.length)throw Error('empty')
    await updateCourseState(c.id,{status:'discovered',lastScanAt:stamp(),itemCount:list.items.length,lastError:null})
    let left=0,used=0
    for(const entry of list.items){
     const cache='seen:'+c.id+':'+entry.safePageUrl
     const prev=(await store.get(cache))[cache]
     if(prev&&prev.title===entry.title&&prev.updated===entry.updated&&Date.now()-prev.at<(reason==='manual'?300000:86400000))continue
     if(used++>=8){left++;continue}
     if(!(await store.get('selectedCourses')).selectedCourses.some(x=>x.id===c.id))break
     current=entry.title
     const detail=await scan(entry.safePageUrl)
     if(detail?.status==='auth_required')throw Error('auth')
     if(detail?.status!=='detail')throw Error('excluded')
     const tasks=detail.items.length?detail.items:[{viewOnly:true,itemId:'doc_'+entry.safePageUrl.split('/').pop()+'_view'}]
     for(const t of tasks){
      const r=await collect(c,{...entry,...t,last:t===tasks.at(-1),duration:detail.duration,semester:c.semester})
      if(!r){await chrome.alarms.create('continue',{delayInMinutes:5});return {ok:false,message:'下載中，完成後自動驗證'}}
      if(t.viewOnly)counts.viewOnly++
      counts[r.change]++
     }
     await store.set({[cache]:{at:Date.now(),title:entry.title,updated:entry.updated}})
    }
    const status=left?'queued':'ready'
    await updateCourseState(c.id,{status,counts,left,lastRunAt:stamp()})
    if(left&&scheduleMode!=='off')await chrome.alarms.create('continue',{delayInMinutes:5})
    summary.push({id:c.id,status,counts,left})
   }catch(e){
    const status=e.message==='auth'?'auth_required':'failed'
    await updateCourseState(c.id,{status,counts,lastRunAt:stamp(),lastError:status==='auth_required'?'請重新登入':current+' · 未完成，請核對下載及助手'})
    summary.push({id:c.id,status})
    break
   }
  }
  await store.set({history:[{time:stamp(),reason,summary},...history].slice(0,30)})
  return {ok:summary.every(s=>s.status==='ready'),summary}
 }catch{return {ok:false,message:'本機助手未回應或未完成驗證'}}
 finally{busy=false}
}
chrome.runtime.onInstalled.addListener(()=>scheduleDefaultAlarms())
chrome.runtime.onStartup.addListener(async()=>{await scheduleDefaultAlarms();await sync('startup')})
chrome.alarms.onAlarm.addListener(a=>{if([ALARM_MORNING,ALARM_EVENING,'continue'].includes(a.name))void sync(a.name)})
chrome.downloads.onChanged.addListener(async d=>{
 if(!d.state||busy)return
 if((await store.get('pendingJob')).pendingJob?.id===d.id)void sync('resume')
})
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id||s.url!==chrome.runtime.getURL('popup.html'))return
 if(m.type==='RUN_SYNC_NOW'){sync('manual').then(reply);return true}
 if(m.type==='UPDATE_SCHEDULE'){
  store.set({scheduleMode:m.scheduleMode}).then(scheduleDefaultAlarms).then(()=>reply({ok:true}))
  return true
 }
})
chrome.runtime.onMessageExternal.addListener((msg,sender,reply)=>{
 if(!sender.url||sender.frameId!==0||sender.id)return
 const url=new URL(sender.url)
 if(url.origin!=='https://berton-la.github.io'||url.pathname!=='/medatlas/'||msg?.type!=='LOCAL_SHELF')return
 ;(async()=>{
  const {share,selectedCourses=[],courseStates={}}=await store.get(['share','selectedCourses','courseStates'])
  if(!share)return reply({ok:false})
  const ids=selectedCourses.map(c=>c.id)
  const result=await worker({type:'LOCAL_SHELF',courses:ids,entry:msg.entry})
  reply({ok:true,result,states:ids.map(id=>courseStates[id]?.status||'queued')})
 })().catch(()=>reply({ok:false}))
 return true
})
