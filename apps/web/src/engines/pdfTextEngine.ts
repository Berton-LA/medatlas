/**
 * Real PDF.js Page Text Extraction, Cross-Page Search, Region Cropping, and Local Browser OCR Engine.
 *
 * Strictly extracts real text from the loaded PDF via PDF.js getTextContent().
 * Falls back to 100% local in-browser WebAssembly OCR (tesseract.js) ONLY for scanned pages
 * or user-cropped diagram regions — NEVER uploads restricted PDF pages to external OCR services.
 */

import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { PageTextEntry } from '../types/models';

export interface CrossPageHit {
  pageNum: number;
  score: number;
  excerpt: string;
  source: PageTextEntry['source'];
}

export interface NormalizedCropRect {
  u: number;
  v: number;
  w: number;
  h: number;
}

export interface CroppedRegionCapture {
  pageNum: number;
  rect: NormalizedCropRect;
  dataUrl: string;
  base64: string;
  widthPx: number;
  heightPx: number;
  ocrText?: string;
}

/**
 * Reconstruct clean readable text from a PDF.js page's TextContent items,
 * preserving line breaks across vertical Y transitions.
 */
export async function extractPageTextFromPdfPage(
  page: PDFPageProxy,
  pageNum: number
): Promise<PageTextEntry> {
  const content = await page.getTextContent();
  const lines: string[] = [];
  let currentLine = '';
  let lastY: number | null = null;

  for (const rawItem of content.items) {
    if (!('str' in rawItem)) continue;
    const str = rawItem.str;
    const transform = Array.isArray(rawItem.transform) ? rawItem.transform : null;
    const y = transform && typeof transform[5] === 'number' ? Math.round(transform[5]) : null;

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = str;
    } else {
      currentLine += currentLine && str && !currentLine.endsWith(' ') && !str.startsWith(' ')
        ? ` ${str}`
        : str;
    }

    if ('hasEOL' in rawItem && rawItem.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = '';
      lastY = null;
    } else if (y !== null) {
      lastY = y;
    }
  }
  if (currentLine.trim()) lines.push(currentLine.trim());

  const text = lines
    .join('\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    pageNum,
    text,
    source: text.length > 0 ? 'pdfjs_text' : 'empty',
    charCount: text.length,
    extractedAt: new Date().toISOString(),
  };
}

/**
 * Extract a complete per-page text index across all pages of a PDFDocumentProxy.
 * Also produces lightweight per-page text fingerprints for revision alignment.
 */
export async function buildPdfPageTextIndex(
  pdf: PDFDocumentProxy,
  onProgress?: (done: number, total: number) => void
): Promise<{
  pageTextIndex: Record<number, PageTextEntry>;
  pageFingerprints: string[];
}> {
  const pageTextIndex: Record<number, PageTextEntry> = {};
  const pageFingerprints: string[] = [];
  const total = pdf.numPages;

  for (let p = 1; p <= total; p += 1) {
    const page = await pdf.getPage(p);
    const entry = await extractPageTextFromPdfPage(page, p);
    pageTextIndex[p] = entry;
    const normalized = entry.text.toLowerCase().replace(/\s+/g, ' ').slice(0, 160);
    pageFingerprints.push(`p${p}:${entry.charCount}:${normalized}`);
    onProgress?.(p, total);
  }

  return { pageTextIndex, pageFingerprints };
}

/**
 * Tokenize Chinese + English medical queries for cross-page retrieval.
 * Extracts English/alphanumeric tokens (>=2 chars) and CJK bigrams/chunks.
 */
export function tokenizeMedicalQuery(query: string): string[] {
  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return [];
  const tokens = new Set<string>();

  const asciiMatches = cleaned.match(/[a-z0-9][a-z0-9\-/]{1,}/g) ?? [];
  for (const t of asciiMatches) tokens.add(t);

  const cjkChunks = cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const chunk of cjkChunks) {
    tokens.add(chunk);
    if (chunk.length > 2) {
      for (let i = 0; i <= chunk.length - 2; i += 1) {
        tokens.add(chunk.slice(i, i + 2));
      }
    }
  }
  return [...tokens];
}

/**
 * Search across all actually extracted pages in pageTextIndex.
 * Never fabricates hits for unread pages.
 */
export function searchAcrossPdfPages(
  pageTextIndex: Record<number, PageTextEntry>,
  query: string,
  options?: { excludePageNum?: number; maxHits?: number }
): CrossPageHit[] {
  const tokens = tokenizeMedicalQuery(query);
  if (tokens.length === 0) return [];
  const maxHits = options?.maxHits ?? 4;
  const hits: CrossPageHit[] = [];

  for (const entry of Object.values(pageTextIndex)) {
    if (!entry.text || entry.charCount === 0) continue;
    if (options?.excludePageNum && entry.pageNum === options.excludePageNum) continue;

    const lower = entry.text.toLowerCase();
    let score = 0;
    let firstIdx = -1;

    for (const tok of tokens) {
      const idx = lower.indexOf(tok);
      if (idx >= 0) {
        score += tok.length >= 4 ? 3 : 1;
        if (firstIdx === -1 || idx < firstIdx) firstIdx = idx;
      }
    }

    if (score > 0) {
      const start = Math.max(0, firstIdx - 80);
      const end = Math.min(entry.text.length, start + 340);
      const prefix = start > 0 ? '…' : '';
      const suffix = end < entry.text.length ? '…' : '';
      hits.push({
        pageNum: entry.pageNum,
        score,
        excerpt: `${prefix}${entry.text.slice(start, end).trim()}${suffix}`,
        source: entry.source,
      });
    }
  }

  return hits
    .sort((a, b) => b.score - a.score || a.pageNum - b.pageNum)
    .slice(0, maxHits);
}

/**
 * Determine whether a page appears to be scanned/image-only and needs local OCR.
 */
export function pageNeedsLocalOcr(entry?: PageTextEntry): boolean {
  if (!entry) return true;
  return entry.charCount < 25;
}

/**
 * Crop a normalized [u, v, w, h] region from the rendered PDF canvas into a PNG dataUrl + raw base64.
 */
export function cropPdfCanvasRegion(
  sourceCanvas: HTMLCanvasElement,
  rect: NormalizedCropRect,
  pageNum: number
): CroppedRegionCapture | null {
  const sx = Math.max(0, Math.round(rect.u * sourceCanvas.width));
  const sy = Math.max(0, Math.round(rect.v * sourceCanvas.height));
  const sw = Math.min(sourceCanvas.width - sx, Math.round(rect.w * sourceCanvas.width));
  const sh = Math.min(sourceCanvas.height - sy, Math.round(rect.h * sourceCanvas.height));
  if (sw < 12 || sh < 12) return null;

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  const dataUrl = out.toDataURL('image/png');
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  return {
    pageNum,
    rect,
    dataUrl,
    base64,
    widthPx: sw,
    heightPx: sh,
  };
}

/**
 * Run 100% local in-browser WebAssembly OCR (tesseract.js) on a rendered PDF page canvas or cropped region.
 * Never transmits image data to external cloud OCR APIs.
 */
export async function runLocalBrowserOcr(
  imageSource: HTMLCanvasElement | string,
  options?: {
    lang?: string;
    onProgress?: (pct: number) => void;
  }
): Promise<string> {
  const lang = options?.lang ?? 'eng+chi_tra';
  const tesseract = await import('tesseract.js');
  const result = await tesseract.recognize(imageSource, lang, {
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        options?.onProgress?.(Math.round(m.progress * 100));
      }
    },
  });
  return (result.data?.text ?? '').replace(/\n{3,}/g, '\n\n').trim();
}
