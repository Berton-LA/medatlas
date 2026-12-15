import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  AnkiCardRecord,
  AppSettings,
  CloudAiProviderId,
  Material,
  PageTextEntry,
  PendingTutorQuestion,
} from '../types/models';
import {
  auditCloudAiEgress,
  buildGroundedTutorPrompt,
  CLOUD_FREE_TIER_PROVIDERS,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_TUTOR_SOURCE_SCOPES,
  extractVerifiedPageCitations,
  getClassificationLabel,
  getLocalOnlyCloudApiKey,
  parseGeneratedAnkiCards,
  probeOllamaConnection,
  resolveAiStatusDisplay,
  resolveMaterialClassification,
  runRealPdfLocalRetrieval,
  setLocalOnlyCloudApiKey,
  shouldReprobeOllama,
  streamCloudFreeTierChat,
  streamOllamaChat,
  type OllamaProbeResult,
  type TutorAction,
  type TutorChatMessage,
  type TutorSourceScopes,
} from '../engines/aiTutorEngine';
import { generateEventId } from '../engines/syncEngine';
import type { CroppedRegionCapture } from '../engines/pdfTextEngine';

interface Props {
  isOnline?: boolean;
  activeMaterial?: Material;
  selectedVersionId: string;
  currentPageNum: number;
  totalPages?: number;
  pageTextIndex: Record<number, PageTextEntry>;
  selectedPassage: string;
  strokesCount: number;
  croppedRegion: CroppedRegionCapture | null;
  onClearCrop: () => void;
  onRunCropOcr: () => Promise<void>;
  ocrBusy: boolean;
  settings: AppSettings;
  ankiCards: AnkiCardRecord[];
  pendingQuestions?: PendingTutorQuestion[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateMaterialMeta?: (patch: Partial<Material>) => Promise<void>;
  onJumpToPage: (pageNum: number) => void;
  onQueueTutorQuestion: (q: PendingTutorQuestion) => Promise<void>;
  onDeletePendingQuestion?: (id: string) => Promise<void>;
  onSaveAnkiCards: (cards: AnkiCardRecord[]) => Promise<void>;
  externalActionSignal?: { action: TutorAction; seq: number } | null;
}

export const AiTutorSidebarPanel: React.FC<Props> = ({
  isOnline = true,
  activeMaterial,
  selectedVersionId,
  currentPageNum,
  totalPages = 1,
  pageTextIndex,
  selectedPassage,
  strokesCount,
  croppedRegion,
  onClearCrop,
  onRunCropOcr,
  ocrBusy,
  settings,
  ankiCards,
  pendingQuestions = [],
  onUpdateSettings,
  onUpdateMaterialMeta,
  onJumpToPage,
  onQueueTutorQuestion,
  onDeletePendingQuestion,
  onSaveAnkiCards,
  externalActionSignal,
}) => {
  const [showConfig, setShowConfig] = useState(false);
  const [ollamaUrl, setOllamaUrl] = useState(settings.localAiBaseUrl || DEFAULT_OLLAMA_BASE_URL);
  const [ollamaModel, setOllamaModel] = useState(settings.localAiModel || '');
  // Cold-start friendly default 180s (for qwen3:4b / 7b first-load into VRAM)
  const [timeoutSec, setTimeoutSec] = useState(Math.round((settings.localAiTimeoutMs ?? 180_000) / 1000));
  const [ollamaProbe, setOllamaProbe] = useState<OllamaProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  // Cloud free-tier config (API key strictly browser-only, NEVER persisted in settings/Git/Drive)
  const cloudProvider: CloudAiProviderId = settings.cloudAiProvider ?? 'none';
  const [cloudApiKeyInput, setCloudApiKeyInput] = useState(() => getLocalOnlyCloudApiKey(cloudProvider));
  const [persistKeyLocally, setPersistKeyLocally] = useState(false);

  // AI Tutor source scope toggles
  const [sourceScopes, setSourceScopes] = useState<TutorSourceScopes>(DEFAULT_TUTOR_SOURCE_SCOPES);

  // Conversation state (multi-turn!)
  const [messages, setMessages] = useState<TutorChatMessage[]>([]);
  const [freeInput, setFreeInput] = useState('');
  const [studentAnswerInput, setStudentAnswerInput] = useState('');
  const [showGradeBox, setShowGradeBox] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingThinking, setStreamingThinking] = useState('');
  const [lastError, setLastError] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastSeqRef = useRef<number>(0);

  const currentPageEntry = pageTextIndex[currentPageNum];
  const currentPageText = currentPageEntry?.text ?? '';
  const readPageCount = useMemo(
    () => Object.values(pageTextIndex).filter((e) => e.charCount > 0).length,
    [pageTextIndex]
  );
  const hasExtractedPdfText = readPageCount > 0;
  const matCls = resolveMaterialClassification(activeMaterial);
  const activeCloudKey = cloudApiKeyInput.trim() || getLocalOnlyCloudApiKey(cloudProvider);

  const cloudAudit = useMemo(
    () =>
      auditCloudAiEgress({
        material: activeMaterial,
        includesHandwrittenNotes: strokesCount > 0 && false,
        textPayload: [selectedPassage, freeInput, currentPageText.slice(0, 600)].join('\n'),
        cloudAiEnabled: settings.cloudAiEnabled,
      }),
    [activeMaterial, strokesCount, selectedPassage, freeInput, currentPageText, settings.cloudAiEnabled]
  );

  const activeModelInfo = useMemo(() => {
    const name = ollamaModel || ollamaProbe?.models[0]?.name;
    if (!name || !ollamaProbe?.connected) return null;
    return ollamaProbe.models.find((m) => m.name === name) ?? null;
  }, [ollamaModel, ollamaProbe]);

  const statusDisplay = useMemo(
    () =>
      resolveAiStatusDisplay({
        ollamaProbe,
        selectedLocalModel: ollamaModel || ollamaProbe?.models[0]?.name,
        cloudAiEnabled: settings.cloudAiEnabled,
        cloudProvider,
        cloudApiKeyPresent: activeCloudKey.length > 0,
        cloudAuditAllowed: cloudAudit.allowed,
        hasExtractedPdfText,
      }),
    [ollamaProbe, ollamaModel, settings.cloudAiEnabled, cloudProvider, activeCloudKey, cloudAudit.allowed, hasExtractedPdfText]
  );

  // Auto-probe Ollama on mount or when network comes back online
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!shouldReprobeOllama(ollamaProbe)) return;
      const res = await probeOllamaConnection(ollamaUrl, 4500);
      if (cancelled) return;
      setOllamaProbe(res);
      if (res.connected && res.models.length > 0 && !ollamaModel) {
        const picked = res.models[0].name;
        setOllamaModel(picked);
        onUpdateSettings({ localAiModel: picked, localAiBaseUrl: res.baseUrl });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnline, ollamaUrl]);

  // Never inject static/hardcoded unit summaries as fake evidence!
  const supplementarySnippets: Array<{
    tier: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
    sourceLabel: string;
    location: string;
    excerpt: string;
  }> = [];

  const handleProbeOllama = async () => {
    setProbing(true);
    setLastError(null);
    const res = await probeOllamaConnection(ollamaUrl, 4500);
    setOllamaProbe(res);
    onUpdateSettings({
      localAiBaseUrl: res.baseUrl || ollamaUrl,
      localAiTimeoutMs: timeoutSec * 1000,
    });
    if (res.connected && res.models.length > 0) {
      const picked =
        ollamaModel && res.models.some((m) => m.name === ollamaModel)
          ? ollamaModel
          : res.models[0].name;
      setOllamaModel(picked);
      onUpdateSettings({ localAiModel: picked, localAiBaseUrl: res.baseUrl });
      setInfoBanner(`已連線本機 Ollama（${res.models.length} 個可用模型，目前選用 ${picked}）`);
    } else if (res.connected && res.models.length === 0) {
      setLastError('已連上 Ollama 服務，但尚未下載任何模型。請在 Windows 執行：ollama pull qwen2.5:7b-instruct（或 qwen2.5:3b）');
    } else {
      setLastError(res.error ?? '本機 Ollama 無法連線');
    }
    setProbing(false);
  };

  const runTutorRequest = async (action: TutorAction, customQuestion?: string, studentAnswer?: string) => {
    if (streaming) return;
    setLastError(null);
    setInfoBanner(null);

    const effectiveQuestion = (customQuestion ?? freeInput).trim();
    const userDisplayLabel: Record<TutorAction, string> = {
      explain_m2: '大二程度講解',
      compare_confusable: '比較易混淆點',
      hint: '提示我（蘇格拉底引導）',
      new_scenario: '換個情境考我',
      clinical_app: '臨床應用',
      free_question: effectiveQuestion || '請依當頁教材解答',
      explain_region_figure: '解釋選取的圖片與圖表',
      active_recall_quiz: 'Active Recall 出題（未見題）',
      grade_reasoning: `批改我的作答：${(studentAnswer ?? studentAnswerInput).slice(0, 120)}`,
      generate_anki_cards: '產生 Anki 知識卡',
    };

    const userMsg: TutorChatMessage = {
      id: generateEventId('tmsg_u'),
      role: 'user',
      action,
      content:
        action === 'free_question'
          ? effectiveQuestion || `針對第 ${currentPageNum} 頁選取內容提問`
          : `[${userDisplayLabel[action]}]${selectedPassage ? ` 聚焦：「${selectedPassage.slice(0, 80)}」` : `（第 ${currentPageNum} 頁）`}`,
      createdAt: new Date().toISOString(),
      attachedCropDataUrl: action === 'explain_region_figure' ? croppedRegion?.dataUrl : undefined,
    };

    const prompt = buildGroundedTutorPrompt({
      action,
      materialTitle: activeMaterial?.title ?? '目前教材',
      materialId: activeMaterial?.id,
      currentPageNum,
      currentPageText,
      pageTextIndex,
      selectedText: selectedPassage,
      userQuestion: effectiveQuestion,
      studentAnswerForGrading: studentAnswer ?? studentAnswerInput,
      croppedRegion: action === 'explain_region_figure' ? croppedRegion : null,
      sourceScopes,
      supplementaryCourseSnippets: supplementarySnippets,
      history: messages,
    });

    // Determine real backend: auto-reprobe when failed probe cache expired (10s TTL) so Windows wake-up reconnects smoothly!
    let activeProbe = ollamaProbe;
    if (!activeProbe || shouldReprobeOllama(activeProbe)) {
      activeProbe = await probeOllamaConnection(ollamaUrl, 4500);
      setOllamaProbe(activeProbe);
    }

    const canUseLocal =
      activeProbe.connected &&
      Boolean(ollamaModel || activeProbe.models[0]?.name);
    const chosenLocalModel = ollamaModel || activeProbe.models[0]?.name || '';

    const canUseCloud =
      !canUseLocal &&
      settings.cloudAiEnabled &&
      cloudProvider !== 'none' &&
      activeCloudKey.length > 0 &&
      cloudAudit.allowed;

    if (!canUseLocal && !canUseCloud) {
      // Honest degraded mode: NEVER pretend fixed text is live generative AI!
      const offlineReason = activeProbe.connected
        ? '本機 Ollama 已連線但尚未安裝模型'
        : !cloudAudit.allowed && settings.cloudAiEnabled
          ? `本機 Ollama 離線，且雲端備援已被隱私保護攔截：${cloudAudit.blockedReasons.join('；')}`
          : activeProbe.error || 'Windows 本機 Ollama 未連線（關機或未啟動），且未啟用免費雲端備援';

      const retrieval = runRealPdfLocalRetrieval({
        query: [effectiveQuestion, selectedPassage, currentPageText.slice(0, 80)].filter(Boolean).join(' '),
        materialTitle: activeMaterial?.title ?? '目前教材',
        materialId: activeMaterial?.id,
        currentPageNum,
        pageTextIndex,
        reasonOffline: offlineReason,
      });

      const assistantMsg: TutorChatMessage = {
        id: generateEventId('tmsg_a'),
        role: 'assistant',
        action,
        content: retrieval.answerMarkdown,
        createdAt: new Date().toISOString(),
        mode: 'local_retrieval_only',
        citations: retrieval.citations,
      };
      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      if (action === 'free_question') setFreeInput('');
      return;
    }

    setMessages((prev) => [...prev, userMsg]);
    if (action === 'free_question') setFreeInput('');
    setStreaming(true);
    setStreamingText('');
    setStreamingThinking('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = canUseLocal
        ? await streamOllamaChat({
            baseUrl: activeProbe.baseUrl,
            model: chosenLocalModel,
            messages: prompt.messages,
            timeoutMs: timeoutSec * 1000,
            signal: controller.signal,
            onToken: (_delta, acc) => setStreamingText(acc),
            onThinkingToken: (_delta, accThink) => setStreamingThinking(accThink),
          })
        : await streamCloudFreeTierChat({
            provider: cloudProvider as Exclude<CloudAiProviderId, 'none'>,
            apiKey: activeCloudKey,
            model:
              settings.cloudAiModel ||
              CLOUD_FREE_TIER_PROVIDERS.find((p) => p.id === cloudProvider)?.defaultModel ||
              'gemini-2.5-flash',
            messages: prompt.messages,
            egressAudit: cloudAudit,
            timeoutMs: timeoutSec * 1000,
            signal: controller.signal,
            onToken: (_delta, acc) => setStreamingText(acc),
          });

      const { verified, unverifiedPageRefs } = extractVerifiedPageCitations(
        result.text,
        prompt.allowedPageNums,
        activeMaterial?.title ?? '目前教材',
        activeMaterial?.id
      );

      let generatedCards: AnkiCardRecord[] | undefined;
      if (action === 'generate_anki_cards') {
        generatedCards = parseGeneratedAnkiCards(result.text, {
          materialId: activeMaterial?.id,
          versionId: selectedVersionId,
          defaultPageNum: currentPageNum,
          sourceModel: result.modelUsed,
        });
        if (generatedCards.length > 0) {
          await onSaveAnkiCards(generatedCards);
          setInfoBanner(`已自動解析並儲存 ${generatedCards.length} 張 Anki 知識卡至本機資料庫！`);
        }
      }

      const assistantMsg: TutorChatMessage = {
        id: generateEventId('tmsg_a'),
        role: 'assistant',
        action,
        content: result.text || '（模型未回傳文字內容，請重試）',
        createdAt: new Date().toISOString(),
        mode: result.mode,
        modelUsed: result.modelUsed,
        tokensPerSec: result.tokensPerSec,
        durationMs: result.durationMs,
        citations: verified,
        unverifiedPageRefs,
        generatedAnkiCards: generatedCards,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLastError(msg);
      if (streamingText.trim()) {
        setMessages((prev) => [
          ...prev,
          {
            id: generateEventId('tmsg_partial'),
            role: 'assistant',
            action,
            content: `${streamingText.trim()}\n\n[生成中斷：${msg}]`,
            createdAt: new Date().toISOString(),
            mode: canUseLocal ? 'local_ollama' : 'cloud_free_tier',
            modelUsed: canUseLocal ? chosenLocalModel : settings.cloudAiModel,
          },
        ]);
      }
    } finally {
      setStreaming(false);
      setStreamingText('');
      abortRef.current = null;
    }
  };

  // Trigger from ReaderWorkspace's 5 quick buttons below the PDF canvas
  React.useEffect(() => {
    if (externalActionSignal && externalActionSignal.seq !== lastSeqRef.current) {
      lastSeqRef.current = externalActionSignal.seq;
      runTutorRequest(externalActionSignal.action);
    }
  }, [externalActionSignal]);

  const handleExportAnkiTsv = () => {
    if (ankiCards.length === 0) return;
    const tsv = ankiCards
      .map((c) => {
        const front = c.front.replace(/\t|\n/g, ' ');
        const back = `${c.back.replace(/\t|\n/g, ' ')} [p.${c.pageNum ?? '-'}]`;
        const tags = c.tags.join(' ');
        return `${front}\t${back}\t${tags}`;
      })
      .join('\n');
    const blob = new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MedAtlas_Anki_Cards_${new Date().toISOString().slice(0, 10)}.tsv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const materialAnkiCount = ankiCards.filter((c) => !activeMaterial || c.materialId === activeMaterial.id).length;

  return (
    <div className="stack-sm">
      {/* 4-State Status Indicator Header */}
      <div
        className="card-subtle stack-sm"
        style={{
          borderLeft: `4px solid ${
            statusDisplay.icon === '🟢'
              ? 'var(--med-ok)'
              : statusDisplay.icon === '🟡'
                ? 'var(--med-warn)'
                : 'var(--med-danger)'
          }`,
        }}
      >
        <div className="row-between">
          <strong className="small" id="ai-tutor-status-badge">
            {statusDisplay.label}
          </strong>
          <div className="row" style={{ gap: 4 }}>
            <button
              id="btn-test-ollama"
              className="btn btn-sm"
              disabled={probing}
              onClick={handleProbeOllama}
              title="測試或重新連線 Windows 本機 Ollama"
            >
              <RefreshCw size={13} /> {probing ? '偵測中...' : '連線測試'}
            </button>
            <button
              id="btn-toggle-ai-config"
              className={`btn btn-sm ${showConfig ? 'btn-active' : ''}`}
              onClick={() => setShowConfig((v) => !v)}
              title="設定本機 Ollama 與免費雲端備援"
            >
              <Settings2 size={13} /> 設定
            </button>
          </div>
        </div>
        <div className="small muted">{statusDisplay.detail}</div>
        {/* 5-Dimension Separated Status Badges */}
        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
          <span className={`badge ${isOnline ? 'badge-ok' : 'badge-warn'}`}>
            {isOnline ? '🌐 網路在線' : '🌐 離線模式'}
          </span>
          <span className={`badge ${ollamaProbe?.connected ? 'badge-ok' : 'badge-warn'}`}>
            {ollamaProbe?.connected ? '🖥️ Ollama 在線' : '🖥️ Ollama 離線'}
          </span>
          <span className={`badge ${activeModelInfo ? 'badge-navy' : ''}`}>
            🧠 模型：{activeModelInfo
              ? `${activeModelInfo.name}${activeModelInfo.supportsThinking ? ' · 思考型' : ''}${activeModelInfo.supportsVision ? ' · 視覺' : ''}`
              : ollamaModel || '未偵測'}
          </span>
          <span className={`badge ${hasExtractedPdfText ? 'badge-ok' : 'badge-warn'}`}>
            📄 PDF 已讀：{readPageCount}/{totalPages} 頁（本頁 {currentPageEntry?.charCount ?? 0} 字）
          </span>
          <span className={`badge ${cloudAudit.allowed ? 'badge-ok' : 'badge-warn'}`}>
            {cloudAudit.allowed ? <ShieldCheck size={12} /> : <ShieldOff size={12} />}
            {getClassificationLabel(matCls)}
          </span>
        </div>

        {/* 5-Capability Explicit Separation (PDF / OCR / Vision / Source / Verified Answers) */}
        <div
          id="ai-tutor-5-capabilities"
          className="stack-xs small"
          style={{
            paddingTop: 6,
            borderTop: '1px dashed var(--border-subtle)',
          }}
        >
          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
            <span className={`badge ${hasExtractedPdfText ? 'badge-ok' : ''}`}>
              1. PDF 文字理解：{hasExtractedPdfText ? '已就緒' : '待讀取頁面'}
            </span>
            <span className="badge">2. OCR 文字辨識：本機 Tesseract 備援</span>
            <span className={`badge ${activeModelInfo?.supportsVision ? 'badge-ok' : 'badge-warn'}`}>
              3. 圖片視覺分析：
              {activeModelInfo
                ? activeModelInfo.supportsVision
                  ? `${activeModelInfo.name} 支援視覺`
                  : `${activeModelInfo.name} 僅支援純文字（不可直接看切片圖）`
                : '尚未偵測到本機視覺模型'}
            </span>
            <span className="badge badge-navy">4. 教材來源檢索：逐頁頁碼引用</span>
            <span className="badge badge-ok">5. 已驗證答案：僅以原檔核對為準</span>
          </div>
          {activeModelInfo && !activeModelInfo.supportsVision && (
            <div className="small muted">
              ⚠ 目前模型 <code>{activeModelInfo.name}</code> 不支援視覺輸入，系統不會假裝其能辨識切片圖片。若需本機免費視覺分析，請在確認硬體 VRAM 後自行執行 <code>ollama pull qwen2.5vl:7b</code> 或 <code>ollama pull llama3.2-vision</code>（系統絕不自動下載）。所有 AI 判讀一律標記為「候選解釋（非正式醫學答案）」。
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Ollama + Zero-Cost Cloud Free-Tier Settings */}
      {showConfig && (
        <div className="card-subtle stack-sm" style={{ borderColor: 'var(--brand-navy)' }}>
          <strong className="small">1. Windows 本機 AI（Ollama /api/chat，僅允許本機或私有通道）</strong>
          <input
            id="input-ollama-url"
            className="input"
            value={ollamaUrl}
            onChange={(e) => setOllamaUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434 或 https://<pc>.tailnet.ts.net"
          />
          <div className="row" style={{ gap: 6 }}>
            {ollamaProbe?.models && ollamaProbe.models.length > 0 ? (
              <select
                id="select-ollama-model"
                className="select"
                value={ollamaModel}
                onChange={(e) => {
                  setOllamaModel(e.target.value);
                  onUpdateSettings({ localAiModel: e.target.value });
                }}
              >
                {ollamaProbe.models.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} {m.supportsVision ? '(支援圖片)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                value={ollamaModel}
                onChange={(e) => {
                  setOllamaModel(e.target.value);
                  onUpdateSettings({ localAiModel: e.target.value });
                }}
                placeholder="模型名稱（例：qwen2.5:7b-instruct / qwen2.5:1.5b）"
              />
            )}
            <select
              className="select"
              style={{ width: 95 }}
              value={timeoutSec}
              onChange={(e) => {
                const sec = Number(e.target.value);
                setTimeoutSec(sec);
                onUpdateSettings({ localAiTimeoutMs: sec * 1000 });
              }}
            >
              <option value={30}>逾時 30s</option>
              <option value={60}>逾時 60s</option>
              <option value={90}>逾時 90s</option>
              <option value={180}>逾時 180s</option>
            </select>
          </div>
          <div className="small muted">
            安全規則：禁止對公網暴露 Ollama；iPad 連線 Windows 請用 Tailscale 私人通道或同 Wi-Fi 內網反向代理。Windows 關機時自動顯示不可用並降級本機檢索。
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--border-subtle)', margin: '4px 0' }} />

          <strong className="small">2. 雲端免費額度備援（NT$0 不綁卡 · 僅限本人確認之非受限教材）</strong>
          <label className="row small" style={{ gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.cloudAiEnabled}
              onChange={(e) => onUpdateSettings({ cloudAiEnabled: e.target.checked })}
            />
            啟用免費額度雲端備援（Google AI Pro / ChatGPT 訂閱皆不含 API）
          </label>
          {settings.cloudAiEnabled && (
            <div className="stack-sm">
              <select
                className="select"
                value={cloudProvider}
                onChange={(e) => {
                  const p = e.target.value as CloudAiProviderId;
                  const defModel = CLOUD_FREE_TIER_PROVIDERS.find((x) => x.id === p)?.defaultModel;
                  onUpdateSettings({ cloudAiProvider: p, cloudAiModel: defModel });
                  setCloudApiKeyInput(getLocalOnlyCloudApiKey(p));
                }}
              >
                <option value="none">尚未選擇雲端服務</option>
                {CLOUD_FREE_TIER_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {cloudProvider !== 'none' && (
                <>
                  <input
                    className="input"
                    type="password"
                    placeholder="貼上官方免費額度 API Key（僅存此瀏覽器，絕不寫入 Git）"
                    value={cloudApiKeyInput}
                    onChange={(e) => {
                      setCloudApiKeyInput(e.target.value);
                      setLocalOnlyCloudApiKey(cloudProvider, e.target.value, persistKeyLocally);
                    }}
                  />
                  <label className="row small" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={persistKeyLocally}
                      onChange={(e) => {
                        setPersistKeyLocally(e.target.checked);
                        setLocalOnlyCloudApiKey(cloudProvider, cloudApiKeyInput, e.target.checked);
                      }}
                    />
                    保存在此瀏覽器本機（不勾選則關閉分頁即清除，絕不進入 Drive 同步）
                  </label>
                  {(matCls === 'personal_authored' || matCls === 'open_licensed') && onUpdateMaterialMeta ? (
                    <label className="row small" style={{ gap: 6, color: 'var(--med-ok)' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(activeMaterial?.cloudEgressConfirmedByUser)}
                        onChange={(e) =>
                          onUpdateMaterialMeta({ cloudEgressConfirmedByUser: e.target.checked })
                        }
                      />
                      本人確認目前這份「{getClassificationLabel(matCls)}」允許送往免費雲端 AI
                    </label>
                  ) : (
                    <div className="notice-banner notice-warn small">
                      🔒 強制零雲端外送：{cloudAudit.blockedReasons.join('；')}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Source Scope Toggles (只看老師簡報 / 共筆 / 學長姊筆記 / 考古 / 國考臨床) */}
      <div className="card-subtle stack-sm">
        <strong className="small">
          <Layers size={13} style={{ verticalAlign: 'middle' }} /> AI 檢索來源範圍切換
        </strong>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <label className="small row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={sourceScopes.teacherSlidesOnly}
              onChange={(e) => setSourceScopes((s) => ({ ...s, teacherSlidesOnly: e.target.checked }))}
            />
            老師簡報(A/C)
          </label>
          <label className="small row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={sourceScopes.includeCoNotes}
              onChange={(e) => setSourceScopes((s) => ({ ...s, includeCoNotes: e.target.checked }))}
            />
            歷屆共筆(D)
          </label>
          <label className="small row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={sourceScopes.includeSeniorNotes}
              onChange={(e) => setSourceScopes((s) => ({ ...s, includeSeniorNotes: e.target.checked }))}
            />
            學長姊筆記(E)
          </label>
          <label className="small row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={sourceScopes.includePastExams}
              onChange={(e) => setSourceScopes((s) => ({ ...s, includePastExams: e.target.checked }))}
            />
            考古考點(B)
          </label>
          <label className="small row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={sourceScopes.includeMoexClinical}
              onChange={(e) => setSourceScopes((s) => ({ ...s, includeMoexClinical: e.target.checked }))}
            />
            國考臨床延伸
          </label>
        </div>
      </div>

      {/* Cropped Figure / Diagram Preview Card */}
      {croppedRegion && (
        <div className="card-subtle stack-sm" style={{ borderColor: 'var(--brand-navy)' }}>
          <div className="row-between">
            <strong className="small">
              <ImageIcon size={13} style={{ verticalAlign: 'middle' }} /> 已框選第 p.{croppedRegion.pageNum} 頁圖表區域（{croppedRegion.widthPx}×{croppedRegion.heightPx}px）
            </strong>
            <button className="btn btn-sm" onClick={onClearCrop}>
              清除
            </button>
          </div>
          <img
            src={croppedRegion.dataUrl}
            alt="框選教材區域"
            style={{ maxWidth: '100%', maxHeight: 140, objectFit: 'contain', borderRadius: 6, border: '1px solid var(--border-subtle)' }}
          />
          {croppedRegion.ocrText && (
            <div className="small muted" style={{ maxHeight: 60, overflowY: 'auto' }}>
              本機 OCR：{croppedRegion.ocrText}
            </div>
          )}
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm btn-primary"
              disabled={streaming}
              onClick={() => runTutorRequest('explain_region_figure')}
            >
              解釋選取的圖片與圖表
            </button>
            <button className="btn btn-sm" disabled={ocrBusy} onClick={onRunCropOcr}>
              {ocrBusy ? '本機 OCR 中...' : '本機 OCR 辨識框選區'}
            </button>
          </div>
        </div>
      )}

      {/* Quick Generative AI Actions (5 original + Active Recall + Grade Reasoning + Anki) */}
      <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
        <button id="btn-tutor-explain" className="btn btn-sm" disabled={streaming} onClick={() => runTutorRequest('explain_m2')}>
          大二程度講解
        </button>
        <button className="btn btn-sm" disabled={streaming} onClick={() => runTutorRequest('compare_confusable')}>
          比較易混淆點
        </button>
        <button className="btn btn-sm" disabled={streaming} onClick={() => runTutorRequest('hint')}>
          提示我
        </button>
        <button className="btn btn-sm" disabled={streaming} onClick={() => runTutorRequest('new_scenario')}>
          換個情境考我
        </button>
        <button className="btn btn-sm" disabled={streaming} onClick={() => runTutorRequest('clinical_app')}>
          臨床應用
        </button>
        <button
          id="btn-tutor-active-recall"
          className="btn btn-sm btn-primary"
          disabled={streaming}
          onClick={() => runTutorRequest('active_recall_quiz')}
        >
          <Sparkles size={13} /> Active Recall 出題
        </button>
        <button
          id="btn-tutor-grade-toggle"
          className={`btn btn-sm ${showGradeBox ? 'btn-active' : ''}`}
          onClick={() => setShowGradeBox((v) => !v)}
        >
          <CheckSquare size={13} /> 批改作答／找錯誤推理
        </button>
        <button
          id="btn-tutor-anki"
          className="btn btn-sm"
          disabled={streaming}
          onClick={() => runTutorRequest('generate_anki_cards')}
        >
          產生 Anki 知識卡
        </button>
        {ankiCards.length > 0 && (
          <button className="btn btn-sm" onClick={handleExportAnkiTsv} title="匯出 Anki TSV 檔">
            <Download size={13} /> 匯出 Anki ({materialAnkiCount}/{ankiCards.length})
          </button>
        )}
      </div>

      {/* Student Answer Misconception Grading Box */}
      {showGradeBox && (
        <div className="card-subtle stack-sm">
          <strong className="small">輸入您的作答，讓 AI 根據實際教材診斷錯誤推理：</strong>
          <textarea
            id="textarea-student-answer"
            className="textarea"
            rows={2}
            placeholder="貼上您對 Active Recall 題目或機轉的回答..."
            value={studentAnswerInput}
            onChange={(e) => setStudentAnswerInput(e.target.value)}
          />
          <button
            id="btn-submit-grade-reasoning"
            className="btn btn-sm btn-primary"
            disabled={streaming || !studentAnswerInput.trim()}
            onClick={() => runTutorRequest('grade_reasoning', undefined, studentAnswerInput)}
          >
            提交批改並診斷錯誤推理
          </button>
        </div>
      )}

      {infoBanner && <div className="notice-banner small">{infoBanner}</div>}
      {lastError && <div className="notice-banner notice-warn small">⚠ {lastError}</div>}

      {/* Multi-turn Conversation Transcript */}
      <div
        className="stack-sm"
        style={{ maxHeight: 420, overflowY: 'auto', paddingRight: 2 }}
        id="ai-tutor-transcript"
      >
        {messages.length === 0 && !streaming && (
          <div className="card-subtle small muted">
            請先確認上方連線狀態（點「連線測試」連接本機 Ollama），即可針對實際已讀取的 PDF 第 {currentPageNum} 頁即時生成講解、連續追問、框選圖表解析、出未見題批改或產生 Anki 知識卡。
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className="card-subtle stack-sm"
            style={{
              background: msg.role === 'user' ? 'var(--bg-elevated)' : undefined,
              borderLeft:
                msg.role === 'assistant'
                  ? `3px solid ${msg.mode === 'local_retrieval_only' ? 'var(--med-warn)' : 'var(--brand-navy)'}`
                  : undefined,
            }}
          >
            <div className="row-between">
              <strong className="small">
                {msg.role === 'user'
                  ? '👤 我的提問'
                  : msg.mode === 'local_ollama'
                    ? `🟢 本機 AI (${msg.modelUsed})`
                    : msg.mode === 'cloud_free_tier'
                      ? `🟢 雲端 AI (${msg.modelUsed})`
                      : '🟡 本機教材檢索（非生成式 AI）'}
              </strong>
              {msg.durationMs && (
                <span className="small muted">
                  {(msg.durationMs / 1000).toFixed(1)}s
                  {msg.tokensPerSec ? ` · ${msg.tokensPerSec} tok/s` : ''}
                </span>
              )}
            </div>

            {msg.attachedCropDataUrl && (
              <img
                src={msg.attachedCropDataUrl}
                alt="提問附圖"
                style={{ maxWidth: 160, borderRadius: 4, border: '1px solid var(--border-subtle)' }}
              />
            )}

            <pre
              style={{
                whiteSpace: 'pre-wrap',
                fontFamily: 'inherit',
                margin: 0,
                fontSize: '0.88rem',
                lineHeight: 1.55,
              }}
            >
              {msg.content}
            </pre>

            {/* Clickable Verified Page Citations */}
            {msg.citations && msg.citations.length > 0 && (
              <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                <span className="small muted">可點擊驗證頁碼：</span>
                {msg.citations.map((cit, i) => (
                  <button
                    key={i}
                    className="btn btn-sm"
                    style={{ padding: '2px 8px', fontSize: '0.78rem' }}
                    onClick={() => cit.pageNum && onJumpToPage(cit.pageNum)}
                    title={`點擊跳至 ${cit.sourceLabel} ${cit.location}`}
                  >
                    [{cit.epistemicTag}] {cit.location}
                  </button>
                ))}
              </div>
            )}

            {msg.unverifiedPageRefs && msg.unverifiedPageRefs.length > 0 && (
              <div className="small" style={{ color: 'var(--med-warn)' }}>
                ⚠ 已攔截未實際讀取之頁碼參考（p.{msg.unverifiedPageRefs.join(', p.')}），不列入驗證來源。
              </div>
            )}

            {msg.mode === 'local_retrieval_only' && (
              <div>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    await onQueueTutorQuestion({
                      id: generateEventId('ptq'),
                      materialId: activeMaterial?.id,
                      pageNum: currentPageNum,
                      selectedText: selectedPassage || msg.content.slice(0, 120),
                      action: msg.action ?? 'free_question',
                      createdAt: new Date().toISOString(),
                      status: 'pending_local_ai',
                    });
                    setInfoBanner('已加入「Windows 本機 AI 待問清單」，待開機連線後批次解答。');
                  }}
                >
                  加入 Windows 待問清單
                </button>
              </div>
            )}
          </div>
        ))}

        {/* Real-time Streaming Bubble */}
        {streaming && (
          <div className="card-subtle stack-sm" style={{ borderLeft: '3px solid var(--med-ok)' }}>
            <div className="row-between">
              <strong className="small">🟢 即時串流生成中...</strong>
              <button
                id="btn-cancel-generation"
                className="btn btn-sm"
                onClick={() => abortRef.current?.abort()}
              >
                <Square size={12} /> 取消生成
              </button>
            </div>
            <pre
              style={{
                whiteSpace: 'pre-wrap',
                fontFamily: 'inherit',
                margin: 0,
                fontSize: '0.88rem',
                lineHeight: 1.55,
              }}
            >
              {streamingText ||
                (streamingThinking
                  ? `🧠 模型正在進行推理思考（已思考 ${streamingThinking.length} 字，完成後立即輸出正文）...`
                  : '⏳ 冷啟動載入模型／依據實際 PDF 頁碼組織回答中（首次啟動 qwen3:4b 約需 10–30 秒）...')}
            </pre>
          </div>
        )}
      </div>

      {/* Pending Tutor Questions Queue (Full List with 1-Click Send & Delete) */}
      {pendingQuestions.length > 0 && (
        <div className="card-subtle stack-xs">
          <strong className="small">📋 Windows 本機 AI 待問清單（{pendingQuestions.length} 題）</strong>
          <div className="stack-xs" style={{ maxHeight: 140, overflowY: 'auto' }}>
            {pendingQuestions.map((pq) => (
              <div key={pq.id} className="row-between small" style={{ gap: 6 }}>
                <span style={{ flex: 1 }}>
                  [p.{pq.pageNum ?? '-'}] {pq.selectedText.slice(0, 50)}
                  {pq.selectedText.length > 50 ? '…' : ''}
                </span>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={streaming}
                    onClick={() => {
                      void runTutorRequest(pq.action, pq.selectedText);
                      if (onDeletePendingQuestion) void onDeletePendingQuestion(pq.id);
                    }}
                  >
                    送出
                  </button>
                  {onDeletePendingQuestion && (
                    <button
                      className="btn btn-sm"
                      onClick={() => void onDeletePendingQuestion(pq.id)}
                      title="移除待問項目"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Free-Form Question & Multi-turn Follow-up Input */}
      <div className="row" style={{ gap: 6 }}>
        <input
          id="input-tutor-free-question"
          className="input"
          placeholder="自由輸入問題或針對上方回答連續追問..."
          value={freeInput}
          onChange={(e) => setFreeInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && freeInput.trim() && !streaming) {
              e.preventDefault();
              runTutorRequest('free_question');
            }
          }}
        />
        <button
          id="btn-send-tutor-question"
          className="btn btn-sm btn-primary"
          disabled={streaming || !freeInput.trim()}
          onClick={() => runTutorRequest('free_question')}
          title="送出提問"
        >
          <Send size={14} />
        </button>
        {messages.length > 0 && (
          <button
            className="btn btn-sm"
            disabled={streaming}
            onClick={() => setMessages([])}
            title="清除本輪對話"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
};
