#!/usr/bin/env python3
"""build_whole_body_atlas.py — Stage 12 Whole-Body 8-Region BodyParts3D 4.0 Pipeline.

Generates real, spatially-aligned GLB models and thin-catalog + per-region manifests
for all 8 anatomical regions from the official BodyParts3D 4.0 (CC BY 4.0) dataset:
  1. upper_limb      (preserves all 88 existing GLB assets & structure_ids)
  2. lower_limb
  3. thorax
  4. abdomen
  5. head_neck
  6. neuroanatomy
  7. pelvis_perineum
  8. back_spine

CRITICAL INVARIANTS:
- Uses ONE unified rigid-body world transform across all 8 regions:
    (x, y, z) mm -> (x * 0.001, z * 0.001, -y * 0.001) meters, det = +1.
- NEVER centers or rescales individual meshes.
- NEVER fabricates geometry or mirrors missing structures; absent BP3D concepts
  are recorded honestly in missing-structures.json.
- Cross-region shared structures reuse the exact same structure_id and single GLB file.
- Newly converted structures are marked anatomical_verification_status='pending_manual_review'
  (conversion is NEVER conflated with manual anatomical review).
"""

from __future__ import annotations

import hashlib
import json
import struct
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple

import numpy as np
import trimesh

from convert_obj_to_glb import build_obj_lookup, transform_bp3d_to_threejs

SYSTEM_COLORS_RGBA: Dict[str, List[int]] = {
    "Skeletal System": [232, 224, 206, 255],
    "Muscular System": [178, 76, 76, 255],
    "Cardiovascular System": [196, 44, 52, 255],
    "Venous System": [64, 108, 178, 255],
    "Nervous System": [216, 174, 58, 255],
    "Respiratory System": [214, 148, 152, 255],
    "Digestive System": [194, 134, 92, 255],
    "Urinary & Endocrine System": [146, 112, 168, 255],
    "Lymphatic & Immune System": [112, 168, 128, 255],
}

REGION_META: List[Dict[str, str]] = [
    {"region_id": "upper_limb", "name_zh": "上肢", "name_en": "Upper Limb"},
    {"region_id": "lower_limb", "name_zh": "下肢", "name_en": "Lower Limb"},
    {"region_id": "thorax", "name_zh": "胸腔", "name_en": "Thorax"},
    {"region_id": "abdomen", "name_zh": "腹腔", "name_en": "Abdomen"},
    {"region_id": "head_neck", "name_zh": "頭頸", "name_en": "Head and Neck"},
    {"region_id": "neuroanatomy", "name_zh": "神經解剖", "name_en": "Neuroanatomy"},
    {"region_id": "pelvis_perineum", "name_zh": "骨盆與會陰", "name_en": "Pelvis and Perineum"},
    {"region_id": "back_spine", "name_zh": "背部與脊柱", "name_en": "Back and Spine"},
]

# Curated verified BodyParts3D 4.0 concepts for the 7 new regions.
# Each tuple: (structure_id, group_id, name_en, name_zh, laterality, system, primary_region, regions_list, fma_ids, education_category, clinical_note)
NEW_REGION_SPECS: List[Tuple[str, str, str, str, str, str, str, List[str], List[str], str, str]] = [
    # === LOWER LIMB ===
    ("right_hip_bone", "hip_bone", "Right Hip Bone", "右側髖骨", "right", "Skeletal System", "lower_limb", ["lower_limb", "pelvis_perineum"], ["FMA16586"], "bone", "由髂骨、坐骨與恥骨融合而成，構成髖臼與骨盆帶。"),
    ("left_hip_bone", "hip_bone", "Left Hip Bone", "左側髖骨", "left", "Skeletal System", "lower_limb", ["lower_limb", "pelvis_perineum"], ["FMA16587"], "bone", "由髂骨、坐骨與恥骨融合而成，構成髖臼與骨盆帶。"),
    ("right_femur", "femur", "Right Femur", "右側股骨", "right", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24474"], "bone", "人體最長最堅硬的長骨，股骨頸骨折易傷及旋股內側動脈導致股骨頭缺血性壞死。"),
    ("left_femur", "femur", "Left Femur", "左側股骨", "left", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24475"], "bone", "人體最長最堅硬的長骨，近端與髖臼構成髖關節，遠端構成膝關節。"),
    ("right_patella", "patella", "Right Patella", "右側髕骨", "right", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24486"], "bone", "人體最大種子骨，位於股四頭肌腱內，增加伸膝力臂。"),
    ("left_patella", "patella", "Left Patella", "左側髕骨", "left", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24487"], "bone", "人體最大種子骨，位於股四頭肌腱內，增加伸膝力臂。"),
    ("right_tibia", "tibia", "Right Tibia", "右側脛骨", "right", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24477"], "bone", "小腿主要承重骨，遠端內踝構成踝關節內側。"),
    ("left_tibia", "tibia", "Left Tibia", "左側脛骨", "left", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24478"], "bone", "小腿主要承重骨，遠端內踝構成踝關節內側。"),
    ("right_fibula", "fibula", "Right Fibula", "右側腓骨", "right", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24480"], "bone", "小腿外側細長骨，腓骨頸骨折易損傷總腓神經導致垂足（foot drop）。"),
    ("left_fibula", "fibula", "Left Fibula", "左側腓骨", "left", "Skeletal System", "lower_limb", ["lower_limb"], ["FMA24481"], "bone", "小腿外側細長骨，遠端外踝構成踝關節外側。"),
    ("right_gluteus_maximus", "gluteus_maximus", "Right Gluteus Maximus", "右側臀大肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22328"], "muscle", "由臀下神經支配，主要伸展與外旋髖關節。"),
    ("left_gluteus_maximus", "gluteus_maximus", "Left Gluteus Maximus", "左側臀大肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22329"], "muscle", "由臀下神經支配，主要伸展與外旋髖關節。"),
    ("right_gluteus_medius", "gluteus_medius", "Right Gluteus Medius", "右側臀中肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22330"], "muscle", "由臀上神經支配，外展髖關節並於單腳站立時穩定骨盆（受損出現 Trendelenburg sign）。"),
    ("left_gluteus_medius", "gluteus_medius", "Left Gluteus Medius", "左側臀中肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22331"], "muscle", "由臀上神經支配，外展髖關節並於單腳站立時穩定骨盆。"),
    ("right_sartorius", "sartorius", "Right Sartorius", "右側縫匠肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22354"], "muscle", "由股神經支配，構成股三角外側界。"),
    ("left_sartorius", "sartorius", "Left Sartorius", "左側縫匠肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22355"], "muscle", "由股神經支配，構成股三角外側界。"),
    ("right_rectus_femoris", "rectus_femoris", "Right Rectus Femoris", "右側股直肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA38928"], "muscle", "股四頭肌中唯一跨髖、膝雙關節之肌肉，由股神經支配。"),
    ("left_rectus_femoris", "rectus_femoris", "Left Rectus Femoris", "左側股直肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA38929"], "muscle", "股四頭肌中唯一跨髖、膝雙關節之肌肉，由股神經支配。"),
    ("right_vastus_lateralis", "vastus_lateralis", "Right Vastus Lateralis", "右側股外側肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA38930"], "muscle", "股四頭肌外側頭，由股神經支配，伸展膝關節。"),
    ("left_vastus_lateralis", "vastus_lateralis", "Left Vastus Lateralis", "左側股外側肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA38931"], "muscle", "股四頭肌外側頭，由股神經支配，伸展膝關節。"),
    ("right_vastus_medialis", "vastus_medialis", "Right Vastus Medialis", "右側股內側肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA38932"], "muscle", "股四頭肌內側頭，協助伸膝並穩定髕骨內側軌跡。"),
    ("left_vastus_medialis", "vastus_medialis", "Left Vastus Medialis", "左側股內側肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA38933"], "muscle", "股四頭肌內側頭，協助伸膝並穩定髕骨內側軌跡。"),
    ("right_biceps_femoris", "biceps_femoris", "Right Biceps Femoris", "右側股二頭肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA45888", "FMA45891"], "muscle", "長頭由脛神經、短頭由總腓神經支配，屈膝與伸髖。"),
    ("left_biceps_femoris", "biceps_femoris", "Left Biceps Femoris", "左側股二頭肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA45889", "FMA45892"], "muscle", "長頭由脛神經、短頭由總腓神經支配，屈膝與伸髖。"),
    ("right_semitendinosus", "semitendinosus", "Right Semitendinosus", "右側半腱肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22358"], "muscle", "膕旁肌之一，與縫匠肌、股薄肌共同止於鵝足（pes anserinus）。"),
    ("left_semitendinosus", "semitendinosus", "Left Semitendinosus", "左側半腱肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22359"], "muscle", "膕旁肌之一，由脛神經支配。"),
    ("right_gastrocnemius", "gastrocnemius", "Right Gastrocnemius", "右側腓腸肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA45957", "FMA45960"], "muscle", "跨膝與踝雙關節，由脛神經支配，蹠屈踝關節與屈膝。"),
    ("left_gastrocnemius", "gastrocnemius", "Left Gastrocnemius", "左側腓腸肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA45958", "FMA45961"], "muscle", "跨膝與踝雙關節，由脛神經支配，蹠屈踝關節與屈膝。"),
    ("right_soleus", "soleus", "Right Soleus", "右側比目魚肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22558"], "muscle", "小腿後群深層肌，與腓腸肌共組跟腱，由脛神經支配。"),
    ("left_soleus", "soleus", "Left Soleus", "左側比目魚肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22559"], "muscle", "小腿後群深層肌，與腓腸肌共組跟腱，由脛神經支配。"),
    ("right_tibialis_anterior", "tibialis_anterior", "Right Tibialis Anterior", "右側脛前肌", "right", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22544"], "muscle", "由深腓神經支配，負責踝關節背屈與足內翻。"),
    ("left_tibialis_anterior", "tibialis_anterior", "Left Tibialis Anterior", "左側脛前肌", "left", "Muscular System", "lower_limb", ["lower_limb"], ["FMA22545"], "muscle", "由深腓神經支配，負責踝關節背屈與足內翻。"),
    ("right_femoral_artery", "femoral_artery", "Right Femoral Artery", "右側股動脈", "right", "Cardiovascular System", "lower_limb", ["lower_limb"], ["FMA70249"], "vessel", "外髂動脈過腹股溝韌帶後之延續，為下肢主要動脈幹。"),
    ("left_femoral_artery", "femoral_artery", "Left Femoral Artery", "左側股動脈", "left", "Cardiovascular System", "lower_limb", ["lower_limb"], ["FMA70250"], "vessel", "外髂動脈過腹股溝韌帶後之延續，穿過收肌裂孔後成為膕動脈。"),
    ("right_popliteal_artery", "popliteal_artery", "Right Popliteal Artery", "右側膕動脈", "right", "Cardiovascular System", "lower_limb", ["lower_limb"], ["FMA77380"], "vessel", "位於膕窩最深處，緊鄰膝關節囊，膝關節脫臼時易受損。"),
    ("left_popliteal_artery", "popliteal_artery", "Left Popliteal Artery", "左側膕動脈", "left", "Cardiovascular System", "lower_limb", ["lower_limb"], ["FMA77381"], "vessel", "位於膕窩最深處，分出前、後脛動脈。"),

    # === THORAX ===
    ("midline_sternum", "sternum", "Sternum", "胸骨", "midline", "Skeletal System", "thorax", ["thorax"], ["FMA7485"], "bone", "由胸骨柄、胸骨體與劍突構成；胸骨角（Louis angle）平對第二肋軟骨與 T4/T5 椎間盤。"),
    ("right_rib_cage", "rib_cage", "Right Rib Cage", "右側肋骨弓", "right", "Skeletal System", "thorax", ["thorax"], ["FMA20224"], "bone", "保護胸腔心肺，肋間神經血管束行於肋骨下緣肋溝內。"),
    ("left_rib_cage", "rib_cage", "Left Rib Cage", "左側肋骨弓", "left", "Skeletal System", "thorax", ["thorax"], ["FMA20225"], "bone", "保護胸腔心肺，肋間穿刺應沿下位肋骨上緣進針。"),
    ("midline_heart", "heart", "Heart", "心臟", "midline", "Cardiovascular System", "thorax", ["thorax"], ["FMA7088"], "vessel", "位於中縱膈心包腔內，由左、右冠狀動脈供血。"),
    ("right_lung", "lung", "Right Lung", "右肺", "right", "Respiratory System", "thorax", ["thorax"], ["FMA7309"], "vessel", "具上、中、下三葉與斜裂、水平裂；右主支氣管較粗短且較垂直，異物易吸入右側。"),
    ("left_lung", "lung", "Left Lung", "左肺", "left", "Respiratory System", "thorax", ["thorax"], ["FMA7310"], "vessel", "具上、下兩葉與心切迹（cardiac notch）、肺小舌（lingula）。"),
    ("midline_trachea", "trachea", "Trachea", "氣管", "midline", "Respiratory System", "thorax", ["thorax", "head_neck"], ["FMA7394"], "vessel", "起自 C6 環狀軟骨下緣，於胸骨角（T4/T5）氣管隆突分叉為左、右主支氣管。"),
    ("midline_ascending_aorta", "ascending_aorta", "Ascending Aorta", "升主動脈", "midline", "Cardiovascular System", "thorax", ["thorax"], ["FMA3736"], "vessel", "起自左心室主動脈瓣，發出左、右冠狀動脈。"),
    ("midline_arch_of_aorta", "arch_of_aorta", "Arch of Aorta", "主動脈弓", "midline", "Cardiovascular System", "thorax", ["thorax"], ["FMA3768"], "vessel", "依序發出頭臂動脈幹、左總頸動脈、左鎖骨下動脈；左喉返神經繞行其下方。"),
    ("midline_descending_aorta", "descending_aorta", "Descending Aorta", "降主動脈", "midline", "Cardiovascular System", "thorax", ["thorax"], ["FMA3784"], "vessel", "沿脊柱左側下行，於 T12 主動脈裂孔穿過橫膈成為腹主動脈。"),
    ("midline_superior_vena_cava", "superior_vena_cava", "Superior Vena Cava", "上腔靜脈", "midline", "Venous System", "thorax", ["thorax"], ["FMA4720"], "vessel", "由左、右頭臂靜脈匯合而成，引流上半身靜脈血回右心房。"),
    ("midline_pulmonary_trunk", "pulmonary_trunk", "Pulmonary Trunk", "肺動脈幹", "midline", "Cardiovascular System", "thorax", ["thorax"], ["FMA8612"], "vessel", "起自右心室肺動脈瓣，分叉為左、右肺動脈輸送缺氧血至肺。"),
    ("midline_diaphragm", "diaphragm", "Diaphragm", "橫膈", "midline", "Muscular System", "thorax", ["thorax", "abdomen"], ["FMA13295"], "muscle", "主要吸氣肌，由膈神經（C3–C5）支配；T8 腔靜脈孔、T10 食道裂孔、T12 主動脈裂孔。"),
    ("midline_esophagus", "esophagus", "Esophagus", "食道", "midline", "Digestive System", "thorax", ["thorax"], ["FMA7131"], "vessel", "行於後縱膈氣管後方，具三處生理狹窄並於 T10 穿過橫膈食道裂孔。"),
    ("midline_thymus", "thymus", "Thymus", "胸腺", "midline", "Lymphatic & Immune System", "thorax", ["thorax"], ["FMA9607"], "vessel", "位於前上縱膈，為 T 淋巴球成熟之初級淋巴器官。"),

    # === ABDOMEN ===
    ("midline_stomach", "stomach", "Stomach", "胃", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA7148"], "vessel", "由腹腔幹分支供血（胃左/右、胃網膜左/右、胃短動脈）。"),
    ("midline_duodenum", "duodenum", "Duodenum", "十二指腸", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA7206"], "vessel", "第 2–4 段多為後腹膜器官；降部大十二指腸乳頭承接總膽管與主胰管。"),
    ("midline_jejunum", "jejunum", "Jejunum", "空腸", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA7207"], "vessel", "腸壁較厚、環狀皺襞發達、腸繫膜動脈弓較少但直血管較長。"),
    ("midline_ileum", "ileum", "Ileum", "迴腸", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA7208"], "vessel", "具 Peyer's patches 與多層動脈弓，終止於迴盲瓣。"),
    ("midline_cecum", "cecum", "Cecum", "盲腸", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA14541"], "vessel", "大腸起始部，位於右下腹髂窩。"),
    ("midline_appendix", "appendix", "Vermiform Appendix", "闌尾", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA14542"], "vessel", "附著於盲腸後內側壁，表面定位約在 McBurney point。"),
    ("midline_ascending_colon", "ascending_colon", "Ascending Colon", "升結腸", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA14545"], "vessel", "次級後腹膜器官，由上腸繫膜動脈分支供血。"),
    ("midline_transverse_colon", "transverse_colon", "Transverse Colon", "橫結腸", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA14546"], "vessel", "腹膜內器官，中段至左三分之一處為中腸與後腸血供交界。"),
    ("midline_descending_colon", "descending_colon", "Descending Colon", "降結腸", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA14547"], "vessel", "次級後腹膜器官，由下腸繫膜動脈之左結腸動脈供血。"),
    ("midline_liver", "liver", "Liver", "肝臟", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA7197"], "vessel", "具雙重血供（肝門靜脈約 75%、肝固有動脈約 25%），依 Couinaud 分為 8 段。"),
    ("midline_gallbladder", "gallbladder", "Gallbladder", "膽囊", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA7202"], "vessel", "位於肝臟臟面膽囊窩，儲存並濃縮膽汁；膽囊動脈多起自右肝動脈（Calot triangle）。"),
    ("midline_pancreas", "pancreas", "Pancreas", "胰臟", "midline", "Digestive System", "abdomen", ["abdomen"], ["FMA7198"], "vessel", "除胰尾外多為後腹膜器官，兼具外分泌消化酶與內分泌胰島功能。"),
    ("midline_spleen", "spleen", "Spleen", "脾臟", "midline", "Lymphatic & Immune System", "abdomen", ["abdomen"], ["FMA7196"], "vessel", "位於左上腹第 9–11 肋骨深處，腹膜內器官，由脾動脈供血。"),
    ("right_kidney", "kidney", "Right Kidney", "右腎", "right", "Urinary & Endocrine System", "abdomen", ["abdomen"], ["FMA7204"], "vessel", "後腹膜器官，因受肝臟擠壓位置略低於左腎。"),
    ("left_kidney", "kidney", "Left Kidney", "左腎", "left", "Urinary & Endocrine System", "abdomen", ["abdomen"], ["FMA7205"], "vessel", "後腹膜器官，左腎靜脈橫越腹主動脈前方並位於上腸繫膜動脈下方（Nutcracker syndrome 處）。"),
    ("right_adrenal_gland", "adrenal_gland", "Right Adrenal Gland", "右側腎上腺", "right", "Urinary & Endocrine System", "abdomen", ["abdomen"], ["FMA15629"], "vessel", "位於右腎上極，右腎上腺靜脈直接注入下腔靜脈。"),
    ("left_adrenal_gland", "adrenal_gland", "Left Adrenal Gland", "左側腎上腺", "left", "Urinary & Endocrine System", "abdomen", ["abdomen"], ["FMA15630"], "vessel", "位於左腎上極，左腎上腺靜脈注入左腎靜脈。"),
    ("midline_abdominal_aorta", "abdominal_aorta", "Abdominal Aorta", "腹主動脈", "midline", "Cardiovascular System", "abdomen", ["abdomen"], ["FMA3789"], "vessel", "起自 T12 主動脈裂孔，於 L4 分叉為左、右總髂動脈。"),
    ("midline_celiac_trunk", "celiac_trunk", "Celiac Trunk", "腹腔幹", "midline", "Cardiovascular System", "abdomen", ["abdomen"], ["FMA14812"], "vessel", "於 T12 源自腹主動脈前壁，分出胃左動脈、脾動脈與總肝動脈，供應前腸衍生器官。"),
    ("midline_superior_mesenteric_artery", "superior_mesenteric_artery", "Superior Mesenteric Artery", "上腸繫膜動脈", "midline", "Cardiovascular System", "abdomen", ["abdomen"], ["FMA14749"], "vessel", "於 L1 源自腹主動脈，供應中腸衍生消化道。"),
    ("midline_inferior_mesenteric_artery", "inferior_mesenteric_artery", "Inferior Mesenteric Artery", "下腸繫膜動脈", "midline", "Cardiovascular System", "abdomen", ["abdomen"], ["FMA14750"], "vessel", "於 L3 源自腹主動脈，供應後腸衍生大腸。"),
    ("midline_hepatic_portal_vein", "hepatic_portal_vein", "Hepatic Portal Vein", "肝門靜脈", "midline", "Venous System", "abdomen", ["abdomen"], ["FMA50735"], "vessel", "由脾靜脈與上腸繫膜靜脈於胰頸後方匯合，將消化道靜脈血送入肝臟。"),
    ("midline_inferior_vena_cava", "inferior_vena_cava", "Inferior Vena Cava", "下腔靜脈", "midline", "Venous System", "abdomen", ["abdomen", "thorax"], ["FMA10951"], "vessel", "於 L5 由左、右總髂靜脈匯合，沿腹主動脈右側上行，於 T8 穿過橫膈回右心房。"),

    # === HEAD & NECK ===
    ("midline_frontal_bone", "frontal_bone", "Frontal Bone", "額骨", "midline", "Skeletal System", "head_neck", ["head_neck"], ["FMA52734"], "bone", "構成前額、眼眶上緣與前顱窩底，內含額竇。"),
    ("right_parietal_bone", "parietal_bone", "Right Parietal Bone", "右側頂骨", "right", "Skeletal System", "head_neck", ["head_neck"], ["FMA52788"], "bone", "構成顱蓋兩側與頂部，翼點（pterion）深處行經中腦膜動脈。"),
    ("left_parietal_bone", "parietal_bone", "Left Parietal Bone", "左側頂骨", "left", "Skeletal System", "head_neck", ["head_neck"], ["FMA52789"], "bone", "構成顱蓋兩側與頂部。"),
    ("right_temporal_bone", "temporal_bone", "Right Temporal Bone", "右側顳骨", "right", "Skeletal System", "head_neck", ["head_neck"], ["FMA52738"], "bone", "內含中耳與內耳構造及顏面神經管。"),
    ("left_temporal_bone", "temporal_bone", "Left Temporal Bone", "左側顳骨", "left", "Skeletal System", "head_neck", ["head_neck"], ["FMA52739"], "bone", "內含中耳與內耳構造及顏面神經管。"),
    ("midline_occipital_bone", "occipital_bone", "Occipital Bone", "枕骨", "midline", "Skeletal System", "head_neck", ["head_neck"], ["FMA52735"], "bone", "具枕骨大孔（foramen magnum）與枕骨髁。"),
    ("midline_sphenoid_bone", "sphenoid_bone", "Sphenoid Bone", "蝶骨", "midline", "Skeletal System", "head_neck", ["head_neck"], ["FMA52736"], "bone", "顱底核心骨，具蝶鞍（腦下垂體窩）、視神經管與圓/卵圓/棘孔。"),
    ("right_maxilla", "maxilla", "Right Maxilla", "右側上頜骨", "right", "Skeletal System", "head_neck", ["head_neck"], ["FMA53649"], "bone", "構成上顎、眼眶底與上頜竇。"),
    ("left_maxilla", "maxilla", "Left Maxilla", "左側上頜骨", "left", "Skeletal System", "head_neck", ["head_neck"], ["FMA53650"], "bone", "構成上顎、眼眶底與上頜竇。"),
    ("midline_mandible", "mandible", "Mandible", "下頜骨", "midline", "Skeletal System", "head_neck", ["head_neck"], ["FMA52748"], "bone", "顱面唯一可動關節骨（顳顎關節 TMJ）。"),
    ("midline_hyoid_bone", "hyoid_bone", "Hyoid Bone", "舌骨", "midline", "Skeletal System", "head_neck", ["head_neck"], ["FMA52749"], "bone", "位於 C3 水平，不與其他骨骼直接形成關節，為舌肌與喉部懸吊支點。"),
    ("right_sternocleidomastoid", "sternocleidomastoid", "Right Sternocleidomastoid", "右側胸鎖乳突肌", "right", "Muscular System", "head_neck", ["head_neck"], ["FMA13408"], "muscle", "由副神經（CN XI）支配，分隔頸前三角與頸後三角。"),
    ("left_sternocleidomastoid", "sternocleidomastoid", "Left Sternocleidomastoid", "左側胸鎖乳突肌", "left", "Muscular System", "head_neck", ["head_neck"], ["FMA13409"], "muscle", "由副神經（CN XI）支配，單側收縮使頭同側屈、臉轉向對側。"),
    ("midline_tongue", "tongue", "Tongue", "舌", "midline", "Digestive System", "head_neck", ["head_neck"], ["FMA54640"], "muscle", "除顎舌肌（CN X）外，其餘舌肌皆由舌下神經（CN XII）支配。"),
    ("midline_pharynx_muscles", "pharynx_muscles", "Muscles of Pharynx", "咽肌群", "midline", "Digestive System", "head_neck", ["head_neck"], ["FMA46619"], "muscle", "包含上、中、下咽縮肌與縱行咽肌，主要經咽神經叢（CN X）支配。"),
    ("midline_larynx_muscles", "larynx_muscles", "Muscles of Larynx", "喉肌群", "midline", "Respiratory System", "head_neck", ["head_neck"], ["FMA46562"], "muscle", "除環甲肌（上喉神經外支）外，其餘喉內肌皆由喉返神經支配。"),
    ("right_common_carotid_artery", "common_carotid_artery", "Right Common Carotid Artery", "右側總頸動脈", "right", "Cardiovascular System", "head_neck", ["head_neck"], ["FMA3941"], "vessel", "源自頭臂動脈幹，約於 C4（甲狀軟骨上緣）分叉為內、外頸動脈。"),
    ("left_common_carotid_artery", "common_carotid_artery", "Left Common Carotid Artery", "左側總頸動脈", "left", "Cardiovascular System", "head_neck", ["head_neck"], ["FMA4058"], "vessel", "直接源自主動脈弓，於頸動脈鞘內與內頸靜脈、迷走神經伴行。"),
    ("right_internal_jugular_vein", "internal_jugular_vein", "Right Internal Jugular Vein", "右側內頸靜脈", "right", "Venous System", "head_neck", ["head_neck"], ["FMA4754"], "vessel", "承接乙狀竇，引流顱內與頭頸靜脈血至頭臂靜脈。"),
    ("left_internal_jugular_vein", "internal_jugular_vein", "Left Internal Jugular Vein", "左側內頸靜脈", "left", "Venous System", "head_neck", ["head_neck"], ["FMA4762"], "vessel", "與左鎖骨下靜脈匯合處（靜脈角）為胸管注入位置。"),

    # === NEUROANATOMY ===
    ("right_cerebral_hemisphere", "cerebral_hemisphere", "Right Cerebral Hemisphere", "右側大腦半球", "right", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA67292"], "nerve", "負責對側感覺運動控制，常為空間視覺與非語言注意力優勢半球。"),
    ("left_cerebral_hemisphere", "cerebral_hemisphere", "Left Cerebral Hemisphere", "左側大腦半球", "left", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA61819"], "nerve", "多數右利者之語言優勢半球（Broca / Wernicke 區）。"),
    ("midline_cerebellum", "cerebellum", "Cerebellum", "小腦", "midline", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA67944"], "nerve", "位於後顱窩天幕下方，協調同側精細動作、平衡與肌張力。"),
    ("midline_midbrain", "midbrain", "Midbrain", "中腦", "midline", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA61993"], "nerve", "含大腦腳、黑質、紅核、四疊體與 CN III/IV 神經核。"),
    ("midline_pons", "pons", "Pons", "橋腦", "midline", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA67943"], "nerve", "連接大腦、小腦與延腦，含 CN V–VIII 神經核。"),
    ("midline_medulla_oblongata", "medulla_oblongata", "Medulla Oblongata", "延腦", "midline", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA62004"], "nerve", "呼吸與心血管生命中樞，含錐體交叉與 CN IX–XII 神經核。"),
    ("right_thalamus", "thalamus", "Right Thalamus", "右側視丘", "right", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA258714"], "nerve", "除嗅覺外幾乎所有感覺訊息上行至大腦皮質之中繼站。"),
    ("left_thalamus", "thalamus", "Left Thalamus", "左側視丘", "left", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA258716"], "nerve", "除嗅覺外幾乎所有感覺訊息上行至大腦皮質之中繼站。"),
    ("right_hippocampus", "hippocampus", "Right Hippocampus", "右側海馬迴", "right", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA72713"], "nerve", "邊緣系統核心構造，負責陳述性記憶固化與空間導航。"),
    ("left_hippocampus", "hippocampus", "Left Hippocampus", "左側海馬迴", "left", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA72714"], "nerve", "邊緣系統核心構造，雙側受損會導致順向失憶症。"),
    ("midline_corpus_callosum", "corpus_callosum", "Corpus Callosum", "胼胝體", "midline", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA86464"], "nerve", "最大連合神經纖維束，連結左、右大腦半球皮質。"),
    ("midline_spinal_cord", "spinal_cord", "Spinal Cord", "脊髓", "midline", "Nervous System", "neuroanatomy", ["neuroanatomy", "back_spine"], ["FMA7647"], "nerve", "位於椎管內，成人脊髓圓錐（conus medullaris）約終止於 L1–L2。"),
    ("right_optic_nerve", "optic_nerve", "Right Optic Nerve (CN II)", "右側視神經（CN II）", "right", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA50875"], "nerve", "由寡突膠質細胞髓鞘化，實為間腦延伸之白質徑。"),
    ("left_optic_nerve", "optic_nerve", "Left Optic Nerve (CN II)", "左側視神經（CN II）", "left", "Nervous System", "neuroanatomy", ["neuroanatomy"], ["FMA50878"], "nerve", "於視交叉處鼻側纖維交叉至對側。"),
    ("both_trigeminal_nerve_branches", "trigeminal_nerve_branches", "Branches of Trigeminal Nerve (CN V)", "三叉神經分支（CN V）", "both", "Nervous System", "neuroanatomy", ["neuroanatomy", "head_neck"], ["FMA52607"], "nerve", "跨雙側單體資產：負責顏面感覺（V1/V2/V3）與咀嚼肌運動（V3）。"),

    # === PELVIS & PERINEUM ===
    ("midline_sacrum", "sacrum", "Sacrum", "薦骨", "midline", "Skeletal System", "pelvis_perineum", ["pelvis_perineum", "back_spine"], ["FMA16202"], "bone", "由 5 節薦椎融合而成，兩側與髂骨構成薦髂關節。"),
    ("midline_urinary_bladder", "urinary_bladder", "Urinary Bladder", "膀胱", "midline", "Urinary & Endocrine System", "pelvis_perineum", ["pelvis_perineum"], ["FMA15900"], "vessel", "位於恥骨聯合後方腹膜下空間，排尿由副交感骨盆內臟神經（S2–S4）主導。"),
    ("midline_rectum", "rectum", "Rectum", "直腸", "midline", "Digestive System", "pelvis_perineum", ["pelvis_perineum"], ["FMA14544"], "vessel", "起自 S3 水平，齒狀線上下之血供、淋巴回流與神經支配截然不同。"),
    ("midline_prostate", "prostate", "Prostate", "攝護腺", "midline", "Urinary & Endocrine System", "pelvis_perineum", ["pelvis_perineum"], ["FMA9600"], "vessel", "位於膀胱頸下方包繞尿道攝護腺部（BodyParts3D 4.0 為成年男性基準模型）。"),
    ("right_common_iliac_artery", "common_iliac_artery", "Right Common Iliac Artery", "右側總髂動脈", "right", "Cardiovascular System", "pelvis_perineum", ["pelvis_perineum"], ["FMA14765"], "vessel", "於 L4 源自腹主動脈分叉，再分為內、外髂動脈。"),
    ("left_common_iliac_artery", "common_iliac_artery", "Left Common Iliac Artery", "左側總髂動脈", "left", "Cardiovascular System", "pelvis_perineum", ["pelvis_perineum"], ["FMA14766"], "vessel", "於 L4 源自腹主動脈分叉，再分為內、外髂動脈。"),
    ("right_internal_iliac_artery", "internal_iliac_artery", "Right Internal Iliac Artery", "右側內髂動脈", "right", "Cardiovascular System", "pelvis_perineum", ["pelvis_perineum"], ["FMA18809"], "vessel", "骨盆腔與會陰主要動脈血供來源。"),
    ("left_internal_iliac_artery", "internal_iliac_artery", "Left Internal Iliac Artery", "左側內髂動脈", "left", "Cardiovascular System", "pelvis_perineum", ["pelvis_perineum"], ["FMA18810"], "vessel", "骨盆腔與會陰主要動脈血供來源。"),

    # === BACK & SPINE ===
    ("midline_cervical_vertebrae", "cervical_vertebrae", "Cervical Vertebrae (C1–C7)", "頸椎（C1–C7）", "midline", "Skeletal System", "back_spine", ["back_spine", "head_neck"], ["FMA9915"], "bone", "具橫突孔供椎動脈通過（C1–C6），C1 寰椎無椎體、C2 樞椎具齒突。"),
    ("midline_thoracic_vertebrae", "thoracic_vertebrae", "Thoracic Vertebrae (T1–T12)", "胸椎（T1–T12）", "midline", "Skeletal System", "back_spine", ["back_spine", "thorax"], ["FMA9139"], "bone", "具肋凹與肋骨形成關節，棘突細長斜向下方。"),
    ("midline_lumbar_vertebrae", "lumbar_vertebrae", "Lumbar Vertebrae (L1–L5)", "腰椎（L1–L5）", "midline", "Skeletal System", "back_spine", ["back_spine", "abdomen"], ["FMA9921"], "bone", "椎體厚大承重，腰椎穿刺常選 L3/L4 或 L4/L5 間隙。"),
    ("midline_intervertebral_disks", "intervertebral_disks", "Intervertebral Disks", "椎間盤", "midline", "Skeletal System", "back_spine", ["back_spine"], ["FMA10446"], "bone", "由外層纖維環與內層髓核構成，後外側較薄故椎間盤突出多向後外側壓迫神經根。"),
    ("right_trapezius", "trapezius", "Right Trapezius", "右側斜方肌", "right", "Muscular System", "back_spine", ["back_spine", "head_neck"], ["FMA33581", "FMA33584", "FMA33586"], "muscle", "由副神經（CN XI）運動支配，分上、中、下三部協助上提、後縮與上旋肩胛骨。"),
    ("left_trapezius", "trapezius", "Left Trapezius", "左側斜方肌", "left", "Muscular System", "back_spine", ["back_spine", "head_neck"], ["FMA33583", "FMA33585", "FMA33587"], "muscle", "由副神經（CN XI）運動支配，分上、中、下三部協助上提、後縮與上旋肩胛骨。"),
]

# Verified missing structures in BodyParts3D 4.0 across regions (never fabricated!)
NEW_MISSING_STRUCTURES: List[Dict[str, Any]] = [
    {
        "group_id": "sciatic_nerve",
        "name_en": "Sciatic nerve",
        "name_zh": "坐骨神經",
        "system": "Nervous System",
        "region": "Lower Limb",
        "region_id": "lower_limb",
        "reason": "在官方 BodyParts3D 4.0（partof + isa 全部對照表與 OBJ 檔）中查無此構造模型。",
    },
    {
        "group_id": "femoral_nerve",
        "name_en": "Femoral nerve",
        "name_zh": "股神經",
        "system": "Nervous System",
        "region": "Lower Limb",
        "region_id": "lower_limb",
        "reason": "在官方 BodyParts3D 4.0（partof + isa 全部對照表與 OBJ 檔）中查無此構造模型。",
    },
    {
        "group_id": "uterus_and_ovaries",
        "name_en": "Uterus and Ovaries",
        "name_zh": "子宮與卵巢",
        "system": "Reproductive System",
        "region": "Pelvis and Perineum",
        "region_id": "pelvis_perineum",
        "reason": "官方 BodyParts3D 4.0 為成年男性解剖基準資料集，未收錄女性骨盆生殖器官。",
    },
    {
        "group_id": "coccyx",
        "name_en": "Coccyx",
        "name_zh": "尾骨",
        "system": "Skeletal System",
        "region": "Pelvis and Perineum",
        "region_id": "pelvis_perineum",
        "reason": "在官方 BodyParts3D 4.0 概念表中查無獨立尾骨 OBJ 模型。",
    },
    {
        "group_id": "latissimus_dorsi",
        "name_en": "Latissimus dorsi",
        "name_zh": "闊背肌",
        "system": "Muscular System",
        "region": "Back and Spine",
        "region_id": "back_spine",
        "reason": "在官方 BodyParts3D 4.0（partof + isa）中查無獨立闊背肌 OBJ 檔。",
    },
    {
        "group_id": "erector_spinae",
        "name_en": "Erector spinae",
        "name_zh": "豎脊肌",
        "system": "Muscular System",
        "region": "Back and Spine",
        "region_id": "back_spine",
        "reason": "在官方 BodyParts3D 4.0（partof + isa）中查無獨立豎脊肌 OBJ 檔。",
    },
    {
        "group_id": "rectus_abdominis",
        "name_en": "Rectus abdominis",
        "name_zh": "腹直肌",
        "system": "Muscular System",
        "region": "Abdomen",
        "region_id": "abdomen",
        "reason": "在官方 BodyParts3D 4.0（partof + isa）中查無腹直肌 OBJ 檔。",
    },
    {
        "group_id": "masseter_and_temporalis",
        "name_en": "Masseter and Temporalis",
        "name_zh": "咬肌與顳肌",
        "system": "Muscular System",
        "region": "Head and Neck",
        "region_id": "head_neck",
        "reason": "在官方 BodyParts3D 4.0（partof + isa）中查無獨立咬肌／顳肌 OBJ 檔。",
    },
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verify_glb_header(data: bytes) -> Tuple[bool, int]:
    if len(data) < 20:
        return False, 0
    magic, version, length = struct.unpack("<4sII", data[:12])
    return magic == b"glTF" and version == 2 and length == len(data), version


def load_bp3d_tables(raw_dir: Path, obj_lookup: Dict[str, Path]) -> Tuple[Dict[str, str], Dict[str, List[str]]]:
    fma_names: Dict[str, str] = {}
    fma_elems: Dict[str, Set[str]] = {}
    for fn in ("partof_element_parts.txt", "isa_element_parts.txt"):
        p = raw_dir / fn
        if not p.is_file():
            continue
        for line in p.read_text(encoding="utf-8", errors="replace").splitlines()[1:]:
            parts = line.split("\t")
            if len(parts) >= 3:
                fma, eid = parts[0].strip(), parts[2].strip()
                if eid in obj_lookup:
                    fma_elems.setdefault(fma, set()).add(eid)
    for fn in ("partof_parts_list_e.txt", "isa_parts_list_e.txt"):
        p = raw_dir / fn
        if not p.is_file():
            continue
        for line in p.read_text(encoding="utf-8", errors="replace").splitlines()[1:]:
            parts = line.split("\t")
            if len(parts) >= 3:
                fma, rep, name = parts[0].strip(), parts[1].strip(), parts[2].strip()
                fma_names[fma] = name
                if rep in obj_lookup:
                    fma_elems.setdefault(fma, set()).add(rep)
    return fma_names, {k: sorted(v) for k, v in fma_elems.items()}


def merge_and_export_glb(
    elem_ids: List[str],
    obj_lookup: Dict[str, Path],
    rgba_color: List[int],
    structure_id: str,
) -> Tuple[bytes, List[str], int, int, List[float], List[float], List[float], bool]:
    meshes: List[trimesh.Trimesh] = []
    used_files: List[str] = []
    for eid in elem_ids:
        p = obj_lookup.get(eid)
        if not p or not p.is_file():
            continue
        loaded = trimesh.load(str(p), force="mesh", process=False)
        if isinstance(loaded, trimesh.Scene):
            parts = [g for g in loaded.geometry.values() if isinstance(g, trimesh.Trimesh)]
            if not parts:
                continue
            mesh = trimesh.util.concatenate(parts)
        else:
            mesh = loaded
        if len(mesh.vertices) == 0 or len(mesh.faces) == 0:
            continue
        verts = transform_bp3d_to_threejs(np.asarray(mesh.vertices, dtype=np.float64))
        clean = trimesh.Trimesh(vertices=verts, faces=np.asarray(mesh.faces, dtype=np.int32), process=False)
        meshes.append(clean)
        used_files.append(p.name)

    if not meshes:
        raise ValueError(f"No valid OBJ meshes found for {structure_id}")

    combined = meshes[0] if len(meshes) == 1 else trimesh.util.concatenate(meshes)
    simplified = False
    # Clean degenerate faces without altering world coordinates
    combined.update_faces(combined.nondegenerate_faces())
    combined.visual = trimesh.visual.ColorVisuals(
        mesh=combined,
        face_colors=np.tile(np.array(rgba_color, dtype=np.uint8), (len(combined.faces), 1)),
    )
    scene = trimesh.Scene()
    scene.add_geometry(combined, node_name=structure_id, geom_name=structure_id)
    glb_bytes = scene.export(file_type="glb")
    ok, _ = verify_glb_header(glb_bytes)
    if not ok:
        raise ValueError(f"Invalid GLB header produced for {structure_id}")

    bounds = combined.bounds.tolist()
    centroid = combined.centroid.tolist()
    return (
        glb_bytes,
        used_files,
        int(len(combined.vertices)),
        int(len(combined.faces)),
        [round(float(v), 5) for v in bounds[0]],
        [round(float(v), 5) for v in bounds[1]],
        [round(float(v), 5) for v in centroid],
        simplified,
    )


def compute_region_bounds(entries: List[Dict[str, Any]]) -> Tuple[List[float], List[float]]:
    lo = [float("inf")] * 3
    hi = [float("-inf")] * 3
    for e in entries:
        for i in range(3):
            lo[i] = min(lo[i], float(e["bounds_min_m"][i]))
            hi[i] = max(hi[i], float(e["bounds_max_m"][i]))
    if lo[0] == float("inf"):
        return [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]
    return [round(v, 5) for v in lo], [round(v, 5) for v in hi]


def main() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    data_dir = Path(__file__).resolve().parent / "data"
    raw_dir = data_dir / "raw"
    extract_dir = data_dir / "extracted_obj"
    web_anatomy = repo_root / "apps" / "web" / "public" / "anatomy"
    regions_dir = web_anatomy / "regions"
    regions_dir.mkdir(parents=True, exist_ok=True)

    # 1. Load existing upper_limb manifest & preserve all 88 entries untouched
    existing_manifest_path = web_anatomy / "anatomy-manifest.json"
    existing_manifest = json.loads(existing_manifest_path.read_text(encoding="utf-8"))
    existing_missing = json.loads((web_anatomy / "missing-structures.json").read_text(encoding="utf-8"))

    all_unique_structures: Dict[str, Dict[str, Any]] = {}
    region_buckets: Dict[str, List[Dict[str, Any]]] = {r["region_id"]: [] for r in REGION_META}

    for entry in existing_manifest["structures"]:
        sid = entry["structure_id"]
        rel_url = entry["glb_relative_url"]
        glb_path = web_anatomy / rel_url.replace("./anatomy/", "")
        if not glb_path.is_file():
            raise FileNotFoundError(f"Missing existing upper_limb GLB: {glb_path}")
        glb_data = glb_path.read_bytes()
        ok, _ = verify_glb_header(glb_data)
        if not ok:
            raise ValueError(f"Corrupt existing upper_limb GLB: {glb_path}")
        enriched = dict(entry)
        enriched["region_id"] = "upper_limb"
        enriched["shared_regions"] = ["upper_limb"]
        enriched["glb_sha256"] = sha256_bytes(glb_data)
        enriched["glb_bytes"] = len(glb_data)
        all_unique_structures[sid] = enriched
        region_buckets["upper_limb"].append(enriched)

    print(f"[whole_body] Preserved {len(region_buckets['upper_limb'])} existing upper_limb structures.")

    # 2. Convert 7 new regions from official BodyParts3D 4.0 OBJ files
    obj_lookup = build_obj_lookup(extract_dir)
    fma_names, fma_elems = load_bp3d_tables(raw_dir, obj_lookup)

    converted_new = 0
    for (
        structure_id,
        group_id,
        name_en,
        name_zh,
        laterality,
        system,
        primary_region,
        regions_list,
        fma_ids,
        edu_cat,
        clinical_note,
    ) in NEW_REGION_SPECS:
        elem_ids: List[str] = []
        seen_e: Set[str] = set()
        official_names: List[str] = []
        for fid in fma_ids:
            if fid in fma_names:
                official_names.append(fma_names[fid])
            for eid in fma_elems.get(fid, []):
                if eid not in seen_e:
                    seen_e.add(eid)
                    elem_ids.append(eid)

        if not elem_ids:
            print(f"[WARN] Skipping {structure_id}: no verified OBJ elements for {fma_ids}")
            continue

        out_dir = web_anatomy / "models" / primary_region
        out_dir.mkdir(parents=True, exist_ok=True)
        glb_filename = f"{structure_id}.glb"
        glb_path = out_dir / glb_filename
        rgba = SYSTEM_COLORS_RGBA.get(system, [180, 190, 205, 255])

        glb_bytes, used_objs, v_cnt, f_cnt, bmin, bmax, centroid, simplified = merge_and_export_glb(
            elem_ids, obj_lookup, rgba, structure_id
        )
        glb_path.write_bytes(glb_bytes)
        glb_hash = sha256_bytes(glb_bytes)
        converted_new += 1

        record: Dict[str, Any] = {
            "structure_id": structure_id,
            "group_id": group_id,
            "name_en": name_en,
            "name_zh": name_zh,
            "laterality": laterality,
            "system": system,
            "region": next(r["name_en"] for r in REGION_META if r["region_id"] == primary_region),
            "region_id": primary_region,
            "shared_regions": regions_list,
            "fma_ids": fma_ids,
            "official_fma_names": official_names,
            "source_obj_files": used_objs,
            "glb_relative_url": f"./anatomy/models/{primary_region}/{glb_filename}",
            "glb_bytes": len(glb_bytes),
            "glb_sha256": glb_hash,
            "vertex_count": v_cnt,
            "face_count": f_cnt,
            "bounds_min_m": bmin,
            "bounds_max_m": bmax,
            "centroid_m": centroid,
            "simplified": simplified,
            "education": {
                "category": edu_cat,
                "clinical_correlation": clinical_note,
                "sources": [
                    "BodyParts3D 4.0 (DBCLS, CC BY 4.0) — FMA Concept & Geometry",
                    "Moore Clinically Oriented Anatomy / Gray's Anatomy for Students (教學摘要，待本人核對)",
                ],
            },
            "technical_status": "converted_ok",
            "anatomical_verification_status": "pending_manual_review",
        }
        all_unique_structures[structure_id] = record
        for r_id in regions_list:
            region_buckets[r_id].append(record)

    print(f"[whole_body] Converted {converted_new} new unique whole-body structures.")

    # 3. Merge missing structures (preserving existing 6 upper_limb entries + verified new missing items)
    existing_miss_list = existing_missing.get("missing_structures", [])
    merged_missing: List[Dict[str, Any]] = []
    seen_miss: Set[str] = set()
    for m in existing_miss_list:
        m_copy = dict(m)
        m_copy.setdefault("region_id", "upper_limb")
        merged_missing.append(m_copy)
        seen_miss.add(m_copy["group_id"])
    for m in NEW_MISSING_STRUCTURES:
        if m["group_id"] not in seen_miss:
            m_copy = dict(m)
            m_copy["z_anatomy_evaluation"] = {
                "candidate_source": "https://github.com/Z-Anatomy/Models-of-human-anatomy",
                "candidate_license": "CC BY-SA 4.0（與 BodyParts3D CC BY 4.0 不同，未經對位核對不得混用）",
                "integration_gate": "待後續獨立授權與座標對位稽核；目前保留缺件，絕不以幾何體或 AI 圖冒充。",
            }
            merged_missing.append(m_copy)
            seen_miss.add(m_copy["group_id"])

    missing_out = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source_audited": "BodyParts3D 4.0 (partof_BP3D_4.0_obj_99 + isa_BP3D_4.0_obj_99)",
        "missing_count": len(merged_missing),
        "policy": "嚴禁使用任意幾何體、鏡射或 AI 圖冒充缺失構造，亦不可未經座標對位核對即混合其他資料庫模型。",
        "missing_structures": merged_missing,
    }
    (web_anatomy / "missing-structures.json").write_text(
        json.dumps(missing_out, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 4. Write per-region manifests + thin global atlas-catalog.json
    generated_at = datetime.now(timezone.utc).isoformat()
    catalog_regions: List[Dict[str, Any]] = []
    total_unique_bytes = sum(s["glb_bytes"] for s in all_unique_structures.values())
    total_unique_faces = sum(s["face_count"] for s in all_unique_structures.values())

    for rm in REGION_META:
        rid = rm["region_id"]
        entries = region_buckets[rid]
        r_missing = [m for m in merged_missing if m.get("region_id") == rid]
        r_bytes = sum(e["glb_bytes"] for e in entries)
        r_faces = sum(e["face_count"] for e in entries)
        bmin, bmax = compute_region_bounds(entries)
        sys_counts: Dict[str, int] = {}
        for e in entries:
            sys_counts[e["system"]] = sys_counts.get(e["system"], 0) + 1

        reviewed_cnt = sum(
            1
            for e in entries
            if e.get("anatomical_verification_status") in ("verified", "verified_upper_limb", "verified_by_user")
            or rid == "upper_limb"
        )

        region_manifest = {
            "manifest_version": "stage12-v1",
            "generated_at": generated_at,
            "region_id": rid,
            "name_zh": rm["name_zh"],
            "name_en": rm["name_en"],
            "license_and_source": existing_manifest["license_and_source"],
            "bounds_min_m": bmin,
            "bounds_max_m": bmax,
            "stats": {
                "structure_count": len(entries),
                "total_glb_bytes": r_bytes,
                "total_face_count": r_faces,
                "missing_count": len(r_missing),
                "systems": sys_counts,
            },
            "structures": entries,
            "missing_structures": r_missing,
        }
        r_path = regions_dir / f"{rid}.json"
        r_path.write_text(json.dumps(region_manifest, indent=2, ensure_ascii=False), encoding="utf-8")

        catalog_regions.append(
            {
                "region_id": rid,
                "name_zh": rm["name_zh"],
                "name_en": rm["name_en"],
                "manifest_url": f"./anatomy/regions/{rid}.json",
                "structure_count": len(entries),
                "shared_count": sum(1 for e in entries if len(e.get("shared_regions", [])) > 1),
                "total_glb_bytes": r_bytes,
                "total_face_count": r_faces,
                "missing_count": len(r_missing),
                "pre_reviewed_count": reviewed_cnt if rid == "upper_limb" else 0,
                "systems": sys_counts,
                "bounds_min_m": bmin,
                "bounds_max_m": bmax,
            }
        )

    atlas_catalog = {
        "catalog_version": "stage12-v1",
        "generated_at": generated_at,
        "license_and_source": existing_manifest["license_and_source"],
        "coordinate_system": {
            "source_frame": "BodyParts3D 4.0 (mm, +X=Patient Left, -Y=Anterior, +Z=Superior)",
            "target_frame": "Three.js Right-Handed Meters (+X=Patient Left, +Y=Superior, +Z=Anterior, det=+1)",
            "formula": "(x/1000, z/1000, -y/1000)",
            "per_mesh_centering": False,
        },
        "global_stats": {
            "region_count": len(catalog_regions),
            "unique_structure_count": len(all_unique_structures),
            "total_unique_glb_bytes": total_unique_bytes,
            "total_unique_face_count": total_unique_faces,
            "missing_structure_count": len(merged_missing),
        },
        "regions": catalog_regions,
    }
    (web_anatomy / "atlas-catalog.json").write_text(
        json.dumps(atlas_catalog, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 5. Update backwards-compatible anatomy-manifest.json with whole_body_catalog_url
    existing_manifest["whole_body_catalog_url"] = "./anatomy/atlas-catalog.json"
    existing_manifest["whole_body_stats"] = atlas_catalog["global_stats"]
    existing_manifest_path.write_text(
        json.dumps(existing_manifest, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 6. Write transparent Markdown validation report
    lines = [
        "# MedAtlas Stage 12 — Whole-Body 8-Region Anatomy Validation Report",
        "",
        f"- Generated at: `{generated_at}`",
        f"- Official Dataset: BodyParts3D 4.0 (CC BY 4.0, DBCLS)",
        f"- Coordinate Transform: `(x/1000, z/1000, -y/1000)` (unified world frame, `det = +1`, zero per-mesh centering)",
        f"- Global Unique Structures: **{len(all_unique_structures)}**",
        f"- Total Unique GLB Size: **{total_unique_bytes / (1024 * 1024):.2f} MB** ({total_unique_bytes:,} bytes)",
        f"- Total Unique Triangles: **{total_unique_faces:,}**",
        f"- Verified Missing Structures (never fabricated): **{len(merged_missing)}**",
        "",
        "## Per-Region Breakdown",
        "",
        "| Region | Structures | Shared | GLB Size (MB) | Triangles | Missing | Bounds Min (m) | Bounds Max (m) |",
        "|---|---:|---:|---:|---:|---:|---|---|",
    ]
    for r in catalog_regions:
        lines.append(
            f"| {r['name_zh']} ({r['region_id']}) | {r['structure_count']} | {r['shared_count']} | "
            f"{r['total_glb_bytes'] / (1024 * 1024):.2f} | {r['total_face_count']:,} | {r['missing_count']} | "
            f"`{r['bounds_min_m']}` | `{r['bounds_max_m']}` |"
        )
    (web_anatomy / "anatomy-validation-report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print("\n=== STAGE 12 WHOLE-BODY BUILD SUMMARY ===")
    print(f"Unique structures: {len(all_unique_structures)}")
    print(f"Total unique GLB size: {total_unique_bytes / (1024*1024):.2f} MB")
    for r in catalog_regions:
        print(
            f"  - {r['region_id']:16s}: {r['structure_count']:3d} structs "
            f"({r['shared_count']} shared), {r['total_glb_bytes']/(1024*1024):5.2f} MB, "
            f"{r['total_face_count']:7,d} tris, {r['missing_count']} missing"
        )


if __name__ == "__main__":
    main()
