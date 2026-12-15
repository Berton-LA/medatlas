import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  fetchAuthorizedDriveMaterialContent,
  type DriveInventoryItem,
} from '../engines/driveMaterialLibrary';
import {
  classifyLabImageAsset,
  parseAnswerDocxCandidates,
  proposeImageAnswerPairings,
} from '../engines/labAtlasEngine';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function buildSyntheticDocx(documentXml: string, numberingXml?: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', documentXml);
  if (numberingXml !== undefined) {
    zip.file('word/numbering.xml', numberingXml);
  }
  return zip.generateAsync({ type: 'uint8array' });
}

function makeStandardDecimalNumbering(numId = '1', absId = '0', start = '1', numFmt = 'decimal', lvlText = '%1.', extraNumBody = ''): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="${absId}">
    <w:lvl w:ilvl="0">
      <w:start w:val="${start}"/>
      <w:numFmt w:val="${numFmt}"/>
      <w:lvlText w:val="${lvlText}"/>
    </w:lvl>
  </w:abstractNum>
  <w:num w:numId="${numId}">
    <w:abstractNumId w:val="${absId}"/>
    ${extraNumBody}
  </w:num>
</w:numbering>`;
}

function makeDriveItem(overrides: Partial<DriveInventoryItem> = {}): DriveInventoryItem {
  return {
    id: 'file_docx_1',
    name: 'synthetic_practice_answers.docx',
    mimeType: DOCX_MIME,
    folderPath: '5. 大二下 / 1. 組織學實驗 / 第一次考試',
    isShortcut: false,
    shortcutResolutionStatus: 'not_shortcut',
    canDownload: true,
    viewOnlyRestricted: false,
    formatKind: 'doc',
    courseBucket: 'INT',
    subject: 'INT',
    category: 'lab_materials',
    credibilityTier: 'C',
    accessPolicy: 'campus_restricted',
    ...overrides,
  } as unknown as DriveInventoryItem;
}

describe('DOCX Answer Sheet Fix: Word Auto-Numbering & Manual Lists (Synthetic Only)', () => {
  it('parses a 56-item single top-level decimal Word auto-numbered list with split runs, XML entities, and duplicate answers', async () => {
    const paragraphs = Array.from({ length: 56 }, (_, i) => {
      // Include split <w:t> runs, XML entities (&lt;, &gt;, &amp;), and duplicate answer text across different numbers
      const label =
        i === 0
          ? '<w:r><w:t>Synthetic </w:t></w:r><w:r><w:t>Tissue &amp; &lt;Layer&gt;</w:t></w:r>'
          : i === 1 || i === 2
            ? '<w:r><w:t>Repeated synthetic structure</w:t></w:r>'
            : `<w:r><w:t>Synthetic item ${i + 1}</w:t></w:r>`;
      return `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${label}</w:p>`;
    }).join('\n');

    const docXml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`;
    const bytes = await buildSyntheticDocx(docXml, makeStandardDecimalNumbering());

    const parsed = await parseAnswerDocxCandidates(bytes);
    expect(parsed.candidates).toHaveLength(56);
    expect(parsed.candidates[0]).toMatchObject({
      questionNumber: 1,
      rawAnswerText: 'Synthetic Tissue & <Layer>',
    });
    // Duplicate answer text under different question numbers MUST both be preserved
    expect(parsed.candidates[1]).toMatchObject({ questionNumber: 2, rawAnswerText: 'Repeated synthetic structure' });
    expect(parsed.candidates[2]).toMatchObject({ questionNumber: 3, rawAnswerText: 'Repeated synthetic structure' });
    expect(parsed.candidates[55].questionNumber).toBe(56);

    // 28 images vs 56 answers -> mismatch check (UI pauses auto-pairing when n !== imgs.length)
    const imgs28 = Array.from({ length: 28 }, (_, i) =>
      classifyLabImageAsset(
        makeDriveItem({
          id: `img_${i + 1}`,
          name: `practice_${i + 1}.jpg`,
          mimeType: 'image/jpeg',
          formatKind: 'image',
        })
      )
    );
    expect(parsed.candidates.length).not.toBe(imgs28.length);
    // Even when equal-count pairing is called, verifiedByUser is ALWAYS false
    const pairings = proposeImageAnswerPairings(imgs28, parsed.candidates.slice(0, 28));
    expect(pairings.every((p) => p.verifiedByUser === false)).toBe(true);
  });

  it('continues supporting manually typed question numbers without Word numbering.xml', async () => {
    const docXml = `<w:document><w:body>
      <w:p><w:r><w:t>1. Synthetic epithelium A</w:t></w:r></w:p>
      <w:p><w:r><w:t>2) Synthetic connective B &amp; C</w:t></w:r></w:p>
    </w:body></w:document>`;
    const bytes = await buildSyntheticDocx(docXml);
    const parsed = await parseAnswerDocxCandidates(bytes);
    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.candidates[0].rawAnswerText).toBe('Synthetic epithelium A');
    expect(parsed.candidates[1].rawAnswerText).toBe('Synthetic connective B & C');
  });

  it('rejects empty / missing document.xml and unsupported Word list formats', async () => {
    // Missing word/document.xml
    const emptyZip = await new JSZip().generateAsync({ type: 'uint8array' });
    await expect(parseAnswerDocxCandidates(emptyZip)).rejects.toThrow('缺少 word/document.xml');

    // Unsupported: multi-level nested list (ilvl="1")
    const nestedXml = `<w:document><w:body>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Top</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Sub</w:t></w:r></w:p>
    </w:body></w:document>`;
    const nestedBytes = await buildSyntheticDocx(nestedXml, makeStandardDecimalNumbering());
    await expect(parseAnswerDocxCandidates(nestedBytes)).rejects.toThrow('未支援的編號格式');

    // Unsupported: lvlOverride in numbering.xml
    const singleItemXml = `<w:document><w:body>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item</w:t></w:r></w:p>
    </w:body></w:document>`;
    const overrideBytes = await buildSyntheticDocx(
      singleItemXml,
      makeStandardDecimalNumbering('1', '0', '1', 'decimal', '%1.', '<w:lvlOverride w:ilvl="0"/>')
    );
    await expect(parseAnswerDocxCandidates(overrideBytes)).rejects.toThrow('未支援的編號格式');

    // Unsupported: non-decimal numbering (lowerLetter)
    const letterBytes = await buildSyntheticDocx(
      singleItemXml,
      makeStandardDecimalNumbering('1', '0', '1', 'lowerLetter', '%1.')
    );
    await expect(parseAnswerDocxCandidates(letterBytes)).rejects.toThrow('未支援的編號格式');
  });
});

describe('DOCX Answer Sheet Fix: Drive Permission, 401, Format, Viewer Isolation & Shortcut Checks', () => {
  it('fetches docx_bytes for a Drive shortcut target when answerDocxOnly=true and canDownload=true', async () => {
    const sampleBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    const requestedUrls: string[] = [];
    const fetchMock = async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('alt=media')) {
        return new Response(sampleBytes, { status: 200 });
      }
      return new Response(
        JSON.stringify({
          id: 'target_docx_99',
          name: 'synthetic_answers.docx',
          mimeType: DOCX_MIME,
          capabilities: { canDownload: true },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await fetchAuthorizedDriveMaterialContent({
      accessToken: 'tok',
      item: makeDriveItem({
        id: 'shortcut_1',
        isShortcut: true,
        resolvedTargetId: 'target_docx_99',
        shortcutResolutionStatus: 'resolved',
      }),
      answerDocxOnly: true,
      fetchImpl: fetchMock as typeof fetch,
    });

    expect(res.mode).toBe('docx_bytes');
    expect(res.fileId).toBe('target_docx_99');
    expect(res.bytes?.byteLength).toBe(sampleBytes.byteLength);
    expect(requestedUrls.some((u) => u.includes('target_docx_99?alt=media'))).toBe(true);
  });

  it('enforces canDownload=false, missing capabilities, invalid MIME, 401, and regular viewer isolation', async () => {
    // 1. canDownload: false -> view_only_external_link (never downloads bytes)
    const viewOnlyFetch = async () =>
      new Response(
        JSON.stringify({
          id: 'doc_vo',
          name: 'vo.docx',
          mimeType: DOCX_MIME,
          capabilities: { canDownload: false },
        }),
        { status: 200 }
      );
    const voRes = await fetchAuthorizedDriveMaterialContent({
      accessToken: 'tok',
      item: makeDriveItem({ id: 'doc_vo' }),
      answerDocxOnly: true,
      fetchImpl: viewOnlyFetch as typeof fetch,
    });
    expect(voRes.mode).toBe('view_only_external_link');
    expect(voRes.canDownload).toBe(false);
    expect(voRes.bytes).toBeUndefined();

    // 2. Missing capabilities -> throws explicit permission error
    const missingCapFetch = async () =>
      new Response(JSON.stringify({ id: 'doc_nc', name: 'nc.docx', mimeType: DOCX_MIME }), { status: 200 });
    await expect(
      fetchAuthorizedDriveMaterialContent({
        accessToken: 'tok',
        item: makeDriveItem({ id: 'doc_nc' }),
        answerDocxOnly: true,
        fetchImpl: missingCapFetch as typeof fetch,
      })
    ).rejects.toThrow('無法確認答案檔下載權限');

    // 3. Non-DOCX (PDF) rejected by answerDocxOnly
    const pdfMetaFetch = async () =>
      new Response(
        JSON.stringify({
          id: 'file_pdf',
          name: 'answers.pdf',
          mimeType: 'application/pdf',
          capabilities: { canDownload: true },
        }),
        { status: 200 }
      );
    await expect(
      fetchAuthorizedDriveMaterialContent({
        accessToken: 'tok',
        item: makeDriveItem({ id: 'file_pdf', name: 'answers.pdf', mimeType: 'application/pdf' }),
        answerDocxOnly: true,
        fetchImpl: pdfMetaFetch as typeof fetch,
      })
    ).rejects.toThrow('只支援 Word DOCX 答案檔');

    // 4. HTTP 401 on alt=media -> throws AUTH_EXPIRED_401
    const media401Fetch = async (input: RequestInfo | URL) => {
      if (String(input).includes('alt=media')) {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response(
        JSON.stringify({
          id: 'doc_401',
          name: 'a.docx',
          mimeType: DOCX_MIME,
          capabilities: { canDownload: true },
        }),
        { status: 200 }
      );
    };
    await expect(
      fetchAuthorizedDriveMaterialContent({
        accessToken: 'tok',
        item: makeDriveItem({ id: 'doc_401' }),
        answerDocxOnly: true,
        fetchImpl: media401Fetch as typeof fetch,
      })
    ).rejects.toThrow('AUTH_EXPIRED_401');

    // 5. Regular viewer (answerDocxOnly omitted): DOCX returns external_link, PDF returns pdf_bytes
    const regularDocxFetch = async () =>
      new Response(
        JSON.stringify({
          id: 'doc_reg',
          name: 'regular.docx',
          mimeType: DOCX_MIME,
          capabilities: { canDownload: true },
        }),
        { status: 200 }
      );
    const regDocxRes = await fetchAuthorizedDriveMaterialContent({
      accessToken: 'tok',
      item: makeDriveItem({ id: 'doc_reg' }),
      fetchImpl: regularDocxFetch as typeof fetch,
    });
    expect(regDocxRes.mode).toBe('external_link');
    expect(regDocxRes.bytes).toBeUndefined();

    const regularPdfFetch = async (input: RequestInfo | URL) => {
      if (String(input).includes('alt=media')) {
        return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          id: 'pdf_reg',
          name: 'slides.pdf',
          mimeType: 'application/pdf',
          capabilities: { canDownload: true },
        }),
        { status: 200 }
      );
    };
    const regPdfRes = await fetchAuthorizedDriveMaterialContent({
      accessToken: 'tok',
      item: makeDriveItem({ id: 'pdf_reg', name: 'slides.pdf', mimeType: 'application/pdf' }),
      fetchImpl: regularPdfFetch as typeof fetch,
    });
    expect(regPdfRes.mode).toBe('pdf_bytes');
    expect(regPdfRes.bytes?.byteLength).toBe(4);
  });
});
