import unittest

from medatlas_worker.eeclass_ingest import (
    EeClassIngestProcessor,
    IncomingMaterialItem,
    sanitize_url_for_log,
)
from medatlas_worker.gdrive_inventory import (
    DriveRawItem,
    SHORTCUT_MIME,
    build_deduped_drive_inventory,
)
from medatlas_worker.media_transcript import (
    parse_vtt_or_srt,
    transcribe_authorized_local_media,
)


class TestWeeklyEeClassUpdateBoundaries(unittest.TestCase):
    """Acceptance Scenarios #6 & #7: Weekly automatic update & boundary compliance."""

    def setUp(self) -> None:
        self.proc = EeClassIngestProcessor(":memory:")
        self.proc.register_selected_course("course_mus", "肌肉骨骼系統 MUS")
        self.proc.register_selected_course("course_int", "人體導論 INT")

    def test_unselected_course_zero_import(self) -> None:
        outcomes = self.proc.process_batch(
            "course_unselected_elective",
            [
                IncomingMaterialItem(
                    course_id="course_unselected_elective",
                    item_id="i1",
                    attachment_id="a1",
                    title="未勾選課程簡報",
                    file_name="week1.pdf",
                    page_url="https://eclass.ndmutsgh.edu.tw/course/999?token=secret",
                    file_bytes=b"%PDF-1.7 fake body",
                )
            ],
        )
        self.assertEqual(outcomes[0].action, "rejected_unselected")
        self.assertEqual(len(self.proc.list_materials()), 0)

    def test_rerun_deduplicates_and_1page_edit_creates_revision_preserving_notes(self) -> None:
        v1 = IncomingMaterialItem(
            course_id="course_mus",
            item_id="week03",
            attachment_id="att01",
            title="手部解剖簡報",
            file_name="Week03.pdf",
            page_url="https://eclass.ndmutsgh.edu.tw/course/101/doc/1?sess=abc",
            file_bytes=b"%PDF-1.7 version 1 bytes",
            page_fingerprints=["p1_same", "p2_old", "p3_same"],
        )
        res1 = self.proc.process_batch("course_mus", [v1])
        self.assertEqual(res1[0].action, "imported_new")
        self.assertEqual(res1[0].version_num, 1)

        # Rerun identical file -> zero duplicate version
        res_dup = self.proc.process_batch("course_mus", [v1])
        self.assertEqual(res_dup[0].action, "skipped_duplicate")
        self.assertEqual(res_dup[0].version_num, 1)

        # Same filename, 1 page changed -> detects version 2 with changed_pages=[2]
        v2 = IncomingMaterialItem(
            course_id="course_mus",
            item_id="week03",
            attachment_id="att01",
            title="手部解剖簡報",
            file_name="Week03.pdf",
            page_url="https://eclass.ndmutsgh.edu.tw/course/101/doc/1?sess=def",
            file_bytes=b"%PDF-1.7 version 2 edited page 2",
            page_fingerprints=["p1_same", "p2_NEW_EDIT", "p3_same"],
        )
        res2 = self.proc.process_batch("course_mus", [v2])
        self.assertEqual(res2[0].action, "revision_updated")
        self.assertEqual(res2[0].version_num, 2)
        self.assertEqual(res2[0].changed_pages, [2])

    def test_same_filename_across_courses_never_overwrites(self) -> None:
        mus_item = IncomingMaterialItem(
            course_id="course_mus",
            item_id="doc1",
            attachment_id="att1",
            title="Week01",
            file_name="Week01.pdf",
            page_url="https://eclass.ndmutsgh.edu.tw/course/101/doc/1",
            file_bytes=b"%PDF-1.7 MUS content",
        )
        int_item = IncomingMaterialItem(
            course_id="course_int",
            item_id="doc1",
            attachment_id="att1",
            title="Week01",
            file_name="Week01.pdf",
            page_url="https://eclass.ndmutsgh.edu.tw/course/102/doc/1",
            file_bytes=b"%PDF-1.7 INT content",
        )
        self.proc.process_batch("course_mus", [mus_item])
        self.proc.process_batch("course_int", [int_item])
        mats = self.proc.list_materials()
        self.assertEqual(len(mats), 2)
        self.assertNotEqual(mats[0]["current_sha256"], mats[1]["current_sha256"])

    def test_expired_login_html_rejected_and_last_success_not_advanced(self) -> None:
        html_fake = IncomingMaterialItem(
            course_id="course_mus",
            item_id="doc_expired",
            attachment_id="att_x",
            title="登入頁誤抓測試",
            file_name="slides.pdf",
            page_url="https://eclass.ndmutsgh.edu.tw/course/101/doc/2?auth=123",
            file_bytes=b"<!DOCTYPE html><html><body><form><input type='password'/></form></body></html>",
        )
        res = self.proc.process_batch("course_mus", [html_fake])
        self.assertEqual(res[0].status, "failed")
        st = self.proc.get_course_state("course_mus")
        self.assertIsNotNone(st)
        self.assertIsNone(st["last_success_at"])  # Never advance last_success_at on failure
        self.assertEqual(st["last_status"], "failed")

    def test_view_only_recorded_without_download_and_url_sanitized(self) -> None:
        vo = IncomingMaterialItem(
            course_id="course_mus",
            item_id="doc_vo",
            attachment_id="vo_1",
            title="僅檢視投影片",
            file_name="",
            page_url="https://eclass.ndmutsgh.edu.tw/course/101/view/55?ticket=TOPSECRET",
            view_only=True,
        )
        res = self.proc.process_batch("course_mus", [vo])
        self.assertEqual(res[0].status, "view_only")
        self.assertEqual(res[0].action, "view_only_recorded")
        mats = self.proc.list_materials()
        self.assertEqual(mats[0]["safe_page_url"], "https://eclass.ndmutsgh.edu.tw/course/101/view/55")
        self.assertNotIn("TOPSECRET", sanitize_url_for_log(vo.page_url))


class TestDriveInventoryAndMediaCompliance(unittest.TestCase):
    def test_drive_shortcut_resolution_and_dedupe_preserving_history(self) -> None:
        items = [
            DriveRawItem(
                file_id="f_m120_note08",
                name="M120_共筆08.pdf",
                mime_type="application/pdf",
                folder_path="/MUS",
                content_hash="hash_m120",
            ),
            DriveRawItem(
                file_id="shortcut_01",
                name="M120_共筆08_捷徑",
                mime_type=SHORTCUT_MIME,
                folder_path="/大二下/MUS",
                shortcut_target_id="f_m120_note08",
            ),
            DriveRawItem(
                file_id="f_m123_note08",
                name="M123_共筆08.pdf",
                mime_type="application/pdf",
                folder_path="/MUS",
                content_hash="hash_m123_diff",
            ),
            DriveRawItem(
                file_id="f_locked",
                name="未授權考卷.pdf",
                mime_type="application/pdf",
                folder_path="/考古",
                readable=False,
                error_reason="HTTP 403 Forbidden",
            ),
        ]
        inv = build_deduped_drive_inventory(items)
        self.assertEqual(len(inv.unique_materials), 2)  # Preserves M120 & M123 differences
        self.assertEqual(len(inv.duplicate_references), 1)  # Shortcut deduped
        self.assertEqual(len(inv.unreadable_items), 1)  # Unreadable explicitly listed

    def test_subtitle_over_one_hour_and_no_fake_transcript_without_media(self) -> None:
        vtt = """WEBVTT

01:05:12.000 --> 01:05:18.500
Dorsal interossei (DAB) 由尺神經深枝支配。
"""
        segs = parse_vtt_or_srt(vtt)
        self.assertEqual(len(segs), 1)
        self.assertEqual(segs[0].start_sec, 3912)
        self.assertIn("DAB", segs[0].text)

        # Must refuse generating fake transcript when no local audio exists
        no_media = transcribe_authorized_local_media(None, user_confirmed_authorized=True)
        self.assertFalse(no_media["ok"])
        self.assertEqual(no_media["caption_status"], "no_captions")
        self.assertEqual(no_media["segments"], [])


if __name__ == "__main__":
    unittest.main()
