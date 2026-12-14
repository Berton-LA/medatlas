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
function scanVisibleCourseMaterials(courseId) {
  if (isLoginOrAuthExpiredPage()) {
    return { status: 'auth_required', items: [] };
  }
  if (isForbiddenModulePage()) {
    return { status: 'excluded_module', items: [] };
  }

  const seenKeys = new Set();
  const items = [];
  const rows = Array.from(document.querySelectorAll('tr, li, .material-item, .doc-item, .attach-item'));

  for (const row of rows) {
    const links = Array.from(row.querySelectorAll('a[href]'));
    for (const a of links) {
      const text = (a.textContent || '').trim();
      const href = a.href || '';
      if (!href.startsWith('https://eclass.ndmutsgh.edu.tw/')) continue;

      const isExplicitDownload =
        a.hasAttribute('download') ||
        ALLOWED_EXTENSIONS.test(text) ||
        ALLOWED_EXTENSIONS.test(href.split('?')[0]);

      if (!isExplicitDownload) continue;

      const urlObj = new URL(href);
      const attachmentId =
        urlObj.searchParams.get('id') ||
        urlObj.searchParams.get('fileId') ||
        urlObj.pathname.split('/').filter(Boolean).pop() ||
        text;

      const dedupeKey = `${courseId}::${attachmentId}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const fileName = ALLOWED_EXTENSIONS.test(text)
        ? text
        : decodeURIComponent(urlObj.pathname.split('/').pop() || `${attachmentId}.pdf`);

      items.push({
        courseId,
        itemId: attachmentId,
        attachmentId,
        title: text || fileName,
        fileName,
        downloadUrl: href,
        pageUrl: `${window.location.origin}${window.location.pathname}`,
        viewOnly: false,
      });
    }
  }

  // Detect explicitly marked view-only embedded documents (record metadata only, never bypass)
  const viewOnlyFrames = Array.from(
    document.querySelectorAll('iframe[src*="viewer"], .view-only, [data-downloadable="false"]')
  );
  viewOnlyFrames.forEach((el, idx) => {
    const title = (el.getAttribute('title') || el.textContent || `僅供檢視教材 #${idx + 1}`).trim();
    items.push({
      courseId,
      itemId: `viewonly_${idx + 1}`,
      attachmentId: `viewonly_${idx + 1}`,
      title: title.slice(0, 120),
      fileName: '',
      downloadUrl: null,
      pageUrl: `${window.location.origin}${window.location.pathname}`,
      viewOnly: true,
    });
  });

  return { status: 'ok', items };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'MEDATLAS_STAGE1_INSPECT_DOM') {
    sendResponse(inspectCurrentPageStructureSafely());
    return true;
  }
  if (msg?.type === 'MEDATLAS_SCAN_COURSE_MATERIALS') {
    sendResponse(scanVisibleCourseMaterials(msg.courseId || 'unknown'));
    return true;
  }
  return false;
});
