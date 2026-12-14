"""MedAtlas ee-class Unified Incremental Sync Service & SQLite Persistence.

Implements all 9 incremental sync steps with the exact 15 required fields:
  course_id, course_name, material_id, material_title, material_type, publisher,
  source_url, source_updated_at, first_seen_at, last_checked_at, file_hash,
  file_path, version, sync_status, ai_processing_status

Guarantees:
- Never uses material_title as unique ID (multiple "講義" coexist cleanly).
- Never uses ambiguous display dates ("6 天前", "12-02") as sole update trigger; uses SHA-256.
- Preserves full historical versions and NEVER overwrites student handwritten notes.
- Detects login expiry and stops safely without corrupting state.
- Feeds newly imported/updated materials into the background AI processing queue.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from medatlas_worker.ai_pipeline import build_grounded_study_pack
from medatlas_worker.connectors import MaterialSourceConnector
from medatlas_worker.eeclass_ingest import detect_valid_document_format, sanitize_url_for_log
from medatlas_worker.eeclass_models import SourceMaterialDescriptor, SyncRunSummary
from medatlas_worker.format_processor import process_material_file


class EeClassSyncService:
    def __init__(self, db_path: str | Path, storage_root: str | Path) -> None:
        self.db_path = str(db_path)
        self.storage_root = Path(storage_root)
        self.files_dir = self.storage_root / "materials"
        self.previews_dir = self.storage_root / "ipad_previews"
        self.files_dir.mkdir(parents=True, exist_ok=True)
        self.previews_dir.mkdir(parents=True, exist_ok=True)

        self.conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sync_courses (
                course_id TEXT PRIMARY KEY,
                course_name TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                connector_type TEXT NOT NULL DEFAULT 'LocalFolderConnector',
                local_folder_path TEXT,
                last_sync_at TEXT,
                last_status TEXT
            );

            CREATE TABLE IF NOT EXISTS sync_schedule (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                enabled INTEGER NOT NULL DEFAULT 1,
                frequency TEXT NOT NULL DEFAULT 'daily',
                run_time_local TEXT NOT NULL DEFAULT '07:00',
                external_ai_authorized INTEGER NOT NULL DEFAULT 0,
                campus_browser_authorized INTEGER NOT NULL DEFAULT 0
            );
            INSERT OR IGNORE INTO sync_schedule (id, enabled, frequency, run_time_local)
            VALUES (1, 1, 'daily', '07:00');

            -- Exact 15 required columns for incremental sync
            CREATE TABLE IF NOT EXISTS eeclass_materials (
                course_id TEXT NOT NULL,
                course_name TEXT NOT NULL,
                material_id TEXT NOT NULL,
                material_title TEXT NOT NULL,
                material_type TEXT NOT NULL,
                publisher TEXT NOT NULL,
                source_url TEXT NOT NULL,
                source_updated_at TEXT NOT NULL,
                first_seen_at TEXT NOT NULL,
                last_checked_at TEXT NOT NULL,
                file_hash TEXT,
                file_path TEXT,
                version INTEGER NOT NULL DEFAULT 0,
                sync_status TEXT NOT NULL,
                ai_processing_status TEXT NOT NULL,
                ipad_preview_pdf_path TEXT,
                PRIMARY KEY (course_id, material_id)
            );

            CREATE TABLE IF NOT EXISTS eeclass_material_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                course_id TEXT NOT NULL,
                material_id TEXT NOT NULL,
                version INTEGER NOT NULL,
                file_hash TEXT NOT NULL,
                file_path TEXT NOT NULL,
                ipad_preview_pdf_path TEXT,
                page_count INTEGER NOT NULL DEFAULT 0,
                page_fingerprints_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            -- Student handwritten notes anchored to (course_id, material_id, version, page_num)
            -- NEVER overwritten or deleted when a material updates to version + 1
            CREATE TABLE IF NOT EXISTS student_notes (
                note_id TEXT PRIMARY KEY,
                course_id TEXT NOT NULL,
                material_id TEXT NOT NULL,
                anchored_version INTEGER NOT NULL,
                page_num INTEGER NOT NULL,
                strokes_json TEXT NOT NULL,
                note_text TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_artifacts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                course_id TEXT NOT NULL,
                material_id TEXT NOT NULL,
                version INTEGER NOT NULL,
                status TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sync_runs (
                run_id TEXT PRIMARY KEY,
                course_id TEXT NOT NULL,
                course_name TEXT NOT NULL,
                connector_name TEXT NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT NOT NULL,
                status TEXT NOT NULL,
                summary_json TEXT NOT NULL
            );
            """
        )
        self.conn.commit()

    def close(self) -> None:
        self.conn.close()

    def register_course(
        self,
        course_id: str,
        course_name: str,
        connector_type: str = "LocalFolderConnector",
        local_folder_path: Optional[str] = None,
        enabled: bool = True,
    ) -> None:
        self.conn.execute(
            """
            INSERT INTO sync_courses (course_id, course_name, enabled, connector_type, local_folder_path)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(course_id) DO UPDATE SET
              course_name=excluded.course_name,
              enabled=excluded.enabled,
              connector_type=excluded.connector_type,
              local_folder_path=COALESCE(excluded.local_folder_path, sync_courses.local_folder_path)
            """,
            (course_id, course_name, 1 if enabled else 0, connector_type, local_folder_path),
        )
        self.conn.commit()

    def save_student_note(
        self,
        note_id: str,
        course_id: str,
        material_id: str,
        anchored_version: int,
        page_num: int,
        strokes_json: str,
        note_text: str,
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.conn.execute(
            """
            INSERT OR REPLACE INTO student_notes
              (note_id, course_id, material_id, anchored_version, page_num, strokes_json, note_text, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (note_id, course_id, material_id, anchored_version, page_num, strokes_json, note_text, now),
        )
        self.conn.commit()

    def get_student_notes(self, course_id: str, material_id: str) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM student_notes WHERE course_id = ? AND material_id = ? ORDER BY anchored_version, page_num",
            (course_id, material_id),
        ).fetchall()
        return [dict(r) for r in rows]

    def get_material_versions(self, course_id: str, material_id: str) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM eeclass_material_versions WHERE course_id = ? AND material_id = ? ORDER BY version ASC",
            (course_id, material_id),
        ).fetchall()
        return [dict(r) for r in rows]

    def list_materials(self, course_id: Optional[str] = None) -> List[Dict[str, Any]]:
        if course_id:
            rows = self.conn.execute(
                "SELECT * FROM eeclass_materials WHERE course_id = ? ORDER BY first_seen_at DESC",
                (course_id,),
            ).fetchall()
        else:
            rows = self.conn.execute(
                "SELECT * FROM eeclass_materials ORDER BY course_id, first_seen_at DESC"
            ).fetchall()
        return [dict(r) for r in rows]

    def list_runs(self, limit: int = 20) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT ?", (limit,)
        ).fetchall()
        return [json.loads(r["summary_json"]) for r in rows]

    def get_ai_artifacts(self, course_id: str, material_id: str) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM ai_artifacts WHERE course_id = ? AND material_id = ? ORDER BY version DESC",
            (course_id, material_id),
        ).fetchall()
        out = []
        for r in rows:
            item = dict(r)
            item["payload"] = json.loads(item.pop("payload_json"))
            out.append(item)
        return out

    def get_schedule(self) -> Dict[str, Any]:
        row = self.conn.execute("SELECT * FROM sync_schedule WHERE id = 1").fetchone()
        return dict(row) if row else {}

    def update_schedule(
        self,
        enabled: Optional[bool] = None,
        frequency: Optional[str] = None,
        run_time_local: Optional[str] = None,
        external_ai_authorized: Optional[bool] = None,
        campus_browser_authorized: Optional[bool] = None,
    ) -> Dict[str, Any]:
        cur = self.get_schedule()
        self.conn.execute(
            """
            UPDATE sync_schedule
            SET enabled = ?, frequency = ?, run_time_local = ?,
                external_ai_authorized = ?, campus_browser_authorized = ?
            WHERE id = 1
            """,
            (
                int(enabled) if enabled is not None else cur["enabled"],
                frequency if frequency is not None else cur["frequency"],
                run_time_local if run_time_local is not None else cur["run_time_local"],
                int(external_ai_authorized) if external_ai_authorized is not None else cur["external_ai_authorized"],
                int(campus_browser_authorized) if campus_browser_authorized is not None else cur["campus_browser_authorized"],
            ),
        )
        self.conn.commit()
        return self.get_schedule()

    def _safe_filename(self, desc: SourceMaterialDescriptor, version: int) -> str:
        ext_map = {"pdf": ".pdf", "pptx": ".pptx", "ppt": ".ppt"}
        ext = ext_map.get(desc.material_type, ".bin")
        safe_id = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in desc.material_id)
        return f"{safe_id}_v{version}{ext}"

    def sync_course(
        self,
        course_id: str,
        course_name: str,
        connector: MaterialSourceConnector,
        run_ai_queue_immediately: bool = True,
    ) -> SyncRunSummary:
        run_id = f"run_{uuid.uuid4().hex[:12]}"
        started_at = datetime.now(timezone.utc).isoformat()

        # Verify course is user-selected & enabled
        course_row = self.conn.execute(
            "SELECT * FROM sync_courses WHERE course_id = ? AND enabled = 1", (course_id,)
        ).fetchone()
        if not course_row:
            finished_at = datetime.now(timezone.utc).isoformat()
            summary = SyncRunSummary(
                run_id=run_id,
                course_id=course_id,
                course_name=course_name,
                connector_name=connector.name,
                started_at=started_at,
                finished_at=finished_at,
                status="failed",
                pages_scanned=0,
                new_count=0,
                updated_count=0,
                unchanged_count=0,
                online_only_count=0,
                duplicate_content_skipped=0,
                failed_items=[{"material_id": "__course__", "reason": "課程未勾選或已停用，禁止同步"}],
            )
            self._persist_run(summary)
            return summary

        list_res = connector.list_materials(course_id, course_name)
        if list_res.auth_expired:
            finished_at = datetime.now(timezone.utc).isoformat()
            self.conn.execute(
                "UPDATE sync_courses SET last_status = 'auth_required' WHERE course_id = ?",
                (course_id,),
            )
            summary = SyncRunSummary(
                run_id=run_id,
                course_id=course_id,
                course_name=course_name,
                connector_name=connector.name,
                started_at=started_at,
                finished_at=finished_at,
                status="auth_required",
                pages_scanned=list_res.pages_scanned,
                new_count=0,
                updated_count=0,
                unchanged_count=0,
                online_only_count=0,
                duplicate_content_skipped=0,
                failed_items=[{"material_id": "__auth__", "reason": list_res.error or "登入已過期"}],
                auth_relogin_required=True,
            )
            self._persist_run(summary)
            return summary

        if not list_res.ok:
            finished_at = datetime.now(timezone.utc).isoformat()
            summary = SyncRunSummary(
                run_id=run_id,
                course_id=course_id,
                course_name=course_name,
                connector_name=connector.name,
                started_at=started_at,
                finished_at=finished_at,
                status="failed",
                pages_scanned=list_res.pages_scanned,
                new_count=0,
                updated_count=0,
                unchanged_count=0,
                online_only_count=0,
                duplicate_content_skipped=0,
                failed_items=[{"material_id": "__connector__", "reason": list_res.error or "連線失敗"}],
            )
            self._persist_run(summary)
            return summary

        new_count = 0
        updated_count = 0
        unchanged_count = 0
        online_only_count = 0
        duplicate_content_skipped = 0
        ai_queued_count = 0
        notes_preserved_count = 0
        failed_items: List[Dict[str, str]] = []
        schedule = self.get_schedule()
        ext_ai_consent = bool(schedule.get("external_ai_authorized", 0))

        # Track existing hashes within the same course for SHA-256 duplicate content checks
        existing_hashes_rows = self.conn.execute(
            "SELECT material_id, file_hash FROM eeclass_materials WHERE course_id = ? AND file_hash IS NOT NULL",
            (course_id,),
        ).fetchall()
        hash_to_mat_id = {r["file_hash"]: r["material_id"] for r in existing_hashes_rows}

        for desc in list_res.items:
            now = datetime.now(timezone.utc).isoformat()
            safe_url = sanitize_url_for_log(desc.source_url) or desc.source_url
            existing = self.conn.execute(
                "SELECT * FROM eeclass_materials WHERE course_id = ? AND material_id = ?",
                (course_id, desc.material_id),
            ).fetchone()

            # Non-downloadable / video items (preserve link, mark online_reading or video metadata)
            if not desc.downloadable or desc.material_type in ("video", "online_reading"):
                online_only_count += 1
                status_val = "online_reading" if desc.material_type == "online_reading" else "parsed"
                first_seen = existing["first_seen_at"] if existing else now
                if existing:
                    self.conn.execute(
                        """
                        UPDATE eeclass_materials
                        SET material_title=?, material_type=?, publisher=?, source_url=?,
                            source_updated_at=?, last_checked_at=?, sync_status=?
                        WHERE course_id=? AND material_id=?
                        """,
                        (
                            desc.material_title,
                            desc.material_type,
                            desc.publisher,
                            safe_url,
                            desc.source_updated_at,
                            now,
                            status_val,
                            course_id,
                            desc.material_id,
                        ),
                    )
                else:
                    self.conn.execute(
                        """
                        INSERT INTO eeclass_materials
                          (course_id, course_name, material_id, material_title, material_type, publisher,
                           source_url, source_updated_at, first_seen_at, last_checked_at, file_hash,
                           file_path, version, sync_status, ai_processing_status, ipad_preview_pdf_path)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, 'not_applicable', NULL)
                        """,
                        (
                            course_id,
                            course_name,
                            desc.material_id,
                            desc.material_title,
                            desc.material_type,
                            desc.publisher,
                            safe_url,
                            desc.source_updated_at,
                            first_seen,
                            now,
                            status_val,
                        ),
                    )
                continue

            # Fetch bytes for downloadable file
            raw_bytes, fetch_err = connector.fetch_material_bytes(desc)
            if fetch_err or raw_bytes is None:
                failed_items.append({"material_id": desc.material_id, "reason": fetch_err or "下載失敗"})
                continue

            # Reject login HTML disguised as PDF/PPTX
            if detect_valid_document_format(raw_bytes) is None:
                failed_items.append(
                    {
                        "material_id": desc.material_id,
                        "reason": "檔案格式驗證失敗或為登入 HTML 頁面，已安全拒收",
                    }
                )
                continue

            file_hash = hashlib.sha256(raw_bytes).hexdigest()

            # Case A: Same material_id & identical SHA-256 -> unchanged (even if display text says "6 天前" -> "7 天前")
            if existing and existing["file_hash"] == file_hash:
                unchanged_count += 1
                self.conn.execute(
                    """
                    UPDATE eeclass_materials
                    SET material_title=?, publisher=?, source_updated_at=?, last_checked_at=?, sync_status='unchanged'
                    WHERE course_id=? AND material_id=?
                    """,
                    (
                        desc.material_title,
                        desc.publisher,
                        desc.source_updated_at,
                        now,
                        course_id,
                        desc.material_id,
                    ),
                )
                continue

            # Case B: Brand-new material_id whose SHA-256 already exists in this course -> dedupe skip!
            if not existing and file_hash in hash_to_mat_id:
                duplicate_content_skipped += 1
                continue

            # Case C: New material OR existing material with modified content -> increment version, preserve old file & notes
            prev_version = int(existing["version"]) if existing else 0
            next_version = prev_version + 1
            course_storage = self.files_dir / course_id
            course_storage.mkdir(parents=True, exist_ok=True)
            stored_path = course_storage / self._safe_filename(desc, next_version)
            stored_path.write_bytes(raw_bytes)

            # Parse PDF/PPTX & generate iPad preview
            parsed = process_material_file(
                desc.material_type,
                stored_path,
                self.previews_dir / course_id,
                subtitle_path=desc.subtitle_path,
            )

            # Count existing student notes preserved untouched
            if prev_version > 0:
                preserved = self.conn.execute(
                    "SELECT COUNT(*) AS cnt FROM student_notes WHERE course_id = ? AND material_id = ?",
                    (course_id, desc.material_id),
                ).fetchone()
                notes_preserved_count += int(preserved["cnt"]) if preserved else 0

            first_seen = existing["first_seen_at"] if existing else now
            ai_status = "queued"
            ai_queued_count += 1

            self.conn.execute(
                """
                INSERT INTO eeclass_materials
                  (course_id, course_name, material_id, material_title, material_type, publisher,
                   source_url, source_updated_at, first_seen_at, last_checked_at, file_hash,
                   file_path, version, sync_status, ai_processing_status, ipad_preview_pdf_path)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'parsed', ?, ?)
                ON CONFLICT(course_id, material_id) DO UPDATE SET
                  material_title=excluded.material_title,
                  material_type=excluded.material_type,
                  publisher=excluded.publisher,
                  source_url=excluded.source_url,
                  source_updated_at=excluded.source_updated_at,
                  last_checked_at=excluded.last_checked_at,
                  file_hash=excluded.file_hash,
                  file_path=excluded.file_path,
                  version=excluded.version,
                  sync_status='parsed',
                  ai_processing_status=excluded.ai_processing_status,
                  ipad_preview_pdf_path=excluded.ipad_preview_pdf_path
                """,
                (
                    course_id,
                    course_name,
                    desc.material_id,
                    desc.material_title,
                    desc.material_type,
                    desc.publisher,
                    safe_url,
                    desc.source_updated_at,
                    first_seen,
                    now,
                    file_hash,
                    str(stored_path),
                    next_version,
                    ai_status,
                    parsed.ipad_preview_pdf_path,
                ),
            )
            self.conn.execute(
                """
                INSERT INTO eeclass_material_versions
                  (course_id, material_id, version, file_hash, file_path, ipad_preview_pdf_path,
                   page_count, page_fingerprints_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    course_id,
                    desc.material_id,
                    next_version,
                    file_hash,
                    str(stored_path),
                    parsed.ipad_preview_pdf_path,
                    parsed.page_count,
                    json.dumps(parsed.page_fingerprints),
                    now,
                ),
            )
            hash_to_mat_id[file_hash] = desc.material_id

            if prev_version == 0:
                new_count += 1
            else:
                updated_count += 1

            # Background AI queue processing (strictly local grounded draft unless external AI authorized)
            if run_ai_queue_immediately:
                study_pack = build_grounded_study_pack(
                    course_id=course_id,
                    course_name=course_name,
                    material_id=desc.material_id,
                    material_title=desc.material_title,
                    pages=parsed.pages,
                    user_authorized_external_ai=ext_ai_consent,
                )
                self.conn.execute(
                    """
                    INSERT INTO ai_artifacts (course_id, material_id, version, status, payload_json, created_at)
                    VALUES (?, ?, ?, 'completed', ?, ?)
                    """,
                    (course_id, desc.material_id, next_version, json.dumps(study_pack, ensure_ascii=False), now),
                )
                self.conn.execute(
                    "UPDATE eeclass_materials SET ai_processing_status = 'completed' WHERE course_id = ? AND material_id = ?",
                    (course_id, desc.material_id),
                )

        finished_at = datetime.now(timezone.utc).isoformat()
        run_status = "partial_failure" if failed_items else "success"
        if not failed_items:
            self.conn.execute(
                "UPDATE sync_courses SET last_sync_at = ?, last_status = 'success' WHERE course_id = ?",
                (finished_at, course_id),
            )
        else:
            self.conn.execute(
                "UPDATE sync_courses SET last_status = 'partial_failure' WHERE course_id = ?",
                (course_id,),
            )

        summary = SyncRunSummary(
            run_id=run_id,
            course_id=course_id,
            course_name=course_name,
            connector_name=connector.name,
            started_at=started_at,
            finished_at=finished_at,
            status=run_status,
            pages_scanned=list_res.pages_scanned,
            new_count=new_count,
            updated_count=updated_count,
            unchanged_count=unchanged_count,
            online_only_count=online_only_count,
            duplicate_content_skipped=duplicate_content_skipped,
            failed_items=failed_items,
            auth_relogin_required=False,
            notes_preserved_count=notes_preserved_count,
            ai_queued_count=ai_queued_count,
        )
        self._persist_run(summary)
        return summary

    def _persist_run(self, summary: SyncRunSummary) -> None:
        self.conn.execute(
            """
            INSERT INTO sync_runs
              (run_id, course_id, course_name, connector_name, started_at, finished_at, status, summary_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                summary.run_id,
                summary.course_id,
                summary.course_name,
                summary.connector_name,
                summary.started_at,
                summary.finished_at,
                summary.status,
                json.dumps(summary.to_dict(), ensure_ascii=False),
            ),
        )
        self.conn.commit()
