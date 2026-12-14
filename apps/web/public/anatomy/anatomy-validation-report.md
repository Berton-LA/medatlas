# MedAtlas 3D Anatomy Validation Report

- **Generated (UTC)**: `2026-12-14T16:24:32.114135+00:00`
- **Primary Official Dataset**: BodyParts3D 4.0 (DBCLS, CC BY 4.0)

## 1. Summary Metrics

- Official OBJ files extracted (`partof` + `isa`): **2234**
- Official OBJ files matched to FMA concepts: **2234**
- Unidentified OBJ files: **0**
- Stage 1 Upper Limb GLB models converted: **88** (7.02 MB total)
- Technical GLB geometry integrity checks passed: **88 / 88**
- Automated anatomical spatial & laterality checks passed: **YES**
- Stage 1 target structures missing from BodyParts3D 4.0: **6** (see `missing-structures.json`)

## 2. Technical Verification vs Medical Anatomical Verification

| Layer | Status | Details |
|---|---|---|
| **Technical Load & Mesh Integrity** | `PASSED` | All 88 GLB meshes reload cleanly via `trimesh`, have finite coordinates, valid bounding extents, and zero per-mesh centering distortion. |
| **Automated Anatomical Spatial & Laterality Rules** | `PASSED` | Verified `+X = Patient Left / -X = Patient Right`, `Clavicle > Humerus > Radius > Carpals > Metacarpals > Phalanges` superior-inferior ordering, and rotator cuff proximity to scapula. |
| **Clinical Visual Sign-Off (Instructor / Medical Student Review)** | `PENDING_USER_REVIEW` | Technical & FMA spatial checks passed; final clinical sign-off on visual details & iPad Safari real-device touch performance remains user-verified. |

## 3. Spatial & Laterality Audit

- **PASS** — RIGHT Upper Limb Superior->Inferior Y ordering (Clavicle > Humerus > Radius > Carpals > Metacarpals > Phalanges)
  - Centroid Y (m): `{"right_clavicle": 1.3369, "right_humerus": 1.1868, "right_radius": 0.916, "right_carpal_bones": 0.7961, "right_metacarpals": 0.7586, "right_phalanges": 0.7036}`
- **PASS** — LEFT Upper Limb Superior->Inferior Y ordering (Clavicle > Humerus > Radius > Carpals > Metacarpals > Phalanges)
  - Centroid Y (m): `{"left_clavicle": 1.3369, "left_humerus": 1.1868, "left_radius": 0.9171, "left_carpal_bones": 0.796, "left_metacarpals": 0.7586, "left_phalanges": 0.7036}`
- **PASS** — RIGHT Supraspinatus anatomical proximity to Scapula (< 0.15 m)
  - Distance: `0.0475 m`
- **PASS** — LEFT Supraspinatus anatomical proximity to Scapula (< 0.15 m)
  - Distance: `0.0475 m`
- **PASS** — RIGHT Dorsal Interossei proximity to Metacarpals (< 0.08 m)
  - Distance: `0.0114 m`
- **PASS** — RIGHT Palmar Interossei proximity to Metacarpals (< 0.08 m)
  - Distance: `0.0168 m`
- **PASS** — RIGHT Lumbricals proximity to Metacarpals (< 0.08 m)
  - Distance: `0.0249 m`
- **PASS** — RIGHT Adductor Pollicis proximity to Metacarpals (< 0.08 m)
  - Distance: `0.0145 m`
- **PASS** — LEFT Dorsal Interossei proximity to Metacarpals (< 0.08 m)
  - Distance: `0.0114 m`
- **PASS** — LEFT Palmar Interossei proximity to Metacarpals (< 0.08 m)
  - Distance: `0.0168 m`
- **PASS** — LEFT Lumbricals proximity to Metacarpals (< 0.08 m)
  - Distance: `0.025 m`
- **PASS** — LEFT Adductor Pollicis proximity to Metacarpals (< 0.08 m)
  - Distance: `0.0145 m`
- **PASS** — RIGHT Forearm muscles Y-centroids strictly between Humerus (1.187m) and Carpals (0.796m)
  - Centroid Y (m): `{"right_pronator_teres": 0.9924, "right_flexor_carpi_radialis": 0.9377, "right_flexor_carpi_ulnaris": 0.9432, "right_flexor_digitorum_superficialis": 0.8994, "right_flexor_digitorum_profundus": 0.8644, "right_brachioradialis": 0.9992, "right_extensor_digitorum": 0.865, "right_supinator": 0.9962}`
- **PASS** — LEFT Forearm muscles Y-centroids strictly between Humerus (1.187m) and Carpals (0.796m)
  - Centroid Y (m): `{"left_pronator_teres": 0.9924, "left_flexor_carpi_radialis": 0.9378, "left_flexor_carpi_ulnaris": 0.9432, "left_flexor_digitorum_superficialis": 0.8994, "left_flexor_digitorum_profundus": 0.8644, "left_brachioradialis": 0.9992, "left_extensor_digitorum": 0.865, "left_supinator": 0.9962}`

## 4. Converted Stage 1 Upper Limb GLB Inventory

| Structure ID | Name (EN) | Name (ZH) | System | Vertices | Faces | Size (KB) | Technical Check |
|---|---|---|---|---:|---:|---:|---|
| `left_clavicle` | Left Clavicle | 左側鎖骨 | Skeletal System | 602 | 1,176 | 24.1 | PASS |
| `right_clavicle` | Right Clavicle | 右側鎖骨 | Skeletal System | 583 | 1,146 | 23.5 | PASS |
| `left_scapula` | Left Scapula | 左側肩胛骨 | Skeletal System | 14,068 | 28,106 | 550.1 | PASS |
| `right_scapula` | Right Scapula | 右側肩胛骨 | Skeletal System | 13,118 | 26,172 | 512.6 | PASS |
| `left_humerus` | Left Humerus | 左側肱骨 | Skeletal System | 2,073 | 3,844 | 78.4 | PASS |
| `right_humerus` | Right Humerus | 右側肱骨 | Skeletal System | 2,233 | 3,784 | 80.2 | PASS |
| `left_radius` | Left Radius | 左側橈骨 | Skeletal System | 368 | 632 | 14.1 | PASS |
| `right_radius` | Right Radius | 右側橈骨 | Skeletal System | 388 | 672 | 14.9 | PASS |
| `left_ulna` | Left Ulna | 左側尺骨 | Skeletal System | 496 | 824 | 18.3 | PASS |
| `right_ulna` | Right Ulna | 右側尺骨 | Skeletal System | 500 | 834 | 18.5 | PASS |
| `left_carpal_bones` | Left Carpal bones | 左側腕骨（8 塊腕骨） | Skeletal System | 1,681 | 2,748 | 59.4 | PASS |
| `right_carpal_bones` | Right Carpal bones | 右側腕骨（8 塊腕骨） | Skeletal System | 1,779 | 2,758 | 61.1 | PASS |
| `left_metacarpals` | Left Metacarpals | 左側掌骨（第 1–5 掌骨） | Skeletal System | 1,714 | 3,088 | 63.9 | PASS |
| `right_metacarpals` | Right Metacarpals | 右側掌骨（第 1–5 掌骨） | Skeletal System | 1,748 | 3,058 | 64.1 | PASS |
| `left_phalanges` | Left Phalanges (Hand) | 左側指骨（近端／中段／遠端指骨） | Skeletal System | 2,742 | 4,390 | 95.2 | PASS |
| `right_phalanges` | Right Phalanges (Hand) | 右側指骨（近端／中段／遠端指骨） | Skeletal System | 2,667 | 3,906 | 88.4 | PASS |
| `left_deltoid` | Left Deltoid | 左側三角肌 | Muscular System | 5,200 | 5,406 | 145.5 | PASS |
| `right_deltoid` | Right Deltoid | 右側三角肌 | Muscular System | 5,173 | 5,406 | 145.1 | PASS |
| `left_supraspinatus` | Left Supraspinatus | 左側棘上肌 | Muscular System | 842 | 878 | 24.4 | PASS |
| `right_supraspinatus` | Right Supraspinatus | 右側棘上肌 | Muscular System | 843 | 878 | 24.4 | PASS |
| `left_infraspinatus` | Left Infraspinatus | 左側棘下肌 | Muscular System | 738 | 866 | 22.6 | PASS |
| `right_infraspinatus` | Right Infraspinatus | 右側棘下肌 | Muscular System | 743 | 866 | 22.7 | PASS |
| `left_teres_minor` | Left Teres minor | 左側小圓肌 | Muscular System | 391 | 506 | 13.0 | PASS |
| `right_teres_minor` | Right Teres minor | 右側小圓肌 | Muscular System | 392 | 506 | 13.0 | PASS |
| `left_subscapularis` | Left Subscapularis | 左側肩胛下肌 | Muscular System | 2,759 | 2,092 | 68.6 | PASS |
| `right_subscapularis` | Right Subscapularis | 右側肩胛下肌 | Muscular System | 2,775 | 2,092 | 68.8 | PASS |
| `left_biceps_brachii` | Left Biceps brachii | 左側肱二頭肌 | Muscular System | 2,782 | 3,282 | 82.9 | PASS |
| `right_biceps_brachii` | Right Biceps brachii | 右側肱二頭肌 | Muscular System | 2,792 | 3,282 | 83.0 | PASS |
| `left_triceps_brachii` | Left Triceps brachii | 左側肱三頭肌 | Muscular System | 3,402 | 5,026 | 113.0 | PASS |
| `right_triceps_brachii` | Right Triceps brachii | 右側肱三頭肌 | Muscular System | 3,403 | 5,026 | 113.0 | PASS |
| `left_brachialis` | Left Brachialis | 左側肱肌 | Muscular System | 1,256 | 1,746 | 41.0 | PASS |
| `right_brachialis` | Right Brachialis | 右側肱肌 | Muscular System | 1,266 | 1,746 | 41.2 | PASS |
| `left_coracobrachialis` | Left Coracobrachialis | 左側喙肱肌 | Muscular System | 449 | 444 | 13.2 | PASS |
| `right_coracobrachialis` | Right Coracobrachialis | 右側喙肱肌 | Muscular System | 451 | 444 | 13.2 | PASS |
| `left_pronator_teres` | Left Pronator teres | 左側旋前圓肌 | Muscular System | 2,390 | 2,886 | 72.1 | PASS |
| `right_pronator_teres` | Right Pronator teres | 右側旋前圓肌 | Muscular System | 2,379 | 2,886 | 72.0 | PASS |
| `left_flexor_carpi_radialis` | Left Flexor carpi radialis | 左側橈側屈腕肌（FCR） | Muscular System | 819 | 1,148 | 27.2 | PASS |
| `right_flexor_carpi_radialis` | Right Flexor carpi radialis | 右側橈側屈腕肌（FCR） | Muscular System | 819 | 1,148 | 27.2 | PASS |
| `left_palmaris_longus` | Left Palmaris longus | 左側掌長肌 | Muscular System | 4,469 | 4,968 | 129.0 | PASS |
| `right_palmaris_longus` | Right Palmaris longus | 右側掌長肌 | Muscular System | 4,471 | 4,968 | 129.0 | PASS |
| `left_flexor_carpi_ulnaris` | Left Flexor carpi ulnaris | 左側尺側屈腕肌（FCU） | Muscular System | 3,601 | 4,194 | 106.4 | PASS |
| `right_flexor_carpi_ulnaris` | Right Flexor carpi ulnaris | 右側尺側屈腕肌（FCU） | Muscular System | 3,602 | 4,194 | 106.4 | PASS |
| `left_flexor_digitorum_superficialis` | Left Flexor digitorum superficialis | 左側指淺屈肌（FDS） | Muscular System | 6,742 | 9,564 | 218.4 | PASS |
| `right_flexor_digitorum_superficialis` | Right Flexor digitorum superficialis | 右側指淺屈肌（FDS） | Muscular System | 6,745 | 9,564 | 218.5 | PASS |
| `left_flexor_digitorum_profundus` | Left Flexor digitorum profundus | 左側指深屈肌（FDP） | Muscular System | 3,852 | 4,838 | 117.9 | PASS |
| `right_flexor_digitorum_profundus` | Right Flexor digitorum profundus | 右側指深屈肌（FDP） | Muscular System | 3,857 | 4,838 | 117.9 | PASS |
| `left_flexor_pollicis_longus` | Left Flexor pollicis longus | 左側拇長屈肌（FPL） | Muscular System | 1,783 | 1,442 | 45.7 | PASS |
| `right_flexor_pollicis_longus` | Right Flexor pollicis longus | 右側拇長屈肌（FPL） | Muscular System | 1,781 | 1,442 | 45.7 | PASS |
| `left_pronator_quadratus` | Left Pronator quadratus | 左側旋前方肌 | Muscular System | 2,259 | 1,838 | 57.8 | PASS |
| `right_pronator_quadratus` | Right Pronator quadratus | 右側旋前方肌 | Muscular System | 2,257 | 1,838 | 57.8 | PASS |
| `left_brachioradialis` | Left Brachioradialis | 左側肱橈肌 | Muscular System | 3,272 | 4,874 | 109.2 | PASS |
| `right_brachioradialis` | Right Brachioradialis | 右側肱橈肌 | Muscular System | 3,270 | 4,874 | 109.2 | PASS |
| `left_extensor_carpi_radialis_longus` | Left Extensor carpi radialis longus | 左側橈側伸腕長肌（ECRL） | Muscular System | 1,702 | 2,474 | 56.6 | PASS |
| `right_extensor_carpi_radialis_longus` | Right Extensor carpi radialis longus | 右側橈側伸腕長肌（ECRL） | Muscular System | 1,696 | 2,474 | 56.5 | PASS |
| `left_extensor_carpi_radialis_brevis` | Left Extensor carpi radialis brevis | 左側橈側伸腕短肌（ECRB） | Muscular System | 1,564 | 2,098 | 50.0 | PASS |
| `right_extensor_carpi_radialis_brevis` | Right Extensor carpi radialis brevis | 右側橈側伸腕短肌（ECRB） | Muscular System | 1,564 | 2,098 | 50.0 | PASS |
| `left_extensor_digitorum` | Left Extensor digitorum | 左側伸指肌（ED） | Muscular System | 3,350 | 4,294 | 103.6 | PASS |
| `right_extensor_digitorum` | Right Extensor digitorum | 右側伸指肌（ED） | Muscular System | 3,355 | 4,294 | 103.7 | PASS |
| `left_extensor_carpi_ulnaris` | Left Extensor carpi ulnaris | 左側尺側伸腕肌（ECU） | Muscular System | 4,099 | 3,394 | 104.8 | PASS |
| `right_extensor_carpi_ulnaris` | Right Extensor carpi ulnaris | 右側尺側伸腕肌（ECU） | Muscular System | 4,089 | 3,394 | 104.6 | PASS |
| `left_supinator` | Left Supinator | 左側旋後肌 | Muscular System | 2,379 | 3,110 | 74.6 | PASS |
| `right_supinator` | Right Supinator | 右側旋後肌 | Muscular System | 2,368 | 3,110 | 74.4 | PASS |
| `left_abductor_pollicis_longus` | Left Abductor pollicis longus | 左側拇長外展肌（APL） | Muscular System | 1,439 | 1,874 | 45.4 | PASS |
| `right_abductor_pollicis_longus` | Right Abductor pollicis longus | 右側拇長外展肌（APL） | Muscular System | 1,439 | 1,874 | 45.4 | PASS |
| `left_extensor_pollicis_longus` | Left Extensor pollicis longus | 左側拇長伸肌（EPL） | Muscular System | 1,178 | 1,326 | 34.9 | PASS |
| `right_extensor_pollicis_longus` | Right Extensor pollicis longus | 右側拇長伸肌（EPL） | Muscular System | 1,177 | 1,326 | 34.9 | PASS |
| `left_dorsal_interossei_hand` | Left Dorsal interossei of hand | 左側手部背側骨間肌（DAB） | Muscular System | 3,756 | 2,618 | 90.3 | PASS |
| `right_dorsal_interossei_hand` | Right Dorsal interossei of hand | 右側手部背側骨間肌（DAB） | Muscular System | 3,762 | 2,618 | 90.4 | PASS |
| `left_palmar_interossei_hand` | Left Palmar interossei of hand | 左側手部掌側骨間肌（PAD） | Muscular System | 1,243 | 966 | 31.7 | PASS |
| `right_palmar_interossei_hand` | Right Palmar interossei of hand | 右側手部掌側骨間肌（PAD） | Muscular System | 1,239 | 966 | 31.7 | PASS |
| `left_lumbricals_hand` | Left Lumbricals of hand | 左側手部蚓狀肌（Lumbricals） | Muscular System | 3,012 | 2,668 | 79.3 | PASS |
| `right_lumbricals_hand` | Right Lumbricals of hand | 右側手部蚓狀肌（Lumbricals） | Muscular System | 3,008 | 2,668 | 79.2 | PASS |
| `left_adductor_pollicis` | Left Adductor pollicis | 左側拇收肌 | Muscular System | 1,378 | 1,412 | 39.0 | PASS |
| `right_adductor_pollicis` | Right Adductor pollicis | 右側拇收肌 | Muscular System | 1,379 | 1,412 | 39.1 | PASS |
| `left_abductor_pollicis_brevis` | Left Abductor pollicis brevis | 左側拇短外展肌（APB） | Muscular System | 711 | 744 | 20.8 | PASS |
| `right_abductor_pollicis_brevis` | Right Abductor pollicis brevis | 右側拇短外展肌（APB） | Muscular System | 713 | 744 | 20.8 | PASS |
| `left_opponens_pollicis` | Left Opponens pollicis | 左側拇對掌肌 | Muscular System | 1,015 | 956 | 28.0 | PASS |
| `right_opponens_pollicis` | Right Opponens pollicis | 右側拇對掌肌 | Muscular System | 1,015 | 956 | 28.0 | PASS |
| `left_abductor_digiti_minimi_hand` | Left Abductor digiti minimi of hand | 左側小指外展肌（ADM） | Muscular System | 620 | 508 | 16.6 | PASS |
| `right_abductor_digiti_minimi_hand` | Right Abductor digiti minimi of hand | 右側小指外展肌（ADM） | Muscular System | 625 | 508 | 16.7 | PASS |
| `left_axillary_artery` | Left Axillary artery | 左側腋動脈 | Cardiovascular System | 902 | 1,800 | 36.1 | PASS |
| `right_axillary_artery` | Right Axillary artery | 右側腋動脈 | Cardiovascular System | 915 | 1,826 | 36.7 | PASS |
| `left_brachial_artery` | Left Brachial artery | 左側肱動脈 | Cardiovascular System | 1,737 | 3,470 | 68.8 | PASS |
| `right_brachial_artery` | Right Brachial artery | 右側肱動脈 | Cardiovascular System | 1,558 | 3,112 | 61.8 | PASS |
| `left_radial_artery` | Left Radial artery | 左側橈動脈 | Cardiovascular System | 5,358 | 10,690 | 209.9 | PASS |
| `right_radial_artery` | Right Radial artery | 右側橈動脈 | Cardiovascular System | 5,207 | 10,386 | 204.0 | PASS |
| `left_ulnar_artery` | Left Ulnar artery | 左側尺動脈 | Cardiovascular System | 5,604 | 11,084 | 218.4 | PASS |
| `right_ulnar_artery` | Right Ulnar artery | 右側尺動脈 | Cardiovascular System | 5,513 | 10,880 | 214.6 | PASS |
