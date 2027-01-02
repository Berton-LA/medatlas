import { boundedPressure } from './boundedPressure';
import { PDFDocument, rgb } from 'pdf-lib';
import type { InkLayer, InkStroke, NormalizedPoint } from '../types/models';

export type PageRotation = 0 | 90 | 180 | 270;

export interface ViewportSize {
  width: number;
  height: number;
  rotation: PageRotation;
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

/**
 * Convert viewport canvas coordinates (x, y) into rotation- & zoom-invariant
 * normalized PDF coordinates (u, v) in [0, 1] x [0, 1] anchored to the unrotated PDF page.
 */
export function canvasToNormalizedPdf(
  x: number,
  y: number,
  viewport: ViewportSize,
  pressure = 0.5
): NormalizedPoint {
  const rx = viewport.width > 0 ? clamp01(x / viewport.width) : 0;
  const ry = viewport.height > 0 ? clamp01(y / viewport.height) : 0;

  let u = rx;
  let v = ry;
  switch (viewport.rotation) {
    case 90:
      u = ry;
      v = 1 - rx;
      break;
    case 180:
      u = 1 - rx;
      v = 1 - ry;
      break;
    case 270:
      u = 1 - ry;
      v = rx;
      break;
    case 0:
    default:
      u = rx;
      v = ry;
      break;
  }

  return {
    u: Math.round(u * 100000) / 100000,
    v: Math.round(v * 100000) / 100000,
    pressure: boundedPressure(pressure),
  };
}

/**
 * Project normalized PDF coordinates (u, v) back to current canvas viewport (x, y)
 * at any zoom level or rotation without drift.
 */
export function normalizedPdfToCanvas(
  pt: NormalizedPoint,
  viewport: ViewportSize
): { x: number; y: number } {
  let rx = pt.u;
  let ry = pt.v;

  switch (viewport.rotation) {
    case 90:
      rx = 1 - pt.v;
      ry = pt.u;
      break;
    case 180:
      rx = 1 - pt.u;
      ry = 1 - pt.v;
      break;
    case 270:
      rx = pt.v;
      ry = 1 - pt.u;
      break;
    case 0:
    default:
      rx = pt.u;
      ry = pt.v;
      break;
  }

  return {
    x: rx * viewport.width,
    y: ry * viewport.height,
  };
}

export interface RevisionAlignmentPreviewItem {
  oldPageNum: number;
  suggestedNewPageNum: number | null;
  status: 'exact_match' | 'shifted' | 'modified_same_page' | 'removed';
  strokeCount: number;
}

/**
 * Compute page-by-page alignment preview between an old material version and a new version
 * so the user can inspect and approve before migrating Apple Pencil ink layers.
 */
export function buildRevisionAlignmentPreview(
  oldFingerprints: string[],
  newFingerprints: string[],
  existingLayers: InkLayer[]
): RevisionAlignmentPreviewItem[] {
  const strokeCountByPage = new Map<number, number>();
  for (const layer of existingLayers) {
    strokeCountByPage.set(layer.pageNum, layer.strokes.length + layer.occlusions.length);
  }

  const newIndexByFp = new Map<string, number>();
  newFingerprints.forEach((fp, idx) => {
    if (!newIndexByFp.has(fp)) newIndexByFp.set(fp, idx + 1);
  });

  return oldFingerprints.map((fp, idx) => {
    const oldPage = idx + 1;
    const strokeCount = strokeCountByPage.get(oldPage) ?? 0;
    const matchedNewPage = newIndexByFp.get(fp);

    if (matchedNewPage === oldPage) {
      return { oldPageNum: oldPage, suggestedNewPageNum: oldPage, status: 'exact_match', strokeCount };
    }
    if (matchedNewPage !== undefined) {
      return { oldPageNum: oldPage, suggestedNewPageNum: matchedNewPage, status: 'shifted', strokeCount };
    }
    if (oldPage <= newFingerprints.length) {
      return { oldPageNum: oldPage, suggestedNewPageNum: oldPage, status: 'modified_same_page', strokeCount };
    }
    return { oldPageNum: oldPage, suggestedNewPageNum: null, status: 'removed', strokeCount };
  });
}

/**
 * Migrate approved ink layers to a new version while preserving original version layers read-only.
 */
export function migrateInkLayersToNewVersion(
  oldLayers: InkLayer[],
  newVersionId: string,
  approvedPageMapping: Record<number, number>
): InkLayer[] {
  const now = new Date().toISOString();
  const migrated: InkLayer[] = [];

  for (const layer of oldLayers) {
    const targetPage = approvedPageMapping[layer.pageNum];
    if (!targetPage) continue;
    migrated.push({
      ...layer,
      id: `${layer.materialId}::${newVersionId}::p${targetPage}`,
      versionId: newVersionId,
      pageNum: targetPage,
      migratedFromVersionId: layer.versionId,
      updatedAt: now,
    });
  }
  return migrated;
}

function parseHexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 0.12, g: 0.23, b: 0.37 };
  return {
    r: parseInt(clean.slice(0, 2), 16) / 255,
    g: parseInt(clean.slice(2, 4), 16) / 255,
    b: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

/**
 * Export an annotated PDF copy by drawing normalized vector ink layers onto a clone
 * of the original PDF bytes (original PDF stays 100% read-only; runs completely offline at NT$0).
 */
export async function exportAnnotatedPdfBytes(
  originalPdfBytes: Uint8Array,
  inkLayers: InkLayer[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalPdfBytes);
  const pages = pdfDoc.getPages();
  const layerMap = new Map<number, InkLayer>();
  for (const l of inkLayers) {
    if (!l.isBlankNotePage) layerMap.set(l.pageNum, l);
  }

  for (let i = 0; i < pages.length; i++) {
    const layer = layerMap.get(i + 1);
    if (!layer || layer.strokes.length === 0) continue;

    const page = pages[i];
    const { width, height } = page.getSize();

    for (const stroke of layer.strokes) {
      drawStrokeOnPdfPage(page, stroke, width, height);
    }
  }

  // Append any blank note pages created by the user
  const blankPages = inkLayers
    .filter((l) => l.isBlankNotePage)
    .sort((a, b) => a.pageNum - b.pageNum);

  for (const blank of blankPages) {
    const newPage = pdfDoc.addPage([595, 842]); // A4
    const { width, height } = newPage.getSize();
    for (const stroke of blank.strokes) {
      drawStrokeOnPdfPage(newPage, stroke, width, height);
    }
  }

  return pdfDoc.save();
}

/**
 * Shared stroke diameter calculation (Canvas & PDF export) using the page short side
 * so portrait (400x600) and landscape (800x400) pages produce identical 1:1 stroke radii.
 */
export function computeStrokeDiameterPx(
  widthNorm: number,
  pageWidth: number,
  pageHeight: number,
  pressure: number = 0.5
): number {
  const shortSide = Math.min(pageWidth, pageHeight);
  const baseW = Math.max(1.5, widthNorm * shortSide);
  return baseW * (0.65 + pressure * 0.7);
}

function drawStrokeOnPdfPage(
  page: ReturnType<PDFDocument['getPages']>[number],
  stroke: InkStroke,
  pageWidth: number,
  pageHeight: number
) {
  if (stroke.points.length === 0) return;
  const { r, g, b } = parseHexToRgb(stroke.color);
  const opacity = stroke.tool === 'highlighter' ? 0.32 : 0.95;

  if (stroke.points.length === 1) {
    const p0 = stroke.points[0];
    const radius = Math.max(0.75, computeStrokeDiameterPx(stroke.widthNorm, pageWidth, pageHeight, p0.pressure) / 2);
    page.drawCircle({
      x: p0.u * pageWidth,
      y: (1 - p0.v) * pageHeight,
      size: radius,
      color: rgb(r, g, b),
      opacity,
    });
    return;
  }

  for (let i = 1; i < stroke.points.length; i++) {
    const p0 = stroke.points[i - 1];
    const p1 = stroke.points[i];
    const thickness = Math.max(1, computeStrokeDiameterPx(stroke.widthNorm, pageWidth, pageHeight, p1.pressure));
    // PDF origin is bottom-left, normalized v=0 is top
    page.drawLine({
      start: { x: p0.u * pageWidth, y: (1 - p0.v) * pageHeight },
      end: { x: p1.u * pageWidth, y: (1 - p1.v) * pageHeight },
      thickness,
      color: rgb(r, g, b),
      opacity,
    });
  }
}

/**
 * Generate a clean multi-page medical study PDF fixture in-browser for testing PDF.js & Apple Pencil ink
 * when no real Google Drive / ee-class PDF has been imported yet. Clearly labeled [測試資料].
 */
export async function generateSampleMedicalPdfBytes(
  title: string,
  subtitle: string,
  bulletLines: string[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page1 = pdfDoc.addPage([595, 842]);
  const { height } = page1.getSize();

  page1.drawRectangle({
    x: 36,
    y: height - 110,
    width: 523,
    height: 76,
    color: rgb(0.12, 0.23, 0.37),
  });
  page1.drawText('[TEST FIXTURE] MedAtlas v2 Study Sheet', {
    x: 52,
    y: height - 62,
    size: 16,
    color: rgb(1, 1, 1),
  });
  // The built-in PDF font only supports WinAnsi. Keep searchable ASCII
  // lines and render mixed-script fixture lines with local system fonts.
  pdfDoc.setTitle(title)
  async function fixtureLine(value:string,x:number,y:number,header=false){
    const text=value.replace(/[\n\r\t]+/g,' ')
    if(/[^\x20-\x7e]/.test(text)&&typeof document!=='undefined'){
      const cv=document.createElement('canvas')
      cv.width=1470;cv.height=54
      const ctx=cv.getContext('2d')
      if(ctx){
        ctx.font='33px "Microsoft JhengHei", "PingFang TC", sans-serif'
        ctx.fillStyle=header?'#d6e6f5':'#263347'
        ctx.fillText(text,0,39,cv.width)
        const png=await pdfDoc.embedPng(cv.toDataURL('image/png'))
        page1.drawImage(png,{x,y:y-5,width:490,height:18})
        return
      }
    }
    const ascii=Array.from(text,c=>/^[\x20-\x7e]$/.test(c)?c:'U+'+c.codePointAt(0)!.toString(16)).join('')
    page1.drawText(ascii,{x,y,size:Math.min(11,700/Math.max(1,ascii.length)),color:header?rgb(.84,.9,.96):rgb(.15,.2,.28)})
  }
  await fixtureLine(title+'  |  '+subtitle,52,height-88,true)

  let cursorY = height - 150;
  for (const line of bulletLines) {
    await fixtureLine(line,48,cursorY);
    cursorY -= 26;
  }

  // Draw clean anatomical diagram frame box for practicing occlusion & Apple Pencil annotation
  page1.drawRectangle({
    x: 48,
    y: 120,
    width: 499,
    height: 220,
    borderColor: rgb(0.29, 0.44, 0.65),
    borderWidth: 1.5,
    color: rgb(0.96, 0.98, 1),
  });
  page1.drawText('Practice Annotation & Occlusion Zone (Apple Pencil / Pen Layer)', {
    x: 68,
    y: 312,
    size: 11,
    color: rgb(0.29, 0.44, 0.65),
  });
  page1.drawText('Key Structure A: Dorsal Interossei (DAB - Finger Abduction, Deep Ulnar Nerve)', {
    x: 68,
    y: 264,
    size: 10.5,
    color: rgb(0.12, 0.23, 0.37),
  });
  page1.drawText('Key Structure B: Palmar Interossei (PAD - Finger Adduction, Deep Ulnar Nerve)', {
    x: 68,
    y: 228,
    size: 10.5,
    color: rgb(0.12, 0.23, 0.37),
  });
  page1.drawText('Key Structure C: Lumbricals (MCP Flexion + IP Extension; 1-2 Median, 3-4 Ulnar)', {
    x: 68,
    y: 192,
    size: 10.5,
    color: rgb(0.12, 0.23, 0.37),
  });

  const page2 = pdfDoc.addPage([595, 842]);
  page2.drawText('[TEST FIXTURE] Page 2 — Self-Testing Recall & Clinical Correlation', {
    x: 48,
    y: height - 60,
    size: 14,
    color: rgb(0.12, 0.23, 0.37),
  });
  page2.drawText('1. Ulnar nerve injury at wrist (Guyon canal) -> Ulnar claw (4th-5th digits) + weak finger abduction.', {
    x: 48,
    y: height - 110,
    size: 10.5,
    color: rgb(0.18, 0.24, 0.32),
  });
  page2.drawText('2. Ulnar paradox: Proximal elbow lesion produces LESS clawing due to FDP weakness.', {
    x: 48,
    y: height - 142,
    size: 10.5,
    color: rgb(0.18, 0.24, 0.32),
  });
  page2.drawText('3. Use this page to test multi-page zoom, rotation, and PDF ink export.', {
    x: 48,
    y: height - 174,
    size: 10.5,
    color: rgb(0.18, 0.24, 0.32),
  });

  return pdfDoc.save();
}
