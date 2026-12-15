/**
 * MedAtlas Stage 7 (Task 7) — Multi-Layer PDF Completeness Analyzer & Structured Markdown Indexer.
 *
 * STRICT RULES:
 * - NEVER caps PDF processing at 20 pages.
 * - NEVER deletes original page images after building the structured Markdown index.
 * - Detects blank text pages, image-heavy slides, hyperlinks/URLs, anatomical label hints,
 *   failed pages, and truncated/corrupt files.
 */

import type { PdfCompletenessReport, PdfPageCompletenessItem } from '../types/anatomyVideoModels';

const URL_REGEX = /https?:\/\/[^\s<>()'"\]]+/gi;

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(URL_REGEX) ?? [];
  return [...new Set(matches.map((u) => u.replace(/[.,;]+$/, '')))];
}

export function extractAnatomicalLabelHints(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2 && l.length <= 48);
  const hints: string[] = [];
  for (const line of lines) {
    if (/^[A-Za-z][A-Za-z0-9\s\-/()]{2,40}$/.test(line) || /[\u4e00-\u9fff]{2,14}/.test(line)) {
      if (!URL_REGEX.test(line)) hints.push(line);
    }
    if (hints.length >= 30) break;
  }
  return [...new Set(hints)];
}

/**
 * Analyzes per-page PDF extraction results and produces a completeness report
 * + structured Markdown index while preserving original page images.
 */
export function buildPdfCompletenessReport(params: {
  materialId: string;
  fileName: string;
  expectedPages: number;
  pages: Array<{
    pageNum: number;
    text: string;
    hasEmbeddedImage?: boolean;
    annotationUrls?: string[];
    failedError?: string;
  }>;
}): PdfCompletenessReport {
  const blankTextPages: number[] = [];
  const imageHeavyPages: number[] = [];
  const failedPages: Array<{ pageNum: number; reason: string }> = [];
  const allUrls = new Set<string>();
  const allHints = new Set<string>();
  const mdLines: string[] = [`# ${params.fileName}`, ''];

  const analyzed: PdfPageCompletenessItem[] = [];

  for (const p of params.pages) {
    if (p.failedError) {
      failedPages.push({ pageNum: p.pageNum, reason: p.failedError });
      mdLines.push(`## Page ${p.pageNum} (解析失敗)`, `> 錯誤：${p.failedError}`, '');
      analyzed.push({
        pageNum: p.pageNum,
        textCharCount: 0,
        isBlankText: true,
        isImageHeavy: false,
        detectedUrls: [],
        labelHints: [],
        failedError: p.failedError,
      });
      continue;
    }

    const cleanText = (p.text ?? '').trim();
    const charCount = cleanText.length;
    const isBlankText = charCount < 20;
    const isImageHeavy = Boolean(p.hasEmbeddedImage && charCount < 80);

    if (isBlankText) blankTextPages.push(p.pageNum);
    if (isImageHeavy) imageHeavyPages.push(p.pageNum);

    const urls = [...new Set([...extractUrlsFromText(cleanText), ...(p.annotationUrls ?? [])])];
    urls.forEach((u) => allUrls.add(u));

    const hints = extractAnatomicalLabelHints(cleanText);
    hints.slice(0, 10).forEach((h) => allHints.add(h));

    mdLines.push(
      `## Page ${p.pageNum}${isBlankText ? ' [空白文字／掃描圖頁]' : ''}`,
      cleanText ? cleanText.slice(0, 1200) : '（此頁無可擷取文字層，已保留原始頁面圖片供本機 OCR 與視覺複習）',
      ''
    );

    analyzed.push({
      pageNum: p.pageNum,
      textCharCount: charCount,
      isBlankText,
      isImageHeavy,
      detectedUrls: urls,
      labelHints: hints,
    });
  }

  const processedPages = analyzed.filter((a) => !a.failedError).length;
  const isTruncatedOrCorrupt =
    params.expectedPages <= 0 ||
    processedPages !== params.expectedPages ||
    failedPages.length > 0;

  const warnings: string[] = [];
  if (processedPages !== params.expectedPages) {
    warnings.push(`頁數不符：預期 ${params.expectedPages} 頁，實際成功處理 ${processedPages} 頁（檔案可能截斷或損壞）。`);
  }
  if (failedPages.length > 0) {
    warnings.push(`有 ${failedPages.length} 頁無法解析，請點擊重新處理或確認原檔完整性。`);
  }
  if (blankTextPages.length > 0) {
    warnings.push(`偵測到 ${blankTextPages.length} 頁空白文字／圖片型簡報，建議搭配本機 OCR 並保留原頁圖片。`);
  }

  return {
    materialId: params.materialId,
    fileName: params.fileName,
    expectedPages: params.expectedPages,
    processedPages,
    blankTextPages,
    imageHeavyPages,
    failedPages,
    detectedUrls: [...allUrls],
    extractedLabelHints: [...allHints].slice(0, 40),
    markdownIndex: mdLines.join('\n'),
    isTruncatedOrCorrupt,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}
