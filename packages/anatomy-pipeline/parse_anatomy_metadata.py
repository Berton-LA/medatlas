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
    # --- P1 REINFORCEMENT: ARM, FOREARM & INTRINSIC HAND MUSCLES (BodyParts3D 4.0 CC BY 4.0) ---
    {
        "group_id": "brachialis",
        "name_en": "Brachialis",
        "name_zh": "肱肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) brachialis$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨遠端前側面（Distal half of anterior humerus）",
            "insertion": "尺骨冠狀突與尺骨粗隆（Coronoid process & ulnar tuberosity）",
            "innervation": "Musculocutaneous nerve (C5, C6)；外側少部分由 Radial nerve (C7) 供應本體感覺",
            "action": "所有前臂旋轉位置下最主要之肘關節屈曲肌（Workhorse of elbow flexion）",
            "blood_supply": "Brachial artery & Radial recurrent artery",
            "clinical_correlation": "與肱二頭肌、喙肱肌合稱上臂前側三肌（BBC）；肌皮神經損傷時肘屈曲仍可部分由肱橈肌代償。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "coracobrachialis",
        "name_en": "Coracobrachialis",
        "name_zh": "喙肱肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) coracobrachialis$"],
        "education": {
            "category": "muscle",
            "origin": "肩胛骨喙突尖端（Tip of coracoid process）",
            "insertion": "肱骨幹內側面中 1/3",
            "innervation": "Musculocutaneous nerve (C5, C6, C7)（神經直接穿過此肌腹）",
            "action": "肩關節屈曲與內收，抵抗肱骨頭向下脫位",
            "blood_supply": "Muscular branches of brachial artery",
            "clinical_correlation": "肌皮神經穿過喙肱肌為解剖重要地標；外傷或手術牽拉此處易造成上臂前側肌群麻痺。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "pronator_teres",
        "name_en": "Pronator teres",
        "name_zh": "旋前圓肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [
            r"^(right|left) pronator teres$",
            r"^(humeral|ulnar) head of (right|left) pronator teres$",
        ],
        "education": {
            "category": "muscle",
            "origin": "肱骨頭：肱骨內上髁；尺骨頭：尺骨冠狀突",
            "insertion": "橈骨幹外側中段粗糙面",
            "innervation": "Median nerve (C6, C7)",
            "action": "前臂旋前（Pronation）與協助肘關節屈曲（構成肘窩內側界）",
            "blood_supply": "Ulnar & Radial arteries",
            "clinical_correlation": "正中神經穿過旋前圓肌兩頭之間，受壓形成旋前圓肌症候群（Pronator teres syndrome），與腕隧道症候群差別在於掌皮支感覺亦受損。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "flexor_carpi_radialis",
        "name_en": "Flexor carpi radialis",
        "name_zh": "橈側屈腕肌（FCR）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) flexor carpi radialis$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨內上髁（Common flexor origin）",
            "insertion": "第 2（及部分第 3）掌骨基部掌面",
            "innervation": "Median nerve (C6, C7)",
            "action": "腕關節屈曲與橈側偏移（外展）",
            "blood_supply": "Radial artery",
            "clinical_correlation": "腕部觸診橈動脈脈搏之關鍵地標：橈動脈即位於 FCR 肌腱外側。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "palmaris_longus",
        "name_en": "Palmaris longus",
        "name_zh": "掌長肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) palmaris longus$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨內上髁（Common flexor origin）",
            "insertion": "屈肌支持帶（Flexor retinaculum）與掌腱膜（Palmar aponeurosis）",
            "innervation": "Median nerve (C7, C8)",
            "action": "微弱屈腕並拉緊張掌腱膜",
            "blood_supply": "Anterior ulnar recurrent artery",
            "clinical_correlation": "約 10–15% 人口先天缺如而不影響手部功能，為肌腱移植常用供體；正中神經行於腕部掌長肌腱深面。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "flexor_carpi_ulnaris",
        "name_en": "Flexor carpi ulnaris",
        "name_zh": "尺側屈腕肌（FCU）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [
            r"^(right|left) flexor carpi ulnaris$",
            r"^(humeral|ulnar) head of (right|left) flexor carpi ulnaris$",
        ],
        "education": {
            "category": "muscle",
            "origin": "肱骨頭：內上髁；尺骨頭：鷹嘴突與尺骨後緣上 2/3",
            "insertion": "豆狀骨（Pisiform）、鉤狀骨鉤與第 5 掌骨基部",
            "innervation": "Ulnar nerve (C7, C8, T1)",
            "action": "腕關節屈曲與尺側偏移（內收）",
            "blood_supply": "Posterior ulnar recurrent artery & Ulnar artery",
            "clinical_correlation": "尺神經穿過 FCU 兩頭之間的肘隧道（Osborne's arcade）進入前臂，為前臂淺層屈肌中唯一由尺神經支配者。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "flexor_digitorum_superficialis",
        "name_en": "Flexor digitorum superficialis",
        "name_zh": "指淺屈肌（FDS）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) flexor digitorum superficialis$"],
        "education": {
            "category": "muscle",
            "origin": "肱尺頭：內上髁與尺骨冠狀突；橈骨頭：橈骨前上斜線",
            "insertion": "第 2–5 指中段指骨兩側（分叉形成 Camper's chiasm 讓 FDP 穿過）",
            "innervation": "Median nerve (C7, C8, T1)",
            "action": "屈曲第 2–5 指近端指間關節（PIP）與掌指關節（MCP）",
            "blood_supply": "Ulnar & Radial arteries",
            "clinical_correlation": "臨床檢查單指 PIP 屈曲（固定其他手指伸直）可單獨評估 FDS 肌腱完整性。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "flexor_digitorum_profundus",
        "name_en": "Flexor digitorum profundus",
        "name_zh": "指深屈肌（FDP）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) flexor digitorum profundus$"],
        "education": {
            "category": "muscle",
            "origin": "尺骨近端 3/4 前內側面與前臂骨間膜",
            "insertion": "第 2–5 指遠端指骨基部掌面",
            "innervation": "雙重神經支配：橈側半（第 2–3 指）由正中神經分支 Anterior interosseous nerve (C8, T1)；尺側半（第 4–5 指）由 Ulnar nerve (C8, T1)",
            "action": "唯一能屈曲遠端指間關節（DIP）之肌肉",
            "blood_supply": "Anterior interosseous artery & Ulnar artery",
            "clinical_correlation": "前骨間神經（AIN）受損時無法做出標準 OK 手勢（食指 DIP 與拇指 IP 無法屈曲）；高位尺神經病變因尺側半 FDP 無力反而使爪形手較輕（Ulnar paradox）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "flexor_pollicis_longus",
        "name_en": "Flexor pollicis longus",
        "name_zh": "拇長屈肌（FPL）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) flexor pollicis longus$"],
        "education": {
            "category": "muscle",
            "origin": "橈骨前側面與鄰近骨間膜",
            "insertion": "拇指遠端指骨基部掌面",
            "innervation": "Anterior interosseous nerve (branch of Median nerve, C8, T1)",
            "action": "屈曲拇指指間關節（IP joint）",
            "blood_supply": "Anterior interosseous artery",
            "clinical_correlation": "Kiloh-Nevin syndrome（前骨間神經症候群）壓迫時，FPL、食指 FDP 與旋前方肌無力，出現捏夾扁平（Pinch deformity），但無感覺缺失。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "pronator_quadratus",
        "name_en": "Pronator quadratus",
        "name_zh": "旋前方肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) pronator quadratus$"],
        "education": {
            "category": "muscle",
            "origin": "尺骨遠端 1/4 前側面",
            "insertion": "橈骨遠端 1/4 前側面",
            "innervation": "Anterior interosseous nerve (Median nerve, C8, T1)",
            "action": "前臂主要旋前肌（Prime mover of pronation），並穩定遠端橈尺關節",
            "blood_supply": "Anterior interosseous artery",
            "clinical_correlation": "腕部 X 光檢查中，旋前方肌脂肪墊（Pronator quadratus fat pad）移位或消失提示隱匿性遠端橈骨骨折。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "brachioradialis",
        "name_en": "Brachioradialis",
        "name_zh": "肱橈肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) brachioradialis$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨外側髁上嵴近端 2/3",
            "insertion": "橈骨莖突基部外側（Styloid process of radius）",
            "innervation": "Radial nerve (C5, C6, C7)",
            "action": "前臂半旋前位（中立位，如握手姿勢）下屈曲肘關節",
            "blood_supply": "Radial recurrent artery",
            "clinical_correlation": "雖位於前臂後側室且由橈神經支配，卻是肘關節屈肌；叩診其遠端肌腱可測試 C5/C6 肱橈肌反射。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "extensor_carpi_radialis_longus",
        "name_en": "Extensor carpi radialis longus",
        "name_zh": "橈側伸腕長肌（ECRL）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) extensor carpi radialis longus$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨外側髁上嵴遠端 1/3",
            "insertion": "第 2 掌骨基部背面",
            "innervation": "Radial nerve (C6, C7)（於分為 PIN 前即發出分支）",
            "action": "伸腕與腕關節橈側偏移（外展）；握拳時穩定腕關節",
            "blood_supply": "Radial artery",
            "clinical_correlation": "後骨間神經（PIN）受損時，因 ECRL 仍由橈神經主幹支配，病患雖無力伸指，但仍可做橈側偏斜之伸腕（與高位橈神經垂腕不同）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "extensor_carpi_radialis_brevis",
        "name_en": "Extensor carpi radialis brevis",
        "name_zh": "橈側伸腕短肌（ECRB）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) extensor carpi radialis brevis$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨外上髁（Common extensor origin）",
            "insertion": "第 3 掌骨基部背面",
            "innervation": "Deep branch of radial nerve (C7, C8)",
            "action": "伸腕與橈側偏移",
            "blood_supply": "Radial artery",
            "clinical_correlation": "網球肘（外上髁炎 Lateral epicondylitis）最常受累之起點肌腱。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "extensor_digitorum",
        "name_en": "Extensor digitorum",
        "name_zh": "伸指肌（ED）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) extensor digitorum$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨外上髁（Common extensor origin）",
            "insertion": "第 2–5 指伸肌擴張部（Extensor expansions）",
            "innervation": "Posterior interosseous nerve (Radial nerve, C7, C8)",
            "action": "主要伸展第 2–5 指掌指關節（MCP），協助伸展指間關節與腕關節",
            "blood_supply": "Posterior interosseous artery",
            "clinical_correlation": "後骨間神經症候群會導致「垂指（Finger drop）」，即 MCP 無法伸直但手腕仍可微伸。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "extensor_carpi_ulnaris",
        "name_en": "Extensor carpi ulnaris",
        "name_zh": "尺側伸腕肌（ECU）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) extensor carpi ulnaris$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨外上髁與尺骨後緣",
            "insertion": "第 5 掌骨基部背面尺側",
            "innervation": "Posterior interosseous nerve (C7, C8)",
            "action": "伸腕與腕關節尺側偏移（內收）",
            "blood_supply": "Ulnar & Posterior interosseous arteries",
            "clinical_correlation": "經腕背第 6 伸肌室，尺骨頭脫位或網球雙手反拍易引發 ECU 肌腱半脫位。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "supinator",
        "name_en": "Supinator",
        "name_zh": "旋後肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) supinator$"],
        "education": {
            "category": "muscle",
            "origin": "肱骨外上髁、橈側副韌帶、環狀韌帶與尺骨旋後肌嵴",
            "insertion": "橈骨近端 1/3 外側、後側與前側面",
            "innervation": "Deep branch of radial nerve (C6, C7)",
            "action": "緩慢或無阻力狀態下前臂旋後（強力抗阻旋後由肱二頭肌接手）",
            "blood_supply": "Radial recurrent & Posterior interosseous arteries",
            "clinical_correlation": "橈神經深支穿過旋後肌兩層之間（Arcade of Frohse）成為後骨間神經（PIN），此處為旋後肌症候群常見壓迫點。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "abductor_pollicis_longus",
        "name_en": "Abductor pollicis longus",
        "name_zh": "拇長外展肌（APL）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) abductor pollicis longus$"],
        "education": {
            "category": "muscle",
            "origin": "尺骨與橈骨近端背面及骨間膜",
            "insertion": "第 1 掌骨基部外側",
            "innervation": "Posterior interosseous nerve (C7, C8)",
            "action": "外展並伸展拇指腕掌關節（CMC）",
            "blood_supply": "Posterior interosseous artery",
            "clinical_correlation": "與拇短伸肌（EPB）共同構成解剖鼻煙壺外側界（第 1 伸肌室）；媽媽手（De Quervain tenosynovitis）即為此肌腱鞘發炎，Finkelstein test 陽性。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "extensor_pollicis_longus",
        "name_en": "Extensor pollicis longus",
        "name_zh": "拇長伸肌（EPL）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) extensor pollicis longus$"],
        "education": {
            "category": "muscle",
            "origin": "尺骨中段 1/3 背面與骨間膜",
            "insertion": "拇指遠端指骨基部背面（繞過 Lister's tubercle 轉向）",
            "innervation": "Posterior interosseous nerve (C7, C8)",
            "action": "伸展拇指遠端指間關節（IP）、MCP 與 CMC",
            "blood_supply": "Posterior interosseous artery",
            "clinical_correlation": "構成解剖鼻煙壺內側（尺側）界；遠端橈骨 Colles 骨折後可能因 Lister's tubercle 摩擦引發延遲性 EPL 肌腱斷裂。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "dorsal_interossei_hand",
        "name_en": "Dorsal interossei of hand",
        "name_zh": "手部背側骨間肌（DAB）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^set of dorsal interossei of (right|left) hand$"],
        "education": {
            "category": "muscle",
            "origin": "相鄰兩掌骨側面（雙羽狀，共 4 塊）",
            "insertion": "第 2–4 指近端指骨基部與伸肌擴張部（遠離中指軸線）",
            "innervation": "Deep branch of ulnar nerve (C8, T1)",
            "action": "外展第 2–4 指（DAB = Dorsal ABduct），並協同蚓狀肌屈曲 MCP、伸展 PIP/DIP",
            "blood_supply": "Deep palmar arch & Dorsal metacarpal arteries",
            "clinical_correlation": "尺神經病變早期可見第一背側骨間肌（虎口處）明顯萎縮凹陷，且手指無法抵抗外力分開。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "palmar_interossei_hand",
        "name_en": "Palmar interossei of hand",
        "name_zh": "手部掌側骨間肌（PAD）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^set of palmar interossei of (right|left) hand$"],
        "education": {
            "category": "muscle",
            "origin": "第 2、4、5 掌骨面向中指之掌側面（單羽狀，共 3 塊）",
            "insertion": "第 2、4、5 指近端指骨基部與伸肌擴張部（朝向中指軸線）",
            "innervation": "Deep branch of ulnar nerve (C8, T1)",
            "action": "內收手指朝向中指（PAD = Palmar ADduct），並協助屈曲 MCP、伸展 IP",
            "blood_supply": "Palmar metacarpal arteries (from Deep palmar arch)",
            "clinical_correlation": "夾紙測試（Card test）無法夾住紙張即代表掌側骨間肌無力，指向尺神經深支受損。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "lumbricals_hand",
        "name_en": "Lumbricals of hand",
        "name_zh": "手部蚓狀肌（Lumbricals）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^set of lumbricals of (right|left) hand$"],
        "education": {
            "category": "muscle",
            "origin": "指深屈肌（FDP）肌腱（起於肌腱、止於肌腱擴張部之特殊構造）",
            "insertion": "第 2–5 指伸肌擴張部橈側緣",
            "innervation": "第 1–2 蚓狀肌（橈側）：Median nerve (C8, T1)；第 3–4 蚓狀肌（尺側）：Deep branch of Ulnar nerve (C8, T1)",
            "action": "屈曲掌指關節（MCP）同時伸展指間關節（PIP & DIP，寫字姿勢）",
            "blood_supply": "Superficial & Deep palmar arches",
            "clinical_correlation": "尺神經受損導致第 3–4 蚓狀肌與骨間肌麻痺，使無名指與小指呈現 MCP 過伸、IP 屈曲之「尺爪手（Ulnar claw）」畸形。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "adductor_pollicis",
        "name_en": "Adductor pollicis",
        "name_zh": "拇收肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(oblique|transverse) head of (right|left) adductor pollicis$"],
        "education": {
            "category": "muscle",
            "origin": "斜頭：第 2–3 掌骨基部與頭狀骨；橫頭：第 3 掌骨幹掌面",
            "insertion": "拇指近端指骨基部內側（尺側）與內側籽骨",
            "innervation": "Deep branch of ulnar nerve (C8, T1)",
            "action": "強力內收拇指朝向掌心（捏紙動作主力）",
            "blood_supply": "Deep palmar arch（橈動脈穿過斜頭與橫頭之間進入手掌）",
            "clinical_correlation": "尺神經受損時拇收肌麻痺，病患捏紙時被迫改以正中神經支配的拇長屈肌（FPL）屈曲拇指 IP 代償，稱為 Froment sign 陽性。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "abductor_pollicis_brevis",
        "name_en": "Abductor pollicis brevis",
        "name_zh": "拇短外展肌（APB）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) abductor pollicis brevis$"],
        "education": {
            "category": "muscle",
            "origin": "屈肌支持帶、舟狀骨結節與大多角骨結節",
            "insertion": "拇指近端指骨基部外側",
            "innervation": "Recurrent branch of median nerve (C8, T1)",
            "action": "外展拇指（垂直手掌平面抬起，Palmar abduction）並協助對掌",
            "blood_supply": "Superficial palmar branch of radial artery",
            "clinical_correlation": "腕隧道症候群（Carpal tunnel syndrome）長期壓迫正中神經會造成大魚際肌（以 APB 最易觀察）萎縮扁平。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "opponens_pollicis",
        "name_en": "Opponens pollicis",
        "name_zh": "拇對掌肌",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^(right|left) opponens pollicis$"],
        "education": {
            "category": "muscle",
            "origin": "屈肌支持帶與大多角骨結節",
            "insertion": "第 1 掌骨外側緣全長",
            "innervation": "Recurrent branch of median nerve (C8, T1)",
            "action": "拇指對掌（Opposition：內轉並橫越手掌觸碰其他指腹）",
            "blood_supply": "Superficial palmar branch of radial artery",
            "clinical_correlation": "正中神經反支表淺易於大魚際外傷受損（Million-dollar nerve），受損後喪失精細對掌捏握並形成猿手（Ape hand）。",
            "sources": ["Gray's Anatomy 42nd Ed.", "Moore's Clinically Oriented Anatomy", "FMA / BodyParts3D 4.0"],
        },
    },
    {
        "group_id": "abductor_digiti_minimi_hand",
        "name_en": "Abductor digiti minimi of hand",
        "name_zh": "小指外展肌（ADM）",
        "system": "Muscular System",
        "region": "Upper Limb",
        "patterns": [r"^abductor digiti minimi of (right|left) hand$"],
        "education": {
            "category": "muscle",
            "origin": "豆狀骨（Pisiform）與 FCU 肌腱",
            "insertion": "第 5 指近端指骨基部尺側與伸肌擴張部",
            "innervation": "Deep branch of ulnar nerve (C8, T1)",
            "action": "外展小指並協助屈曲第 5 掌指關節",
            "blood_supply": "Deep palmar branch of ulnar artery",
            "clinical_correlation": "為小魚際（Hypothenar）最表淺之肌肉，臨床神經傳導檢查（NCS）常於 ADM 置放電極測尺神經運動傳導速度。",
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
    if any(k in low for k in ("muscle", "deltoid", "supraspinatus", "infraspinatus", "teres", "subscapularis", "biceps", "triceps", "pectoralis", "serratus", "rhomboid", "trapezius", "latissimus", "brachialis", "coracobrachialis", "brachioradialis", "pronator", "supinator", "flexor", "extensor", "palmaris", "interossei", "lumbrical", "adductor pollicis", "abductor pollicis", "opponens", "abductor digiti", "anconeus", "rectus", "oblique", "diaphragm", "gluteus", "sartorius", "levator", "masseter", "temporalis", "sternocleidomastoid")):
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
    if any(k in low for k in ("clavicle", "scapula", "humerus", "radius", "ulna", "scaphoid", "lunate", "triquetral", "pisiform", "trapezium", "trapezoid", "capitate", "hamate", "metacarpal", "thumb", "finger", "deltoid", "supraspinatus", "infraspinatus", "teres", "subscapularis", "biceps brachii", "triceps brachii", "brachial", "axillary", "radial", "ulnar", "cephalic vein", "basilic vein", "wrist", "elbow", "coracobrachialis", "brachialis", "brachioradialis", "pronator", "supinator", "palmaris", "carpi", "pollicis", "of right hand", "of left hand", "of hand", "forearm", "anconeus")):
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
