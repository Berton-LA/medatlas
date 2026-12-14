"""MedAtlas ee-class Integration — Core Data Models (Exact 15-field Schema + Reports)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Literal, Optional


MaterialType = Literal["pdf", "pptx", "ppt", "video", "online_reading", "other"]

SyncStatus = Literal[
    "discovered",
    "downloaded",
    "parsed",
    "unchanged",
    "online_reading",
    "auth_required",
    "failed",
]

AiProcessingStatus = Literal[
    "not_applicable",
    "queued",
    "processing",
    "completed",
    "blocked_no_consent",
    "offline_deferred",
    "failed",
]


@dataclass
class SourceMaterialDescriptor:
    """Metadata discovered from a connector before downloading binary content."""

    course_id: str
    course_name: str
    material_id: str  # Stable ID (e.g. ee-class doc ID or local relative ID; NEVER title alone)
    material_title: str
    material_type: MaterialType
    publisher: str
    source_url: str
    source_updated_at: str  # Raw display string e.g. "6 天前" or "12-02" (display only!)
    downloadable: bool = True
    local_source_path: Optional[str] = None
    video_duration_sec: Optional[int] = None
    subtitle_path: Optional[str] = None
    week_or_unit: Optional[str] = None


@dataclass
class MaterialRecord:
    """Exact 15-field persistent schema required for ee-class incremental sync."""

    course_id: str
    course_name: str
    material_id: str
    material_title: str
    material_type: MaterialType
    publisher: str
    source_url: str
    source_updated_at: str
    first_seen_at: str
    last_checked_at: str
    file_hash: Optional[str]
    file_path: Optional[str]
    version: int
    sync_status: SyncStatus
    ai_processing_status: AiProcessingStatus


@dataclass
class ConnectorListResult:
    ok: bool
    connector_name: str
    items: List[SourceMaterialDescriptor] = field(default_factory=list)
    pages_scanned: int = 1
    auth_expired: bool = False
    error: Optional[str] = None


@dataclass
class SyncRunSummary:
    run_id: str
    course_id: str
    course_name: str
    connector_name: str
    started_at: str
    finished_at: str
    status: Literal["success", "partial_failure", "auth_required", "failed"]
    pages_scanned: int
    new_count: int
    updated_count: int
    unchanged_count: int
    online_only_count: int
    duplicate_content_skipped: int
    failed_items: List[Dict[str, str]] = field(default_factory=list)
    auth_relogin_required: bool = False
    notes_preserved_count: int = 0
    ai_queued_count: int = 0

    def to_dict(self) -> Dict[str, Any]:
        return {
            "run_id": self.run_id,
            "course_id": self.course_id,
            "course_name": self.course_name,
            "connector_name": self.connector_name,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "status": self.status,
            "pages_scanned": self.pages_scanned,
            "new_count": self.new_count,
            "updated_count": self.updated_count,
            "unchanged_count": self.unchanged_count,
            "online_only_count": self.online_only_count,
            "duplicate_content_skipped": self.duplicate_content_skipped,
            "failed_items": self.failed_items,
            "auth_relogin_required": self.auth_relogin_required,
            "notes_preserved_count": self.notes_preserved_count,
            "ai_queued_count": self.ai_queued_count,
        }
