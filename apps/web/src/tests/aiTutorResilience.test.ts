import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { MedAtlasDatabase } from '../db/medatlasDb';
import {
  auditCloudAiEgress,
  probeOllamaHardwareState,
  splitThinkingFromContent,
  streamOllamaChat,
} from '../engines/aiTutorEngine';
import {
  buildTutorThreadKey,
  tutorSessionManager,
} from '../engines/tutorSessionManager';

function makeNdjsonStream(chunks: Array<{ delayMs: number; line: string }>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      for (const c of chunks) {
        if (c.delayMs > 0) {
          await new Promise((r) => setTimeout(r, c.delayMs));
        }
        controller.enqueue(encoder.encode(c.line + '\n'));
      }
      controller.close();
    },
  });
}

describe('P0 AI Tutor Resilience: Hardware VRAM, think:false/true, 3-Tier Timeouts, Persistence & Isolation', () => {
  let testDb: MedAtlasDatabase;

  beforeEach(async () => {
    testDb = new MedAtlasDatabase();
    await testDb.delete();
    await testDb.open();
  });

  it('detects Ollama /api/ps VRAM=0 (CPU-only) honestly without assuming GPU support', async () => {
    const fetchMock = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/ps')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'qwen3:4b', size: 2_600_000_000, size_vram: 0, context_length: 4096 }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/version')) {
        return new Response(JSON.stringify({ version: '0.9.3' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const diag = await probeOllamaHardwareState('http://127.0.0.1:11434', 2000, fetchMock as typeof fetch);
    expect(diag.accelerationStatus).toBe('cpu_only');
    expect(diag.ollamaVersion).toBe('0.9.3');
    expect(diag.runningModels[0].vramPercent).toBe(0);
    expect(diag.summaryLabel).toContain('VRAM 使用量為 0');
    expect(diag.possibleVramZeroReasons.length).toBeGreaterThanOrEqual(3);
  });

  it('strictly isolates <think>...</think> and unclosed <think> tags from formal teaching answer', () => {
    const completed = splitThinkingFromContent(
      '<think>Let me verify MHC Class I steps first...</think>\nMHC Class I 透過 TAP1/2 進入內質網 [p.28]。',
      'Extra native thinking trace'
    );
    expect(completed.visibleAnswer).toBe('MHC Class I 透過 TAP1/2 進入內質網 [p.28]。');
    expect(completed.visibleAnswer).not.toContain('<think>');
    expect(completed.visibleAnswer).not.toContain('Let me verify');
    expect(completed.thinkingText).toContain('Let me verify MHC Class I');
    expect(completed.thinkingText).toContain('Extra native thinking trace');

    // Unclosed <think> interrupted mid-stream must STILL never leak into visibleAnswer
    const unclosed = splitThinkingFromContent('前半段正式答案。\n<think>正在思考下一段但被中斷...');
    expect(unclosed.visibleAnswer).toBe('前半段正式答案。');
    expect(unclosed.thinkingText).toContain('正在思考下一段但被中斷');
  });

  it('passes think:false for fast mode and think:true for deep mode to Ollama /api/chat and records TTFT & tokens/sec', async () => {
    const capturedPayloads: Array<Record<string, unknown>> = [];
    const fetchMock = async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedPayloads.push(JSON.parse(String(init?.body ?? '{}')));
      const body = makeNdjsonStream([
        { delayMs: 15, line: JSON.stringify({ message: { content: 'MHC Class I ' }, done: false }) },
        { delayMs: 10, line: JSON.stringify({ message: { content: '呈現內源性抗原 [p.28]。' }, done: false }) },
        { delayMs: 5, line: JSON.stringify({ message: { content: '' }, done: true, eval_count: 24, eval_duration: 1_200_000_000 }) },
      ]);
      return new Response(body, { status: 200 });
    };

    const fastRes = await streamOllamaChat({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
      think: false,
      messages: [{ role: 'user', content: '講解 MHC Class I' }],
      fetchImpl: fetchMock as typeof fetch,
    });
    expect(capturedPayloads[0].think).toBe(false);
    expect(fastRes.thinkingMode).toBe('fast_no_think');
    expect(fastRes.text).toBe('MHC Class I 呈現內源性抗原 [p.28]。');
    expect(fastRes.ttftMs).toBeGreaterThanOrEqual(1);
    expect(fastRes.tokensPerSec).toBe(20);

    await streamOllamaChat({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
      think: true,
      messages: [{ role: 'user', content: '深度推理 MHC' }],
      fetchImpl: fetchMock as typeof fetch,
    });
    expect(capturedPayloads[1].think).toBe(true);
  });

  it('distinguishes first_token_timeout vs stream_idle_timeout and preserves partial generated content on interruption', async () => {
    // 1. First-token timeout (hangs before first token)
    const hangFirstFetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    };

    await expect(
      streamOllamaChat({
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen3:4b',
        messages: [{ role: 'user', content: 'test' }],
        firstTokenTimeoutMs: 60,
        streamIdleTimeoutMs: 500,
        totalTimeoutMs: 2000,
        fetchImpl: hangFirstFetch as typeof fetch,
      })
    ).rejects.toThrow('首字等待逾時');

    // 2. Stream-idle timeout AFTER first token -> preserves partial content!
    const idleMidStreamFetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(JSON.stringify({ message: { content: '已生成的第一段重點：TAP1/2 轉運胜肽' }, done: false }) + '\n')
          );
          init?.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('Aborted', 'AbortError'));
          });
        },
      });
      return new Response(body, { status: 200 });
    };

    const partialRes = await streamOllamaChat({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
      messages: [{ role: 'user', content: 'test' }],
      firstTokenTimeoutMs: 500,
      streamIdleTimeoutMs: 80,
      totalTimeoutMs: 2000,
      preservePartialOnInterrupt: true,
      fetchImpl: idleMidStreamFetch as typeof fetch,
    });

    expect(partialRes.interrupted).toBe(true);
    expect(partialRes.interruptedReason).toBe('stream_idle_timeout');
    expect(partialRes.text).toContain('已生成的第一段重點：TAP1/2 轉運胜肽');
  });

  it('persists conversations per material/version/page in IndexedDB, supports stop+continue+regenerate, and survives reload', async () => {
    const threadKey = buildTutorThreadKey('mat_mhc', 'v2', 28);
    const threadMeta = {
      threadKey,
      materialId: 'mat_mhc',
      versionId: 'v2',
      pageNum: 28,
      materialTitle: 'M123 微免免疫04',
    };

    // Simulate a slow stream that we manually stop mid-way -> partial text MUST be saved in IndexedDB
    let resolveStopTrigger!: () => void;
    const stopReady = new Promise<void>((r) => {
      resolveStopTrigger = r;
    });

    const slowFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [{ name: 'qwen3:4b', size: 1000, size_vram: 0 }] }), { status: 200 });
      }
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              JSON.stringify({
                message: { thinking: 'internal thought', content: '第一部分：MHC I 結合 CD8+ T 細胞。' },
                done: false,
              }) + '\n'
            )
          );
          resolveStopTrigger();
          init?.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('Aborted', 'AbortError'));
          });
        },
      });
      return new Response(body, { status: 200 });
    };

    const runPromise = tutorSessionManager.startGeneration({
      thread: threadMeta,
      userMessage: {
        id: 'u1',
        role: 'user',
        action: 'explain_m2',
        content: '講解第 28 頁',
        createdAt: new Date().toISOString(),
      },
      action: 'explain_m2',
      providerMode: 'local_ollama',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
      think: false,
      messagesForModel: [{ role: 'user', content: '講解第 28 頁' }],
      allowedPageNums: [28],
      database: testDb,
      fetchImpl: slowFetch as typeof fetch,
    });

    await stopReady;
    await new Promise((r) => setTimeout(r, 20));
    tutorSessionManager.stopGeneration(threadKey);
    const stoppedMsg = await runPromise;

    expect(stoppedMsg.status).toBe('interrupted');
    expect(stoppedMsg.interruptedReason).toBe('user_stopped');
    expect(stoppedMsg.content).toBe('第一部分：MHC I 結合 CD8+ T 細胞。');
    expect(stoppedMsg.thinkingContent).toBe('internal thought');

    // Verify persisted in IndexedDB across simulated reload
    const reloaded = await tutorSessionManager.loadThread(threadKey, testDb);
    expect(reloaded?.messages).toHaveLength(2);
    expect(reloaded?.messages[1].content).toBe('第一部分：MHC I 結合 CD8+ T 細胞。');

    // Continue answer seamlessly appends to the interrupted assistant message
    const contFetch = async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [{ name: 'qwen3:4b', size: 1000, size_vram: 0 }] }), { status: 200 });
      }
      const body = makeNdjsonStream([
        { delayMs: 5, line: JSON.stringify({ message: { content: '第二部分：TAP1/2 負責將胜肽送入 ER [p.28]。' }, done: false }) },
        { delayMs: 5, line: JSON.stringify({ message: { content: '' }, done: true, eval_count: 18, eval_duration: 900_000_000 }) },
      ]);
      return new Response(body, { status: 200 });
    };

    const continued = await tutorSessionManager.startGeneration({
      thread: threadMeta,
      continueAssistantMessageId: stoppedMsg.id,
      action: 'explain_m2',
      providerMode: 'local_ollama',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:4b',
      think: false,
      messagesForModel: [{ role: 'user', content: '繼續回答' }],
      allowedPageNums: [28],
      database: testDb,
      fetchImpl: contFetch as typeof fetch,
    });

    expect(continued.status).toBe('completed');
    expect(continued.content).toContain('第一部分：MHC I 結合 CD8+ T 細胞。');
    expect(continued.content).toContain('第二部分：TAP1/2 負責將胜肽送入 ER [p.28]。');
    expect(continued.vramPercent).toBe(0);

    // Ensure restricted materials STILL strictly block cloud egress
    const audit = auditCloudAiEgress({
      material: {
        id: 'mat_restricted',
        title: '校內受限簡報',
        subject: 'IMMUNO_MICRO',
        courseId: 'IMMUNO_MICRO',
        currentVersionId: 'v1',
        sourceType: 'gdrive',
        accessPolicy: 'restricted_no_cloud_ai',
        classification: 'campus_restricted',
        syncStatus: 'downloaded',
        updatedAt: new Date().toISOString(),
      },
      includesHandwrittenNotes: false,
      textPayload: 'TAP1/2',
      cloudAiEnabled: true,
    });
    expect(audit.allowed).toBe(false);
  });
});
