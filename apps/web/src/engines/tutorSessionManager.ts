/**
 * MedAtlas Background AI Tutor Session Manager (IndexedDB-Backed Singleton)
 *
 * - Runs outside React component lifecycles so collapsing the AI panel, switching materials/pages,
 *   or switching top-level tabs NEVER cancels active streams or loses answers.
 * - Classifies and persists all conversations by (materialId, versionId, pageNum) in IndexedDB.
 * - Continuously checkpoints streaming partial answers to IndexedDB so even a reload or mid-stream
 *   timeout preserves everything already generated.
 * - Supports background generation, stop (preserving partial text), continue answer, and regenerate.
 */

import { db, type MedAtlasDatabase, type TutorConversationRecord } from '../db/medatlasDb';
import {
  extractVerifiedPageCitations,
  parseGeneratedAnkiCards,
  probeOllamaHardwareState,
  splitThinkingFromContent,
  streamCloudFreeTierChat,
  streamOllamaChat,
  type CloudEgressAudit,
  type StreamInterruptReason,
  type StreamLiveMetrics,
  type ThinkingModePreference,
  type TutorAction,
  type TutorChatMessage,
} from './aiTutorEngine';
import { generateEventId } from './syncEngine';
import type { AnkiCardRecord, CloudAiProviderId } from '../types/models';

export interface TutorThreadMeta {
  threadKey: string;
  materialId: string;
  versionId: string;
  pageNum: number;
  materialTitle: string;
}

export interface ActiveTutorJob {
  threadKey: string;
  materialTitle: string;
  pageNum: number;
  assistantMessageId: string;
  model: string;
  mode: 'local_ollama' | 'cloud_free_tier';
  thinkingMode: ThinkingModePreference | 'default';
  startedAt: number;
  streamingText: string;
  streamingThinking: string;
  metrics: StreamLiveMetrics;
  controller: AbortController;
}

export interface StartTutorJobParams {
  thread: TutorThreadMeta;
  userMessage?: TutorChatMessage;
  /** When continuing an interrupted/partial assistant message, pass its ID and existing text */
  continueAssistantMessageId?: string;
  /** When regenerating, replace this assistant message ID */
  replaceAssistantMessageId?: string;
  action: TutorAction;
  providerMode: 'local_ollama' | 'cloud_free_tier';
  ollamaBaseUrl: string;
  model: string;
  think?: boolean;
  cloudProvider?: Exclude<CloudAiProviderId, 'none'>;
  cloudApiKey?: string;
  cloudAudit?: CloudEgressAudit;
  messagesForModel: Array<{ role: 'system' | 'user' | 'assistant'; content: string; images?: string[] }>;
  allowedPageNums: number[];
  firstTokenTimeoutMs?: number;
  streamIdleTimeoutMs?: number;
  totalTimeoutMs?: number;
  onAnkiCardsGenerated?: (cards: AnkiCardRecord[]) => Promise<void>;
  database?: MedAtlasDatabase;
  fetchImpl?: typeof fetch;
}

export function buildTutorThreadKey(materialId: string, versionId: string, pageNum: number): string {
  const mat = (materialId || 'unassigned').trim();
  const ver = (versionId || 'v1').trim();
  return `${mat}::${ver}::p${Math.max(1, pageNum)}`;
}

export function formatInterruptReasonZh(reason?: StreamInterruptReason): string {
  switch (reason) {
    case 'user_stopped':
      return '已由使用者手動停止（已保留生成內容）';
    case 'first_token_timeout':
      return '首字等待逾時（模型冷啟動或 CPU 推論過慢；建議改用「快速回答 think: false」）';
    case 'stream_idle_timeout':
      return '串流閒置逾時（中途無新字元輸出；已保留已生成段落，可點「繼續回答」）';
    case 'total_timeout':
      return '已達總生成時間上限（已保留已生成段落，可點「繼續回答」）';
    case 'network_error':
      return '連線中斷或服務異常（已保留已生成段落）';
    default:
      return '生成中斷（已保留部分內容）';
  }
}

type SessionListener = () => void;

class TutorSessionManager {
  private activeJobs = new Map<string, ActiveTutorJob>();
  private listeners = new Set<SessionListener>();
  private lastPersistAt = new Map<string, number>();

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // isolate subscriber errors
      }
    }
  }

  getActiveJob(threadKey: string): ActiveTutorJob | undefined {
    return this.activeJobs.get(threadKey);
  }

  getAllActiveJobs(): ActiveTutorJob[] {
    return [...this.activeJobs.values()];
  }

  async loadThread(
    threadKey: string,
    database: MedAtlasDatabase = db
  ): Promise<TutorConversationRecord | undefined> {
    const rec = await database.tutorConversations.get(threadKey);
    if (!rec) return undefined;
    // If browser reloaded mid-stream (no active in-memory job), mark any 'streaming' message as 'interrupted'
    // while strictly preserving its saved partial text!
    if (!this.activeJobs.has(threadKey)) {
      let dirty = false;
      const repaired = rec.messages.map((m) => {
        if (m.status === 'streaming') {
          dirty = true;
          return {
            ...m,
            status: 'interrupted' as const,
            interruptedReason: m.interruptedReason ?? ('network_error' as const),
          };
        }
        return m;
      });
      if (dirty) {
        const updated: TutorConversationRecord = {
          ...rec,
          messages: repaired,
          updatedAt: new Date().toISOString(),
        };
        await database.tutorConversations.put(updated);
        return updated;
      }
    }
    return rec;
  }

  async listThreads(
    materialId?: string,
    database: MedAtlasDatabase = db
  ): Promise<TutorConversationRecord[]> {
    const all = materialId
      ? await database.tutorConversations.where('materialId').equals(materialId).toArray()
      : await database.tutorConversations.toArray();
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async saveMessages(
    thread: TutorThreadMeta,
    messages: TutorChatMessage[],
    database: MedAtlasDatabase = db
  ): Promise<void> {
    const rec: TutorConversationRecord = {
      threadKey: thread.threadKey,
      materialId: thread.materialId,
      versionId: thread.versionId,
      pageNum: thread.pageNum,
      materialTitle: thread.materialTitle,
      messages,
      updatedAt: new Date().toISOString(),
    };
    await database.tutorConversations.put(rec);
    this.emit();
  }

  async appendMessage(
    thread: TutorThreadMeta,
    msg: TutorChatMessage,
    database: MedAtlasDatabase = db
  ): Promise<TutorChatMessage[]> {
    const existing = (await this.loadThread(thread.threadKey, database))?.messages ?? [];
    const next = [...existing, msg];
    await this.saveMessages(thread, next, database);
    return next;
  }

  async clearThread(threadKey: string, database: MedAtlasDatabase = db): Promise<void> {
    this.stopGeneration(threadKey);
    await database.tutorConversations.delete(threadKey);
    this.emit();
  }

  stopGeneration(threadKey: string): boolean {
    const job = this.activeJobs.get(threadKey);
    if (!job) return false;
    job.controller.abort();
    this.emit();
    return true;
  }

  /**
   * Starts a background streaming generation job that survives React unmount/collapse/tab switches,
   * checkpoints partial text to IndexedDB, and NEVER clears generated text on interruption.
   */
  async startGeneration(params: StartTutorJobParams): Promise<TutorChatMessage> {
    const database = params.database ?? db;
    const { thread } = params;

    // Prevent concurrent jobs on the same thread (stop existing gracefully first)
    if (this.activeJobs.has(thread.threadKey)) {
      this.stopGeneration(thread.threadKey);
    }

    const existingRec = await this.loadThread(thread.threadKey, database);
    let messages = existingRec?.messages ? [...existingRec.messages] : [];

    if (params.userMessage) {
      messages.push(params.userMessage);
    }

    let basePrefixContent = '';
    let basePrefixThinking = '';
    let assistantMsgId = generateEventId('tmsg_a');
    const nowIso = new Date().toISOString();
    const thinkingMode: ThinkingModePreference | 'default' =
      params.think === false ? 'fast_no_think' : params.think === true ? 'deep_think' : 'default';

    if (params.continueAssistantMessageId) {
      const idx = messages.findIndex((m) => m.id === params.continueAssistantMessageId);
      if (idx !== -1) {
        assistantMsgId = messages[idx].id;
        basePrefixContent = messages[idx].content;
        basePrefixThinking = messages[idx].thinkingContent ?? '';
        messages[idx] = {
          ...messages[idx],
          status: 'streaming',
          interruptedReason: undefined,
          thinkingMode,
          updatedAt: nowIso,
        };
      }
    } else if (params.replaceAssistantMessageId) {
      const idx = messages.findIndex((m) => m.id === params.replaceAssistantMessageId);
      const freshMsg: TutorChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        action: params.action,
        content: '',
        thinkingContent: undefined,
        thinkingMode,
        status: 'streaming',
        mode: params.providerMode,
        modelUsed: params.model,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (idx !== -1) {
        messages[idx] = freshMsg;
      } else {
        messages.push(freshMsg);
      }
    } else {
      messages.push({
        id: assistantMsgId,
        role: 'assistant',
        action: params.action,
        content: '',
        thinkingContent: undefined,
        thinkingMode,
        status: 'streaming',
        mode: params.providerMode,
        modelUsed: params.model,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    await this.saveMessages(thread, messages, database);

    const controller = new AbortController();
    const job: ActiveTutorJob = {
      threadKey: thread.threadKey,
      materialTitle: thread.materialTitle,
      pageNum: thread.pageNum,
      assistantMessageId: assistantMsgId,
      model: params.model,
      mode: params.providerMode,
      thinkingMode,
      startedAt: Date.now(),
      streamingText: basePrefixContent,
      streamingThinking: basePrefixThinking,
      metrics: { elapsedMs: 0, outputTokens: 0 },
      controller,
    };
    this.activeJobs.set(thread.threadKey, job);
    this.emit();

    const mergeVisible = (chunkClean: string): string => {
      if (!basePrefixContent) return chunkClean;
      if (!chunkClean) return basePrefixContent;
      const sep = basePrefixContent.endsWith('\n') || chunkClean.startsWith('\n') ? '' : '\n';
      return `${basePrefixContent}${sep}${chunkClean}`;
    };

    const mergeThinking = (chunkThinking: string): string => {
      if (!basePrefixThinking) return chunkThinking;
      if (!chunkThinking) return basePrefixThinking;
      return `${basePrefixThinking}\n---\n${chunkThinking}`;
    };

    const persistPartialThrottled = async (force = false) => {
      const now = Date.now();
      const last = this.lastPersistAt.get(thread.threadKey) ?? 0;
      if (!force && now - last < 450) return;
      this.lastPersistAt.set(thread.threadKey, now);

      const cur = (await database.tutorConversations.get(thread.threadKey))?.messages ?? messages;
      const next = cur.map((m) =>
        m.id === assistantMsgId
          ? {
              ...m,
              content: job.streamingText,
              thinkingContent: job.streamingThinking || undefined,
              ttftMs: job.metrics.ttftMs,
              outputTokens: job.metrics.outputTokens,
              tokensPerSec: job.metrics.tokensPerSec,
              durationMs: job.metrics.elapsedMs,
              updatedAt: new Date().toISOString(),
            }
          : m
      );
      await this.saveMessages(thread, next, database);
    };

    try {
      let result;
      if (params.providerMode === 'local_ollama') {
        result = await streamOllamaChat({
          baseUrl: params.ollamaBaseUrl,
          model: params.model,
          messages: params.messagesForModel,
          think: params.think,
          firstTokenTimeoutMs: params.firstTokenTimeoutMs,
          streamIdleTimeoutMs: params.streamIdleTimeoutMs,
          totalTimeoutMs: params.totalTimeoutMs,
          preservePartialOnInterrupt: true,
          signal: controller.signal,
          fetchImpl: params.fetchImpl,
          onToken: (_delta, cleanAcc) => {
            job.streamingText = mergeVisible(cleanAcc);
            this.emit();
            void persistPartialThrottled(false);
          },
          onThinkingToken: (_delta, accThink) => {
            job.streamingThinking = mergeThinking(accThink);
            this.emit();
            void persistPartialThrottled(false);
          },
          onMetrics: (metrics) => {
            job.metrics = metrics;
            this.emit();
          },
        });
      } else {
        if (!params.cloudProvider || !params.cloudApiKey || !params.cloudAudit) {
          throw new Error('雲端免費額度設定不完整或未通過隱私外送審查。');
        }
        result = await streamCloudFreeTierChat({
          provider: params.cloudProvider,
          apiKey: params.cloudApiKey,
          model: params.model,
          messages: params.messagesForModel,
          egressAudit: params.cloudAudit,
          timeoutMs: params.firstTokenTimeoutMs ?? 90_000,
          signal: controller.signal,
          fetchImpl: params.fetchImpl,
          onToken: (_delta, acc) => {
            const { visibleAnswer, thinkingText } = splitThinkingFromContent(acc);
            job.streamingText = mergeVisible(visibleAnswer);
            if (thinkingText) job.streamingThinking = mergeThinking(thinkingText);
            this.emit();
            void persistPartialThrottled(false);
          },
        });
      }

      // Check live VRAM ratio once after local Ollama run (non-blocking best-effort)
      let vramPercent: number | undefined;
      if (params.providerMode === 'local_ollama') {
        try {
          const hw = await probeOllamaHardwareState(params.ollamaBaseUrl, 1500, params.fetchImpl);
          if (hw.runningModels.length > 0) {
            vramPercent = hw.runningModels[0].vramPercent;
          }
        } catch {
          // ignore
        }
      }

      const finalVisible = mergeVisible(result.text);
      const finalThinking = mergeThinking(result.thinkingText ?? '');
      const { verified, unverifiedPageRefs } = extractVerifiedPageCitations(
        finalVisible,
        params.allowedPageNums,
        thread.materialTitle,
        thread.materialId
      );

      let generatedAnkiCards: AnkiCardRecord[] | undefined;
      if (params.action === 'generate_anki_cards' && !result.interrupted) {
        const parsedCards = parseGeneratedAnkiCards(finalVisible, {
          materialId: thread.materialId,
          versionId: thread.versionId,
          defaultPageNum: thread.pageNum,
          sourceModel: result.modelUsed,
        });
        if (parsedCards.length > 0) {
          generatedAnkiCards = parsedCards;
          await params.onAnkiCardsGenerated?.(parsedCards);
        }
      }

      const finalMsg: TutorChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        action: params.action,
        content: finalVisible,
        thinkingContent: finalThinking || undefined,
        thinkingMode: result.thinkingMode ?? thinkingMode,
        status: result.interrupted ? 'interrupted' : 'completed',
        interruptedReason: result.interruptedReason,
        mode: result.mode,
        modelUsed: result.modelUsed,
        ttftMs: result.ttftMs,
        outputTokens: result.evalCount,
        tokensPerSec: result.tokensPerSec,
        durationMs: result.durationMs,
        vramPercent,
        citations: verified,
        unverifiedPageRefs,
        generatedAnkiCards,
        createdAt: nowIso,
        updatedAt: new Date().toISOString(),
      };

      const cur = (await database.tutorConversations.get(thread.threadKey))?.messages ?? messages;
      const next = cur.map((m) => (m.id === assistantMsgId ? finalMsg : m));
      await this.saveMessages(thread, next, database);
      return finalMsg;
    } catch (err) {
      const errText = err instanceof Error ? err.message : String(err);
      const elapsedMs = Math.max(1, Date.now() - job.startedAt);
      const hasPartial = job.streamingText.trim().length > 0 || job.streamingThinking.trim().length > 0;

      const reason: StreamInterruptReason = errText.includes('首字等待逾時')
        ? 'first_token_timeout'
        : errText.includes('串流閒置逾時')
          ? 'stream_idle_timeout'
          : errText.includes('總生成時間')
            ? 'total_timeout'
            : errText.includes('取消')
              ? 'user_stopped'
              : 'network_error';

      const finalMsg: TutorChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        action: params.action,
        // NEVER wipe partial content if anything was streamed!
        content: hasPartial ? job.streamingText : `⚠️ ${errText}`,
        thinkingContent: job.streamingThinking || undefined,
        thinkingMode,
        status: hasPartial ? 'interrupted' : 'error',
        interruptedReason: reason,
        mode: params.providerMode,
        modelUsed: params.model,
        ttftMs: job.metrics.ttftMs,
        outputTokens: job.metrics.outputTokens,
        tokensPerSec: job.metrics.tokensPerSec,
        durationMs: elapsedMs,
        createdAt: nowIso,
        updatedAt: new Date().toISOString(),
      };

      const cur = (await database.tutorConversations.get(thread.threadKey))?.messages ?? messages;
      const next = cur.map((m) => (m.id === assistantMsgId ? finalMsg : m));
      await this.saveMessages(thread, next, database);
      return finalMsg;
    } finally {
      this.activeJobs.delete(thread.threadKey);
      this.lastPersistAt.delete(thread.threadKey);
      this.emit();
    }
  }
}

export const tutorSessionManager = new TutorSessionManager();
