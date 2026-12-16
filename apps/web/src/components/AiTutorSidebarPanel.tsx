import {allowCloudInference} from '../engines/aiPolicy'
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
  getClassificationLabel,
  getLocalOnlyCloudApiKey,
  probeOllamaConnection,
  probeOllamaHardwareState,
  resolveAiStatusDisplay,
  resolveMaterialClassification,
  runRealPdfLocalRetrieval,
  setLocalOnlyCloudApiKey,
  shouldReprobeOllama,
  type OllamaHardwareDiagnostics,
  type OllamaProbeResult,
  type ThinkingModePreference,
  type TutorAction,
  type TutorChatMessage,
  type TutorSourceScopes,
} from '../engines/aiTutorEngine';
import {
  buildTutorThreadKey,
  formatInterruptReasonZh,
  tutorSessionManager,
  type ActiveTutorJob,
} from '../engines/tutorSessionManager';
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
  // 3-Tier Distinct Timeouts (First-Token / Stream-Idle / Total Wall-Clock)
  const [firstTokenTimeoutSec, setFirstTokenTimeoutSec] = useState(
    Math.min(180, Math.max(30, Math.round((settings.localAiTimeoutMs ?? 90_000) / 1000)))
  );
  const [streamIdleTimeoutSec, setStreamIdleTimeoutSec] = useState(45);
  const [totalTimeoutSec, setTotalTimeoutSec] = useState(300);
  // Default to fast_no_think (think: false) for thinking-capable models like qwen3:4b on CPU!
  const [thinkMode, setThinkMode] = useState<ThinkingModePreference>('fast_no_think');
  const [ollamaProbe, setOllamaProbe] = useState<OllamaProbeResult | null>(null);
  const [hardwareDiag, setHardwareDiag] = useState<OllamaHardwareDiagnostics | null>(null);
  const [probing, setProbing] = useState(false);

  // Cloud free-tier config (API key strictly browser-only, NEVER persisted in settings/Git/Drive)
  const cloudProvider: CloudAiProviderId = settings.cloudAiProvider ?? 'none';
  const [cloudApiKeyInput, setCloudApiKeyInput] = useState(() => getLocalOnlyCloudApiKey(cloudProvider));
  const [persistKeyLocally, setPersistKeyLocally] = useState(false);

  // AI Tutor source scope toggles
  const [sourceScopes, setSourceScopes] = useState<TutorSourceScopes>(DEFAULT_TUTOR_SOURCE_SCOPES);

  // Per-Material / Version / Page IndexedDB Persistent Thread
  const materialIdKey = activeMaterial?.id ?? 'unassigned_material';
  const versionIdKey = selectedVersionId || 'v1';
  const threadKey = useMemo(
    () => buildTutorThreadKey(materialIdKey, versionIdKey, currentPageNum),
    [materialIdKey, versionIdKey, currentPageNum]
  );

  const [messages, setMessages] = useState<TutorChatMessage[]>([]);
  const [activeJob, setActiveJob] = useState<ActiveTutorJob | undefined>(() =>
    tutorSessionManager.getActiveJob(threadKey)
  );
  const [allActiveJobs, setAllActiveJobs] = useState<ActiveTutorJob[]>(() =>
    tutorSessionManager.getAllActiveJobs()
  );
  const [freeInput, setFreeInput] = useState('');
  const [studentAnswerInput, setStudentAnswerInput] = useState('');
  const [showGradeBox, setShowGradeBox] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);
  const lastSeqRef = useRef<number>(0);

  const streaming = Boolean(activeJob);
  const streamingText = activeJob?.streamingText ?? '';
  const streamingThinking = activeJob?.streamingThinking ?? '';

  // Load persisted IndexedDB conversation whenever (materialId, versionId, pageNum) changes,
  // and subscribe to background tutorSessionManager updates (survives collapse/tab switch!)
  useEffect(() => {
    let alive = true;
    const syncFromManager = async () => {
      const rec = await tutorSessionManager.loadThread(threadKey);
      if (!alive) return;
      setMessages(rec?.messages ?? []);
      setActiveJob(tutorSessionManager.getActiveJob(threadKey));
      setAllActiveJobs(tutorSessionManager.getAllActiveJobs());
    };
    void syncFromManager();
    const unsub = tutorSessionManager.subscribe(() => {
      void syncFromManager();
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [threadKey]);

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
        cloudAiEnabled: allowCloudInference&&settings.cloudAiEnabled,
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
        cloudAiEnabled: allowCloudInference&&settings.cloudAiEnabled,
        cloudProvider,
        cloudApiKeyPresent: activeCloudKey.length > 0,
        cloudAuditAllowed: cloudAudit.allowed,
        hasExtractedPdfText,
      }),
    [ollamaProbe, ollamaModel, settings.cloudAiEnabled, cloudProvider, activeCloudKey, cloudAudit.allowed, hasExtractedPdfText]
  );

  // Auto-probe Ollama (including /api/ps hardware VRAM check) on mount or when network comes back online
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!shouldReprobeOllama(ollamaProbe)) return;
      const res = await probeOllamaConnection(ollamaUrl, 4500);
      if (cancelled) return;
      setOllamaProbe(res);
      if (res.hardware) setHardwareDiag(res.hardware);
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
    if (res.hardware) {
      setHardwareDiag(res.hardware);
    } else if (res.connected) {
      const hw = await probeOllamaHardwareState(res.baseUrl, 3000);
      setHardwareDiag(hw);
    }
    onUpdateSettings({
      localAiBaseUrl: res.baseUrl || ollamaUrl,
      localAiTimeoutMs: firstTokenTimeoutSec * 1000,
    });
    if (res.connected && res.models.length > 0) {
      const picked =
        ollamaModel && res.models.some((m) => m.name === ollamaModel)
          ? ollamaModel
          : res.models[0].name;
      setOllamaModel(picked);
      onUpdateSettings({ localAiModel: picked, localAiBaseUrl: res.baseUrl });
      setInfoBanner(
        `已連線本機 Ollama（${res.models.length} 個可用模型，目前選用 ${picked}）${res.hardware ? ` · ${res.hardware.summaryLabel}` : ''}`
      );
    } else if (res.connected && res.models.length === 0) {
      setLastError('已連上 Ollama 服務，但尚未下載任何模型。請在 Windows 執行：ollama pull qwen2.5:7b-instruct（或 qwen2.5:3b）');
    } else {
      setLastError(res.error ?? '本機 Ollama 無法連線');
    }
    setProbing(false);
  };

  const resolveActiveBackend = async () => {
    let activeProbe = ollamaProbe;
    if (!activeProbe || shouldReprobeOllama(activeProbe)) {
      activeProbe = await probeOllamaConnection(ollamaUrl, 4500);
      setOllamaProbe(activeProbe);
      if (activeProbe.hardware) setHardwareDiag(activeProbe.hardware);
    }
    const chosenLocalModel = ollamaModel || activeProbe.models[0]?.name || '';
    const canUseLocal = activeProbe.connected && Boolean(chosenLocalModel);
    const modelObj = activeProbe.models.find((m) => m.name === chosenLocalModel);
    const canUseCloud =
      !canUseLocal &&
      allowCloudInference && settings.cloudAiEnabled &&
      cloudProvider !== 'none' &&
      activeCloudKey.length > 0 &&
      cloudAudit.allowed;
    return { activeProbe, chosenLocalModel, modelObj, canUseLocal, canUseCloud };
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

    const { activeProbe, chosenLocalModel, modelObj, canUseLocal, canUseCloud } =
      await resolveActiveBackend();

    const threadMeta = {
      threadKey,
      materialId: materialIdKey,
      versionId: versionIdKey,
      pageNum: currentPageNum,
      materialTitle: activeMaterial?.title ?? '目前教材',
    };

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
        status: 'completed',
        mode: 'local_retrieval_only',
        citations: retrieval.citations,
      };
      await tutorSessionManager.saveMessages(threadMeta, [...messages, userMsg, assistantMsg]);
      if (action === 'free_question') setFreeInput('');
      return;
    }

    if (action === 'free_question') setFreeInput('');

    const passThinkParam =
      canUseLocal && modelObj?.supportsThinking
        ? thinkMode === 'deep_think'
        : undefined;

    const finalMsg = await tutorSessionManager.startGeneration({
      thread: threadMeta,
      userMessage: userMsg,
      action,
      providerMode: canUseLocal ? 'local_ollama' : 'cloud_free_tier',
      ollamaBaseUrl: activeProbe.baseUrl,
      model: canUseLocal
        ? chosenLocalModel
        : settings.cloudAiModel ||
          CLOUD_FREE_TIER_PROVIDERS.find((p) => p.id === cloudProvider)?.defaultModel ||
          'gemini-2.5-flash',
      think: passThinkParam,
      cloudProvider: !canUseLocal ? (cloudProvider as Exclude<CloudAiProviderId, 'none'>) : undefined,
      cloudApiKey: !canUseLocal ? activeCloudKey : undefined,
      cloudAudit: !canUseLocal ? cloudAudit : undefined,
      messagesForModel: prompt.messages,
      allowedPageNums: prompt.allowedPageNums,
      firstTokenTimeoutMs: firstTokenTimeoutSec * 1000,
      streamIdleTimeoutMs: streamIdleTimeoutSec * 1000,
      totalTimeoutMs: totalTimeoutSec * 1000,
      onAnkiCardsGenerated: async (cards) => {
        await onSaveAnkiCards(cards);
        setInfoBanner(`已自動解析並儲存 ${cards.length} 張 Anki 知識卡至本機資料庫！`);
      },
    });

    if (finalMsg.status === 'interrupted') {
      setInfoBanner(`⚠ ${formatInterruptReasonZh(finalMsg.interruptedReason)} — 可直接點「繼續回答」接續生成。`);
    } else if (finalMsg.status === 'error') {
      setLastError(finalMsg.content);
    }
    if (canUseLocal) {
      probeOllamaHardwareState(activeProbe.baseUrl, 2000).then(setHardwareDiag).catch(() => {});
    }
  };

  const handleContinueMessage = async (msg: TutorChatMessage) => {
    if (streaming) return;
    setLastError(null);
    setInfoBanner(null);
    const { activeProbe, chosenLocalModel, modelObj, canUseLocal, canUseCloud } =
      await resolveActiveBackend();
    if (!canUseLocal && !canUseCloud) {
      setLastError('目前無法連線至本機 Ollama 或可用雲端備援，無法繼續回答。');
      return;
    }

    const prompt = buildGroundedTutorPrompt({
      action: msg.action ?? 'free_question',
      materialTitle: activeMaterial?.title ?? '目前教材',
      materialId: activeMaterial?.id,
      currentPageNum,
      currentPageText,
      pageTextIndex,
      selectedText: selectedPassage,
      userQuestion:
        '請直接從上方尚未寫完的回答最後一句無縫「繼續回答」剩餘內容，不要重複前面已經講過的段落，並持續標註 [p.頁碼]。',
      sourceScopes,
      supplementaryCourseSnippets: supplementarySnippets,
      history: messages,
    });

    const threadMeta = {
      threadKey,
      materialId: materialIdKey,
      versionId: versionIdKey,
      pageNum: currentPageNum,
      materialTitle: activeMaterial?.title ?? '目前教材',
    };

    const passThinkParam =
      canUseLocal && modelObj?.supportsThinking
        ? thinkMode === 'deep_think'
        : undefined;

    await tutorSessionManager.startGeneration({
      thread: threadMeta,
      continueAssistantMessageId: msg.id,
      action: msg.action ?? 'free_question',
      providerMode: canUseLocal ? 'local_ollama' : 'cloud_free_tier',
      ollamaBaseUrl: activeProbe.baseUrl,
      model: canUseLocal
        ? chosenLocalModel
        : settings.cloudAiModel ||
          CLOUD_FREE_TIER_PROVIDERS.find((p) => p.id === cloudProvider)?.defaultModel ||
          'gemini-2.5-flash',
      think: passThinkParam,
      cloudProvider: !canUseLocal ? (cloudProvider as Exclude<CloudAiProviderId, 'none'>) : undefined,
      cloudApiKey: !canUseLocal ? activeCloudKey : undefined,
      cloudAudit: !canUseLocal ? cloudAudit : undefined,
      messagesForModel: prompt.messages,
      allowedPageNums: prompt.allowedPageNums,
      firstTokenTimeoutMs: firstTokenTimeoutSec * 1000,
      streamIdleTimeoutMs: streamIdleTimeoutSec * 1000,
      totalTimeoutMs: totalTimeoutSec * 1000,
    });
  };

  const handleRegenerateMessage = async (msg: TutorChatMessage) => {
    if (streaming) return;
    setLastError(null);
    setInfoBanner(null);
    const { activeProbe, chosenLocalModel, modelObj, canUseLocal, canUseCloud } =
      await resolveActiveBackend();
    if (!canUseLocal && !canUseCloud) {
      setLastError('目前無法連線至本機 Ollama 或可用雲端備援，無法重新生成。');
      return;
    }

    const idx = messages.findIndex((m) => m.id === msg.id);
    const priorHistory = idx > 0 ? messages.slice(0, idx) : [];
    const lastUser = [...priorHistory].reverse().find((m) => m.role === 'user');

    const prompt = buildGroundedTutorPrompt({
      action: msg.action ?? lastUser?.action ?? 'free_question',
      materialTitle: activeMaterial?.title ?? '目前教材',
      materialId: activeMaterial?.id,
      currentPageNum,
      currentPageText,
      pageTextIndex,
      selectedText: selectedPassage,
      userQuestion: lastUser?.content,
      sourceScopes,
      supplementaryCourseSnippets: supplementarySnippets,
      history: priorHistory.slice(0, -1),
    });

    const threadMeta = {
      threadKey,
      materialId: materialIdKey,
      versionId: versionIdKey,
      pageNum: currentPageNum,
      materialTitle: activeMaterial?.title ?? '目前教材',
    };

    const passThinkParam =
      canUseLocal && modelObj?.supportsThinking
        ? thinkMode === 'deep_think'
        : undefined;

    await tutorSessionManager.startGeneration({
      thread: threadMeta,
      replaceAssistantMessageId: msg.id,
      action: msg.action ?? 'free_question',
      providerMode: canUseLocal ? 'local_ollama' : 'cloud_free_tier',
      ollamaBaseUrl: activeProbe.baseUrl,
      model: canUseLocal
        ? chosenLocalModel
        : settings.cloudAiModel ||
          CLOUD_FREE_TIER_PROVIDERS.find((p) => p.id === cloudProvider)?.defaultModel ||
          'gemini-2.5-flash',
      think: passThinkParam,
      cloudProvider: !canUseLocal ? (cloudProvider as Exclude<CloudAiProviderId, 'none'>) : undefined,
      cloudApiKey: !canUseLocal ? activeCloudKey : undefined,
      cloudAudit: !canUseLocal ? cloudAudit : undefined,
      messagesForModel: prompt.messages,
      allowedPageNums: prompt.allowedPageNums,
      firstTokenTimeoutMs: firstTokenTimeoutSec * 1000,
      streamIdleTimeoutMs: streamIdleTimeoutSec * 1000,
      totalTimeoutMs: totalTimeoutSec * 1000,
    });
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

        {/* Stage 11: Separated Offline / Text Tutor / Vision Model Status Pills + Windows vs iPad Clarity */}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} aria-label="AI 通道分離狀態">
          <span className={`badge ${isOnline ? 'badge-ok' : 'badge-warn'}`}>
            {isOnline ? '網路：已連線' : '離線模式（本機教材／筆記可用）'}
          </span>
          <span className={`badge ${ollamaProbe?.connected ? 'badge-ok' : 'badge-warn'}`}>
            文字家教（11434）：{ollamaProbe?.connected ? (ollamaModel || ollamaProbe.models[0]?.name || '已連線') : '未連線'}
          </span>
          <span className="badge">
            視覺模型（11435）：獨立於切片核對頁啟用
          </span>
          {!cloudAudit.allowed && (
            <span className="badge badge-danger">
              受限教材：禁止轉送外部雲端
            </span>
          )}
        </div>
        <div className="small muted" style={{ fontSize: '0.74rem', lineHeight: 1.4 }}>
          裝置提醒：Windows 與 iPad 各自的 <code>127.0.0.1</code> 屬於不同裝置；於 iPad 使用本機 AI 時請透過私人區網／Tailscale 連至 Windows，受限教材絕不外送雲端。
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

        {/* Live Hardware & Ollama GPU VRAM Acceleration Diagnostics (/api/ps) */}
        {hardwareDiag && (
          <div
            id="ai-tutor-hardware-diag"
            className="stack-xs small"
            style={{
              padding: '6px 8px',
              borderRadius: 6,
              background:
                hardwareDiag.accelerationStatus === 'cpu_only'
                  ? 'rgba(217, 119, 6, 0.12)'
                  : 'var(--bg-elevated)',
              border: `1px solid ${
                hardwareDiag.accelerationStatus === 'cpu_only'
                  ? 'var(--med-warn)'
                  : 'var(--border-subtle)'
              }`,
            }}
          >
            <div className="row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
              <strong>{hardwareDiag.summaryLabel}</strong>
              {hardwareDiag.ollamaVersion && (
                <span className="muted">Ollama v{hardwareDiag.ollamaVersion}</span>
              )}
            </div>
            <div className="muted">{hardwareDiag.diagnosticNote}</div>
            {hardwareDiag.clientHints.cpuLogicalCores && (
              <div className="muted">
                瀏覽器端硬體資訊：CPU {hardwareDiag.clientHints.cpuLogicalCores} 執行緒
                {hardwareDiag.clientHints.deviceMemoryGb
                  ? ` · 裝置記憶體約 ${hardwareDiag.clientHints.deviceMemoryGb} GB`
                  : ''}
                {hardwareDiag.clientHints.webglRenderer
                  ? ` · 顯示介面：${hardwareDiag.clientHints.webglRenderer}`
                  : ''}
              </div>
            )}
            {hardwareDiag.accelerationStatus === 'cpu_only' && (
              <details>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                  為什麼 GPU VRAM = 0？（點此檢視診斷原因與 Windows 唯讀檢測腳本）
                </summary>
                <ul style={{ margin: '4px 0 4px 18px', padding: 0 }}>
                  {hardwareDiag.possibleVramZeroReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                <div className="muted">
                  於 Windows PowerShell 執行唯讀檢測：
                  <code>.\scripts\windows-ollama-diagnostics.ps1</code>
                </div>
              </details>
            )}
          </div>
        )}

        {/* Thinking Mode Toggle (Fast think:false vs Deep think:true) */}
        <div
          id="ai-tutor-think-mode-bar"
          className="row-between small"
          style={{ gap: 6, flexWrap: 'wrap', paddingTop: 4 }}
        >
          <span className="muted">
            推理模式{activeModelInfo?.supportsThinking ? `（${activeModelInfo.name} 支援切換）` : '（支援思考模型自動套用）'}：
          </span>
          <div className="row" style={{ gap: 4 }}>
            <button
              id="btn-think-fast"
              className={`btn btn-sm ${thinkMode === 'fast_no_think' ? 'btn-primary' : ''}`}
              disabled={streaming}
              onClick={() => setThinkMode('fast_no_think')}
              title="傳送 think: false，跳過冗長內部思考直接輸出繁中教學答案（CPU 推論強烈建議）"
            >
              ⚡ 快速回答 (think: false)
            </button>
            <button
              id="btn-think-deep"
              className={`btn btn-sm ${thinkMode === 'deep_think' ? 'btn-primary' : ''}`}
              disabled={streaming}
              onClick={() => setThinkMode('deep_think')}
              title="傳送 think: true，保留深度思考並獨立折疊顯示（絕不混入正式答案）"
            >
              🧠 深度思考 (think: true)
            </button>
          </div>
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
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {ollamaProbe?.models && ollamaProbe.models.length > 0 ? (
              <select
                id="select-ollama-model"
                className="select"
                style={{ flex: 1, minWidth: 150 }}
                value={ollamaModel}
                onChange={(e) => {
                  setOllamaModel(e.target.value);
                  onUpdateSettings({ localAiModel: e.target.value });
                }}
              >
                {ollamaProbe.models.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} {m.supportsVision ? '(支援圖片)' : ''}{m.supportsThinking ? ' (可切換 think)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                style={{ flex: 1, minWidth: 150 }}
                value={ollamaModel}
                onChange={(e) => {
                  setOllamaModel(e.target.value);
                  onUpdateSettings({ localAiModel: e.target.value });
                }}
                placeholder="模型名稱（例：qwen3:4b / qwen2.5:1.5b）"
              />
            )}
          </div>

          {/* 3-Tier Separate Timeouts: First-Token / Stream-Idle / Total Wall-Clock */}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <label className="small row" style={{ gap: 4 }}>
              首字逾時：
              <select
                id="select-first-token-timeout"
                className="select"
                style={{ width: 82 }}
                value={firstTokenTimeoutSec}
                onChange={(e) => {
                  const sec = Number(e.target.value);
                  setFirstTokenTimeoutSec(sec);
                  onUpdateSettings({ localAiTimeoutMs: sec * 1000 });
                }}
              >
                <option value={45}>45s</option>
                <option value={90}>90s</option>
                <option value={120}>120s</option>
                <option value={180}>180s</option>
              </select>
            </label>
            <label className="small row" style={{ gap: 4 }}>
              串流閒置：
              <select
                id="select-stream-idle-timeout"
                className="select"
                style={{ width: 82 }}
                value={streamIdleTimeoutSec}
                onChange={(e) => setStreamIdleTimeoutSec(Number(e.target.value))}
              >
                <option value={20}>20s</option>
                <option value={45}>45s</option>
                <option value={90}>90s</option>
              </select>
            </label>
            <label className="small row" style={{ gap: 4 }}>
              總生成上限：
              <select
                id="select-total-timeout"
                className="select"
                style={{ width: 88 }}
                value={totalTimeoutSec}
                onChange={(e) => setTotalTimeoutSec(Number(e.target.value))}
              >
                <option value={180}>180s</option>
                <option value={300}>300s</option>
                <option value={600}>600s</option>
              </select>
            </label>
          </div>

          <div className="small muted">
            安全自動啟動（免系統管理員、僅限 <code>127.0.0.1:11434</code>、不開防火牆）：
            於專案根目錄執行 <code>powershell -ExecutionPolicy Bypass -File .\scripts\windows-ollama-autostart.ps1</code>。
            重啟 Windows 後即可自動以本機安全 CORS 啟動。
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--border-subtle)', margin: '4px 0' }} />

          <strong className="small">2. 雲端免費額度備援（NT$0 不綁卡 · 僅限本人確認之非受限教材）</strong>
          <label className="row small" style={{ gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              disabled={!allowCloudInference} checked={allowCloudInference&&settings.cloudAiEnabled}
              onChange={(e) => onUpdateSettings({ cloudAiEnabled: e.target.checked })}
            />
            零額外費用模式 · 雲端 AI 已停用，保留原設定
          </label>
          {allowCloudInference&&settings.cloudAiEnabled && (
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

      {/* Thread Persistence & Background Generation Status Bar */}
      <div
        id="ai-tutor-thread-bar"
        className="row-between small muted"
        style={{ gap: 6, flexWrap: 'wrap', padding: '2px 4px' }}
      >
        <span>
          💾 對話自動保存於 IndexedDB：{activeMaterial?.title?.slice(0, 18) ?? '未命名教材'} · {versionIdKey} · 第 {currentPageNum} 頁（{messages.length} 則）
        </span>
        <div className="row" style={{ gap: 6 }}>
          {allActiveJobs.filter((j) => j.threadKey !== threadKey).length > 0 && (
            <span className="badge badge-ok">
              ⏳ 背景生成中（其他頁面 {allActiveJobs.filter((j) => j.threadKey !== threadKey).length} 筆）
            </span>
          )}
          {messages.length > 0 && !streaming && (
            <button
              className="btn btn-sm"
              style={{ padding: '2px 6px', fontSize: '0.75rem' }}
              onClick={() => void tutorSessionManager.clearThread(threadKey)}
              title="清除本頁對話紀錄"
            >
              <Trash2 size={11} /> 清空本頁對話
            </button>
          )}
        </div>
      </div>

      {/* Multi-turn Conversation Transcript */}
      <div
        className="stack-sm"
        style={{ maxHeight: 440, overflowY: 'auto', paddingRight: 2 }}
        id="ai-tutor-transcript"
      >
        {messages.length === 0 && !streaming && (
          <div className="card-subtle small muted">
            請先確認上方連線狀態（點「連線測試」連接本機 Ollama），即可針對實際已讀取的 PDF 第 {currentPageNum} 頁即時生成講解、連續追問、框選圖表解析、出未見題批改或產生 Anki 知識卡。切換教材、分頁或收合面板皆會於背景繼續生成並持久保存。
          </div>
        )}

        {messages.map((msg) => {
          const isStreamingThis = streaming && activeJob?.assistantMessageId === msg.id;
          const displayContent = isStreamingThis ? streamingText : msg.content;
          const displayThinking = isStreamingThis ? streamingThinking : msg.thinkingContent;

          return (
            <div
              key={msg.id}
              className="card-subtle stack-sm"
              style={{
                background: msg.role === 'user' ? 'var(--bg-elevated)' : undefined,
                borderLeft:
                  msg.role === 'assistant'
                    ? `3px solid ${
                        isStreamingThis
                          ? 'var(--med-ok)'
                          : msg.status === 'interrupted'
                            ? 'var(--med-warn)'
                            : msg.mode === 'local_retrieval_only'
                              ? 'var(--med-warn)'
                              : 'var(--brand-navy)'
                      }`
                    : undefined,
              }}
            >
              <div className="row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
                <strong className="small">
                  {msg.role === 'user'
                    ? '👤 我的提問'
                    : isStreamingThis
                      ? `🟢 背景串流生成中 (${msg.modelUsed})`
                      : msg.mode === 'local_ollama'
                        ? `🟢 本機 AI (${msg.modelUsed})`
                        : msg.mode === 'cloud_free_tier'
                          ? `🟢 雲端 AI (${msg.modelUsed})`
                          : '🟡 本機教材檢索（非生成式 AI）'}
                  {msg.role === 'assistant' && msg.thinkingMode === 'fast_no_think' && ' · ⚡快速'}
                  {msg.role === 'assistant' && msg.thinkingMode === 'deep_think' && ' · 🧠深度'}
                </strong>

                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {isStreamingThis && activeJob ? (
                    <>
                      <span className="small muted">
                        {(activeJob.metrics.elapsedMs / 1000).toFixed(1)}s
                        {activeJob.metrics.ttftMs ? ` · 首字 ${(activeJob.metrics.ttftMs / 1000).toFixed(1)}s` : ''}
                        {activeJob.metrics.tokensPerSec ? ` · ${activeJob.metrics.tokensPerSec} tok/s` : ''}
                      </span>
                      <button
                        id="btn-cancel-generation"
                        className="btn btn-sm"
                        onClick={() => tutorSessionManager.stopGeneration(threadKey)}
                      >
                        <Square size={12} /> 停止生成（保留已生成）
                      </button>
                    </>
                  ) : (
                    msg.role === 'assistant' &&
                    msg.durationMs && (
                      <span className="small muted" data-testid="tutor-msg-metrics">
                        耗時 {(msg.durationMs / 1000).toFixed(1)}s
                        {msg.ttftMs ? ` · 首字 ${(msg.ttftMs / 1000).toFixed(1)}s` : ''}
                        {msg.tokensPerSec ? ` · ${msg.tokensPerSec} tok/s` : ''}
                        {typeof msg.vramPercent === 'number' ? ` · VRAM ${msg.vramPercent}%` : ''}
                      </span>
                    )
                  )}
                </div>
              </div>

              {msg.attachedCropDataUrl && (
                <img
                  src={msg.attachedCropDataUrl}
                  alt="提問附圖"
                  style={{ maxWidth: 160, borderRadius: 4, border: '1px solid var(--border-subtle)' }}
                />
              )}

              {/* Strictly Separated Collapsible Internal Thinking (NEVER mixed into formal answer!) */}
              {displayThinking && (
                <details
                  className="small muted"
                  style={{
                    padding: '4px 8px',
                    borderRadius: 4,
                    background: 'var(--bg-elevated)',
                    border: '1px dashed var(--border-subtle)',
                  }}
                >
                  <summary style={{ cursor: 'pointer' }}>
                    🧠 模型內部思考過程（已隔離，不混入正式教學答案 · {displayThinking.length} 字）
                  </summary>
                  <pre
                    style={{
                      whiteSpace: 'pre-wrap',
                      fontFamily: 'inherit',
                      margin: '6px 0 0 0',
                      fontSize: '0.8rem',
                      lineHeight: 1.45,
                    }}
                  >
                    {displayThinking}
                  </pre>
                </details>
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
                {displayContent ||
                  (isStreamingThis
                    ? displayThinking
                      ? `🧠 模型正在進行深度思考（已思考 ${displayThinking.length} 字，完成後立即輸出正式答案）...`
                      : '⏳ 載入模型／依據實際 PDF 頁碼組織回答中（切換頁籤或收合面板皆會在背景繼續生成）...'
                    : '（尚未輸出正文）')}
              </pre>

              {/* Interruption notice (preserving partial content) */}
              {!isStreamingThis && msg.status === 'interrupted' && (
                <div className="small" style={{ color: 'var(--med-warn)' }}>
                  ⚠ {formatInterruptReasonZh(msg.interruptedReason)}
                </div>
              )}

              {/* Continue & Regenerate Controls */}
              {!isStreamingThis && msg.role === 'assistant' && msg.mode !== 'local_retrieval_only' && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <button
                    className={`btn btn-sm ${msg.status === 'interrupted' ? 'btn-primary' : ''}`}
                    disabled={streaming}
                    onClick={() => void handleContinueMessage(msg)}
                  >
                    ▶ 繼續回答
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={streaming}
                    onClick={() => void handleRegenerateMessage(msg)}
                  >
                    <RefreshCw size={12} /> 重新生成
                  </button>
                </div>
              )}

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
          );
        })}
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

      {/* Free-Form Question & Multi-turn Follow-up Input (Sticky for iPad / narrow virtual keyboard) */}
      <div
        className="row"
        style={{
          gap: 6,
          position: 'sticky',
          bottom: 0,
          zIndex: 6,
          background: 'var(--bg-card, #fff)',
          padding: '8px 0 4px',
          borderTop: '1px solid var(--border)',
        }}
      >
        <input
          id="input-tutor-free-question"
          className="input"
          style={{ minHeight: 44, flex: 1, minWidth: 0 }}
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
          style={{ minHeight: 44, minWidth: 44, flexShrink: 0 }}
          disabled={streaming || !freeInput.trim()}
          onClick={() => runTutorRequest('free_question')}
          title="送出提問"
          aria-label="送出提問"
        >
          <Send size={15} />
        </button>
        {messages.length > 0 && (
          <button
            className="btn btn-sm"
            style={{ minHeight: 44, minWidth: 44, flexShrink: 0 }}
            disabled={streaming}
            onClick={() => setMessages([])}
            title="清除本輪對話"
            aria-label="清除本輪對話"
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
    </div>
  );
};
