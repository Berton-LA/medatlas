// Only extension popup gestures may initiate a new, audio-only capture.
const send=(cmd,data={})=>chrome.runtime.sendMessage({dest:'recorder',cmd,...data})
const exists=async()=>!!(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length
const clock=id=>chrome.tabs.sendMessage(id,{type:'media-clock'}).catch(()=>null)
async function control(m){
 if(m.cmd!=='start')return await exists()?send(m.cmd):{}
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
 if(!m.consent||tab?.id!==m.id||new URL(tab.url).origin!=='https://eclass.ndmutsgh.edu.tw'||
  !await chrome.permissions.contains({permissions:['tabCapture']}))throw Error()
 const t=await clock(m.id)
 if(!t||t.paused)throw Error()
 if(!await exists())await chrome.offscreen.createDocument({url:'record.html',reasons:['USER_MEDIA','BLOBS'],justification:'經本人確認授權後，在本機暫存單一課程分頁音訊直到取消或存檔'})
 if((await send('status')).active)throw Error()
 const streamId=await chrome.tabCapture.getMediaStreamId({targetTabId:m.id})
 return send('start',{streamId,id:m.id,clock:t})
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id)return
 if(m.dest==='controller'&&s.url===chrome.runtime.getURL('popup.html')){
  control(m).then(reply,()=>reply(null));return true
 }
 if(m.dest!=='indicator'||s.url!==chrome.runtime.getURL('record.html'))return
 chrome.action.setBadgeBackgroundColor({color:'#ab1131'})
 chrome.action.setBadgeText({text:m.badge})
 if(m.badge){clock(m.id).then(reply);return true}
 reply(null)
})
function interrupt(id,switching=false){
 exists().then(ok=>ok&&send('interrupt',{id,switching})).catch(()=>{})
}
chrome.tabs.onActivated.addListener(t=>interrupt(t.tabId,true))
chrome.tabs.onRemoved.addListener(id=>interrupt(id))
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.url||change.status==='loading')interrupt(id)})
chrome.windows.onFocusChanged.addListener(async id=>{
 if(id<0)return
 const [tab]=await chrome.tabs.query({active:true,windowId:id})
 if(tab)interrupt(tab.id,true)
})
chrome.permissions.onRemoved.addListener(p=>{if(p.permissions?.includes('tabCapture'))interrupt(-1,true)})
