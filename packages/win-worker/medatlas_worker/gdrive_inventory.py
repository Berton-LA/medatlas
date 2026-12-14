"""MedAtlas v2 Google Drive Read-Only Inventory & Shortcut Resolver.

Rules:
- Read-only listing first; NEVER mass-copy source course folders.
- Resolves Google Drive shortcuts (application/vnd.google-apps.shortcut) to final target file ID.
- Deduplicates identical files by (final_file_id, content_hash) while preserving historical editions with differing content hashes.
- Explicitly catalogs unreadable / permission-denied items instead of silently dropping them.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence


SHORTCUT_MIME = "application/vnd.google-apps.shortcut"


@dataclass
class DriveRawItem:
    file_id: str
    name: str
    mime_type: str
    folder_path: str
    content_hash: Optional[str] = None
    shortcut_target_id: Optional[str] = None
    readable: bool = True
    error_reason: Optional[str] = None


@dataclass
class InventoryReport:
    unique_materials: List[Dict[str, object]] = field(default_factory=list)
    duplicate_references: List[Dict[str, str]] = field(default_factory=list)
    unreadable_items: List[Dict[str, str]] = field(default_factory=list)


def build_deduped_drive_inventory(items: Sequence[DriveRawItem]) -> InventoryReport:
    by_id: Dict[str, DriveRawItem] = {it.file_id: it for it in items}
    report = InventoryReport()
    seen_target_ids: Dict[str, str] = {}
    seen_hashes: Dict[str, str] = {}

    for item in items:
        if not item.readable:
            report.unreadable_items.append(
                {
                    "file_id": item.file_id,
                    "name": item.name,
                    "folder_path": item.folder_path,
                    "reason": item.error_reason or "權限不足或無法讀取",
                }
            )
            continue

        # Resolve shortcut chain (with cycle guard)
        resolved = item
        visited = {item.file_id}
        while resolved.mime_type == SHORTCUT_MIME and resolved.shortcut_target_id:
            nxt_id = resolved.shortcut_target_id
            if nxt_id in visited:
                break
            visited.add(nxt_id)
            target = by_id.get(nxt_id)
            if target is None:
                report.unreadable_items.append(
                    {
                        "file_id": item.file_id,
                        "name": item.name,
                        "folder_path": item.folder_path,
                        "reason": f"捷徑目標 {nxt_id} 無法存取或尚未授權",
                    }
                )
                resolved = None  # type: ignore[assignment]
                break
            resolved = target

        if resolved is None:
            continue

        final_id = resolved.file_id
        if final_id in seen_target_ids:
            report.duplicate_references.append(
                {
                    "file_id": item.file_id,
                    "resolved_id": final_id,
                    "name": item.name,
                    "duplicate_of": seen_target_ids[final_id],
                    "reason": "identical_final_file_id",
                }
            )
            continue

        if resolved.content_hash and resolved.content_hash in seen_hashes:
            report.duplicate_references.append(
                {
                    "file_id": item.file_id,
                    "resolved_id": final_id,
                    "name": item.name,
                    "duplicate_of": seen_hashes[resolved.content_hash],
                    "reason": "identical_content_hash",
                }
            )
            continue

        seen_target_ids[final_id] = item.name
        if resolved.content_hash:
            seen_hashes[resolved.content_hash] = item.name

        report.unique_materials.append(
            {
                "source_entry_id": item.file_id,
                "final_file_id": final_id,
                "name": resolved.name,
                "mime_type": resolved.mime_type,
                "folder_path": item.folder_path,
                "content_hash": resolved.content_hash,
                "via_shortcut": item.mime_type == SHORTCUT_MIME,
            }
        )

    return report
