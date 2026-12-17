// MedAtlas ee-class Content Script
// Runs ONLY on https://eclass.ndmutsgh.edu.tw/*
// Strict rules:
// 1. Never touches password inputs, login forms, cookies, or auth tokens.
// 2. Never accesses homework, exams, grades, classmate rosters, or forums.
// 3. Never bypasses view-only restrictions or guesses undocumented endpoints.

const ALLOWED_EXTENSIONS = /\.(pdf|ppt|pptx|doc|docx)$/i;

const FORBIDDEN_PATH_PATTERNS = [
  /login/i,
  /signin/i,
  /homework/i,
  /assignment/i,
  /exam/i,
  /quiz/i,
  /score/i,
  /grade/i,
  /member/i,
  /roster/i,
  /forum/i,
  /discuss/i,
];

function isLoginOrAuthExpiredPage() {
  const path = window.location.pathname || '';
  if (/login|signin|sso/i.test(path)) return true;
  // Detect presence of a password input without ever reading its value
  if (document.querySelector('input[type="password"]')) return true;
  return false;
}

function isForbiddenModulePage() {
  const path = window.location.pathname || '';
  return FORBIDDEN_PATH_PATTERNS.some((re) => re.test(path));
}

/**
 * Stage 1 Read-Only Structural Probe:
 * Produces a PII-redacted structural summary of the current course materials page
 * so selector mappings can be verified against the real campus DOM without exposing user data.
 */
function inspectCurrentPageStructureSafely() {
  if (isLoginOrAuthExpiredPage()) {
    return { status: 'auth_required', note: '目前為登入頁，已主動避開登入欄位。' };
  }
  if (isForbiddenModulePage()) {
    return { status: 'excluded_module', note: '此頁屬於排除模組（作業/測驗/成績/名單/討論區），拒絕讀取。' };
  }

  const anchors = Array.from(document.querySelectorAll('a[href]'));
  const materialLinkPatterns = anchors
    .map((a) => {
      const href = a.getAttribute('href') || '';
      const text = (a.textContent || '').trim();
      const hasDownloadAttr = a.hasAttribute('download');
      const matchesExt = ALLOWED_EXTENSIONS.test(text) || ALLOWED_EXTENSIONS.test(href);
      if (!hasDownloadAttr && !matchesExt && !/download|attach|doc|media|material/i.test(href)) {
        return null;
      }
      // Redact query strings & personal identifiers
      const cleanPath = href.split('?')[0].replace(/\d{5,}/g, '{ID}');
      return {
        tag: a.tagName,
        classes: a.className || '',
        hasDownloadAttr,
        cleanPath,
        parentTag: a.parentElement?.tagName || '',
        parentClass: a.parentElement?.className || '',
        extHint: (text.match(ALLOWED_EXTENSIONS) || href.match(ALLOWED_EXTENSIONS) || [''])[0],
      };
    })
    .filter(Boolean)
    .slice(0, 30);

  return {
    status: 'inspected',
    pathnamePattern: window.location.pathname.replace(/\d+/g, '{ID}'),
    hasOfficialExportButton: Boolean(
      document.querySelector('a[href*="export"], button[data-action*="export"]')
    ),
    candidateDownloadLinksCount: materialLinkPatterns.length,
    samplePatterns: materialLinkPatterns,
    notice: '已去除所有查詢參數、個人資訊與實際檔名，僅保留 DOM 結構特徵供階段 1 驗證。',
  };
}

/**
 * Scan visible downloadable PDF/PPT/PPTX links on an already logged-in selected course page.
 */
function trackedPage(){
 if(isLoginOrAuthExpiredPage())return {status:'auth_required'}
 if(isForbiddenModulePage()||location.origin!=='https://eclass.ndmutsgh.edu.tw')return {status:'excluded'}
 const shown=a=>a.getClientRects().length&&!a.closest('[hidden],[aria-hidden=true],.disabled,[aria-disabled=true]')&&getComputedStyle(a).visibility!=='hidden'
 const nav=performance.getEntriesByType('navigation')[0]
 if(nav?.responseStatus!==200||/too many requests|rate limit|access denied|429|403|請求過於頻繁|存取遭拒|驗證碼/i.test(document.title+' '+(document.querySelector('h1')?.innerText||''))||document.querySelector('iframe[src*="captcha"]'))return {status:'blocked'}
 const clean=t=>/https?:|token=|bearer |signature=/i.test(t||'')?'':(t||'').trim().slice(0,150)
 const links=[...document.querySelectorAll('a[href]')].filter(a=>shown(a)&&a.origin===location.origin&&!a.username&&!a.password)
 if(/^\/dashboard\/?$/.test(location.pathname)){
  const list=new Map()
  for(const a of links){
   const id=a.pathname.match(/^\/course\/(\d+)$/)?.[1]
   const name=clean(a.innerText)
   if(id&&name)list.set(id,{id:'course_material_'+id,name,materialsPageUrl:location.origin+'/course/material/'+id})
  }
  return {status:'courses',items:[...list.values()]}
 }
 if(/^\/course\/material\/\d+$/.test(location.pathname)){
  const list=new Map()
  for(const a of links){
   if(!/^\/media\/doc\/\d+$/.test(a.pathname)||a.closest('nav,aside,footer'))continue
   const el=a.closest('tr,li,[data-lesson]')||a
   const title=clean(a.innerText||a.title)
   if(!title||/作業|測驗|成績|問卷|名單|繳交/.test(title))continue
   list.set(a.pathname,{safePageUrl:a.origin+a.pathname,title,documentHint:!!el.querySelector('img[src*="pdf"],[class*="pdf"]')||/簡報|講義|pdf/i.test(title),updated:clean(el.dataset.updated||el.querySelector('time')?.dateTime),teacher:clean(el.dataset.teacher)})
  }
  return {status:'list',items:[...list.values()]}
 }
 const doc=location.pathname.match(/^\/media\/doc\/(\d+)$/)?.[1]
 if(!doc)return {status:'excluded'}
 const video=document.querySelector('video,audio')
 const blocked=video?.mediaKeys||video?.controlsList?.contains('nodownload')||document.querySelector('.view-only,[data-downloadable=false]')
 const items=[]
 for(const a of links){
  if(blocked||a.closest('[hidden],nav,aside,footer')||/exam|grade|quiz|homework|member|roster|assignment|token|password|session|auth/i.test(a.pathname+a.search))continue
  const label=clean(a.innerText||a.title)
  if(!a.hasAttribute('download')&&!/下載|download/i.test(label))continue
  if(!/^\/(media\/docDownload|media\/download|file\/download|attachment\/download)\//i.test(a.pathname)&&!a.hasAttribute('download'))continue
  const ext=(a.download+' '+label+' '+a.pathname).match(/\b(pdf|pptx|docx|txt|md|jpg|jpeg|png|mp4|webm|m4v|mp3|m4a|wav|vtt|srt)\b/i)?.[1].toLowerCase()
  if(!ext)continue
  const id='doc_'+doc+'_'+ext+'_'+(a.pathname.match(/\/(\d+)\/?$/)?.[1]||'main')
  if(!items.some(x=>x.itemId===id))items.push({itemId:id,fileName:clean(a.download)||'document.'+ext,ext,downloadUrl:a.href})
 }
 if(!items.length&&!video&&!document.querySelector('iframe,embed,object,.view-only,[data-downloadable=false]'))return {status:'unknown'}
 return {status:'detail',items,duration:Number.isFinite(video?.duration)?video.duration:undefined}
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
 if(sender.id!==chrome.runtime.id)return
 if(msg.type==='MEDATLAS_STAGE1_INSPECT_DOM')reply(inspectCurrentPageStructureSafely())
 if(msg.type==='MEDATLAS_SCAN_COURSE_MATERIALS')reply(trackedPage())
})
