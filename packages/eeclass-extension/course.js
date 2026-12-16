const $=id=>document.getElementById(id)
function stable(value){
 try{
  const u=new URL(value)
  if(u.origin!=='https://eclass.ndmutsgh.edu.tw'||u.username||u.password||!/^\/(?:[a-z\d_-]{1,32}\/)*[a-z\d_.-]{1,40}\/?$/i.test(u.pathname)||
    /login|sso|session|token|auth|credential|sign|download|password|grade|exam|quiz|homework|assignment|roster|member|forum|discuss|\/[a-f\d]{18}/i.test(u.pathname))return ''
  return u.origin+u.pathname
 }catch{return ''}
}
let items=[],tabId
async function selected(){
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
 const {selectedCourses=[]}=await chrome.storage.local.get('selectedCourses')
 if(!tab?.id||!stable(tab.url)||!selectedCourses.some(c=>c.materialsPageUrl===stable(tab.url)))throw Error('請先登入並勾選目前課程頁')
 return tab.id
}
function bind(id,fn){
 $(id).onclick=async()=>{try{await fn()}catch{$('note').textContent='請先勾選並重整已登入的課程頁，確認可見播放器及授權。也能使用影音中心手動匯入。'}}
}
bind('inspect',async()=>{
 items=[];$('lessons').replaceChildren();$('add').disabled=true
 tabId=await selected()
 const rows=await chrome.tabs.sendMessage(tabId,{type:'media-list'})
 const text=$('paste').value.trim();$('paste').value=''
 for(const row of rows){
  if(!stable(row.url)||text&&stable(text)!==row.url)continue
  const box=document.createElement('input'),label=document.createElement('label')
  box.type='checkbox';items.push({box,row})
  label.append(box,row.title+' · '+row.available)
  label.style.display='block';$('lessons').append(label)
  if(row.available.startsWith('原生')){
   const btn=document.createElement('button')
   btn.textContent='經授權後下載'+row.available
   btn.onclick=async()=>{
    const ok=await chrome.tabs.sendMessage(tabId,{type:'media-click',url:row.url,kind:row.available}).catch(()=>false)
    $('note').textContent=ok?'已點擊平台原生下載，請確認完成。':'未取得權限或頁面已變更，請重試'
   }
   $('lessons').append(btn)
  }
 }
 $('note').textContent=items.length?'請逐筆勾選，字幕優先。':'本頁未顯示指定講次。請開啟原頁並勾選，或手動補字幕。'
 $('add').disabled=!items.length
})
bind('add',async()=>{
 if(tabId!==await selected())throw Error()
 const rows=items.filter(o=>o.box.checked).map(o=>o.row)
 if(!rows.length){$('note').textContent='尚未勾選';return}
 const url=URL.createObjectURL(new Blob([JSON.stringify({format:'MedAtlas-Links-15',items:rows})],{type:'application/json'}))
 await chrome.downloads.download({url,filename:'MedAtlas-Links.json',saveAs:true})
 setTimeout(()=>URL.revokeObjectURL(url),30000)
 $('note').textContent='請在影音中心匯入 JSON，另補字幕或授權影片。'
})
const send=(cmd,data={})=>chrome.runtime.sendMessage({dest:'controller',cmd,...data})
$('consent').onchange=()=>{$('start').disabled=!$('consent').checked}
bind('start',async()=>{
 if(!$('consent').checked||!await chrome.permissions.request({permissions:['tabCapture']}))return
 const r=await send('start',{id:await selected(),consent:true})
 if(!r?.active)throw Error()
 $('consent').checked=false;$('start').disabled=true;await statusNow()
})
for(const cmd of ['hold','stop','cancel'])bind(cmd,async()=>{await send(cmd);await statusNow()})
async function statusNow(){
 const r=await send('status').catch(()=>null)
 for(const name of ['hold','stop','cancel'])$(name).disabled=!r?.active
 $('hold').textContent=r?.paused?'繼續':'暫停'
 $('rec').textContent=r?.active?[(r.paused?'暫停中':'錄音中'),r.elapsed+' 秒',r.silent?'未偵測聲音':'',r.clock?.rate+'×',r.clock?.paused?'影片暫停':'','僅使用錄音時間，跳播及倍速需另核對'].join(' · '):r?.message||'未擷取'
}
statusNow();setInterval(statusNow,1100)
