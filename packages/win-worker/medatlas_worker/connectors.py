"""MedAtlas ee-class Independent Data Source Connectors.

Three cleanly separated connector implementations sharing one interface:
1. OfficialAPIConnector  — Honest unconfirmed stub; NEVER assumes official campus API exists.
2. LocalFolderConnector  — Fully implemented & tested first; supports PDF, PPT/PPTX, video links,
                           online-only reading links, duplicate titles ("講義"), and optional metadata manifests.
3. BrowserConnector      — Compliant Playwright connector gated behind explicit campus authorization;
                           never stores plaintext passwords, stops safely on login expiry, handles pagination,
                           never plays videos or touches quizzes/homework/surveys/grades.
"""

from __future__ import annotations

import hashlib
import json
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from medatlas_worker.eeclass_models import (
    ConnectorListResult,
    MaterialType,
    SourceMaterialDescriptor,
)


FORBIDDEN_ECLASS_SEGMENTS = (
    "/login",
    "/signin",
    "/homework",
    "/assignment",
    "/exam",
    "/quiz",
    "/survey",
    "/poll",
    "/grade",
    "/score",
    "/member",
    "/roster",
)


def is_safe_material_page_url(url: str) -> bool:
    parsed = urlsplit(url)
    path_lower = (parsed.path or "").lower()
    return not any(seg in path_lower for seg in FORBIDDEN_ECLASS_SEGMENTS)


class MaterialSourceConnector(ABC):
    """Unified source interface for MedAtlas ee-class integration."""

    name: str = "base"

    @abstractmethod
    def list_materials(self, course_id: str, course_name: str) -> ConnectorListResult:
        """Return all material descriptors for a single user-selected course (across all pages)."""

    @abstractmethod
    def fetch_material_bytes(
        self, descriptor: SourceMaterialDescriptor
    ) -> Tuple[Optional[bytes], Optional[str]]:
        """Fetch raw file bytes for a downloadable descriptor. Returns (bytes, error_message)."""


class OfficialAPIConnector(MaterialSourceConnector):
    """Placeholder connector for future campus-approved Official API.

    Policy: Because student-side official API / batch export authorization has NOT yet been
    confirmed by the university, this connector NEVER assumes an API exists or guesses endpoints.
    """

    name = "OfficialAPIConnector"

    def __init__(self, verified_endpoint_url: Optional[str] = None) -> None:
        self.verified_endpoint_url = verified_endpoint_url

    def list_materials(self, course_id: str, course_name: str) -> ConnectorListResult:
        if not self.verified_endpoint_url:
            return ConnectorListResult(
                ok=False,
                connector_name=self.name,
                error="尚未確認校方學生端官方 API 或批次匯出授權；依規定不假設官方 API 存在，請改用 LocalFolderConnector 或待授權後啟用 BrowserConnector。",
            )
        return ConnectorListResult(
            ok=False,
            connector_name=self.name,
            error="已提供官方端點位址，但仍須依校方正式 API 規格文件實作對應解析器。",
        )

    def fetch_material_bytes(
        self, descriptor: SourceMaterialDescriptor
    ) -> Tuple[Optional[bytes], Optional[str]]:
        return None, "官方 API 尚未確認啟用"


class LocalFolderConnector(MaterialSourceConnector):
    """Fully implemented local folder connector for Stage 1 & permanent offline fallback.

    Design guarantees:
    - Identifies each material by stable `material_id` (from optional `manifest.json` or relative
      file path hash) — NEVER uses `material_title` alone, so two files both titled "講義" inside
      different folders or IDs are cleanly preserved as distinct materials.
    - Supports PDF, PPT/PPTX, `.video.json` (video metadata without downloading video), and
      `.online.json` (non-downloadable online-reading link).
    - Preserves display dates such as "6 天前" or "12-02" without relying on them for change detection.
    """

    name = "LocalFolderConnector"

    def __init__(self, watch_root: str | Path) -> None:
        self.watch_root = Path(watch_root)

    @staticmethod
    def _infer_type_from_suffix(path: Path) -> MaterialType:
        ext = path.suffix.lower()
        if ext == ".pdf":
            return "pdf"
        if ext == ".pptx":
            return "pptx"
        if ext == ".ppt":
            return "ppt"
        return "other"

    def _load_manifest_entries(self, course_dir: Path) -> Dict[str, dict]:
        manifest_path = course_dir / "manifest.json"
        if not manifest_path.is_file():
            return {}
        try:
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            entries = data.get("materials", []) if isinstance(data, dict) else data
            return {
                str(e.get("relative_path") or e.get("material_id")): e
                for e in entries
                if isinstance(e, dict)
            }
        except Exception:
            return {}

    def list_materials(self, course_id: str, course_name: str) -> ConnectorListResult:
        course_dir = self.watch_root / course_id
        if not course_dir.exists():
            course_dir = self.watch_root
        if not course_dir.is_dir():
            return ConnectorListResult(
                ok=False,
                connector_name=self.name,
                error=f"本機監控資料夾不存在：{course_dir}",
            )

        manifest_map = self._load_manifest_entries(course_dir)
        descriptors: List[SourceMaterialDescriptor] = []
        seen_ids: set[str] = set()

        for file_path in sorted(course_dir.rglob("*")):
            if not file_path.is_file() or file_path.name == "manifest.json":
                continue

            rel_posix = file_path.relative_to(course_dir).as_posix()
            meta = manifest_map.get(rel_posix, {})

            # Handle video metadata or online-only link sidecar JSON files
            if file_path.name.endswith(".video.json"):
                vdata = json.loads(file_path.read_text(encoding="utf-8"))
                mat_id = str(vdata.get("material_id") or f"local_vid_{hashlib.sha1(rel_posix.encode()).hexdigest()[:12]}")
                seen_ids.add(mat_id)
                descriptors.append(
                    SourceMaterialDescriptor(
                        course_id=course_id,
                        course_name=course_name,
                        material_id=mat_id,
                        material_title=str(vdata.get("material_title") or file_path.stem),
                        material_type="video",
                        publisher=str(vdata.get("publisher") or "授課教師"),
                        source_url=str(vdata.get("source_url") or f"local://{rel_posix}"),
                        source_updated_at=str(vdata.get("source_updated_at") or "本機匯入"),
                        downloadable=False,  # Default: NEVER download videos
                        video_duration_sec=vdata.get("duration_sec"),
                        subtitle_path=vdata.get("subtitle_path"),
                        week_or_unit=vdata.get("week_or_unit"),
                    )
                )
                continue

            if file_path.name.endswith(".online.json"):
                odata = json.loads(file_path.read_text(encoding="utf-8"))
                mat_id = str(odata.get("material_id") or f"local_url_{hashlib.sha1(rel_posix.encode()).hexdigest()[:12]}")
                seen_ids.add(mat_id)
                descriptors.append(
                    SourceMaterialDescriptor(
                        course_id=course_id,
                        course_name=course_name,
                        material_id=mat_id,
                        material_title=str(odata.get("material_title") or file_path.stem),
                        material_type="online_reading",
                        publisher=str(odata.get("publisher") or "授課教師"),
                        source_url=str(odata.get("source_url") or ""),
                        source_updated_at=str(odata.get("source_updated_at") or "線上閱讀"),
                        downloadable=False,
                        week_or_unit=odata.get("week_or_unit"),
                    )
                )
                continue

            mat_type = self._infer_type_from_suffix(file_path)
            if mat_type == "other":
                continue

            # Stable ID: explicit manifest material_id or deterministic hash of relative path
            # Guarantees two files both titled "講義" in different paths/IDs NEVER collide
            stable_id = str(
                meta.get("material_id")
                or f"local_{hashlib.sha1(f'{course_id}::{rel_posix}'.encode()).hexdigest()[:14]}"
            )
            seen_ids.add(stable_id)
            mtime_iso = datetime.fromtimestamp(file_path.stat().st_mtime, tz=timezone.utc).strftime("%m-%d")

            descriptors.append(
                SourceMaterialDescriptor(
                    course_id=course_id,
                    course_name=course_name,
                    material_id=stable_id,
                    material_title=str(meta.get("material_title") or file_path.stem),
                    material_type=mat_type,
                    publisher=str(meta.get("publisher") or "授課教師"),
                    source_url=str(meta.get("source_url") or f"local://{course_id}/{rel_posix}"),
                    source_updated_at=str(meta.get("source_updated_at") or mtime_iso),
                    downloadable=bool(meta.get("downloadable", True)),
                    local_source_path=str(file_path),
                    week_or_unit=meta.get("week_or_unit"),
                )
            )

        # Also support manifest-only online_reading / video entries (no local binary file)
        for key, entry in manifest_map.items():
            mat_id = str(entry.get("material_id") or key)
            if mat_id in seen_ids:
                continue
            mtype = entry.get("material_type", "online_reading")
            descriptors.append(
                SourceMaterialDescriptor(
                    course_id=course_id,
                    course_name=course_name,
                    material_id=mat_id,
                    material_title=str(entry.get("material_title") or mat_id),
                    material_type=mtype,
                    publisher=str(entry.get("publisher") or "授課教師"),
                    source_url=str(entry.get("source_url") or ""),
                    source_updated_at=str(entry.get("source_updated_at") or ""),
                    downloadable=False,
                    video_duration_sec=entry.get("duration_sec"),
                    subtitle_path=entry.get("subtitle_path"),
                    week_or_unit=entry.get("week_or_unit"),
                )
            )

        return ConnectorListResult(
            ok=True,
            connector_name=self.name,
            items=descriptors,
            pages_scanned=1,
        )

    def fetch_material_bytes(
        self, descriptor: SourceMaterialDescriptor
    ) -> Tuple[Optional[bytes], Optional[str]]:
        if not descriptor.downloadable:
            return None, "標記為不可下載或影片不自動下載"
        if not descriptor.local_source_path:
            return None, "缺少本機來源檔案路徑"
        path = Path(descriptor.local_source_path)
        if not path.is_file():
            return None, f"檔案不存在：{path}"
        return path.read_bytes(), None


class BrowserConnector(MaterialSourceConnector):
    """Compliant Playwright Browser Connector for ee-class 2.0.

    Strict safety & campus compliance guardrails:
    - Disabled by default (`campus_automation_authorized=False`) until user confirms university policy permits it.
    - Uses user's own logged-in persistent Playwright context; NEVER stores plaintext passwords or exports credentials.
    - Detects login expiry and stops immediately with `auth_expired=True`.
    - Handles multi-page material overview pagination.
    - Only downloads files via official download buttons; non-downloadable items become `online_reading`.
    - NEVER plays videos, creates fake learning logs, or touches homework/quizzes/surveys/grades.
    """

    name = "BrowserConnector"

    def __init__(
        self,
        base_url: str,
        user_data_dir: Optional[str | Path] = None,
        campus_automation_authorized: bool = False,
        allowed_course_ids: Optional[List[str]] = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.user_data_dir = Path(user_data_dir) if user_data_dir else None
        self.campus_automation_authorized = campus_automation_authorized
        self.allowed_course_ids = set(allowed_course_ids or [])

    def list_materials(self, course_id: str, course_name: str) -> ConnectorListResult:
        if not self.campus_automation_authorized:
            return ConnectorListResult(
                ok=False,
                connector_name=self.name,
                error="尚未確認校方允許瀏覽器自動同步（campus_automation_authorized=False）。請先使用 LocalFolderConnector 完成第一階段驗收，確認授權後再啟用。",
            )

        if self.allowed_course_ids and course_id not in self.allowed_course_ids:
            return ConnectorListResult(
                ok=False,
                connector_name=self.name,
                error=f"課程 {course_id} 不在使用者勾選清單中，依最小權限原則禁止讀取。",
            )

        material_overview_url = f"{self.base_url}/course/material/{course_id}"
        if not is_safe_material_page_url(material_overview_url):
            return ConnectorListResult(
                ok=False,
                connector_name=self.name,
                error="網址落於禁止存取之模組路徑。",
            )

        try:
            from playwright.sync_api import sync_playwright  # type: ignore
        except ImportError:
            return ConnectorListResult(
                ok=False,
                connector_name=self.name,
                error="未安裝 Playwright，無法執行瀏覽器連線。",
            )

        if not self.user_data_dir:
            return ConnectorListResult(
                ok=False,
                connector_name=self.name,
                error="尚未設定個人本機瀏覽器 Profile 目錄（請由本人親自登入，不儲存明文密碼）。",
            )

        items: List[SourceMaterialDescriptor] = []
        pages_scanned = 0

        with sync_playwright() as pw:
            context = pw.chromium.launch_persistent_context(
                str(self.user_data_dir),
                headless=True,
                accept_downloads=True,
            )
            try:
                page = context.new_page()
                next_url: Optional[str] = material_overview_url
                visited_urls: set[str] = set()

                while next_url and next_url not in visited_urls:
                    visited_urls.add(next_url)
                    page.goto(next_url, wait_until="domcontentloaded", timeout=25000)
                    pages_scanned += 1

                    # Safe login-expiry check (never inspects or fills password fields)
                    current_url = page.url.lower()
                    if "/login" in current_url or page.locator('input[type="password"]').count() > 0:
                        return ConnectorListResult(
                            ok=False,
                            connector_name=self.name,
                            pages_scanned=pages_scanned,
                            auth_expired=True,
                            error="ee-class 登入已過期，已安全中止同步；請本人重新於官方頁面登入。",
                        )

                    # Extract visible material rows (read-only DOM parsing; never clicks video play)
                    raw_rows = page.evaluate(
                        """() => {
                            const out = [];
                            const links = document.querySelectorAll('a[href*="/media/"], a[href*="/course/material/"]');
                            for (const a of links) {
                                const href = a.href || '';
                                const m = href.match(/\\/media\\/(doc|video|link)\\/(\\d+)/i);
                                if (!m) continue;
                                const row = a.closest('tr, li, .item, .list-group-item');
                                const rowText = row ? row.innerText : '';
                                out.push({
                                    kind: m[1].toLowerCase(),
                                    materialId: m[2],
                                    title: (a.textContent || '').trim(),
                                    url: href.split('?')[0],
                                    rowText: rowText.slice(0, 240)
                                });
                            }
                            return out;
                        }"""
                    )

                    seen_local = {it.material_id for it in items}
                    for r in raw_rows:
                        mid = str(r["materialId"])
                        if mid in seen_local:
                            continue
                        seen_local.add(mid)
                        kind = r["kind"]
                        mtype: MaterialType = (
                            "video" if kind == "video" else "online_reading" if kind == "link" else "pdf"
                        )
                        items.append(
                            SourceMaterialDescriptor(
                                course_id=course_id,
                                course_name=course_name,
                                material_id=mid,
                                material_title=r["title"] or f"material_{mid}",
                                material_type=mtype,
                                publisher="授課教師",
                                source_url=r["url"],
                                source_updated_at="待頁面明細確認",
                                downloadable=(mtype != "video" and mtype != "online_reading"),
                            )
                        )

                    # Pagination: follow explicit next-page link if present
                    next_link = page.locator('a[rel="next"], .pagination a.next').first
                    next_url = next_link.get_attribute("href") if next_link.count() > 0 else None
                    if next_url and next_url.startswith("/"):
                        next_url = f"{self.base_url}{next_url}"
            finally:
                context.close()

        return ConnectorListResult(
            ok=True,
            connector_name=self.name,
            items=items,
            pages_scanned=pages_scanned,
        )

    def fetch_material_bytes(
        self, descriptor: SourceMaterialDescriptor
    ) -> Tuple[Optional[bytes], Optional[str]]:
        if not self.campus_automation_authorized:
            return None, "尚未確認校方授權，禁止自動下載。"
        if descriptor.material_type == "video":
            return None, "依安全與合規規則預設不下載影片。"
        return None, "真實平台下載須先完成單一測試課程官方下載鈕驗證（待授權後啟用）。"
