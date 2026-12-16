// Only inspect the selected, visible DOM. Never collect a player's src or any request headers.
(()=>{
 const origin='https://eclass.ndmutsgh.edu.tw'
 const safe=value=>{
  try{
   const u=new URL(value)
   if(u.origin!==origin||u.username||u.password||!/^\/(?:[a-z\d_-]{1,32}\/)*[a-z\d_.-]{1,40}\/?$/i.test(u.pathname)||
    /login|sso|session|token|auth|credential|sign|download|password|\/[a-f\d]{18}/i.test(u.pathname)||FORBIDDEN_PATH_PATTERNS.some(r=>r.test(u.pathname)))return ''
   return origin+u.pathname
  }catch{return ''}
 }
 const clean=t=>/(https?:|bearer |token=|signature=|data:|[A-Za-z\d+/]{65})/i.test(t||'')?'':(t||'').trim().slice(0,140)
 const visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[hidden],[aria-hidden=true]')
 const all=(el,q)=>[...el.querySelectorAll(q)].filter(visible)
 function inspect(course){
  const rows=[],actions=[]
  function item(el,href,title){
   const url=safe(href)
   if(!url||rows.some(r=>r.url===url))return
   const meta=el.dataset,video=all(el,'video,audio')[0]
   const links=all(el,'a[download][href]').filter(a=>new URL(a.href).origin===origin&&!a.matches('[aria-disabled=true],.disabled'))
   const allowed=video?.controlsList?.contains('nodownload')||video?.mediaKeys?[]:links
   const ext=a=>a.download||new URL(a.href).pathname
   const caption=allowed.find(a=>/\.(srt|vtt|txt)$/i.test(ext(a)))
   const native=caption||allowed.find(a=>/\.(mp4|m4v|webm|m4a|mp3|wav)$/i.test(ext(a)))
   const chapters=all(el,'[data-start-sec]').map(e=>({startSec:Number(e.dataset.startSec),title:clean(e.innerText),basis:'平台章節，待核對'})).filter(c=>c.title&&Number.isFinite(c.startSec)&&c.startSec>=0).slice(0,500)
   const label=clean(title)||'待補講次'
   rows.push({url,title:label,lesson:label,course:clean(course.name),block:clean(meta.block),teacher:clean(meta.teacher),date:clean(meta.date||el.querySelector('time')?.dateTime),duration:Number(meta.duration)||video?.duration||undefined,chapters,available:caption?'原生字幕':native?'原生影音':'僅建立影片連結，尚未取得授課內容'})
   actions.push(native)
  }
  for(const a of all(document,'a[href]').filter(a=>!a.hasAttribute('download')&&/video|powercam|evercam|media|recording|講次|影音/i.test(new URL(a.href).pathname+' '+a.innerText)).slice(0,99))
   item(a.closest('li,tr,[data-lesson]')||a,a.href,a.innerText)
  const video=all(document,'video,audio')[0]
  if(video||!rows.length)item(document.querySelector('main')||document.body,location.href,document.title)
  // A multi-lesson page must never offer an unrelated download.
  if(rows.length>1&&video&&rows.at(-1)?.url===safe(location.href)){actions[actions.length-1]=null;rows.at(-1).available='請開啟單一講次'}
  return {rows,actions,video}
 }
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(!['media-list','media-click','media-clock'].includes(m.type)||s.id!==chrome.runtime.id)return
  chrome.storage.local.get('selectedCourses').then(({selectedCourses=[]})=>{
   const course=selectedCourses.find(c=>c.materialsPageUrl===safe(location.href))
   if(!course||document.hidden||isLoginOrAuthExpiredPage()||isForbiddenModulePage())return reply(null)
   const {rows,actions,video}=inspect(course)
   if(m.type==='media-list')return reply(rows)
   if(m.type==='media-clock')return reply(video&&!video.mediaKeys&&!video.disableRemotePlayback&&video.currentSrc&&!video.ended?
    {time:video.currentTime,rate:video.playbackRate,paused:video.paused,seeking:video.seeking}:null)
   const i=rows.findIndex(r=>r.url===m.url&&r.available===m.kind)
   if(!actions[i]||!visible(actions[i]))return reply(false)
   actions[i].click();reply(true)
  }).catch(()=>reply(null))
  return true
 })
})()
