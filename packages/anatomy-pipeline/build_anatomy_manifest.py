#!/usr/bin/env python3
"""4. build_anatomy_manifest.py — Generates anatomy-manifest.json, missing-structures.json & ATTRIBUTION.md."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict


def build_manifests(data_dir: Path, web_public_anatomy_dir: Path, repo_root: Path) -> Dict[str, Any]:
    dl = json.loads((data_dir / "download_record.json").read_text(encoding="utf-8"))
    parsed = json.loads((data_dir / "parsed_metadata.json").read_text(encoding="utf-8"))
    conv = json.loads((data_dir / "conversion_report.json").read_text(encoding="utf-8"))

    web_public_anatomy_dir.mkdir(parents=True, exist_ok=True)
    generated_at = datetime.now(timezone.utc).isoformat()

    manifest = {
        "schema_version": "1.0.0",
        "generated_at": generated_at,
        "active_stage": "Stage 1: Upper Limb (Official BodyParts3D 4.0 CC BY 4.0)",
        "license_and_source": {
            "source_name": "BodyParts3D 4.0 (DBCLS / NBDC LSDB Archive)",
            "download_page": "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html",
            "license_url": "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html",
            "license_update_notice": "https://dbarchive.biosciencedbc.jp/update_histories/180",
            "license": "CC Attribution 4.0 International (CC BY 4.0)",
            "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.",
            "downloaded_at": dl["downloaded_at"],
            "modifications": (
                "Official BodyParts3D 4.0 OBJ files were converted to GLB using trimesh with a single unified "
                "rigid-body coordinate transform (mm Z-up -> meters Y-up, det=+1) preserving original relative "
                "anatomical positions; system-coded vertex/face colors were assigned for clinical legibility."
            ),
        },
        "coordinate_transform": conv["coordinate_transform"],
        "camera_framing": {
            "upper_limb": conv["upper_limb_camera_framing"],
        },
        "taxonomy": {
            "systems": parsed["system_counts"],
            "regions": parsed["region_counts"],
        },
        "stats": {
            "downloaded_obj_count": parsed["total_extracted_obj_files"],
            "matched_obj_count": parsed["total_matched_obj_files"],
            "unidentified_obj_count": parsed["unidentified_obj_count"],
            "converted_glb_count": conv["converted_glb_count"],
            "total_glb_size_bytes": conv["total_glb_size_bytes"],
            "upper_limb_matched_groups": parsed["upper_limb_matched_group_count"],
            "upper_limb_missing_groups": parsed["upper_limb_missing_group_count"],
        },
        "structures": [
            {k: v for k, v in s.items() if k != "glb_file_path"}
            for s in conv["structures"]
        ],
    }

    missing = {
        "generated_at": generated_at,
        "source_audited": "BodyParts3D 4.0 (partof_BP3D_4.0_obj_99 + isa_BP3D_4.0_obj_99)",
        "missing_count": len(parsed["upper_limb_missing"]),
        "policy": "嚴禁使用任意幾何體冒充缺失構造，亦不可未經座標對位核對即直接混合其他資料庫模型。",
        "missing_structures": parsed["upper_limb_missing"],
    }

    manifest_path = web_public_anatomy_dir / "anatomy-manifest.json"
    missing_path = web_public_anatomy_dir / "missing-structures.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    missing_path.write_text(json.dumps(missing, indent=2, ensure_ascii=False), encoding="utf-8")

    attribution_md = f"""# MedAtlas 3D Anatomy Attribution & License Notice

## Official Primary Dataset: BodyParts3D 4.0

> **BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.**

- **Official Download Page**: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html
- **Official Archives Used**:
  - `partof_BP3D_4.0_obj_99.zip`
  - `isa_BP3D_4.0_obj_99.zip`
  - `partof_parts_list_e.txt`, `partof_inclusion_relation_list.txt`, `partof_element_parts.txt`, `isa_parts_list_e.txt`, `isa_element_parts.txt`
- **Official License Page**: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html
- **Official License Update Notice (2026-11-26)**: https://dbarchive.biosciencedbc.jp/update_histories/180
  - Confirms that downloadable BodyParts3D data are licensed under **CC BY 4.0 (Creative Commons Attribution 4.0 International)** even where legacy OBJ headers still mention CC BY-SA 2.1 Japan.
- **Download Date (UTC)**: `{dl['downloaded_at']}`

## Conversion & Modification Log
- Converted from official Wavefront `.obj` meshes to binary glTF `.glb` using reproducible Python scripts (`packages/anatomy-pipeline/`).
- Applied one single unified rigid-body coordinate transformation across all meshes (`ThreeJS(x, y, z) = (BP3D.x * 0.001, BP3D.z * 0.001, -BP3D.y * 0.001)`, determinant `+1`) with **zero per-mesh centering or independent scaling**, preserving exact anatomical relative positions.
- Assigned system-level anatomical base colors (Bone ivory, Muscle muted crimson, Artery crimson) for interactive clinical clarity.
- Excluded all missing structures (notably Upper Limb peripheral nerves absent from BodyParts3D 4.0) rather than fabricating geometric placeholders. See `missing-structures.json`.

## Evaluated Secondary Candidate (Not Yet Mixed)
- **Z-Anatomy**: https://github.com/Z-Anatomy/Models-of-human-anatomy (`CC BY-SA 4.0`)
- Currently listed ONLY as an evaluated candidate for missing peripheral nerves (`missing-structures.json`); NOT mixed into Stage 1 scenes until coordinate alignment and CC BY-SA share-alike licensing compatibility are verified structure-by-structure.
"""

    (web_public_anatomy_dir / "ATTRIBUTION.md").write_text(attribution_md, encoding="utf-8")
    (repo_root / "ATTRIBUTION.md").write_text(attribution_md, encoding="utf-8")
    print(f"[build_anatomy_manifest] Wrote {manifest_path}, {missing_path}, and ATTRIBUTION.md")
    return manifest


if __name__ == "__main__":
    pipe_dir = Path(__file__).resolve().parent
    repo_root = pipe_dir.parent.parent
    web_pub = repo_root / "apps" / "web" / "public" / "anatomy"
    build_manifests(pipe_dir / "data", web_pub, repo_root)
