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

async function scheduleDefaultAlarms() {
  await chrome.alarms.clearAll();
  const { scheduleMode = 'daily_07_19' } = await chrome.storage.local.get('scheduleMode');
  if (scheduleMode === 'weekly') {
    chrome.alarms.create(ALARM_MORNING, {
      when: nextTaipeiTimeMs(7, 0),
      periodInMinutes: 7 * 24 * 60,
    });
    return;
  }
  chrome.alarms.create(ALARM_MORNING, {
    when: nextTaipeiTimeMs(7, 0),
    periodInMinutes: 24 * 60,
  });
  chrome.alarms.create(ALARM_EVENING, {
    when: nextTaipeiTimeMs(19, 0),
    periodInMinutes: 24 * 60,
  });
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

/**
 * Trigger normal browser download into restricted project inbox subfolder under Chrome Downloads.
 * Only called for items explicitly detected as downloadable by the platform UI.
 */
async function triggerCompliantDownload(course, item) {
  if (!isAllowedMaterialUrl(item.downloadUrl)) {
    return { status: 'failed', reason: 'URL 超出允許網域或屬於排除模組' };
  }
  const safeCourse = course.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeFile = item.fileName.replace(/[\\/:*?"<>|]/g, '_');
  const relativePath = `MedAtlas_Inbox/${safeCourse}/${item.itemId}_${safeFile}`;

  return new Promise((resolve) => {
    chrome.downloads.download(
      {
        url: item.downloadUrl,
        filename: relativePath,
        conflictAction: 'uniquify',
        saveAs: false,
      },
      (downloadId) => {
        if (chrome.runtime.lastError || !downloadId) {
          resolve({
            status: 'failed',
            reason: chrome.runtime.lastError?.message || '下載啟動失敗',
          });
          return;
        }
        resolve({ status: 'downloaded', downloadId, inboxRelativePath: relativePath });
      }
    );
  });
}

let syncInFlight = false;

async function runSelectedCoursesSync(triggerReason = 'scheduled') {
  if (syncInFlight) {
    return { skipped: true, reason: 'sync_already_in_progress' };
  }
  syncInFlight = true;
  const runStartedAt = new Date().toISOString();

  try {
    const { selectedCourses = [] } = await chrome.storage.local.get('selectedCourses');
    if (selectedCourses.length === 0) {
      return { ok: true, message: '尚未勾選任何課程（未勾選課程零匯入）' };
    }

    const summary = [];
    for (const course of selectedCourses) {
      if (!isAllowedMaterialUrl(course.materialsPageUrl)) {
        await updateCourseState(course.id, {
          status: 'failed',
          lastError: '課程教材頁 URL 不符合安全範圍',
        });
        continue;
      }

      // Open or reuse background tab strictly on user-selected course materials URL
      const tab = await chrome.tabs.create({ url: course.materialsPageUrl, active: false });
      try {
        await new Promise((resolve) => {
          const listener = (tabId, changeInfo) => {
            if (tabId === tab.id && changeInfo.status === 'complete') {
              chrome.tabs.onUpdated.removeListener(listener);
              resolve();
            }
          };
          chrome.tabs.onUpdated.addListener(listener);
          setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }, 20000);
        });

        const scanResult = await chrome.tabs.sendMessage(tab.id, {
          type: 'MEDATLAS_SCAN_COURSE_MATERIALS',
          courseId: course.id,
        });

        if (!scanResult || scanResult.status === 'auth_required') {
          await updateCourseState(course.id, {
            status: 'auth_required',
            lastError: '需要重新登入（請前往學校官方頁面登入後補同步）',
            loginUrl: ECLASS_ORIGIN,
          });
          summary.push({ courseId: course.id, status: 'auth_required' });
          continue;
        }

        let allItemsSucceeded = true;
        const processedItems = [];

        for (const item of scanResult.items || []) {
          if (item.viewOnly) {
            processedItems.push({
              ...item,
              status: 'view_only',
              safePageUrl: sanitizeUrlForLog(item.pageUrl || course.materialsPageUrl),
            });
            continue;
          }
          if (!item.downloadUrl) {
            allItemsSucceeded = false;
            processedItems.push({ ...item, status: 'failed', reason: '未偵測到平台下載連結' });
            continue;
          }
          const dl = await triggerCompliantDownload(course, item);
          if (dl.status !== 'downloaded') {
            allItemsSucceeded = false;
          }
          processedItems.push({
            courseId: course.id,
            itemId: item.itemId,
            attachmentId: item.attachmentId,
            title: item.title,
            fileName: item.fileName,
            safePageUrl: sanitizeUrlForLog(item.pageUrl || course.materialsPageUrl),
            ...dl,
          });
        }

        // Notify local Windows Python worker (if installed)
        await sendToNativeWorker({
          type: 'EECLASS_SYNC_BATCH',
          triggerReason,
          runStartedAt,
          courseId: course.id,
          courseName: course.name,
          items: processedItems,
        });

        // Never advance lastSuccessAt if any item failed
        const statePatch = {
          status: allItemsSucceeded ? 'pending_sync' : 'failed',
          lastRunAt: new Date().toISOString(),
          lastError: allItemsSucceeded ? null : '部分附件下載失敗，未更新成功時間',
          itemCount: processedItems.length,
        };
        if (allItemsSucceeded) {
          statePatch.lastSuccessAt = new Date().toISOString();
        }
        await updateCourseState(course.id, statePatch);
        summary.push({ courseId: course.id, status: statePatch.status, count: processedItems.length });
      } finally {
        if (tab?.id) {
          chrome.tabs.remove(tab.id).catch(() => {});
        }
      }
    }

    await chrome.storage.local.set({ lastCatchUpCheckAt: new Date().toISOString() });
    return { ok: true, summary };
  } finally {
    syncInFlight = false;
  }
}

import './capture.js'

chrome.runtime.onInstalled.addListener(() => {
  scheduleDefaultAlarms();
});

// Startup catch-up: missed multiple runs -> consolidate into single catch-up
chrome.runtime.onStartup.addListener(async () => {
  await scheduleDefaultAlarms();
  await runSelectedCoursesSync('startup_catchup');
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_MORNING || alarm.name === ALARM_EVENING) {
    runSelectedCoursesSync(`alarm:${alarm.name}`);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'RUN_SYNC_NOW') {
    runSelectedCoursesSync('manual').then(sendResponse);
    return true;
  }
  if (msg?.type === 'UPDATE_SCHEDULE') {
    chrome.storage.local.set({ scheduleMode: msg.scheduleMode }).then(async () => {
      await scheduleDefaultAlarms();
      sendResponse({ ok: true });
    });
    return true;
  }
  return false;
});
