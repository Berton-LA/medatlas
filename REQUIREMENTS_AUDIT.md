# MedAtlas 2.0 完整需求逐項稽核報告（REQUIREMENTS_AUDIT.md）

**稽核基準**：
- 遠端最新 `origin/main`：`98b2bafafd7385e0f4c1cbcb49211771abd2736b`（領先共同祖先 `aeeff2e` 共 **98** 筆提交）
- 前次本機提交 `backup/local-4f23f31`：`4f23f31ece6807e22a78460c0d15aa9afa8eefe8`（領先共同祖先 `aeeff2e` **1** 筆提交）
- 安全備份分支：`backup/local-4f23f31`、`backup/origin-main-98b2baf`
- 整合分支：`feat/medatlas-2.0-integrated`（自 `origin/main` `98b2baf` 開立）
- 狀態定義：**已存在且可驗證**｜**存在但需補強／整合**｜**缺少**｜**受外部條件限制（實機／帳號）**

---

## 一、全 25 節逐項稽核

| 節次 | 原始需求重點 | 稽核狀態（整合前） | 對應程式檔案 | 整合與補完計畫 |
|---|---|---|---|---|
| §01 | 角色與執行責任、繁中＋英文醫學名詞、誠實標示狀態 | 已存在且可驗證 | 全專案、`PROJECT_STATUS.md` | 持續誠實區分本機／模擬／實機 |
| §02 | 國防醫學系大二至大四、Windows / iPad + Pencil / iPhone 三裝置定位 | 存在但需補強 | `App.tsx`, `design.css`, `layout145.css` | 補強 4 視窗響應式與無障礙操作驗證 |
| §03 | 參考八牙盃互動理念（原創角色、地圖蓋章、每日挑戰、遊戲、圖層、成就） | 缺少（於 `4f23f31` 部分實作） | `KnowledgeAtlas2.tsx`, `MedicalArcade.tsx`, `StudyBuddy.tsx` | 升級為原創 SVG 醫學吉祥物動畫、可互動人體解剖探索地圖、7 種完整遊戲機制 |
| §04 | 專案稽核、備份、基線測試、不破壞既有資料、未授權不推送 | 已存在且可驗證 | Git 分支備份 `backup/*` | 本輪禁止 push `origin/main` 與部署 |
| §05 | Explore Mode 與 Focus Mode 雙模式，共用資料且保留狀態 | 缺少（於 `4f23f31` 已實作） | `App.tsx`, `types/models.ts` | 整合至 `98b2baf` 頂欄，確認切換保留題目／頁碼／計時 |
| §06 | 原創視覺與無障礙（深淺色、高對比、低動態、鍵盤、非單靠顏色） | 存在但需補強 | `design.css`, `index.css`, `Design.tsx` | 新增原創設計系統層、SVG 吉祥物、動畫與 `prefers-reduced-motion` |
| §07 | 首頁第一屏最值得做的事、繼續入口、考試倒數（Asia/Taipei） | 已存在且可驗證（`98b2baf` 大幅強化） | `HomeDashboard.tsx`, `Today.tsx`, `ExamDeadline.tsx` | 整合探索模式成就列與吉祥物行動提示，保留 `98b2baf` 三卡與 `Today` |
| §08 | 人體知識地圖 Knowledge Atlas（13 系統、展開層級、6 態掌握、探索與答對分離） | 缺少（`4f23f31` 僅網格／清單卡片） | `knowledgeAtlas2Engine.ts`, `KnowledgeAtlas2.tsx` | 升級為**真正可互動 SVG 人體系統地圖**（點擊器官熱區高亮＋展開系統→器官→組織→分子＋連結教材／題庫／3D／跑台） |
| §09 | 課程、教材與逐頁索引（PDF/PPTX/Word/MD/TXT/圖片/OCR/重複偵測/版本保留） | 已存在且可驗證（`98b2baf` 已大幅補完） | `ReaderWorkspace.tsx`, `Library.tsx`, `LecturePacket.tsx`, `offline_ocr.py` | 完整保留 `98b2baf` 全部 98 commits 成果，回歸驗證 |
| §10 | 考點、考古題與國考題雙向關聯（來源可信度、考頻、篩選、爭議並列） | 已存在且可驗證（`98b2baf` 含 `StemLinks`/`PageEvidence`/`ChapterOverview`） | `StemLinks.tsx`, `PageEvidence.tsx`, `QuestionBankCenter.tsx` | 串聯知識地圖節點至教材／考古／國考雙向跳轉 |
| §11 | Active Recall、間隔複習（FSRS）、標星／猜對／提示分離得分與掌握度 | 存在但需補強 | `srsEngine.ts`, `scoringEngine.ts`, `QuestionBankCenter.tsx` | 整合 `4f23f31` 之 `isStarred` / `isGuessed` / `uncertain_review` 至 `98b2baf` |
| §12 | 錯題與 8 類錯因、答對但不確定專區、5 組易混淆概念 | 缺少（於 `4f23f31` 已實作） | `QuestionBankCenter.tsx`, `knowledgeAtlas2Engine.ts` | 整合 8 類錯因、自訂備註與 5 組易混淆概念對照＋辨別題跳轉 |
| §13 | 7 種互動醫學訓練 Medical Arcade（完整遊戲流程、非僅靜態卡片） | 缺少（`4f23f31` 僅單純 3 題選擇題） | `MedicalArcade.tsx` | 重構為**真正具互動機制之 7 種遊戲**（分類配對、步驟排序重建、解剖座標定位、神經損傷連鎖推理、組織學快判計時、免疫節點流程模擬、多階段臨床診斷），逐一支援正確／錯誤回饋、解析、重玩、紀錄寫入 IndexedDB 與回查知識點 |
| §14 | OSPE 與跑台模擬（站數／秒數／抗洩題／交卷分析／缺圖保護） | 已存在且可驗證（`98b2baf` 含 `LabOspeSimulator` + `CoachStation`） | `LabOspeSimulator.tsx`, `CoachExam.tsx`, `CoachStation.tsx`, `MedicalLabCenter.tsx` | 驗證圖庫→出題→計時換站→交卷回查 |
| §15 | 3D 解剖學探索（211 GLB、圖層、選取、降級 2D、跑台整合） | 已存在且可驗證 | `RealAnatomy3DAtlas.tsx`, `AtlasDesk.tsx`, `atlasOfflineCache.ts` | 驗證 `/medatlas/` 子路徑與 3D 降級邏輯 |
| §16 | Canvas 醫學筆記與 Image Occlusion（多色筆、遮蔽、正規化座標、復原重做） | 已存在且可驗證（`98b2baf` 含 `OcclusionStudio` + `MaskEditor`） | `ReaderWorkspace.tsx`, `OcclusionStudio.tsx`, `MaskEditor.tsx` | 驗證同頁標記／遮蔽與 Apple Pencil 限制說明 |
| §17 | 本機 AI 醫學家教（Ollama、離線降級、引用回查、5 模式） | 已存在且可驗證（實機 Windows Ollama 待使用者驗證） | `AiTutorSidebarPanel.tsx`, `VisionConnection.ts`, `LocalPanel.tsx` | 驗證離線與無模型降級行為 |
| §18 | 個人成就與每日任務（事件去重、不獎勵點擊／重整、可關動畫） | 缺少（於 `4f23f31` 已實作） | `achievementsEngine.ts`, `HomeDashboard.tsx` | 整合至 `98b2baf` 首頁探索模式，確認與 Arcade／作答事件串聯且去重 |
| §19 | 學習分析與可解釋的下一步（分子分母、樣本數、第二套獨立驗算） | 存在但需補強 | `scoringEngine.ts`, `QuestionBankCenter.tsx`, `CoachStats.tsx` | 整合 `eventId` 去重、`starredCorrectCount`、`guessedCorrectCount`、`independentConfidentCorrectCount` 與 `medatlas2.test.ts` 第二套獨立計算驗證 |
| §20 | 跨裝置同步、離線與效能（IndexedDB、Drive `appDataFolder`、重試與衝突） | 已存在且可驗證（真實雲端帳號待本人） | `googleDriveSync.ts`, `googleAuthManager.ts`, `driveAction.ts`, `medatlasDb.ts` | 保留 `98b2baf` 全部強化，驗證離線重開與 SW 子路徑 |
| §21 | 資訊安全、來源與復原（私人預設、無秘密外洩、備份還原） | 已存在且可驗證 | `.gitignore`, `SyncSettingsCenter.tsx` | 執行秘密掃描與 JSON 匯出還原驗證 |
| §22 | 自主測試、失敗修正與回歸驗證（T01–T14） | 進行中 | `apps/web/src/tests/*.test.ts` | 執行全部測試套件＋`medatlas2.test.ts`＋`/medatlas/` 子路徑瀏覽器實測 |
| §23 | Phase 0–11 階段式自主執行 | 進行中 | 本檔＋`PROJECT_STATUS.md` | 逐階段驗證並紀錄 |
| §24 | 7 份標準專案文件與交接格式 | 進行中 | `PROJECT_STATUS.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `CHANGELOG.md`, `TEST_REPORT.md`, `KNOWN_ISSUES.md`, `README.md` | 本輪完成更新 |
| §25 | 最終驗收與交付（未確認前不推送） | 進行中 | 本檔＋最終報告 | 待本輪測試與瀏覽器實測完成後申請部署授權 |

---

## 二、最低驗收矩陣（T01–T14）狀態追蹤

| ID | 驗收流程 | 本輪實測證據 | 狀態 |
|---|---|---|---|
| T01 | 專案基線、建置、啟動、重新啟動 | `80/80` 測試檔（`492/492`）、`win-worker 31/31`、`tsc -b && vite build`、`oxlint` 0 errors | 已通過 |
| T02 | 匯入、OCR、搜尋、重匯及教材版本更新 | `98b2baf` 全套 `offline_ocr`、`chapterText`、`versioning`、`lecturePacket` 回歸全通過 | 已通過（自動測試） |
| T03 | 地圖 → 教材 → 題庫 → 作答 → 原頁 | 瀏覽器實測 `/medatlas/` 互動 SVG 地圖（全身11＋微觀2）、蓋章 `1/13`、雙向跳轉按鈕 | 已通過 |
| T04 | 星號、猜答、提示、答錯、跨日重測 | 瀏覽器實測標星答對→`答對但不確定 (1)`→重整保留＋`medatlas2.test.ts` SRS 驗證 | 已通過 |
| T05 | 探索與專注模式、模擬考、交卷及檢討 | 瀏覽器實測 `#btn-toggle-ui-mode` 隱藏／恢復吉祥物與成就列＋`coachShell` 回歸通過 | 已通過 |
| T06 | 切片索引、跑台限時換站、缺圖及題量不足 | `labCenterAndOspe`、`smartDeck`、`stage17` 等全部通過 | 已通過（自動測試） |
| T07 | 3D 選取、圖層、標籤與降級 | `/medatlas/anatomy/` 211 GLB 與 manifest HTTP `200`＋`stage12AtlasAndMoex` 通過 | 已通過 |
| T08 | 手寫、遮蔽、縮放、重開、匯出與再測 | `occlusion`、`occlusionPrivate`、`reversePins` 全部通過（Apple Pencil 實機另列） | 已通過（瀏覽器／自動）；實機待測 |
| T09 | 本機 AI、斷線、無模型、引文及考試限制 | `aiTutorResilience`、`ospeLocalAI`、`stage17` 全部通過（Windows Ollama 實機另列） | 已通過（模擬）；實機待測 |
| T10 | 七種互動訓練、重玩、成就及統計 | `/medatlas/` 瀏覽器逐一完成全部 **7/7** 遊戲正誤回饋、重玩、持久化 `共 7 回`＋§19 獨立驗算 | 已通過 |
| T11 | 雙用戶端離線、重送、衝突及恢復 | `googleDriveSync.test.ts`、`driveAction11.test.ts` 全部通過（真實雲端帳號另列） | 已通過（模擬）；真實雲端待測 |
| T12 | 權限、備份、遷移、還原及索引重建 | `acceptance.test.ts`＋隱私掃描通過 | 已通過 |
| T13 | 桌面、平板、手機、鍵盤、深色及低動態 | `1280×800`、`1024×768`、`768×1024`、`390×844` 共 8 組皆 0 px 溢出、`prefers-reduced-motion` | 已通過（視窗模擬）；實機待測 |
| T14 | 最終完整回歸、效能及 `/medatlas/` 子路徑 | `http://127.0.0.1:4174/medatlas/` 核心資源／SW／manifest／GLB 全 HTTP `200`、零 console 錯誤 | 已通過 |
