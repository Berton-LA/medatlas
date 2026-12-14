# Z-Anatomy 上肢周圍神經整合可行性、授權與座標對位評估報告

- **評估日期 (UTC)**：`2026-12-14`
- **評估對象**：[Z-Anatomy/Models-of-human-anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy)（主分支 `master`，最近更新 `2026-12-13`）
- **評估目標**：補齊官方 **BodyParts3D 4.0** 確實缺失的 **6 組上肢周圍神經**：
  1. `Brachial plexus`（臂神經叢）
  2. `Axillary nerve`（腋神經）
  3. `Radial nerve`（橈神經）
  4. `Median nerve`（正中神經）
  5. `Ulnar nerve`（尺神經）
  6. `Musculocutaneous nerve`（肌皮神經）

> **本階段誠實結論**：
> 1. **手部骨間肌（DAB / PAD）、蚓狀肌、拇收肌、大／小魚際肌與完整前臂屈伸肌群**：已直接於官方 **BodyParts3D 4.0（CC BY 4.0）** 中核對出精確 FMA 概念並完成 50 個新雙側 GLB 轉檔（總計 88 個上肢 GLB，88/88 通過幾何與空間相對位置驗證，與現有骨骼 100% 同座標系、零偏移、無授權衝突）。
> 2. **臂神經叢與五大周圍神經**：經核對官方 BodyParts3D 4.0 全部 2,234 個 OBJ 檔（`partof` + `isa`）確認完全不存在；Z-Anatomy 為目前最可行的開源候選資料庫，但因涉及 **Blender `.blend` 抽取、CC BY-SA 4.0 授權隔離與跨資料庫剛體對位驗證（RMSE < 2.0 mm）**，本輪**嚴格不混入未驗證模型，亦不使用任意幾何體冒充**。

---

## 1. Z-Anatomy 官方檔案與授權查核結果

透過 GitHub API 直接查核 `Z-Anatomy/Models-of-human-anatomy` 倉庫：

| 檢查項目 | 實際查核結果 | 對 MedAtlas 的影響 |
|---|---|---|
| **主要模型檔案** | `Z-Anatomy.zip`（86.73 MB，Blender Application Template `.blend` 格式） | 非現成 `.obj`/`.glb`，需透過本機免費開源 Blender CLI（`blender --background --python extract_zanatomy_nerves.py`）抽取指定神經物件。本遠端測試 VM 未預裝 Blender。 |
| **解剖名詞對照表** | `TA2.csv`（1.51 MB）已查核包含 `6395 Brachial plexus`（含 Roots/Trunks/Divisions/Cords）、`6421 Musculocutaneous nerve` 等 TA2 條目 | 可建立 `TA2 ID -> FMA ID -> MedAtlas structure_id` 對照表，避免名稱混淆。 |
| **主授權條款** | `Readme.md` 標示為 **CC BY-SA 4.0**（相同方式分享）；`License.txt` 指向外部單一總表 `Z-LICENSE` Google 文件 | 與 BodyParts3D 4.0 的 **CC BY 4.0** 不同。依 CC BY-SA 4.0 條款，衍生之神經 GLB 必須單獨存放（如 `public/anatomy/models/z_anatomy_nerves/`）、清楚標示原作者（Gauthier Kervyn / Z-Anatomy）並以 CC BY-SA 4.0 分享。 |
| **子元件混合授權風險** | `Readme.md` 明列部分子模型屬非商業授權（例如內耳 `CC-BY-NC-SA 4.0`、腎臟 `CC-BY-NC 4.0`） | 抽取前**必須逐項確認**上肢 6 條神經在 `Z-LICENSE` 中屬於 `CC BY-SA 4.0`（而非 `NC` 條款），不可整包混用。 |
| **座標系血緣優勢** | `Readme.md` 明確說明 Z-Anatomy 源自 BodyParts3D 並在其基礎上擴建神經系統 | 相較完全異源資料庫，Z-Anatomy 與 BodyParts3D 4.0 具有高度空間相容性，可透過共同骨骼地標做精確剛體配準驗證。 |

---

## 2. 其他候選開源資料庫比較

| 資料庫 | 授權 | 上肢周圍神經涵蓋 | 空間對位難度 | 評估結論 |
|---|---|---|---|---|
| **BodyParts3D 4.0 (DBCLS)** | CC BY 4.0 | 缺臂神經叢與五大周圍神經（已涵蓋完整上肢骨、前臂肌、手部骨間肌、主要動脈） | 基準座標系（0 mm 誤差） | **現有主資料庫（已整合 88 GLB）** |
| **Z-Anatomy** | CC BY-SA 4.0（需逐項複核 `Z-LICENSE`） | 涵蓋臂神經叢與主要周圍神經（於 `.blend` 內） | 中低（源自 BodyParts3D，仍須做骨骼 ICP/地標剛體誤差檢核） | **首選第二階段神經補充來源** |
| **NIH 3D / Sketchfab CC 模型** | 各異（多為單一器官教學模型） | 零散且缺乏標準身高比例與 FMA 綁定 | 極高（無法保證與 BodyParts3D 骨骼貼合，易穿模錯位） | **不採用** |

---

## 3. 跨資料庫整合必過驗收閘門（Integration Gate）

未來於安裝免費 Blender（NT\$0）的 Windows 開發機執行 Z-Anatomy 神經抽取時，必須通過以下 **4 道自動化閘門** 才允許併入 `anatomy-manifest.json`：

1. **逐項授權確認**：確認 6 組神經（雙側共 12 個 mesh）皆屬 `CC BY-SA 4.0`，並於 `ATTRIBUTION.md` 新增獨立 Z-Anatomy CC BY-SA 4.0 授權區塊與獨立模型目錄 `apps/web/public/anatomy/models/upper_limb_nerves_cc_by_sa/`。
2. **共同骨骼剛體配準（Rigid Transform Calibration）**：
   - 同時自 Z-Anatomy `.blend` 匯出 `Right/Left Clavicle, Humerus, Radius, Ulna` 作為對位校正參考，計算將 Z-Anatomy 骨骼對齊至 BodyParts3D 4.0 骨骼的**單一全域剛體矩陣 $T$（旋轉 + 平移 + 均勻尺度，行列式 $\det(R) = +1$）**。
   - **通過門檻**：對齊後四塊長骨表面點雲 RMSE **必須 `< 2.0 mm`**，且嚴禁對單一神經做個別縮放或平移。
3. **關鍵解剖通道空間驗證（Anatomical Corridor Assertions）**：
   - `Axillary nerve` 須通過肱骨外科頸後方與 `Teres minor` 下緣附近（距離外科頸 `< 25 mm`）。
   - `Radial nerve` 中段須貼近肱骨幹後方螺旋溝（距離肱骨幹 `< 20 mm`）。
   - `Ulnar nerve` 須繞過肱骨內上髁後方並貼近 `Flexor carpi ulnaris`（FCU）深面。
   - `Median nerve` 須隨 `Brachial artery` 經過肘窩並穿過 `Pronator teres` 區域至腕骨掌側。
   - `Musculocutaneous nerve` 須鄰近 `Coracobrachialis` 與 `Biceps brachii / Brachialis` 之間。
4. **獨立臨床視覺簽核**：於 iPad Safari 實際檢視骨骼＋肌肉半透明＋神經疊合畫面，確認無穿骨、左右顛倒或比例異常後，才將這 6 組神經的 `anatomical_verification_status` 升格並解鎖進入正式解剖跑台題庫。
