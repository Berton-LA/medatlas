/**
 * MedAtlas 2.1 — Section E: Independent 4-Service Windows Local Diagnostics
 *
 * Strictly separates all 4 loopback services so Sync Helper status NEVER fakes Ollama status:
 * 1. Text Tutor Ollama       (127.0.0.1:11434)
 * 2. Vision / OSPE Ollama    (127.0.0.1:11435)
 * 3. Windows Desktop Sync    (127.0.0.1:11436/health)
 * 4. Python Local Worker     (127.0.0.1:8765/api/health)
 */

export type LocalServiceId = 'text_ollama' | 'vision_ollama' | 'windows_sync' | 'python_worker';

export type LocalServiceStatus =
  | 'unconfigured'
  | 'unchecked'
  | 'reachable'
  | 'model_found_untested'
  | 'inference_ok'
  | 'ok'
  | 'model_missing'
  | 'capability_mismatch'
  | 'busy'
  | 'timeout'
  | 'cors_or_network_denied'
  | 'unreachable';

export interface LocalServiceResult {
  id: LocalServiceId;
  label: string;
  endpoint: string;
  status: LocalServiceStatus;
  detail: string;
  nextStep: string;
  checkedAt: string;
}

export const DEFAULT_LOCAL_ENDPOINTS: Record<LocalServiceId, { label: string; url: string }> = {
  text_ollama: { label: '文字家教 Ollama（11434）', url: 'http://127.0.0.1:11434/api/tags' },
  vision_ollama: { label: '切片視覺 Ollama（11435）', url: 'http://127.0.0.1:11435/api/tags' },
  windows_sync: { label: 'Windows 桌面同步助手（11436）', url: 'http://127.0.0.1:11436/health' },
  python_worker: { label: 'Python 本機媒體助手（8765）', url: 'http://127.0.0.1:8765/api/health' },
};

export const SAFE_WINDOWS_POWERSHELL_DIAG = `# Read-only local loopback check (zero secrets printed)
11434,11435,11436,8765 | ForEach-Object {
  $ok = (Test-NetConnection 127.0.0.1 -Port $_ -WarningAction SilentlyContinue).TcpTestSucceeded
  [PSCustomObject]@{ Port = $_; Listening = $ok }
}`;

export function isMobileLocalhostCaveat(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/i.test(navigator.userAgent);
}

export function isGitHubPagesOrigin(): boolean {
  if (typeof location === 'undefined') return false;
  return location.origin === 'https://berton-la.github.io';
}

export async function probeSingleLocalService(
  id: LocalServiceId,
  options?: {
    url?: string;
    expectedModel?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<LocalServiceResult> {
  const def = DEFAULT_LOCAL_ENDPOINTS[id];
  const endpoint = options?.url ?? def.url;
  const fetchFn = options?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  const checkedAt = new Date().toISOString();

  if (!endpoint) {
    return {
      id,
      label: def.label,
      endpoint: '',
      status: 'unconfigured',
      detail: '尚未設定此服務端點。',
      nextStep: '可於同步與設定頁填入本機 loopback 位址。',
      checkedAt,
    };
  }

  if (!fetchFn) {
    return {
      id,
      label: def.label,
      endpoint,
      status: 'unchecked',
      detail: '此執行環境不支援 fetch 探測。',
      nextStep: '請在 Windows 瀏覽器執行檢查。',
      checkedAt,
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options?.timeoutMs ?? 2500);
  try {
    const res = await fetchFn(endpoint, { method: 'GET', signal: ctrl.signal });
    if (res.status === 429 || res.status === 503) {
      return {
        id,
        label: def.label,
        endpoint,
        status: 'busy',
        detail: `服務目前忙碌（HTTP ${res.status}）。`,
        nextStep: '請稍候數秒後再重試，核心離線閱讀不受影響。',
        checkedAt,
      };
    }
    if (!res.ok) {
      return {
        id,
        label: def.label,
        endpoint,
        status: 'unreachable',
        detail: `端點回應異常（HTTP ${res.status}）。`,
        nextStep: '確認該本機服務是否正常啟動。',
        checkedAt,
      };
    }

    // For Ollama endpoints, verify expected model if provided
    if ((id === 'text_ollama' || id === 'vision_ollama') && options?.expectedModel) {
      try {
        const data = (await res.json()) as { models?: Array<{ name?: string }> };
        const names = (data.models ?? []).map((m) => m.name ?? '');
        const found = names.some((n) => n === options.expectedModel || n.startsWith(options.expectedModel + ':'));
        if (!found) {
          return {
            id,
            label: def.label,
            endpoint,
            status: 'model_missing',
            detail: `服務可達，但找不到模型「${options.expectedModel}」。`,
            nextStep: `請確認本機是否已安裝該模型（目前可用：${names.join(', ') || '無'}）。`,
            checkedAt,
          };
        }
        return {
          id,
          label: def.label,
          endpoint,
          status: 'model_found_untested',
          detail: `已找到模型「${options.expectedModel}」，尚未執行推論測試。`,
          nextStep: '請按「最小推論測試」確認實際生成正常，清單可見不代表推論可用。',
          checkedAt,
        };
      } catch {
        return {
          id,
          label: def.label,
          endpoint,
          status: 'reachable',
          detail: '服務可達，但回應格式非預期 JSON。',
          nextStep: '請核對 Ollama 版本與端點路徑。',
          checkedAt,
        };
      }
    }

    return {
      id,
      label: def.label,
      endpoint,
      status: 'reachable',
      detail: '本機服務可達（不會假設其他服務或模型同時可用）。',
      nextStep: '可依需要進行功能操作。',
      checkedAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    if (isAbort) {
      return {
        id,
        label: def.label,
        endpoint,
        status: 'timeout',
        detail: '連線逾時，可能服務啟動緩慢或未回應。',
        nextStep: '確認服務已啟動且未被防火牆阻擋，再按重試。',
        checkedAt,
      };
    }
    const mobileHint = isMobileLocalhostCaveat()
      ? ' iPad/iPhone 的 localhost 指向行動裝置本身，非 Windows 主機。'
      : '';
    return {
      id,
      label: def.label,
      endpoint,
      status: 'cors_or_network_denied',
      detail: `無法連線（可能是服務未啟動、CORS 來源未含 https://berton-la.github.io，或瀏覽器本機網路權限拒絕）。${mobileHint}`,
      nextStep: '核心離線閱讀與複習仍正常運作；若需 Windows 本機服務，請先啟動對應助手。',
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeAllLocalServices(options?: {
  textModel?: string;
  visionModel?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<LocalServiceResult[]> {
  return Promise.all([
    probeSingleLocalService('text_ollama', {
      expectedModel: options?.textModel,
      timeoutMs: options?.timeoutMs,
      fetchImpl: options?.fetchImpl,
    }),
    probeSingleLocalService('vision_ollama', {
      expectedModel: options?.visionModel,
      timeoutMs: options?.timeoutMs,
      fetchImpl: options?.fetchImpl,
    }),
    probeSingleLocalService('windows_sync', {
      timeoutMs: options?.timeoutMs,
      fetchImpl: options?.fetchImpl,
    }),
    probeSingleLocalService('python_worker', {
      timeoutMs: options?.timeoutMs,
      fetchImpl: options?.fetchImpl,
    }),
  ]);
}

/**
 * Manual minimal inference probe for Ollama (11434 text / 11435 vision).
 * Uses strictly non-sensitive synthetic input ("ping").
 * Returns 'inference_ok' ONLY when HTTP 200 and non-empty assistant content is returned.
 */
export async function runMinimalInferenceTest(
  id: 'text_ollama' | 'vision_ollama',
  options?: {
    model?: string;
    baseUrl?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<LocalServiceResult> {
  const def = DEFAULT_LOCAL_ENDPOINTS[id];
  const baseUrl =
    options?.baseUrl ??
    (id === 'text_ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:11435');
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/chat`;
  const model = options?.model || (id === 'text_ollama' ? 'qwen3:4b' : 'qwen2.5vl:7b');
  const fetchFn = options?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  const checkedAt = new Date().toISOString();

  if (!fetchFn) {
    return {
      id,
      label: def.label,
      endpoint,
      status: 'unchecked',
      detail: '此執行環境不支援 fetch 推論測試。',
      nextStep: '請在 Windows 瀏覽器執行手動測試。',
      checkedAt,
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options?.timeoutMs ?? 8000);
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
        options: { num_predict: 8 },
      }),
    });
    if (res.status === 429 || res.status === 503) {
      return {
        id,
        label: def.label,
        endpoint,
        status: 'busy',
        detail: `模型目前忙碌中（HTTP ${res.status}）。`,
        nextStep: '請稍候數秒再按「最小推論測試」。',
        checkedAt,
      };
    }
    if (!res.ok) {
      return {
        id,
        label: def.label,
        endpoint,
        status: 'unreachable',
        detail: `推論端點回應錯誤（HTTP ${res.status}）。`,
        nextStep: '確認 Ollama 模型已載入且未發生 OOM 或服務錯誤。',
        checkedAt,
      };
    }
    const data = (await res.json()) as {
      message?: { content?: string };
      response?: string;
      done?: boolean;
    };
    const text = (data.message?.content ?? data.response ?? '').trim();
    if (!text) {
      return {
        id,
        label: def.label,
        endpoint,
        status: 'capability_mismatch',
        detail: `模型「${model}」已回應，但未輸出有效內容。`,
        nextStep: '請檢查模型版本或改用相容的對話模型。',
        checkedAt,
      };
    }
    return {
      id,
      label: def.label,
      endpoint,
      status: 'inference_ok',
      detail: `模型「${model}」最小推論測試成功（收到有效非空輸出）。`,
      nextStep: '已可安全使用本機 AI 輔助功能（教材仍不外送雲端）。',
      checkedAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      id,
      label: def.label,
      endpoint,
      status: isAbort ? 'timeout' : 'cors_or_network_denied',
      detail: isAbort
        ? '最小推論測試逾時（冷啟動或資源不足）。'
        : '推論連線被阻擋（CORS / 本機服務未啟動）。',
      nextStep: '核心離線閱讀與複習仍正常；確認 Windows 本機服務與 CORS 設定後再試。',
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}
