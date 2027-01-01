# MedAtlas 3D Anatomy Attribution & License Notice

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
- **Download Date (UTC)**: `2026-12-14T15:56:58.359113+00:00`

## Conversion & Modification Log
- Converted from official Wavefront `.obj` meshes to binary glTF `.glb` using reproducible Python scripts (`packages/anatomy-pipeline/`).
- Applied one single unified rigid-body coordinate transformation across all meshes (`ThreeJS(x, y, z) = (BP3D.x * 0.001, BP3D.z * 0.001, -BP3D.y * 0.001)`, determinant `+1`) with **zero per-mesh centering or independent scaling**, preserving exact anatomical relative positions.
- Assigned system-level anatomical base colors (Bone ivory, Muscle muted crimson, Artery crimson) for interactive clinical clarity.
- Excluded all missing structures (notably Upper Limb peripheral nerves absent from BodyParts3D 4.0) rather than fabricating geometric placeholders. See `missing-structures.json`.

## Evaluated Secondary Candidate (Not Yet Mixed)
- **Z-Anatomy**: https://github.com/Z-Anatomy/Models-of-human-anatomy (`CC BY-SA 4.0`)
- Currently listed ONLY as an evaluated candidate for missing peripheral nerves (`missing-structures.json`); NOT mixed into Stage 1 scenes until coordinate alignment and CC BY-SA share-alike licensing compatibility are verified structure-by-structure.

## Google GNM Head, MedAtlas teaching edition

- Google LLC, [GNM v4.0 OpenXR Head](https://huggingface.co/google/gnm-v4/tree/main/v4_0), Apache-2.0. [License distributed with the model](apps/web/public/anatomy/gnm/LICENSE.txt).
- The converted GLB contains the template mesh, vertex colors added for teaching, recomputed normals and six grouped relative expression targets. The outer transparent eye shell was omitted for opaque rendering. No photographs or personal measurements are used. The expressions illustrate movement, not clinical deficits.
- Rebuild with NumPy from the upstream gnm_openxr_head.npz using python packages/anatomy-pipeline/export_gnm.py gnm_openxr_head.npz apps/web/public/anatomy/gnm/head.glb. The script checks the upstream digest before conversion.
- Clinical study views use the existing BodyParts3D assets above. External Step 2 textbook links point to independent, AI-written materials, not official answer keys.
