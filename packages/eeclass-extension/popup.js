const ECLASS_ORIGIN = 'https://eclass.ndmutsgh.edu.tw';

async function renderCourses() {
  const { selectedCourses = [], courseStates = {} } = await chrome.storage.local.get([
    'selectedCourses',
    'courseStates',
  ]);
  const container = document.getElementById('courseList');
  if (selectedCourses.length === 0) {
    container.textContent = '尚無勾選課程（未勾選課程零匯入）。';
    return;
  }
  container.replaceChildren()
  for(const c of selectedCourses){
    const st=courseStates[c.id]||{}, row=document.createElement('p')
    row.textContent=[c.name,st.status||'待同步','掃描 '+(st.lastScanAt||'—'),'下載 '+(st.lastDownloadAt||'—'),'本機匯入 '+(st.lastImportAt||'—'),'AI '+(st.lastAIAt||'—'),'跨裝置 '+(st.lastSyncAt||'—'),'新增 '+(st.counts?.new||0)+' 更新 '+(st.counts?.updated||0)+' 待處理 '+(st.left||0),st.lastError].filter(Boolean).join(' · ')
    const remove=document.createElement('button')
    remove.textContent='取消追蹤'
    remove.onclick=async()=>{
     const {selectedCourses=[]}=await chrome.storage.local.get('selectedCourses')
     await chrome.storage.local.set({selectedCourses:selectedCourses.filter(x=>x.id!==c.id)})
     await renderCourses()
    }
    container.append(row,remove)
  }
}

document.getElementById('btnAddCurrentCourse').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const output = document.getElementById('output');
  if (!tab?.url || !stable(tab.url)) {
    output.textContent = '請先在目前分頁開啟已登入的 ee-class 課程教材頁面。';
    return;
  }
  const url = new URL(tab.url);
  const cleanUrl = `${url.origin}${url.pathname}`;
  if(!/^\/course\/material\/\d+$/.test(url.pathname)){output.textContent='請切換至「上課教材」頁，或從我的課程批次勾選';return}
  const courseId = url.pathname.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'course';
  const { selectedCourses = [] } = await chrome.storage.local.get('selectedCourses');
  if (!selectedCourses.some((c) => c.materialsPageUrl === cleanUrl)) {
    selectedCourses.push({
      id: courseId,
      name: (tab.title || courseId).slice(0, 60),
      materialsPageUrl: cleanUrl,
    });
    await chrome.storage.local.set({ selectedCourses });
  }
  output.textContent = `已加入課程：${cleanUrl}`;
  await renderCourses();
});

document.getElementById('btnInspectDom').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const output = document.getElementById('output');
  if (!tab?.id || !stable(tab.url)) {
    output.textContent = '請先切換到 https://eclass.ndmutsgh.edu.tw/ 的單一已選修課程頁面。';
    return;
  }
  const result = await chrome.tabs.sendMessage(tab.id, { type: 'MEDATLAS_STAGE1_INSPECT_DOM' });
  output.textContent = JSON.stringify(result, null, 2);
});

document.getElementById('btnSyncNow').addEventListener('click', async () => {
  const output = document.getElementById('output');
  output.textContent = '同步中...';
  const result = await chrome.runtime.sendMessage({ type: 'RUN_SYNC_NOW' });
  output.textContent = result.message||(result.ok?'本輪完成':'異常暫停，請核對課程狀態');
  await settings();await renderCourses();
});

renderCourses();
async function settings(){
 const {scheduleMode='low',history=[]}=await chrome.storage.local.get(['scheduleMode','history'])
 $('frequency').value=scheduleMode
 const next=(await chrome.alarms.getAll()).filter(a=>a.name.startsWith('medatlas-')||a.name==='continue').sort((a,b)=>a.scheduledTime-b.scheduledTime)[0]
 $('next').textContent='下次排程 '+(next?new Date(next.scheduledTime).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'無定時工作')
 $('history').replaceChildren()
 for(const h of history){
  const p=document.createElement('p')
  p.textContent=h.time+' · '+h.summary.map(s=>s.id+' '+s.status).join('、')
  $('history').append(p)
 }
}
$('frequency').onchange=async e=>{await chrome.runtime.sendMessage({type:'UPDATE_SCHEDULE',scheduleMode:e.target.value});await settings()}
$('discover').onclick=async()=>{
 const [t]=await chrome.tabs.query({active:true,currentWindow:true})
 if(!t?.url||stable(t.url)!==ECLASS_ORIGIN+'/dashboard'){$('output').textContent='請先開啟我的課程';return}
 const list=await chrome.tabs.sendMessage(t.id,{type:'MEDATLAS_SCAN_COURSE_MATERIALS'}).catch(()=>null)
 if(list?.status!=='courses'||!list.items.length){$('output').textContent='請確認已登入，重新整理我的課程';return}
 const {selectedCourses=[]}=await chrome.storage.local.get('selectedCourses')
 const box=$('choices'),chosen=new Set()
 box.replaceChildren()
 const semester=document.createElement('input')
 semester.placeholder='學期標籤（選填）';box.append(semester)
 for(const c of list.items){
  const label=document.createElement('label'),cb=document.createElement('input')
  cb.type='checkbox';cb.disabled=cb.checked=selectedCourses.some(x=>x.materialsPageUrl===c.materialsPageUrl)
  cb.onchange=()=>cb.checked?chosen.add(c):chosen.delete(c)
  label.append(cb,c.name);box.append(document.createElement('br'),label)
 }
 const save=document.createElement('button');save.textContent='追蹤所選課程'
 save.onclick=async()=>{
  const {selectedCourses=[]}=await chrome.storage.local.get('selectedCourses')
  for(const c of chosen)if(!selectedCourses.some(x=>x.materialsPageUrl===c.materialsPageUrl))selectedCourses.push({...c,semester:semester.value.slice(0,24)})
  await chrome.storage.local.set({selectedCourses});box.replaceChildren();await renderCourses()
 }
 box.append(save)
}
chrome.storage.onChanged.addListener(()=>{void renderCourses();void settings()})
chrome.runtime.sendNativeMessage('com.medatlas.winworker',{type:'HEALTH'},r=>{
 $('health').textContent='擴充 '+chrome.runtime.getManifest().version+' · Worker '+(!chrome.runtime.lastError&&r?.ok?r.version:'未連線 · '+chrome.runtime.id)
})
void settings()
chrome.storage.local.get('share').then(r=>$('share').checked=r.share===true)
$('share').onchange=e=>chrome.storage.local.set({share:e.target.checked})
$('libraryLink').onclick=()=>chrome.tabs.create({url:'https://berton-la.github.io/medatlas/?unit=BINF#eeclass-'+chrome.runtime.id})

$('trackUrl').onclick=async()=>{
 const url=$('materialUrl').value.trim(),name=$('courseLabel').value.trim()
 if(!url.startsWith(ECLASS_ORIGIN+'/course/material/')||!/^\d+$/.test(url.slice((ECLASS_ORIGIN+'/course/material/').length))||!name||name.length>60){$('output').textContent='請貼上完整教材頁網址及課程名稱';return}
 const {selectedCourses=[]}=await chrome.storage.local.get('selectedCourses')
 if(!selectedCourses.some(x=>x.materialsPageUrl===url)){
  selectedCourses.push({id:'course_material_'+url.split('/').pop(),materialsPageUrl:url,name})
  await chrome.storage.local.set({selectedCourses})
 }
 $('materialUrl').value='';$('courseLabel').value=''
 await renderCourses()
}
