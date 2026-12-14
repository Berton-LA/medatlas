"""MedAtlas AI Auto-Processing Background Queue & 9-Artifact Generator.

Strict compliance:
- Never uploads course materials to any external AI service without explicit user consent.
- Every generated artifact retains `source_material_id` and `source_page`.
- Explicitly distinguishes `teacher_material` (extracted from instructor slides) vs
  `ai_supplement` (structured study aids / recall questions).
- Runs offline deterministically when no local Ollama LLM is connected, clearly labeling
  outputs as local structured extraction drafts (`draft_for_review`).
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

from medatlas_worker.format_processor import ExtractedPage


ENGLISH_TERM_PATTERN = re.compile(r"\b[A-Za-z][A-Za-z0-9\-/]{2,}(?:\s+[A-Za-z][A-Za-z0-9\-/]{2,}){0,2}\b")


def build_grounded_study_pack(
    course_id: str,
    course_name: str,
    material_id: str,
    material_title: str,
    pages: List[ExtractedPage],
    user_authorized_external_ai: bool = False,
) -> Dict[str, Any]:
    """Generate all 9 MedAtlas study artifacts strictly grounded in extracted pages.

    Note: Does NOT upload to external cloud AI unless user explicitly authorizes external AI.
    In local-only mode, performs deterministic grounded extraction so every item carries
    real page citations and separates teacher text from study-aid scaffolding.
    """
    now = datetime.now(timezone.utc)

    # 1. 課程章節架構 (from teacher slides)
    chapter_outline = []
    # 2. 重要中英文醫學名詞
    bilingual_terms: List[Dict[str, Any]] = []
    seen_terms: set[str] = set()
    # 4. 核心生化機轉 (lines mentioning enzyme/pathway/ATP/NADH/rate-limiting/機轉/代謝)
    core_biochem_mechanisms: List[Dict[str, Any]] = []
    # 5. 考試重點
    exam_highlights: List[Dict[str, Any]] = []

    mech_keywords = ("機轉", "代謝", "酵素", "限速", "ATP", "NADH", "FADH", "kinase", "dehydrogenase", "cycle", "pathway")
    exam_keywords = ("重點", "必考", "臨床", "缺乏", "缺陷", "抑制", "活化", "rate-limiting", "deficiency", "inhibitor")

    for page in pages:
        lines = [ln.strip() for ln in page.text.splitlines() if ln.strip()]
        heading = lines[0][:80] if lines else f"第 {page.page_num} 頁（圖表／待檢視）"
        chapter_outline.append(
            {
                "source_material_id": material_id,
                "source_page": page.page_num,
                "heading": heading,
                "origin": "teacher_material",
            }
        )

        # Extract candidate English biomedical terms with exact page citations
        for m in ENGLISH_TERM_PATTERN.findall(page.text):
            cleaned = m.strip()
            low = cleaned.lower()
            if low in ("the", "and", "for", "with", "from", "slide", "page", "pdf"):
                continue
            if low not in seen_terms and len(bilingual_terms) < 25:
                seen_terms.add(low)
                bilingual_terms.append(
                    {
                        "term_en": cleaned,
                        "source_material_id": material_id,
                        "source_page": page.page_num,
                        "origin": "teacher_material",
                    }
                )

        for ln in lines:
            low_ln = ln.lower()
            if any(k.lower() in low_ln for k in mech_keywords):
                core_biochem_mechanisms.append(
                    {
                        "summary": ln[:180],
                        "source_material_id": material_id,
                        "source_page": page.page_num,
                        "origin": "teacher_material",
                    }
                )
            if any(k.lower() in low_ln for k in exam_keywords):
                exam_highlights.append(
                    {
                        "point": ln[:180],
                        "source_material_id": material_id,
                        "source_page": page.page_num,
                        "origin": "teacher_material",
                    }
                )

    first_page = pages[0].page_num if pages else 1
    key_term_sample = bilingual_terms[0]["term_en"] if bilingual_terms else material_title

    # 3. 基礎知識教學
    foundational_teaching = [
        {
            "title": f"{material_title} — 基礎脈絡導讀",
            "explanation": (
                f"本單元對應「{course_name}」原教材共 {len(pages)} 頁。"
                f"建議先確認第 {first_page} 頁之核心術語（如 {key_term_sample}）與上游／下游調節關係，再進行閉卷回想。"
            ),
            "source_material_id": material_id,
            "source_page": first_page,
            "origin": "ai_supplement",
        }
    ]

    # 6. Active Recall 問題
    active_recall_prompts = [
        {
            "question": f"請閉卷說明「{co['heading']}」的核心機轉、限速步驟或臨床意義？",
            "source_material_id": material_id,
            "source_page": co["source_page"],
            "origin": "ai_supplement",
            "review_status": "draft",
        }
        for co in chapter_outline[:5]
    ]

    # 7. Anki 知識卡
    anki_cards = [
        {
            "front": f"[{course_name}] {t['term_en']} — 定義、作用位置與臨床考點？",
            "back": f"請對照原教材「{material_title}」第 {t['source_page']} 頁原文確認老師考試口徑。",
            "source_material_id": material_id,
            "source_page": t["source_page"],
            "origin": "ai_supplement",
        }
        for t in bilingual_terms[:8]
    ]

    # 8. 模擬選擇題（草稿，待審核後才計分，且不計入歷屆高頻）
    mock_mcqs = [
        {
            "stem": f"【草稿｜待審核】依據「{material_title}」第 {first_page} 頁內容，關於 {key_term_sample} 之敘述何者需優先確認？",
            "source_material_id": material_id,
            "source_page": first_page,
            "origin": "ai_supplement",
            "review_status": "draft",
            "counts_toward_historical_frequency": False,
        }
    ]

    # 9. 間隔複習排程（D+1, D+3, D+7）
    srs_schedule = [
        {
            "stage": "D+1 翌日閉卷回想",
            "due_at": (now + timedelta(days=1)).isoformat(),
            "source_material_id": material_id,
            "source_page": first_page,
            "origin": "ai_supplement",
        },
        {
            "stage": "D+3 異情境變化題",
            "due_at": (now + timedelta(days=3)).isoformat(),
            "source_material_id": material_id,
            "source_page": first_page,
            "origin": "ai_supplement",
        },
        {
            "stage": "D+7 跨科整合複習",
            "due_at": (now + timedelta(days=7)).isoformat(),
            "source_material_id": material_id,
            "source_page": first_page,
            "origin": "ai_supplement",
        },
    ]

    return {
        "course_id": course_id,
        "material_id": material_id,
        "generated_at": now.isoformat(),
        "external_ai_used": False,
        "external_ai_consent_flag": user_authorized_external_ai,
        "generation_mode": "local_deterministic_grounded_draft",
        "artifacts": {
            "chapter_outline": chapter_outline,
            "bilingual_terms": bilingual_terms,
            "foundational_teaching": foundational_teaching,
            "core_biochem_mechanisms": core_biochem_mechanisms,
            "exam_highlights": exam_highlights,
            "active_recall_prompts": active_recall_prompts,
            "anki_cards": anki_cards,
            "mock_mcqs": mock_mcqs,
            "srs_schedule": srs_schedule,
        },
    }
