#!/usr/bin/env python3
"""1. download_anatomy.py — Official BodyParts3D 4.0 Downloader & Verifier.

Downloads official BodyParts3D OBJ archive and anatomical concept mapping tables
directly from DBCLS Life Science Database Archive (CC BY 4.0, updated 2026-11-26).
"""

from __future__ import annotations

import hashlib
import json
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict

OFFICIAL_SOURCES: Dict[str, str] = {
    "partof_BP3D_4.0_obj_99.zip": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_BP3D_4.0_obj_99.zip",
    "partof_parts_list_e.txt": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_parts_list_e.txt",
    "partof_inclusion_relation_list.txt": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_inclusion_relation_list.txt",
    "partof_element_parts.txt": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/partof_element_parts.txt",
    "isa_BP3D_4.0_obj_99.zip": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
    "isa_parts_list_e.txt": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_parts_list_e.txt",
    "isa_element_parts.txt": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_element_parts.txt",
    "isa_inclusion_relation_list.txt": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_inclusion_relation_list.txt",
}

LICENSE_INFO = {
    "source_name": "BodyParts3D (DBCLS / NBDC LSDB Archive)",
    "download_page": "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html",
    "license_page": "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html",
    "license_update_notice": "https://dbarchive.biosciencedbc.jp/update_histories/180",
    "license": "CC Attribution 4.0 International (CC BY 4.0)",
    "attribution_required": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.",
    "license_updated_date": "2026-11-26",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def download_file(url: str, dest: Path, force: bool = False) -> Dict[str, object]:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and dest.stat().st_size > 0 and not force:
        return {
            "url": url,
            "path": str(dest),
            "bytes": dest.stat().st_size,
            "sha256": sha256_file(dest),
            "cached": True,
        }

    req = urllib.request.Request(url, headers={"User-Agent": "MedAtlas-Anatomy-Pipeline/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, dest.open("wb") as out:
        while True:
            buf = resp.read(256 * 1024)
            if not buf:
                break
            out.write(buf)

    return {
        "url": url,
        "path": str(dest),
        "bytes": dest.stat().st_size,
        "sha256": sha256_file(dest),
        "cached": False,
    }


def run_download(data_dir: Path, force: bool = False) -> Dict[str, object]:
    raw_dir = data_dir / "raw"
    extract_dir = data_dir / "extracted_obj"
    raw_dir.mkdir(parents=True, exist_ok=True)
    extract_dir.mkdir(parents=True, exist_ok=True)

    downloaded: Dict[str, object] = {}
    for filename, url in OFFICIAL_SOURCES.items():
        print(f"[download_anatomy] Fetching {filename} ...")
        info = download_file(url, raw_dir / filename, force=force)
        downloaded[filename] = info
        print(f"  -> {info['bytes']:,} bytes (sha256={str(info['sha256'])[:12]}...)")

    for zip_name in ("partof_BP3D_4.0_obj_99.zip", "isa_BP3D_4.0_obj_99.zip"):
        zip_path = raw_dir / zip_name
        sub_dir = extract_dir / zip_path.stem
        if not sub_dir.exists() or force:
            print(f"[download_anatomy] Extracting {zip_name} ...")
            with zipfile.ZipFile(zip_path, "r") as zf:
                zf.extractall(extract_dir)
    existing_objs = list(extract_dir.rglob("*.obj"))

    print(f"[download_anatomy] Extracted OBJ count: {len(existing_objs)}")

    record = {
        "downloaded_at": datetime.now(timezone.utc).isoformat(),
        "license_info": LICENSE_INFO,
        "files": downloaded,
        "extracted_obj_count": len(existing_objs),
        "extracted_obj_dir": str(extract_dir),
    }
    record_path = data_dir / "download_record.json"
    record_path.write_text(json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8")
    return record


if __name__ == "__main__":
    root = Path(__file__).resolve().parent / "data"
    run_download(root)
