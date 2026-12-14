import { describe, expect, it } from 'vitest';
import {
  auditCloudAiEgress,
  buildGroundedTutorPrompt,
  DEFAULT_TUTOR_SOURCE_SCOPES,
  extractVerifiedPageCitations,
  isSafePrivateOllamaUrl,
  parseGeneratedAnkiCards,
  probeOllamaConnection,
  resolveAiStatusDisplay,
  runRealPdfLocalRetrieval,
  streamOllamaChat,
} from '../engines/aiTutorEngine';
import {
  assertOnlyAppDataScope,
  ALLOWED_DRIVE_SCOPE,
} from '../engines/googleDriveSync';
import {
  DRIVE_MATERIAL_SCOPE_READONLY,
  detectCourseBucket,
  detectMaterialCategoryAndCredibility,
  fetchAuthorizedDriveMaterialContent,
  parseGoogleDriveFolderRef,
  scanDriveFolderRecursive,
  validateMaterialReadGrantedScope,
} from '../engines/driveMaterialLibrary';
import { searchAcrossPdfPages } from '../engines/pdfTextEngine';
import type { Material, PageTextEntry } from '../types/models';

describe('Real AI Tutor Engine (Ollama + Material Privacy + Citations + Anki)', () => {
  it('blocks public internet Ollama endpoints and allows only localhost / private LAN / Tailscale', () => {
    expect(isSafePrivateOllamaUrl('http://127.0.0.1:11434').valid).toBe(true);
    expect(isSafePrivateOllamaUrl('http://localhost:11434').valid).toBe(true);
    expect(isSafePrivateOllamaUrl('http://192.168.1.25:11434').valid).toBe(true);
    expect(isSafePrivateOllamaUrl('https://my-win-pc.tail1234.ts.net').valid).toBe(true);
    expect(isSafePrivateOllamaUrl('http://100.88.10.5:11434').valid).toBe(true);

    const pub = isSafePrivateOllamaUrl('https://ollama.public-server.example.com');
    expect(pub.valid).toBe(false);
    expect(pub.reason).toContain('禁止將 Ollama 暴露於公網');
  });

  it('streams real NDJSON tokens from Ollama /api/chat, computes tok/s, and supports AbortController cancel', async () => {
    const encoder = new TextEncoder();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'qwen2.5:1.5b', size: 986_000_000, details: { parameter_size: '1.5B' } }],
          }),
          { status: 200 }
        );
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`${JSON.stringify({ message: { content: 'MHC Class I 透過 TAP ' }, done: false })}\n`));
          controller.enqueue(encoder.encode(`${JSON.stringify({ message: { content: '呈現內源胜肽 [p.1]。' }, done: true, eval_count: 24, eval_duration: 1_200_000_000 })}\n`));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    };

    const probe = await probeOllamaConnection('http://127.0.0.1:11434', 3000, mockFetch);
    expect(probe.connected).toBe(true);
    expect(probe.models[0].name).toBe('qwen2.5:1.5b');

    const deltas: string[] = [];
    const res = await streamOllamaChat({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5:1.5b',
      messages: [{ role: 'user', content: 'Explain MHC I' }],
      onToken: (d) => deltas.push(d),
      fetchImpl: mockFetch,
    });

    expect(deltas.length).toBe(2);
    expect(res.text).toBe('MHC Class I 透過 TAP 呈現內源胜肽 [p.1]。');
    expect(res.tokensPerSec).toBe(20);
    expect(res.mode).toBe('local_ollama');
  });

  it('enforces 5-gate cloud privacy policy: unclassified, campus_restricted, view_only, and unconfirmed materials have ZERO cloud egress', () => {
    const baseMat: Material = {
      id: 'mat_test_1',
      title: 'Test PDF',
      subject: 'IMMUNO_MICRO',
      courseId: 'c1',
      sourceType: 'local',
      syncStatus: 'parsed',
      accessPolicy: 'downloadable',
      currentVersionId: 'v1',
      updatedAt: new Date().toISOString(),
    };

    // Unclassified default -> BLOCKED even when cloudAiEnabled = true
    expect(
      auditCloudAiEgress({
        material: { ...baseMat, classification: undefined },
        includesHandwrittenNotes: false,
        textPayload: 'MHC Class II',
        cloudAiEnabled: true,
      }).allowed
    ).toBe(false);

    // campus_restricted -> BLOCKED even if cloudEgressConfirmedByUser were tampered
    expect(
      auditCloudAiEgress({
        material: {
          ...baseMat,
          accessPolicy: 'restricted_no_cloud_ai',
          classification: 'campus_restricted',
          cloudEgressConfirmedByUser: true,
        },
        includesHandwrittenNotes: false,
        textPayload: 'MHC Class II',
        cloudAiEnabled: true,
      }).allowed
    ).toBe(false);

    // open_licensed without user confirmation -> BLOCKED
    expect(
      auditCloudAiEgress({
        material: { ...baseMat, classification: 'open_licensed', cloudEgressConfirmedByUser: false },
        includesHandwrittenNotes: false,
        textPayload: 'Collagen Type I',
        cloudAiEnabled: true,
      }).allowed
    ).toBe(false);

    // open_licensed WITH explicit user confirmation & no PII -> ALLOWED
    expect(
      auditCloudAiEgress({
        material: { ...baseMat, classification: 'open_licensed', cloudEgressConfirmedByUser: true },
        includesHandwrittenNotes: false,
        textPayload: 'Collagen Type I',
        cloudAiEnabled: true,
      }).allowed
    ).toBe(true);
  });

  it('never cites unread PDF pages, verifies read page citations, parses Anki cards, and resolves exact 4-state badges', () => {
    const pageIndex: Record<number, PageTextEntry> = {
      1: {
        pageNum: 1,
        text: 'MHC Class I presents endogenous viral peptides via TAP1/2 to CD8+ T cells.',
        source: 'pdfjs_text',
        charCount: 74,
        extractedAt: new Date().toISOString(),
      },
      2: {
        pageNum: 2,
        text: 'MHC Class II binds Invariant chain (Ii) in ER; HLA-DM removes CLIP in MIIC.',
        source: 'pdfjs_text',
        charCount: 75,
        extractedAt: new Date().toISOString(),
      },
    };

    const hits = searchAcrossPdfPages(pageIndex, 'HLA-DM CLIP', { excludePageNum: 1 });
    expect(hits.length).toBe(1);
    expect(hits[0].pageNum).toBe(2);

    const prompt = buildGroundedTutorPrompt({
      action: 'explain_m2',
      materialTitle: 'Immunology Open Study Note',
      currentPageNum: 1,
      currentPageText: pageIndex[1].text,
      pageTextIndex: pageIndex,
      selectedText: 'HLA-DM CLIP',
      sourceScopes: DEFAULT_TUTOR_SOURCE_SCOPES,
      history: [],
    });
    expect(prompt.allowedPageNums).toEqual([1, 2]);

    // Hallucinated p.99 must be quarantined into unverifiedPageRefs, never verified!
    const { verified, unverifiedPageRefs } = extractVerifiedPageCitations(
      '根據 [p.1] 與 [p.2] 機制，但這段捏造了 [p.99]。',
      prompt.allowedPageNums,
      'Immunology Open Study Note'
    );
    expect(verified.map((v) => v.pageNum)).toEqual([1, 2]);
    expect(unverifiedPageRefs).toEqual([99]);

    const cards = parseGeneratedAnkiCards(
      '以下是卡片：\n```json\n[{"front":"哪個分子負責移除 CLIP？","back":"HLA-DM [p.2]","pageNum":2,"tags":["IMMUNO"]}]\n```',
      { materialId: 'm1', versionId: 'v1', defaultPageNum: 2, sourceModel: 'qwen2.5:1.5b' }
    );
    expect(cards.length).toBe(1);
    expect(cards[0].front).toContain('CLIP');
    expect(cards[0].pageNum).toBe(2);

    // 4-state badges
    expect(
      resolveAiStatusDisplay({
        ollamaProbe: { connected: true, baseUrl: 'http://127.0.0.1:11434', models: [{ name: 'qwen2.5:1.5b', sizeBytes: 1, supportsVision: false }], checkedAt: '' },
        selectedLocalModel: 'qwen2.5:1.5b',
        cloudAiEnabled: false,
        cloudApiKeyPresent: false,
        cloudAuditAllowed: false,
        hasExtractedPdfText: true,
      }).label
    ).toBe('🟢 本機 AI 已連線');

    expect(
      resolveAiStatusDisplay({
        ollamaProbe: { connected: false, baseUrl: 'http://127.0.0.1:11434', models: [], error: 'offline', checkedAt: '' },
        cloudAiEnabled: true,
        cloudProvider: 'gemini_free',
        cloudApiKeyPresent: true,
        cloudAuditAllowed: true,
        hasExtractedPdfText: true,
      }).label
    ).toBe('🟢 雲端 AI 已連線');

    expect(
      resolveAiStatusDisplay({
        ollamaProbe: { connected: false, baseUrl: 'http://127.0.0.1:11434', models: [], error: 'Windows 關機', checkedAt: '' },
        cloudAiEnabled: false,
        cloudApiKeyPresent: false,
        cloudAuditAllowed: false,
        hasExtractedPdfText: true,
      }).label
    ).toBe('🟡 本機教材檢索');

    expect(
      resolveAiStatusDisplay({
        ollamaProbe: { connected: false, baseUrl: 'http://127.0.0.1:11434', models: [], error: 'offline', checkedAt: '' },
        cloudAiEnabled: false,
        cloudApiKeyPresent: false,
        cloudAuditAllowed: false,
        hasExtractedPdfText: false,
      }).label
    ).toBe('🔴 AI 未設定或連線失敗');

    // Degraded local retrieval uses ONLY real extracted pages
    const offlineRes = runRealPdfLocalRetrieval({
      query: 'HLA-DM',
      materialTitle: 'Immunology Open Study Note',
      currentPageNum: 1,
      pageTextIndex: pageIndex,
      reasonOffline: 'Windows 已關機',
    });
    expect(offlineRes.liveGenerationAvailable).toBe(false);
    expect(offlineRes.citations[0].pageNum).toBe(2);
  });
});

describe('P0 Google Drive Material Library (drive.readonly isolation, shortcuts, resourceKeys, 429, export, canDownload)', () => {
  it('keeps drive.appdata assertOnlyAppDataScope completely isolated from drive.readonly and validates granted scope', () => {
    expect(() => assertOnlyAppDataScope(ALLOWED_DRIVE_SCOPE)).not.toThrow();
    expect(() => assertOnlyAppDataScope(DRIVE_MATERIAL_SCOPE_READONLY)).toThrow();

    expect(validateMaterialReadGrantedScope(DRIVE_MATERIAL_SCOPE_READONLY, DRIVE_MATERIAL_SCOPE_READONLY).valid).toBe(true);
    expect(validateMaterialReadGrantedScope('https://www.googleapis.com/auth/drive', DRIVE_MATERIAL_SCOPE_READONLY).valid).toBe(false);
    expect(validateMaterialReadGrantedScope('', DRIVE_MATERIAL_SCOPE_READONLY).valid).toBe(false);
  });

  it('recursively scans with pagination, X-Goog-Drive-Resource-Keys, shortcut resolution, duplicate dedupe, cycle guard, external folder whitelist, and 429 retry', async () => {
    const ref = parseGoogleDriveFolderRef(
      'https://drive.google.com/drive/folders/ROOTFOLDER12345?resourcekey=0-RKROOT'
    );
    expect(ref).toEqual({ folderId: 'ROOTFOLDER12345', resourceKey: '0-RKROOT' });

    let page1429Left = 1;
    let sawResourceKeyHeader = false;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers['X-Goog-Drive-Resource-Keys']) {
        sawResourceKeyHeader = true;
      }

      if (url.includes('/drive/v3/files?')) {
        expect(url).toContain('supportsAllDrives=true');
        expect(url).toContain('includeItemsFromAllDrives=true');
        if (url.includes('ROOTFOLDER12345') && !url.includes('pageToken=p2')) {
          if (page1429Left > 0) {
            page1429Left -= 1;
            return new Response('Rate Limited', { status: 429, headers: { 'Retry-After': '0' } });
          }
          return new Response(
            JSON.stringify({
              nextPageToken: 'p2',
              files: [
                { id: 'FLD_IMMUNO', name: '微免', mimeType: 'application/vnd.google-apps.folder', parents: ['ROOTFOLDER12345'] },
                {
                  id: 'SH_EXT_DIR',
                  name: '外部長頸鹿資料夾捷徑',
                  mimeType: 'application/vnd.google-apps.shortcut',
                  shortcutDetails: {
                    targetId: 'EXT_DIR_999',
                    targetMimeType: 'application/vnd.google-apps.folder',
                    targetResourceKey: '0-EXTRK',
                  },
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes('ROOTFOLDER12345') && url.includes('pageToken=p2')) {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: 'DOC_SYLLABUS',
                  name: '二下課程說明',
                  mimeType: 'application/vnd.google-apps.document',
                  modifiedTime: '2026-02-20T00:00:00Z',
                  version: '4',
                  capabilities: { canDownload: true },
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes('FLD_IMMUNO')) {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: 'SH_CYCLE',
                  name: '回指根目錄循環捷徑',
                  mimeType: 'application/vnd.google-apps.shortcut',
                  shortcutDetails: { targetId: 'ROOTFOLDER12345', targetMimeType: 'application/vnd.google-apps.folder' },
                },
                {
                  id: 'SH_M120_NOTE',
                  name: 'M120 免疫共筆08.pdf',
                  mimeType: 'application/vnd.google-apps.shortcut',
                  shortcutDetails: {
                    targetId: 'REAL_PDF_M120',
                    targetMimeType: 'application/pdf',
                    targetResourceKey: '0-PDFRK',
                  },
                },
                {
                  id: 'SH_M120_DUP',
                  name: 'M120 免疫共筆08 (備份捷徑).pdf',
                  mimeType: 'application/vnd.google-apps.shortcut',
                  shortcutDetails: { targetId: 'REAL_PDF_M120', targetMimeType: 'application/pdf' },
                },
                {
                  id: 'SH_BROKEN',
                  name: '失效捷徑.pdf',
                  mimeType: 'application/vnd.google-apps.shortcut',
                  shortcutDetails: { targetId: 'MISSING_404', targetMimeType: 'application/pdf' },
                },
              ],
            }),
            { status: 200 }
          );
        }
      }

      if (url.includes('/drive/v3/files/EXT_DIR_999')) {
        return new Response(
          JSON.stringify({ id: 'EXT_DIR_999', name: '外部長頸鹿筆記', mimeType: 'application/vnd.google-apps.folder', parents: ['OTHER_OWNER_ROOT'] }),
          { status: 200 }
        );
      }
      if (url.includes('/drive/v3/files/REAL_PDF_M120')) {
        return new Response(
          JSON.stringify({
            id: 'REAL_PDF_M120',
            name: 'M120_Immuno_08.pdf',
            mimeType: 'application/pdf',
            md5Checksum: 'abc123md5',
            version: '2',
            modifiedTime: '2026-03-01T10:00:00Z',
            capabilities: { canDownload: true },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/drive/v3/files/MISSING_404')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const report = await scanDriveFolderRecursive({
      accessToken: 'in_mem_readonly_tok',
      rootFolderId: 'ROOTFOLDER12345',
      rootResourceKey: '0-RKROOT',
      rootFolderLabel: '考古共筆彙整/大二下',
      authMode: 'drive_readonly',
      fetchImpl: mockFetch,
    });

    expect(sawResourceKeyHeader).toBe(true);
    expect(report.downloadedCount).toBe(0); // Inventory first, zero bulk downloads!
    expect(report.resolvedShortcutCount).toBe(2); // Both SH_M120_NOTE and SH_M120_DUP resolved before dedupe merge
    expect(report.duplicateShortcutCount).toBe(1);
    expect(report.brokenShortcutCount).toBe(1);
    expect(report.pendingExternalFolderShortcuts.length).toBe(1);
    expect(report.pendingExternalFolderShortcuts[0].targetFolderId).toBe('EXT_DIR_999');

    const resolvedPdf = report.items.find((i) => i.id === 'REAL_PDF_M120');
    expect(resolvedPdf?.mimeType).toBe('application/pdf');
    expect(resolvedPdf?.courseBucket).toBe('IMMUNO_MICRO');
    expect(resolvedPdf?.category).toBe('co_notes');
    expect(resolvedPdf?.cohortYear).toBe('M120');
    expect(resolvedPdf?.md5Checksum).toBe('abc123md5');

    // Classification checks for user's 7 real acceptance paths
    expect(detectCourseBucket('考古共筆彙整/大二下/人導/組織學', 'M123 上課簡報.pdf')).toBe('INT');
    expect(detectCourseBucket('考古共筆彙整/大二下/肌骨/解剖學', 'M120 共筆08.pdf')).toBe('MUS');
    expect(detectMaterialCategoryAndCredibility('二下課表', 'M123 基礎醫學整合課程學習指引.pdf').category).toBe('study_guide');
    expect(detectMaterialCategoryAndCredibility('二下課表', '二下課程說明').category).toBe('syllabus_grading');
  });

  it('enforces capabilities.canDownload === false and exports Google Docs via official Export API', async () => {
    const pdfStub = new TextEncoder().encode('%PDF-1.4 mock-exported-doc');
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/files/VIEW_ONLY_1?')) {
        return new Response(
          JSON.stringify({
            id: 'VIEW_ONLY_1',
            name: '受限簡報.pdf',
            mimeType: 'application/pdf',
            webViewLink: 'https://drive.google.com/file/d/VIEW_ONLY_1/view',
            capabilities: { canDownload: false },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/files/GDOC_1?')) {
        return new Response(
          JSON.stringify({
            id: 'GDOC_1',
            name: '二下課程說明',
            mimeType: 'application/vnd.google-apps.document',
            webViewLink: 'https://docs.google.com/document/d/GDOC_1/edit',
            capabilities: { canDownload: true },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/files/GDOC_1/export?mimeType=application/pdf')) {
        return new Response(pdfStub, { status: 200 });
      }
      if (url.includes('/files/GDOC_1/export?mimeType=text/plain')) {
        return new Response('大二下課程說明：微免、INT、MUS 評分規則', { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const viewOnlyRes = await fetchAuthorizedDriveMaterialContent({
      accessToken: 'tok',
      item: {
        id: 'VIEW_ONLY_1',
        name: '受限簡報.pdf',
        originalSourceName: '受限簡報.pdf',
        mimeType: 'application/pdf',
        formatKind: 'pdf',
        courseBucket: 'IMMUNO_MICRO',
        category: 'teacher_slides',
        credibilityTier: 'C',
        classification: 'view_only',
        folderPath: '微免/上課簡報',
        canDownload: false,
        viewOnlyRestricted: true,
        isShortcut: false,
        shortcutResolutionStatus: 'not_shortcut',
        contentVerified: false,
        linkedKnowledgePointIds: [],
        sourceOrigin: 'google_drive_api',
      },
      fetchImpl: mockFetch,
    });
    expect(viewOnlyRes.mode).toBe('view_only_external_link');
    expect(viewOnlyRes.bytes).toBeUndefined();

    const gdocRes = await fetchAuthorizedDriveMaterialContent({
      accessToken: 'tok',
      item: {
        id: 'GDOC_1',
        name: '二下課程說明',
        originalSourceName: '二下課程說明',
        mimeType: 'application/vnd.google-apps.document',
        formatKind: 'google_doc',
        courseBucket: 'SCHEDULE_INFO',
        category: 'syllabus_grading',
        credibilityTier: 'B',
        classification: 'campus_restricted',
        folderPath: '二下課表',
        canDownload: true,
        viewOnlyRestricted: false,
        isShortcut: false,
        shortcutResolutionStatus: 'not_shortcut',
        contentVerified: false,
        linkedKnowledgePointIds: [],
        sourceOrigin: 'google_drive_api',
      },
      fetchImpl: mockFetch,
    });
    expect(gdocRes.mode).toBe('google_doc_pdf_and_text');
    expect(gdocRes.extractedText).toContain('評分規則');
    expect(gdocRes.contentSha256?.length).toBe(64);
  });
});
