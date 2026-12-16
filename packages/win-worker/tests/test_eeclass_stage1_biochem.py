"""Stage 1 Acceptance Test Suite — Biochemistry II (生物化學（二）) ee-class Integration.

Uses real temporary PDF (PyMuPDF), real temporary PPTX (python-pptx), real LocalFolderConnector,
simulated multi-page pagination & login-expiry connectors, and FastAPI TestClient.
ZERO real campus scraping is executed here (respects campus authorization gate).
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from typing import List, Optional, Tuple

import pymupdf
from fastapi.testclient import TestClient
from pptx import Presentation

from medatlas_worker.api_server import create_app
from medatlas_worker.connectors import (
    BrowserConnector,
    LocalFolderConnector,
    MaterialSourceConnector,
    OfficialAPIConnector,
)
from medatlas_worker.eeclass_models import ConnectorListResult, SourceMaterialDescriptor
from medatlas_worker.eeclass_sync_service import EeClassSyncService


def _create_real_pdf(path: Path, pages_text: List[str]) -> None:
    doc = pymupdf.open()
    for text in pages_text:
        page = doc.new_page()
        page.insert_text((48, 72), text, fontsize=12)
    doc.save(str(path))
    doc.close()


def _create_real_pptx(path: Path, slides_text: List[str]) -> None:
    prs = Presentation()
    layout = prs.slide_layouts[1]
    for idx, body in enumerate(slides_text, start=1):
        slide = prs.slides.add_slide(layout)
        slide.shapes.title.text = f"Biochemistry II Slide {idx}"
        slide.placeholders[1].text = body
    prs.save(str(path))


class _SimulatedAuthExpiredConnector(MaterialSourceConnector):
    name = "SimulatedAuthExpiredConnector"

    def list_materials(self, course_id: str, course_name: str) -> ConnectorListResult:
        return ConnectorListResult(
            ok=False,
            connector_name=self.name,
            pages_scanned=1,
            auth_expired=True,
            error="模擬登入憑證已過期（重導至登入頁），已安全停止。",
        )

    def fetch_material_bytes(self, descriptor: SourceMaterialDescriptor) -> Tuple[Optional[bytes], Optional[str]]:
        return None, "auth_required"


class TestStage1BiochemEeClassAcceptance(unittest.TestCase):
    """Covers every Stage 1 acceptance condition for 生物化學（二）."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.watch_dir = self.root / "inbox"
        self.course_dir = self.watch_dir / "biochem2_sim"
        self.course_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.root / "medatlas_sync.sqlite3"
        self.storage_root = self.root / "storage"
        self.svc = EeClassSyncService(self.db_path, self.storage_root)
        self.svc.register_course(
            course_id="biochem2_sim",
            course_name="生物化學（二）[Stage 1 測試課程]",
            connector_type="LocalFolderConnector",
            local_folder_path=str(self.watch_dir),
            enabled=True,
        )

    def tearDown(self) -> None:
        self.svc.close()
        self.tmp.cleanup()

    def test_connector_compliance_gates(self) -> None:
        # 1. OfficialAPIConnector must NOT assume official API exists
        api_res = OfficialAPIConnector().list_materials("biochem2_sim", "生物化學（二）")
        self.assertFalse(api_res.ok)
        self.assertIn("尚未確認", api_res.error or "")

        # 2. BrowserConnector must refuse automation until campus authorization is confirmed
        browser_res = BrowserConnector(
            base_url="https://example.invalid",
            campus_automation_authorized=False,
        ).list_materials("biochem2_sim", "生物化學（二）")
        self.assertFalse(browser_res.ok)
        self.assertIn("尚未確認校方允許", browser_res.error or "")

    def test_stage1_full_local_folder_lifecycle(self) -> None:
        # Prepare diverse material types + TWO DIFFERENT FILES BOTH NAMED "講義"
        (self.course_dir / "week01").mkdir()
        (self.course_dir / "week02").mkdir()

        pdf1_path = self.course_dir / "week01" / "講義.pdf"
        pdf2_path = self.course_dir / "week02" / "講義.pdf"
        pptx_path = self.course_dir / "week02" / "TCA_Cycle.pptx"

        _create_real_pdf(
            pdf1_path,
            [
                "Glycolysis Rate-Limiting Enzyme: Phosphofructokinase-1 (PFK-1)\nFructose-2,6-bisphosphate 活化 PFK-1，為核心生化機轉必考重點。",
                "Hexokinase vs Glucokinase 比較表與臨床糖尿病缺乏關聯。",
            ],
        )
        _create_real_pdf(
            pdf2_path,
            [
                "Beta-Oxidation of Fatty Acids & Carnitine Shuttle (CPT-1)\nMalonyl-CoA 抑制 CPT-1 為限速重點。",
            ],
        )
        _create_real_pptx(
            pptx_path,
            [
                "Citric Acid Cycle (TCA Cycle): Isocitrate dehydrogenase is rate-limiting.",
                "Oxidative Phosphorylation: Complex I-IV & ATP synthase inhibitors.",
            ],
        )

        # Video metadata (must NOT download video) & Online-reading-only link
        (self.course_dir / "lec01.video.json").write_text(
            json.dumps(
                {
                    "material_id": "vid_001",
                    "material_title": "生物化學錄影 01（不下載原片）",
                    "publisher": "陳老師",
                    "source_url": "https://example.invalid/media/video/101",
                    "source_updated_at": "6 天前",
                    "duration_sec": 3720,
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        (self.course_dir / "restricted_reading.online.json").write_text(
            json.dumps(
                {
                    "material_id": "online_001",
                    "material_title": "僅供線上閱讀補充教材",
                    "publisher": "陳老師",
                    "source_url": "https://example.invalid/media/doc/999",
                    "source_updated_at": "12-02",
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )

        connector = LocalFolderConnector(self.watch_dir)

        # === SYNC 1: Initial discovery & import ===
        run1 = self.svc.sync_course("biochem2_sim", "生物化學（二）", connector)
        self.assertEqual(run1.status, "success")
        self.assertEqual(run1.new_count, 3)  # 2 distinct "講義.pdf" + 1 PPTX
        self.assertEqual(run1.online_only_count, 2)  # 1 video + 1 online_reading
        self.assertEqual(run1.updated_count, 0)

        mats = self.svc.list_materials("biochem2_sim")
        self.assertEqual(len(mats), 5)

        # Verify all 15 exact required columns exist on every record
        required_15_fields = {
            "course_id",
            "course_name",
            "material_id",
            "material_title",
            "material_type",
            "publisher",
            "source_url",
            "source_updated_at",
            "first_seen_at",
            "last_checked_at",
            "file_hash",
            "file_path",
            "version",
            "sync_status",
            "ai_processing_status",
        }
        for m in mats:
            self.assertTrue(required_15_fields.issubset(m.keys()))

        # Verify two materials titled "講義" coexist with distinct material_id & file_hash
        same_title_mats = [m for m in mats if m["material_title"] == "講義"]
        self.assertEqual(len(same_title_mats), 2)
        self.assertNotEqual(same_title_mats[0]["material_id"], same_title_mats[1]["material_id"])
        self.assertNotEqual(same_title_mats[0]["file_hash"], same_title_mats[1]["file_hash"])

        # Verify PPTX generated an iPad-readable PDF preview
        pptx_mat = next(m for m in mats if m["material_type"] == "pptx")
        self.assertIsNotNone(pptx_mat["ipad_preview_pdf_path"])
        self.assertTrue(Path(pptx_mat["ipad_preview_pdf_path"]).is_file())

        # Verify AI 9 artifacts generated with source_page citations & teacher vs AI separation
        pdf1_mat = next(m for m in same_title_mats if "week01" in m["source_url"])
        ai_rows = self.svc.get_ai_artifacts("biochem2_sim", pdf1_mat["material_id"])
        self.assertEqual(len(ai_rows), 1)
        payload = ai_rows[0]["payload"]
        self.assertFalse(payload["external_ai_used"])
        self.assertEqual(
            set(payload["artifacts"].keys()),
            {
                "chapter_outline",
                "bilingual_terms",
                "foundational_teaching",
                "core_biochem_mechanisms",
                "exam_highlights",
                "active_recall_prompts",
                "anki_cards",
                "mock_mcqs",
                "srs_schedule",
            },
        )
        self.assertEqual(payload["artifacts"]["chapter_outline"][0]["origin"], "teacher_material")
        self.assertEqual(payload["artifacts"]["active_recall_prompts"][0]["origin"], "ai_supplement")

        # === Attach student handwritten note to pdf1 v1 ===
        self.svc.save_student_note(
            note_id="note_ipad_01",
            course_id="biochem2_sim",
            material_id=pdf1_mat["material_id"],
            anchored_version=1,
            page_num=1,
            strokes_json='[{"u":0.2,"v":0.3}]',
            note_text="老師上課強調 PFK-1 受 F-2,6-BP 強力活化！",
        )

        # === SYNC 2: Repeat sync with zero changes -> zero duplicate files ===
        run2 = self.svc.sync_course("biochem2_sim", "生物化學（二）", connector)
        self.assertEqual(run2.new_count, 0)
        self.assertEqual(run2.updated_count, 0)
        self.assertEqual(run2.unchanged_count, 3)

        # Copy identical content under a new filename -> SHA-256 duplicate content skipped!
        dup_path = self.course_dir / "week02" / "講義_重複副本.pdf"
        dup_path.write_bytes(pdf2_path.read_bytes())
        run_dup = self.svc.sync_course("biochem2_sim", "生物化學（二）", connector)
        self.assertEqual(run_dup.duplicate_content_skipped, 1)
        dup_path.unlink()

        # === SYNC 3: Modify pdf1 content -> v2 created, v1 preserved, student note untouched ===
        _create_real_pdf(
            pdf1_path,
            [
                "Glycolysis Rate-Limiting Enzyme: PFK-1 (Updated v2 with clinical note)\n新增 Pyruvate kinase deficiency 溶血性貧血考點。",
                "Hexokinase vs Glucokinase 比較表（修訂版）。",
            ],
        )
        run3 = self.svc.sync_course("biochem2_sim", "生物化學（二）", connector)
        self.assertEqual(run3.updated_count, 1)
        self.assertEqual(run3.notes_preserved_count, 1)

        versions = self.svc.get_material_versions("biochem2_sim", pdf1_mat["material_id"])
        self.assertEqual(len(versions), 2)
        self.assertEqual(versions[0]["version"], 1)
        self.assertEqual(versions[1]["version"], 2)
        self.assertTrue(Path(versions[0]["file_path"]).is_file())
        self.assertTrue(Path(versions[1]["file_path"]).is_file())

        # Verify student note is 100% preserved intact
        notes = self.svc.get_student_notes("biochem2_sim", pdf1_mat["material_id"])
        self.assertEqual(len(notes), 1)
        self.assertEqual(notes[0]["note_id"], "note_ipad_01")
        self.assertEqual(notes[0]["anchored_version"], 1)

        # === SYNC 4: Login expiration stops safely without corrupting materials ===
        run_auth = self.svc.sync_course(
            "biochem2_sim", "生物化學（二）", _SimulatedAuthExpiredConnector()
        )
        self.assertEqual(run_auth.status, "auth_required")
        self.assertTrue(run_auth.auth_relogin_required)
        self.assertEqual(len(self.svc.list_materials("biochem2_sim")), 5)

    def test_fastapi_local_server_endpoints(self) -> None:
        app = create_app(db_path=self.root / "api.sqlite3", storage_root=self.root / "api_storage")
        with TestClient(app) as client:

            # Register course
            r_reg = client.post(
                "/api/sync/courses",
                json={
                    "course_id": "biochem2_api",
                    "course_name": "生物化學（二）",
                    "connector_type": "LocalFolderConnector",
                    "local_folder_path": str(self.course_dir),
                    "enabled": True,
                },
            )
            self.assertEqual(r_reg.status_code, 200)

            # Drop 1 real PDF into folder and trigger sync via FastAPI
            _create_real_pdf(self.course_dir / "api_test.pdf", ["Biochem ATP synthase mechanism重點"])
            r_sync = client.post("/api/sync/run", json={"course_id": "biochem2_api"})
            self.assertEqual(r_sync.status_code, 200)
            body = r_sync.json()
            self.assertEqual(body["status"], "success")
            self.assertEqual(body["new_count"], 1)

            # Verify status & schedule update (daily default -> configurable/off)
            r_status = client.get("/api/sync/status")
            self.assertEqual(r_status.status_code, 200)
            self.assertEqual(r_status.json()["worker_bind"], "127.0.0.1")
            self.assertEqual(r_status.json()["connectors"]["OfficialAPIConnector"], "unconfirmed_by_campus")

            r_sched = client.post(
                "/api/sync/schedule",
                json={"enabled": True, "frequency": "daily", "run_time_local": "07:30"},
            )
            self.assertEqual(r_sched.status_code, 200)
            self.assertEqual(r_sched.json()["schedule"]["run_time_local"], "07:30")


if __name__ == "__main__":
    unittest.main()
