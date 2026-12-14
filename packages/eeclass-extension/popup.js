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
  container.innerHTML = selectedCourses
    .map((c) => {
      const st = courseStates[c.id] || {};
      return `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #e2e8f0;">
        <div><strong>${c.name}</strong> <span class="badge">${st.status || '待同步'}</span></div>
        <div style="font-size:11px;color:#64748b;">上次成功：${st.lastSuccessAt || '尚未成功'}</div>
        ${st.lastError ? `<div style="font-size:11px;color:#b91c1c;">${st.lastError}</div>` : ''}
      </div>`;
    })
    .join('');
}

document.getElementById('btnAddCurrentCourse').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const output = document.getElementById('output');
  if (!tab?.url || !tab.url.startsWith(ECLASS_ORIGIN)) {
    output.textContent = '請先在目前分頁開啟已登入的 ee-class 課程教材頁面。';
    return;
  }
  const url = new URL(tab.url);
  const cleanUrl = `${url.origin}${url.pathname}`;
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
  if (!tab?.id || !tab.url?.startsWith(ECLASS_ORIGIN)) {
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
  output.textContent = JSON.stringify(result, null, 2);
  await renderCourses();
});

renderCourses();
