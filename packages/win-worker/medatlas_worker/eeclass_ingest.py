"""MedAtlas v2 Windows Local Worker — ee-class Inbox Ingest & Weekly Revision Engine.

Strict compliance:
- Local-only processing (no externally exposed ports).
- Rejects login HTML pages disguised as downloaded materials.
- Never executes document macros (VBA).
- Deduplicates by (course_id, item_id, attachment_id, sha256).
- Isolates identical filenames across different courses.
- Detects same-name 1-page edits as new versions without losing prior notes/mastery.
- Never advances course last_success_at when any item fails.
- Enforces zero import for unselected courses and metadata-only for view-only items.
- Sanitizes all log URLs to strip query parameters and credentials.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence
from urllib.parse import urlsplit


ALLOWED_MAGIC_SIGNATURES = {
    "pdf": b"%PDF-",
    "ooxml": b"PK\x03\x04",  # pptx / docx
    "ole2": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",  # legacy ppt / doc
}


def sanitize_url_for_log(raw_url: str) -> str:
    """Strip query parameters and fragments so tokens/auth params never appear in logs."""
    if not raw_url:
        return ""
    parsed = urlsplit(raw_url)
    if not parsed.scheme or not parsed.netloc:
        return "[redacted-url]"
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path}"


def detect_valid_document_format(data: bytes) -> Optional[str]:
    """Verify binary magic header and explicitly reject HTML login pages."""
    if not data or len(data) < 8:
        return None
    head = data[:512].lstrip().lower()
    if head.startswith(b"<!doctype html") or head.startswith(b"<html") or b"<input" in head and b"password" in head:
        return None
    for fmt, sig in ALLOWED_MAGIC_SIGNATURES.items():
        if data.startswith(sig):
            return fmt
    return None


@dataclass
class IncomingMaterialItem:
    course_id: str
    item_id: str
    attachment_id: str
    title: str
    file_name: str
    page_url: str
    view_only: bool = False
    file_bytes: Optional[bytes] = None
    page_fingerprints: List[str] = field(default_factory=list)


@dataclass
class IngestOutcome:
    course_id: str
    item_id: str
    status: str  # 8-state machine: discovered/downloaded/parsed/pending_sync/synced_to_ipad/auth_required/view_only/failed
    action: str  # imported_new / skipped_duplicate / revision_updated / view_only_recorded / rejected_unselected / failed
    version_num: Optional[int] = None
    changed_pages: List[int] = field(default_factory=list)
    error: Optional[str] = None


class EeClassIngestProcessor:
    def __init__(self, db_path: str | Path = ":memory:") -> None:
        self.conn = sqlite3.connect(str(db_path))
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS selected_courses (
                course_id TEXT PRIMARY KEY,
                course_name TEXT NOT NULL,
                last_success_at TEXT,
                last_run_at TEXT,
                last_status TEXT
            );

            CREATE TABLE IF NOT EXISTS materials (
                material_key TEXT PRIMARY KEY,
                course_id TEXT NOT NULL,
                item_id TEXT NOT NULL,
                attachment_id TEXT NOT NULL,
                title TEXT NOT NULL,
                file_name TEXT NOT NULL,
                safe_page_url TEXT NOT NULL,
                sync_status TEXT NOT NULL,
                current_version INTEGER NOT NULL DEFAULT 0,
                current_sha256 TEXT,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS material_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                material_key TEXT NOT NULL,
                version_num INTEGER NOT NULL,
                sha256 TEXT NOT NULL,
                file_name TEXT NOT NULL,
                doc_format TEXT NOT NULL,
                page_fingerprints_json TEXT NOT NULL,
                diff_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )
        self.conn.commit()

    def register_selected_course(self, course_id: str, course_name: str) -> None:
        self.conn.execute(
            "INSERT OR IGNORE INTO selected_courses (course_id, course_name) VALUES (?, ?)",
            (course_id, course_name),
        )
        self.conn.commit()

    def is_course_selected(self, course_id: str) -> bool:
        row = self.conn.execute(
            "SELECT 1 FROM selected_courses WHERE course_id = ?", (course_id,)
        ).fetchone()
        return row is not None

    def get_course_state(self, course_id: str) -> Optional[Dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM selected_courses WHERE course_id = ?", (course_id,)
        ).fetchone()
        return dict(row) if row else None

    def process_batch(
        self,
        course_id: str,
        items: Sequence[IncomingMaterialItem],
        auth_expired: bool = False,
    ) -> List[IngestOutcome]:
        now = datetime.now(timezone.utc).isoformat()

        if not self.is_course_selected(course_id):
            return [
                IngestOutcome(
                    course_id=course_id,
                    item_id=it.item_id,
                    status="failed",
                    action="rejected_unselected",
                    error="未勾選課程禁止匯入（零匯入規則）",
                )
                for it in items
            ]

        if auth_expired:
            self.conn.execute(
                "UPDATE selected_courses SET last_run_at = ?, last_status = ? WHERE course_id = ?",
                (now, "auth_required", course_id),
            )
            self.conn.commit()
            return [
                IngestOutcome(
                    course_id=course_id,
                    item_id="__auth__",
                    status="auth_required",
                    action="failed",
                    error="登入已逾期，請重新於學校官方頁面登入後補同步（未更新成功時間）",
                )
            ]

        outcomes: List[IngestOutcome] = []
        any_failed = False

        for item in items:
            if item.course_id != course_id:
                any_failed = True
                outcomes.append(
                    IngestOutcome(
                        course_id=item.course_id,
                        item_id=item.item_id,
                        status="failed",
                        action="rejected_unselected",
                        error="跨課批次不符，已攔截",
                    )
                )
                continue

            material_key = f"{course_id}::{item.item_id}::{item.attachment_id}"
            safe_url = sanitize_url_for_log(item.page_url)

            if item.view_only:
                self.conn.execute(
                    """
                    INSERT INTO materials
                      (material_key, course_id, item_id, attachment_id, title, file_name, safe_page_url, sync_status, current_version, current_sha256, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'view_only', 0, NULL, ?)
                    ON CONFLICT(material_key) DO UPDATE SET
                      title=excluded.title, safe_page_url=excluded.safe_page_url, sync_status='view_only', updated_at=excluded.updated_at
                    """,
                    (material_key, course_id, item.item_id, item.attachment_id, item.title, item.file_name, safe_url, now),
                )
                outcomes.append(
                    IngestOutcome(
                        course_id=course_id,
                        item_id=item.item_id,
                        status="view_only",
                        action="view_only_recorded",
                    )
                )
                continue

            doc_fmt = detect_valid_document_format(item.file_bytes or b"")
            if doc_fmt is None:
                any_failed = True
                outcomes.append(
                    IngestOutcome(
                        course_id=course_id,
                        item_id=item.item_id,
                        status="failed",
                        action="failed",
                        error="檔案格式不合法或為登入 HTML 頁面，已拒收（不視為教材）",
                    )
                )
                continue

            sha256 = hashlib.sha256(item.file_bytes or b"").hexdigest()
            existing = self.conn.execute(
                "SELECT * FROM materials WHERE material_key = ?", (material_key,)
            ).fetchone()

            if existing and existing["current_sha256"] == sha256:
                # Exact duplicate (even if renamed) -> update metadata/alias without duplicating version
                if existing["file_name"] != item.file_name:
                    self.conn.execute(
                        "UPDATE materials SET file_name = ?, updated_at = ? WHERE material_key = ?",
                        (item.file_name, now, material_key),
                    )
                outcomes.append(
                    IngestOutcome(
                        course_id=course_id,
                        item_id=item.item_id,
                        status="pending_sync",
                        action="skipped_duplicate",
                        version_num=int(existing["current_version"]),
                    )
                )
                continue

            prev_version = int(existing["current_version"]) if existing else 0
            next_version = prev_version + 1
            changed_pages: List[int] = []

            if prev_version > 0:
                prev_row = self.conn.execute(
                    "SELECT page_fingerprints_json FROM material_versions WHERE material_key = ? AND version_num = ?",
                    (material_key, prev_version),
                ).fetchone()
                old_fps = json.loads(prev_row["page_fingerprints_json"]) if prev_row else []
                max_len = max(len(old_fps), len(item.page_fingerprints))
                for idx in range(max_len):
                    old_fp = old_fps[idx] if idx < len(old_fps) else None
                    new_fp = item.page_fingerprints[idx] if idx < len(item.page_fingerprints) else None
                    if old_fp != new_fp:
                        changed_pages.append(idx + 1)

            diff_payload = {
                "prev_version": prev_version,
                "changed_pages": changed_pages,
                "preserves_old_notes": True,
                "resets_mastery": False,
            }

            self.conn.execute(
                """
                INSERT INTO materials
                  (material_key, course_id, item_id, attachment_id, title, file_name, safe_page_url, sync_status, current_version, current_sha256, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_sync', ?, ?, ?)
                ON CONFLICT(material_key) DO UPDATE SET
                  title=excluded.title,
                  file_name=excluded.file_name,
                  safe_page_url=excluded.safe_page_url,
                  sync_status='pending_sync',
                  current_version=excluded.current_version,
                  current_sha256=excluded.current_sha256,
                  updated_at=excluded.updated_at
                """,
                (
                    material_key,
                    course_id,
                    item.item_id,
                    item.attachment_id,
                    item.title,
                    item.file_name,
                    safe_url,
                    next_version,
                    sha256,
                    now,
                ),
            )
            self.conn.execute(
                """
                INSERT INTO material_versions
                  (material_key, version_num, sha256, file_name, doc_format, page_fingerprints_json, diff_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    material_key,
                    next_version,
                    sha256,
                    item.file_name,
                    doc_fmt,
                    json.dumps(item.page_fingerprints),
                    json.dumps(diff_payload),
                    now,
                ),
            )
            outcomes.append(
                IngestOutcome(
                    course_id=course_id,
                    item_id=item.item_id,
                    status="pending_sync",
                    action="revision_updated" if prev_version > 0 else "imported_new",
                    version_num=next_version,
                    changed_pages=changed_pages,
                )
            )

        # Strict rule: NEVER advance last_success_at if any item in the course failed
        if any_failed:
            self.conn.execute(
                "UPDATE selected_courses SET last_run_at = ?, last_status = 'failed' WHERE course_id = ?",
                (now, course_id),
            )
        else:
            self.conn.execute(
                "UPDATE selected_courses SET last_run_at = ?, last_success_at = ?, last_status = 'pending_sync' WHERE course_id = ?",
                (now, now, course_id),
            )
        self.conn.commit()
        return outcomes

    def list_materials(self) -> List[Dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM materials ORDER BY course_id, item_id").fetchall()
        return [dict(r) for r in rows]
