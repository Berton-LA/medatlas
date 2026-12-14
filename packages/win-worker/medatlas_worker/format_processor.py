"""MedAtlas Format Processor — PDF (PyMuPDF), PPTX (python-pptx), Video & Online-Only.

- PDF: Preserves original file & page numbers, extracts per-page text, image count, tables,
  and flags image-only scanned pages for optional local OCR.
- PPT/PPTX: Preserves original file, extracts slide-by-slide text & images, and produces an
  iPad-readable PDF preview (via LibreOffice if installed, or crisp PyMuPDF slide-preview PDF).
- Video: Preserves metadata (title, URL, duration), NEVER downloads video, imports legal VTT/SRT only.
- Online-only: Preserves source_url and marks as `online_reading`.
"""

from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

from medatlas_worker.eeclass_models import MaterialType
from medatlas_worker.media_transcript import parse_vtt_or_srt


@dataclass
class ExtractedPage:
    page_num: int
    text: str
    image_count: int = 0
    table_count: int = 0
    needs_local_ocr: bool = False


@dataclass
class ProcessedMaterialResult:
    material_type: MaterialType
    page_count: int
    pages: List[ExtractedPage] = field(default_factory=list)
    page_fingerprints: List[str] = field(default_factory=list)
    ipad_preview_pdf_path: Optional[str] = None
    ocr_recommended_pages: List[int] = field(default_factory=list)
    subtitle_segment_count: int = 0
    warnings: List[str] = field(default_factory=list)


def _page_fingerprint(page: ExtractedPage) -> str:
    import hashlib

    normalized = " ".join(page.text.split())
    raw = f"p{page.page_num}:{normalized}:img={page.image_count}:tbl={page.table_count}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def process_pdf_file(pdf_path: Path) -> ProcessedMaterialResult:
    import pymupdf as fitz  # PyMuPDF

    pages: List[ExtractedPage] = []
    ocr_pages: List[int] = []
    warnings: List[str] = []

    with fitz.open(str(pdf_path)) as doc:
        for idx, page in enumerate(doc, start=1):
            text = (page.get_text("text") or "").strip()
            images = page.get_images(full=False)
            table_count = 0
            try:
                tables = page.find_tables()
                table_count = len(tables.tables) if tables else 0
            except Exception:
                table_count = 0

            needs_ocr = len(text) < 15 and len(images) > 0
            if needs_ocr:
                ocr_pages.append(idx)

            pages.append(
                ExtractedPage(
                    page_num=idx,
                    text=text,
                    image_count=len(images),
                    table_count=table_count,
                    needs_local_ocr=needs_ocr,
                )
            )

    if ocr_pages:
        warnings.append(f"第 {ocr_pages} 頁疑似為掃描圖片，建議於 Windows 本機執行 Tesseract OCR 補齊文字索引。")

    return ProcessedMaterialResult(
        material_type="pdf",
        page_count=len(pages),
        pages=pages,
        page_fingerprints=[_page_fingerprint(p) for p in pages],
        ipad_preview_pdf_path=str(pdf_path),
        ocr_recommended_pages=ocr_pages,
        warnings=warnings,
    )


def _generate_ipad_preview_pdf_from_slides(
    pptx_path: Path, slides: List[ExtractedPage], preview_dir: Path
) -> Optional[str]:
    preview_dir.mkdir(parents=True, exist_ok=True)
    target_pdf = preview_dir / f"{pptx_path.stem}_ipad_preview.pdf"

    # Prefer LibreOffice lossless slide PDF conversion when installed on Windows
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if soffice:
        try:
            subprocess.run(
                [soffice, "--headless", "--convert-to", "pdf", "--outdir", str(preview_dir), str(pptx_path)],
                check=True,
                timeout=60,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            converted = preview_dir / f"{pptx_path.stem}.pdf"
            if converted.is_file():
                return str(converted)
        except Exception:
            pass

    # Fallback: build clean readable iPad PDF preview via PyMuPDF
    try:
        import pymupdf as fitz

        doc = fitz.open()
        for sl in slides:
            page = doc.new_page(width=842, height=595)  # Landscape iPad slide ratio
            header = f"Slide {sl.page_num} — {pptx_path.name} (iPad Preview)"
            page.insert_text((36, 48), header, fontsize=14)
            body_rect = fitz.Rect(36, 72, 806, 560)
            body = sl.text or "(此投影片無純文字，請檢視原檔圖片)"
            page.insert_textbox(body_rect, body, fontsize=11)
        doc.save(str(target_pdf))
        doc.close()
        return str(target_pdf)
    except Exception:
        return None


def process_pptx_file(pptx_path: Path, preview_dir: Path) -> ProcessedMaterialResult:
    from pptx import Presentation

    prs = Presentation(str(pptx_path))
    slides: List[ExtractedPage] = []

    for idx, slide in enumerate(prs.slides, start=1):
        texts: List[str] = []
        img_count = 0
        tbl_count = 0
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False) and shape.text_frame:
                t = shape.text_frame.text.strip()
                if t:
                    texts.append(t)
            if getattr(shape, "has_table", False):
                tbl_count += 1
                for row in shape.table.rows:
                    row_vals = [c.text.strip() for c in row.cells if c.text.strip()]
                    if row_vals:
                        texts.append(" | ".join(row_vals))
            if shape.shape_type == 13:  # MSO_SHAPE_TYPE.PICTURE
                img_count += 1

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            note_txt = slide.notes_slide.notes_text_frame.text.strip()
            if note_txt:
                texts.append(f"[講者備忘] {note_txt}")

        slides.append(
            ExtractedPage(
                page_num=idx,
                text="\n".join(texts),
                image_count=img_count,
                table_count=tbl_count,
                needs_local_ocr=(len(texts) == 0 and img_count > 0),
            )
        )

    preview_pdf = _generate_ipad_preview_pdf_from_slides(pptx_path, slides, preview_dir)
    return ProcessedMaterialResult(
        material_type="pptx",
        page_count=len(slides),
        pages=slides,
        page_fingerprints=[_page_fingerprint(s) for s in slides],
        ipad_preview_pdf_path=preview_pdf,
    )


def process_video_metadata(subtitle_path: Optional[str] = None) -> ProcessedMaterialResult:
    seg_count = 0
    warnings = ["依規則不自動下載影片，僅保存標題、網址與長度。"]
    if subtitle_path and Path(subtitle_path).is_file():
        segs = parse_vtt_or_srt(Path(subtitle_path).read_text(encoding="utf-8"))
        seg_count = len(segs)
    else:
        warnings.append("尚未提供合法字幕檔；保留手動時間點書籤功能。")

    return ProcessedMaterialResult(
        material_type="video",
        page_count=0,
        subtitle_segment_count=seg_count,
        warnings=warnings,
    )


def process_material_file(
    material_type: MaterialType,
    stored_file_path: Optional[Path],
    preview_dir: Path,
    subtitle_path: Optional[str] = None,
) -> ProcessedMaterialResult:
    if material_type == "pdf" and stored_file_path and stored_file_path.is_file():
        return process_pdf_file(stored_file_path)
    if material_type == "pptx" and stored_file_path and stored_file_path.is_file():
        return process_pptx_file(stored_file_path, preview_dir)
    if material_type == "video":
        return process_video_metadata(subtitle_path=subtitle_path)
    if material_type == "online_reading":
        return ProcessedMaterialResult(
            material_type="online_reading",
            page_count=0,
            warnings=["無法下載之教材，已保存原始連結並標示為「線上閱讀」。"],
        )
    return ProcessedMaterialResult(
        material_type=material_type,
        page_count=0,
        warnings=[f"格式 {material_type} 已保留原檔，進階解析待後續轉換工具支援。"],
    )
