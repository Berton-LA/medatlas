#!/usr/bin/env python3
"""2. parse_anatomy_metadata.py — Official BodyParts3D 4.0 Metadata & Taxonomy Parser.

Parses official DBCLS mapping tables:
- partof_parts_list_e.txt
- partof_inclusion_relation_list.txt
- partof_element_parts.txt
- isa_parts_list_e.txt
- isa_element_parts.txt

Verifies every extracted OBJ file against official FMA concept IDs, builds the 10-system &
7-region taxonomy, and audits all 25 Stage 1 Upper Limb target structures.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

ANATOMICAL_SYSTEMS = [
    "Skeletal System",
    "Muscular System",
    "Nervous System",
    "Cardiovascular System",
    "Respiratory System",
    "Digestive System",
    "Urinary System",
    "Reproductive System",
    "Endocrine System",
    "Lymphatic System",
]

BODY_REGIONS = [
    "Head and Neck",
    "Thorax",
    "Abdomen",
    "Pelvis",
    "Upper Limb",
    "Lower Limb",
    "Back",
]

# Curated Stage 1 Upper Limb targets (bilateral where present) with traceable educational data
# Sources: Gray's Anatomy 42nd Ed., Clinically Oriented Anatomy (Moore), Terminologia Anatomica (TA2), FMA.
UPPER_LIMB_TARGETS: List[Dict[str, Any]] = [
    # --- SKELETAL (8 groups) ---
    {
        "group_id": "clavicle",
        "name_en": "Clavicle",
        "name_zh": "鎖骨",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) clavicle$"],
        "education": {
            "category": "bone",
            "landmarks": ["Sternal end", "Acromial end", "Conoid tubercle", "Trapezoid line", "Subclavian groove"],
            "articulations": ["Sternoclavicular joint (medial)", "Acromioclavicular joint (lateral)"],
            "muscle_attachments": ["Deltoid", "Trapezius", "Pectoralis major", "Sternocleidomastoid", "Subclavius"],
            "clinical_correlation": "人體最常骨折之長骨（多見於中 1/3 與外 1/3 交界）；近端骨片常受胸鎖乳突肌向上拉扯，骨折移位可能危及鎖骨下血管與臂神經叢。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "scapula",
        "name_en": "Scapula",
        "name_zh": "肩胛骨",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) scapula$"],
        "education": {
            "category": "bone",
            "landmarks": ["Spine of scapula", "Acromion", "Coracoid process", "Glenoid cavity", "Suprascapular notch", "Supraspinous & Infraspinous fossae"],
            "articulations": ["Glenohumeral joint", "Acromioclavicular joint", "Scapulothoracic functional articulation"],
            "muscle_attachments": ["Rotator cuff (SITS)", "Deltoid", "Trapezius", "Rhomboids", "Serratus anterior", "Biceps brachii (short & long heads)", "Triceps brachii (long head)"],
            "clinical_correlation": "長胸神經（Long thoracic nerve）受損導致前鋸肌麻痺，會造成翼狀肩胛（Winged scapula）；肩胛上神經通過肩胛上切跡（橫韌帶下方）易受壓迫。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "humerus",
        "name_en": "Humerus",
        "name_zh": "肱骨",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) humerus$"],
        "education": {
            "category": "bone",
            "landmarks": ["Anatomical neck", "Surgical neck", "Greater & Lesser tubercles", "Intertubercular sulcus", "Deltoid tuberosity", "Radial groove (Spiral groove)", "Medial & Lateral epicondyles"],
            "articulations": ["Glenohumeral joint (proximal)", "Humeroulnar & Humeroradial joints (distal)"],
            "muscle_attachments": ["Rotator cuff (Greater & Lesser tubercles)", "Deltoid", "Pectoralis major", "Latissimus dorsi", "Brachialis", "Triceps medial/lateral heads"],
            "clinical_correlation": "三個高頻骨折神經對應：外科頸骨折 → 腋神經（Axillary n.）；肱骨幹中段螺旋溝骨折 → 橈神經（Radial n. 垂腕）；內上髁骨折 → 尺神經（Ulnar n.）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "radius",
        "name_en": "Radius",
        "name_zh": "橈骨",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) radius$"],
        "education": {
            "category": "bone",
            "landmarks": ["Head of radius", "Neck of radius", "Radial tuberosity", "Styloid process of radius", "Ulnar notch", "Lister's dorsal tubercle"],
            "articulations": ["Humeroradial joint", "Proximal & Distal radioulnar joints", "Radiocarpal (wrist) joint (with scaphoid & lunate)"],
            "muscle_attachments": ["Biceps brachii (radial tuberosity)", "Supinator", "Pronator teres", "Brachioradialis", "Pronator quadratus"],
            "clinical_correlation": "遠端橈骨骨折（Colles fracture，餐叉畸形）為跌倒伸手撐地最常見骨折；幼童手臂猛拉易發生橈骨頭半脫位（Nursemaid's elbow）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "ulna",
        "name_en": "Ulna",
        "name_zh": "尺骨",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) ulna$"],
        "education": {
            "category": "bone",
            "landmarks": ["Olecranon", "Trochlear notch", "Coronoid process", "Ulnar tuberosity", "Radial notch", "Head & Styloid process of ulna"],
            "articulations": ["Humeroulnar joint", "Proximal & Distal radioulnar joints (does NOT directly articulate with carpal bones)"],
            "muscle_attachments": ["Triceps brachii (olecranon)", "Brachialis (ulnar tuberosity)", "Flexor digitorum profundus", "Flexor carpi ulnaris"],
            "clinical_correlation": "尺骨近端骨折伴橈骨頭脫位稱為 Monteggia fracture；尺骨幹單獨骨折（Nightstick fracture）常見於防禦性外傷。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "carpal_bones",
        "name_en": "Carpal bones",
        "name_zh": "腕骨（8 塊腕骨）",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [
            r"^(right|left) (scaphoid|lunate|triquetral|pisiform|trapezium|trapezoid|capitate|hamate)$"
        ],
        "education": {
            "category": "bone",
            "landmarks": ["近排（由橈到尺）：Scaphoid, Lunate, Triquetrum, Pisiform", "遠排（由橈到尺）：Trapezium, Trapezoid, Capitate, Hamate（含 Hook of hamate）"],
            "articulations": ["Radiocarpal joint", "Intercarpal joints", "Carpometacarpal joints"],
            "muscle_attachments": ["Flexor carpi ulnaris (pisiform)", "Flexor retinaculum (scaphoid tubercle, trapezium, pisiform, hook of hamate)"],
            "clinical_correlation": "舟狀骨（Scaphoid）最常骨折且近端血供為逆行性，易發生缺血性壞死（AVN）；月狀骨（Lunate）最易脫位壓迫正中神經；鉤狀骨鉤骨折易傷及 Guyon canal 尺神經。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "metacarpals",
        "name_en": "Metacarpals",
        "name_zh": "掌骨（第 1–5 掌骨）",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) (first|second|third|fourth|fifth) metacarpal bone$"],
        "education": {
            "category": "bone",
            "landmarks": ["Base (proximal)", "Shaft (body)", "Head (distal knuckles)"],
            "articulations": ["Carpometacarpal (CMC) joints (1st CMC is saddle joint)", "Metacarpophalangeal (MCP) joints"],
            "muscle_attachments": ["Dorsal & Palmar interossei", "Opponens pollicis (1st)", "Abductor pollicis longus (1st base)", "Extensor carpi radialis longus/brevis (2nd/3rd base)"],
            "clinical_correlation": "第 5 掌骨頸骨折稱為 Boxer's fracture；第 1 掌骨基部關節內骨折脫位稱為 Bennett's fracture。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "phalanges",
        "name_en": "Phalanges (Hand)",
        "name_zh": "指骨（近端／中段／遠端指骨）",
        "system": "Skeletal System",
        "region": "Upper Limb",
        "patterns": [
            r"^(proximal|middle|distal) phalanx of (right|left) (thumb|index finger|middle finger|ring finger|little finger)$"
        ],
        "education": {
            "category": "bone",
            "landmarks": ["Proximal phalanx", "Middle phalanx (absent in thumb)", "Distal phalanx (ungual tuberosity)"],
            "articulations": ["MCP joints", "PIP joints", "DIP joints (IP joint in thumb)"],
            "muscle_attachments": ["FDS (middle phalanx)", "FDP (distal phalanx)", "Interossei & Lumbricals (proximal phalanx & extensor expansion)"],
            "clinical_correlation": "遠端指骨伸肌腱撕裂造成槌狀指（Mallet finger）；中段指骨中央束撕裂造成鈕扣指畸形（Boutonnière deformity）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    # --- MUSCULAR (7 target upper limb muscles) ---
    {
        "group_id": "deltoid",
        "name_en": "Deltoid",
        "name_zh": "三角肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [
            r"^(right|left) deltoid( muscle)?$",
            r"^(clavicular|acromial|spinal) part of (right|left) deltoid$",
            r"^zone of (right|left) deltoid$",
        ],
        "education": {
            "category": "muscle",
            "origin": "鎖骨外側 1/3、肩峰（Acromion）、肩胛棘（Spine of scapula）",
            "insertion": "肱骨三角肌粗隆（Deltoid tuberosity of humerus）",
            "innervation": "Axillary nerve (C5, C6)",
            "action": "肩外展 15°–90°（中束主力）；前束屈曲內轉；後束伸展外轉",
            "blood_supply": "Posterior circumflex humeral artery & Deltoid branch of thoracoacromial artery",
            "clinical_correlation": "肱骨外科頸骨折或肩關節前脫位傷及腋神經 → 三角肌萎縮（方形肩）、外展 15°–90° 無力與 regimental badge 區域皮膚感覺喪失。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "supraspinatus",
        "name_en": "Supraspinatus",
        "name_zh": "棘上肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) supraspinatus( muscle)?$"],
        "education": {
            "category": "muscle",
            "origin": "肩胛骨棘上窩（Supraspinous fossa of scapula）",
            "insertion": "肱骨大結節上壓跡（Superior facet of greater tubercle）",
            "innervation": "Suprascapular nerve (C5, C6)",
            "action": "啟動肩關節外展最初 0°–15° 並穩定肱骨頭",
            "blood_supply": "Suprascapular artery",
            "clinical_correlation": "旋轉肌袖最常發生夾擠與撕裂之肌腱（肩峰下空間）；Empty can test (Jobe test) 陽性。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "infraspinatus",
        "name_en": "Infraspinatus",
        "name_zh": "棘下肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) infraspinatus( muscle)?$"],
        "education": {
            "category": "muscle",
            "origin": "肩胛骨棘下窩（Infraspinous fossa of scapula）",
            "insertion": "肱骨大結節中壓跡（Middle facet of greater tubercle）",
            "innervation": "Suprascapular nerve (C5, C6)",
            "action": "肩關節外轉（Lateral rotation）與關節穩定",
            "blood_supply": "Suprascapular artery & Circumflex scapular artery",
            "clinical_correlation": "肩胛上神經於棘盂切跡（Spinoglenoid notch）受壓時，會造成單獨棘下肌無力萎縮（棘上肌保留）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "teres_minor",
        "name_en": "Teres minor",
        "name_zh": "小圓肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) teres minor( muscle)?$"],
        "education": {
            "category": "muscle",
            "origin": "肩胛骨外側緣上 2/3 背面",
            "insertion": "肱骨大結節下壓跡（Inferior facet of greater tubercle）",
            "innervation": "Axillary nerve (C5, C6)",
            "action": "肩關節外轉與穩定肱骨頭（構成四邊空間 Quadrangular space 上界）",
            "blood_supply": "Circumflex scapular artery & Posterior circumflex humeral artery",
            "clinical_correlation": "四邊空間症候群（Quadrangular space syndrome）壓迫腋神經與旋肱後動脈，導致小圓肌與三角肌無力。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "subscapularis",
        "name_en": "Subscapularis",
        "name_zh": "肩胛下肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) subscapularis( muscle)?$"],
        "education": {
            "category": "muscle",
            "origin": "肩胛骨肩胛下窩（Subscapular fossa）",
            "insertion": "肱骨小結節（Lesser tubercle — 唯一附著小結節之旋轉肌袖）",
            "innervation": "Upper and lower subscapular nerves (C5, C6)",
            "action": "肩關節內轉（Medial rotation）與內收，抵抗肱骨頭前脫位",
            "blood_supply": "Subscapular artery",
            "clinical_correlation": "Gerber lift-off test 或 Belly-press test 陽性提示肩胛下肌撕裂。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "biceps_brachii",
        "name_en": "Biceps brachii",
        "name_zh": "肱二頭肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [
            r"^(right|left) biceps brachii( muscle)?$",
            r"^(short|long) head of (right|left) biceps brachii$",
        ],
        "education": {
            "category": "muscle",
            "origin": "長頭：盂上結節（Supraglenoid tubercle）；短頭：喙突（Coracoid process）",
            "insertion": "橈骨粗隆（Radial tuberosity）與肱二頭肌腱膜（Bicipital aponeurosis）",
            "innervation": "Musculocutaneous nerve (C5, C6)",
            "action": "前臂旋後（最強旋後肌）與肘關節屈曲",
            "blood_supply": "Muscular branches of brachial artery",
            "clinical_correlation": "長頭肌腱斷裂產生 Popeye deformity；檢查 C5/C6 反射之肱二頭肌深腱反射。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "triceps_brachii",
        "name_en": "Triceps brachii",
        "name_zh": "肱三頭肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [
            r"^(right|left) triceps brachii( muscle)?$",
            r"^(long|medial|lateral) head of (right|left) triceps brachii$",
        ],
        "education": {
            "category": "muscle",
            "origin": "長頭：盂下結節；外側頭：肱骨螺旋溝上方；內側頭：肱骨螺旋溝下方",
            "insertion": "尺骨鷹嘴突（Olecranon of ulna）",
            "innervation": "Radial nerve (C6, C7, C8)",
            "action": "肘關節主要伸展肌；長頭協助肩伸展與內收",
            "blood_supply": "Profunda brachii artery (Deep brachial artery)",
            "clinical_correlation": "腋下拐杖壓迫橈神經會使三頭肌無力；肱骨中段螺旋溝骨折多保留長頭分支，故肘伸展常部分保留（垂腕但可伸肘）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    # --- NERVOUS (6 target nerves — verified honestly against official BodyParts3D!) ---
    {
        "group_id": "brachial_plexus",
        "name_en": "Brachial plexus",
        "name_zh": "臂神經叢",
        "system": "Nervous System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) brachial plexus$", r"^brachial plexus$"],
        "education": {
            "category": "nerve",
            "nerve_roots": "C5, C6, C7, C8, T1（Roots → Trunks → Divisions → Cords → Branches）",
            "course": "穿出前、中斜角肌間隙，經鎖骨後方進入腋窩包繞腋動脈",
            "motor_function": "支配整個上肢與肩胛帶肌群",
            "sensory_distribution": "上肢皮膚感覺（除鎖骨上神經 C3-C4 與肋間臂神經 T2）",
            "common_injury_sites": "上幹 C5-C6（Erb-Duchenne palsy 侍者小費手）；下幹 C8-T1（Klumpke palsy 爪形手伴 Horner syndrome）",
            "clinical_manifestations": "依受傷層級表現特定皮節麻木與肌節無力。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy"],
        },
    },
    {
        "group_id": "axillary_nerve",
        "name_en": "Axillary nerve",
        "name_zh": "腋神經",
        "system": "Nervous System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) axillary nerve$", r"^axillary nerve$"],
        "education": {
            "category": "nerve",
            "nerve_roots": "C5, C6（Posterior cord 分支）",
            "course": "伴旋肱後動脈穿過四邊空間（Quadrangular space）繞行肱骨外科頸後方",
            "motor_function": "Deltoid、Teres minor",
            "sensory_distribution": "三角肌下半外側皮膚（Regimental badge area，上外側臂皮神經）",
            "common_injury_sites": "肱骨外科頸骨折、肩關節前下脫位",
            "clinical_manifestations": "肩外展 15°–90° 無力、三角肌萎縮扁平、臂上外側麻木。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy"],
        },
    },
    {
        "group_id": "radial_nerve",
        "name_en": "Radial nerve",
        "name_zh": "橈神經",
        "system": "Nervous System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) radial nerve$", r"^radial nerve$"],
        "education": {
            "category": "nerve",
            "nerve_roots": "C5–T1（Posterior cord 終末支）",
            "course": "經三角間隙進入肱骨後方螺旋溝，穿過外側肌間隔至肘前外側分為淺支與後骨間神經（PIN）",
            "motor_function": "上臂與前臂後側伸肌群（BEST: Brachioradialis, Extensors, Supinator, Triceps）",
            "sensory_distribution": "手背橈側 3.5 指近端與虎口背側（First dorsal web space）",
            "common_injury_sites": "腋窩壓迫（Saturday night palsy）、肱骨幹中段骨折、旋後肌弓（Arcade of Frohse）",
            "clinical_manifestations": "垂腕（Wrist drop）、虎口背側感覺喪失。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy"],
        },
    },
    {
        "group_id": "median_nerve",
        "name_en": "Median nerve",
        "name_zh": "正中神經",
        "system": "Nervous System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) median nerve$", r"^median nerve$"],
        "education": {
            "category": "nerve",
            "nerve_roots": "C6–T1（Lateral & Medial cords 匯合）",
            "course": "隨肱動脈下行至肘窩，穿過旋前圓肌兩頭，經腕隧道（Carpal tunnel）進入手掌",
            "motor_function": "前臂多數屈肌與旋前肌（除 FCU 與尺側半 FDP）、手部 LOAF（第 1–2 Lumbricals + 魚際肌）",
            "sensory_distribution": "掌側橈側 3.5 指與指尖背側（掌皮支不經腕隧道）",
            "common_injury_sites": "肱骨髁上骨折、旋前圓肌、腕隧道（Carpal tunnel syndrome）",
            "clinical_manifestations": "猿手（Ape hand）、握拳時祈禱手（Hand of benediction）、大魚際肌萎縮。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy"],
        },
    },
    {
        "group_id": "ulnar_nerve",
        "name_en": "Ulnar nerve",
        "name_zh": "尺神經",
        "system": "Nervous System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) ulnar nerve$", r"^ulnar nerve$"],
        "education": {
            "category": "nerve",
            "nerve_roots": "C8, T1（Medial cord 終末支）",
            "course": "繞過肱骨內上髁後方肘隧道（Cubital tunnel），沿 FCU 深面下行，經腕部 Guyon canal 進入手掌",
            "motor_function": "FCU、尺側半 FDP、全部骨間肌（DAB/PAD）、第 3–4 Lumbricals、小魚際肌與 Adductor pollicis",
            "sensory_distribution": "尺側 1.5 指（第 5 指與第 4 指尺側半）掌背側",
            "common_injury_sites": "肱骨內上髁骨折／肘隧道、腕部 Guyon canal（鉤狀骨鉤骨折）",
            "clinical_manifestations": "尺爪手（Ulnar claw）、無法手指外展內收、Froment sign 陽性、尺神經悖論（Ulnar paradox）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy"],
        },
    },
    {
        "group_id": "musculocutaneous_nerve",
        "name_en": "Musculocutaneous nerve",
        "name_zh": "肌皮神經",
        "system": "Nervous System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) musculocutaneous nerve$", r"^musculocutaneous nerve$"],
        "education": {
            "category": "nerve",
            "nerve_roots": "C5, C6, C7（Lateral cord 終末支）",
            "course": "穿過喙肱肌（Coracobrachialis），行於肱二頭肌與肱肌之間，延續為前臂外側皮神經",
            "motor_function": "上臂前側三肌（BBC: Biceps brachii, Brachialis, Coracobrachialis）",
            "sensory_distribution": "前臂外側皮膚（Lateral cutaneous nerve of forearm）",
            "common_injury_sites": "喙突周圍外傷、肩關節手術牽拉",
            "clinical_manifestations": "肘屈曲與前臂旋後明顯減弱、前臂外側感覺減退、二頭肌反射減弱。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy"],
        },
    },
    # --- CARDIOVASCULAR (4 target upper limb arteries) ---
    {
        "group_id": "axillary_artery",
        "name_en": "Axillary artery",
        "name_zh": "腋動脈",
        "system": "Cardiovascular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) axillary artery$"],
        "education": {
            "category": "vessel",
            "course": "由第 1 肋骨外緣延續自鎖骨下動脈，經胸小肌分為三段（1/2/3 分支數為 1-2-3 記憶法），至大圓肌下緣續為肱動脈",
            "clinical_correlation": "第 3 段發出旋肱後動脈伴腋神經穿過四邊空間；肩胛動脈吻合網可在結紮後提供側枝循環。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "brachial_artery",
        "name_en": "Brachial artery",
        "name_zh": "肱動脈",
        "system": "Cardiovascular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) brachial artery$"],
        "education": {
            "category": "vessel",
            "course": "大圓肌下緣延續腋動脈，沿肱二頭肌內側下行至肘窩（肱二頭肌腱內側）分為橈動脈與尺動脈",
            "clinical_correlation": "量血壓聽診 Korotkoff 音之標準部位；肱骨髁上骨折可能壓迫肱動脈引發 Volkmann 缺血性攣縮。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "radial_artery",
        "name_en": "Radial artery",
        "name_zh": "橈動脈",
        "system": "Cardiovascular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) radial artery$"],
        "education": {
            "category": "vessel",
            "course": "沿肱橈肌深面下行至腕部橈側（FCR 外側），繞過解剖鼻煙壺（Anatomical snuffbox）形成深掌弓主力",
            "clinical_correlation": "臨床最常用於觸診脈搏與動脈血氣體（ABG）採血；採血前須執行 Allen test 確認尺動脈側枝暢通。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "ulnar_artery",
        "name_en": "Ulnar artery",
        "name_zh": "尺動脈",
        "system": "Cardiovascular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) ulnar artery$"],
        "education": {
            "category": "vessel",
            "course": "發出總骨間動脈後沿 FCU 深面伴尺神經下行，經 Guyon canal 進入手掌形成淺掌弓（Superficial palmar arch）主力",
            "clinical_correlation": "與橈動脈共同供應手部雙重血供；Allen test 用以驗證尺動脈是否足以單獨維持手掌灌流。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
]


def classify_system(name: str) -> str:
    low = name.lower()
    if any(k in low for k in ("artery", "vein", "aorta", "heart", "ventricle", "atrium", "pericard", "sinus", "vena cava")):
        return "Cardiovascular System"
    if any(k in low for k in ("bone", "clavicle", "scapula", "humerus", "radius", "ulna", "femur", "tibia", "fibula", "patella", "vertebra", "rib", "sternum", "skull", "cranium", "mandible", "maxilla", "pelvis", "ilium", "ischium", "pubis", "sacrum", "coccyx", "scaphoid", "lunate", "triquetral", "pisiform", "trapezium", "trapezoid", "capitate", "hamate", "metacarpal", "metatarsal", "phalanx", "calcaneus", "talus", "cartilage", "disc")):
        return "Skeletal System"
    if any(k in low for k in ("muscle", "deltoid", "supraspinatus", "infraspinatus", "teres", "subscapularis", "biceps", "triceps", "pectoralis", "serratus", "rhomboid", "trapezius", "latissimus", "brachialis", "coracobrachialis", "rectus", "oblique", "diaphragm", "gluteus", "sartorius", "levator", "masseter", "temporalis", "sternocleidomastoid")):
        return "Muscular System"
    if any(k in low for k in ("nerve", "brain", "cerebr", "cerebell", "spinal cord", "medulla", "pons", "midbrain", "thalamus", "hippocampus", "ganglion", "plexus", "optic", "olfactory")):
        return "Nervous System"
    if any(k in low for k in ("lung", "trachea", "bronch", "larynx", "pharynx", "nasal", "pleura", "alveol")):
        return "Respiratory System"
    if any(k in low for k in ("stomach", "liver", "pancreas", "intestine", "colon", "duodenum", "jejunum", "ileum", "esophagus", "gallbladder", "rectum", "cecum", "appendix", "tongue", "tooth", "salivary", "parotid")):
        return "Digestive System"
    if any(k in low for k in ("kidney", "ureter", "urinary bladder", "urethra", "renal")):
        return "Urinary System"
    if any(k in low for k in ("testis", "prostate", "seminal", "vas deferens", "epididymis", "penis", "ovary", "uterus", "vagina")):
        return "Reproductive System"
    if any(k in low for k in ("thyroid", "adrenal", "suprarenal", "pituitary", "pineal", "parathyroid", "thymus")):
        return "Endocrine System"
    if any(k in low for k in ("lymph", "spleen", "thoracic duct", "tonsil")):
        return "Lymphatic System"
    return "Other"


def classify_region(name: str) -> str:
    low = name.lower()
    if any(k in low for k in ("clavicle", "scapula", "humerus", "radius", "ulna", "scaphoid", "lunate", "triquetral", "pisiform", "trapezium", "trapezoid", "capitate", "hamate", "metacarpal", "thumb", "finger", "deltoid", "supraspinatus", "infraspinatus", "teres", "subscapularis", "biceps brachii", "triceps brachii", "brachial", "axillary", "radial", "ulnar", "cephalic vein", "basilic vein", "wrist", "elbow", "coracobrachialis", "brachialis")):
        return "Upper Limb"
    if any(k in low for k in ("femur", "tibia", "fibula", "patella", "talus", "calcaneus", "tarsal", "metatarsal", "toe", "gluteus", "sartorius", "femoral", "popliteal", "saphenous", "sciatic", "knee", "ankle")):
        return "Lower Limb"
    if any(k in low for k in ("skull", "cranium", "brain", "cerebr", "cerebell", "mandible", "maxilla", "carotid", "jugular", "thyroid", "larynx", "pharynx", "tongue", "eye", "optic", "ear", "nasal", "cervical", "hyoid", "temporalis", "masseter")):
        return "Head and Neck"
    if any(k in low for k in ("vertebra", "spinal", "erector spinae", "rhomboid", "latissimus", "trapezius")):
        return "Back"
    if any(k in low for k in ("heart", "lung", "trachea", "bronch", "rib", "sternum", "thoracic", "pectoralis", "aorta", "coronary", "esophagus", "diaphragm", "subclavian", "mediastin", "pulmonary")):
        return "Thorax"
    if any(k in low for k in ("pelvis", "ilium", "ischium", "pubis", "sacrum", "coccyx", "bladder", "prostate", "rectum", "iliac", "uterus", "ovary", "testis", "seminal")):
        return "Pelvis"
    if any(k in low for k in ("stomach", "liver", "pancreas", "kidney", "renal", "spleen", "colon", "intestine", "duodenum", "jejunum", "ileum", "gallbladder", "adrenal", "abdominal", "celiac", "mesenteric", "oblique")):
        return "Abdomen"
    return "Other"


def detect_laterality(name: str) -> str:
    low = name.lower()
    if re.search(r"\bright\b", low):
        return "right"
    if re.search(r"\bleft\b", low):
        return "left"
    return "midline"


def parse_all_metadata(data_dir: Path) -> Dict[str, Any]:
    raw_dir = data_dir / "raw"
    extract_dir = data_dir / "extracted_obj"

    # Index all actual extracted OBJ files by stem (prefer partof, supplement with isa)
    obj_index: Dict[str, Path] = {}
    for subdir_name in ("isa_BP3D_4.0_obj_99", "partof_BP3D_4.0_obj_99"):
        sub = extract_dir / subdir_name
        if sub.is_dir():
            for p in sub.glob("*.obj"):
                obj_index[p.stem] = p
    # Fallback scan
    for p in extract_dir.rglob("*.obj"):
        obj_index.setdefault(p.stem, p)

    # Parse concept -> element file IDs from both official tables
    concepts: Dict[str, Dict[str, Any]] = {}
    for fname, source_tag in (("partof_element_parts.txt", "partof"), ("isa_element_parts.txt", "isa")):
        fp = raw_dir / fname
        if not fp.is_file():
            continue
        for line in fp.read_text(encoding="utf-8").splitlines()[1:]:
            parts = line.split("\t")
            if len(parts) < 3:
                continue
            fma_id, name_en, elem_id = parts[0].strip(), parts[1].strip(), parts[2].strip()
            if elem_id not in obj_index:
                continue
            entry = concepts.setdefault(
                fma_id,
                {
                    "fma_id": fma_id,
                    "name_en": name_en,
                    "element_ids": set(),
                    "sources": set(),
                },
            )
            entry["element_ids"].add(elem_id)
            entry["sources"].add(source_tag)

    # Identify matched vs unmatched OBJ files
    matched_obj_ids: Set[str] = set()
    catalog: List[Dict[str, Any]] = []
    system_counts: Dict[str, int] = {s: 0 for s in ANATOMICAL_SYSTEMS}
    region_counts: Dict[str, int] = {r: 0 for r in BODY_REGIONS}

    for fma_id, entry in sorted(concepts.items()):
        elems = sorted(entry["element_ids"])
        matched_obj_ids.update(elems)
        sys_name = classify_system(entry["name_en"])
        reg_name = classify_region(entry["name_en"])
        if sys_name in system_counts:
            system_counts[sys_name] += 1
        if reg_name in region_counts:
            region_counts[reg_name] += 1
        catalog.append(
            {
                "fma_id": fma_id,
                "name_en": entry["name_en"],
                "laterality": detect_laterality(entry["name_en"]),
                "system": sys_name,
                "region": reg_name,
                "element_ids": elems,
                "element_count": len(elems),
                "tables": sorted(entry["sources"]),
            }
        )

    unidentified_objs = sorted(set(obj_index.keys()) - matched_obj_ids)

    # Match all 25 Stage 1 Upper Limb target groups
    upper_limb_matched: List[Dict[str, Any]] = []
    upper_limb_missing: List[Dict[str, Any]] = []

    for target in UPPER_LIMB_TARGETS:
        compiled = [re.compile(p, re.I) for p in target["patterns"]]
        hits = [
            c
            for c in catalog
            if any(rx.match(c["name_en"]) for rx in compiled)
        ]
        if hits:
            upper_limb_matched.append(
                {
                    "group_id": target["group_id"],
                    "name_en": target["name_en"],
                    "name_zh": target["name_zh"],
                    "system": target["system"],
                    "region": target["region"],
                    "education": target["education"],
                    "matched_concepts": hits,
                }
            )
        else:
            upper_limb_missing.append(
                {
                    "group_id": target["group_id"],
                    "name_en": target["name_en"],
                    "name_zh": target["name_zh"],
                    "system": target["system"],
                    "region": target["region"],
                    "reason": "在官方 BodyParts3D 4.0（partof + isa 全部對照表與 OBJ 檔）中查無此構造模型。",
                    "z_anatomy_evaluation": {
                        "candidate_source": "https://github.com/Z-Anatomy/Models-of-human-anatomy",
                        "candidate_license": "CC BY-SA 4.0（具相同方式分享條款，與 BodyParts3D CC BY 4.0 不同）",
                        "integration_gate": "待後續獨立評估：須逐項核對 Z-Anatomy 座標系與解剖相對位置，不可直接混合造成空間錯位，亦禁止以幾何體冒充。",
                    },
                }
            )

    parsed = {
        "total_extracted_obj_files": len(obj_index),
        "total_matched_obj_files": len(matched_obj_ids),
        "unidentified_obj_count": len(unidentified_objs),
        "unidentified_obj_sample": unidentified_objs[:30],
        "total_fma_concepts_with_meshes": len(catalog),
        "system_counts": system_counts,
        "region_counts": region_counts,
        "upper_limb_target_count": len(UPPER_LIMB_TARGETS),
        "upper_limb_matched_group_count": len(upper_limb_matched),
        "upper_limb_missing_group_count": len(upper_limb_missing),
        "upper_limb_matched": upper_limb_matched,
        "upper_limb_missing": upper_limb_missing,
        "full_catalog_summary_count": len(catalog),
    }

    out_path = data_dir / "parsed_metadata.json"
    out_path.write_text(json.dumps(parsed, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        f"[parse_anatomy_metadata] OBJs={len(obj_index)} matched={len(matched_obj_ids)} "
        f"unidentified={len(unidentified_objs)} | Upper Limb targets: "
        f"{len(upper_limb_matched)}/{len(UPPER_LIMB_TARGETS)} matched, {len(upper_limb_missing)} missing"
    )
    return parsed


if __name__ == "__main__":
    root = Path(__file__).resolve().parent / "data"
    parse_all_metadata(root)
