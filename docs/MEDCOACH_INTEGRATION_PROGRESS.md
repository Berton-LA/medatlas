# 個人題庫與切片比對進度

基準 562d914。分支 feature/coach-vision，回復點 safeguard/coach-562d914。保留原 IndexedDB 與 Drive 同步協定，優先採用可選欄位、可重建索引與新增事件。切勿用清除網站資料進行升級。

| 階段 | 盤點或缺口 | 驗證 |
| --- | --- | --- |
| 0 | 已核對 GitHub 與正式站、MedCoach 章節／模考／標籤／儀表板 | HTTP 200，舊版 Service Worker 與 11 表隔離基準 |
| 1 | coach.ts、CoachChapter | 自訂多科多章節，未核對保留待分類。版次由本人確認 |
| 2 | coachQuery、CoachDetail | 本機全文交集／聯集、關鍵字標示、教材查找、保留卷隔離。萬題瀏覽器實測 |
| 3 | CoachNotes、CoachStation | 個人與系統標籤分開、合併、刪除、批次、OSPE 考後標記。事件重播測試通過 |
| 4 | coach、CoachDetail | 錯因、歷次選答、訂正與延遲達標。立即重做不算精熟 |
| 5 | CoachExam、CoachHub | 跨章抽題、權重、科目配額、旗標、進度還原與單次計分通過 |
| 6 | QuestionBankCenter、ExamDeadline | 逐題有效時間、信心可空、逾時與回首頁交卷測試通過。關閉時由下次開啟補交 |
| 7 | CoachStats、CoachChapter | 信心與趨勢、延遲、日期、實考對照。另核對隔離題組分數與矩陣，另以八筆獨立資料驗首次、重做、延遲、分布、到期、均值與中位數。尚未逐一重算所有組合 |
| 8 | CoachHistory | 完整新卷快照、原卷重考、錯題重組。舊卷不補造資料 |
| 9 | coachExport、CoachStation | PPTX 雙模式、列印、文字匯出驗收。跑台僅限有權匯出的已核對項目 |
| 10 | CoachHub、ReaderWorkspace、CoachVariant | 首頁、FSRS、相同考點、頁碼雙向、待核變化題。教材索引與圖庫對應須有原始資料 |
| 11 | lesson、ExplanationCard | 共用解析不含使用者選擇，個人推論另列。本機請求排隊、可中止 |
| 12 | coach、syncEngine、medatlasDb 既有事件表 | 重播與衝突測試通過，實體雙裝置 Drive 同步仍須驗證 |
| 13 | sw.js、coachQuery | 更新靜態快取，分析與匯出按需載入，萬題可搜尋與分頁。未做長期記憶體壓測 |
| 14 | coach.test、tissueMatch.test 及既有測試 | TypeScript、建置、35 套 275 項通過。隔離 Chrome 桌面與行動視窗通過 |
| 15 | 部署 | 898d018 已由 Actions 49785929781 發布，正式站通過萬題流程、12 輪六科跑台、11 表保留、離線重開、講義跨頁比對。d0c270c 由 Actions 49786818415 發布，已驗證中文範例 PDF、3D、追問、計時與圖表。另修正根網址 CDN 快取延遲，發布後需重驗離線及入口一致性 |
| 切片 | tissueRuntime、tissueMatch、lectureSpots、TissuePanel、AtlasDesk | 已測保留頁比對、拒答、講義箭尖與 L5 閘門。小樣本不代表一般準確率 |

## 接續與回復

本次發布識別使用 git log -1 --format=%H -- docs/MEDCOACH_INTEGRATION_PROGRESS.md。從該版本往前比較 562d914。正式發布前在 apps/web 執行 npm ci、npm run test、npm run build。部署後比對實際下載的入口雜湊，再測升級、離線、萬題組卷與本機辨識。公開版本不附私人講義、個人測試記錄或模型權重。

舊資料庫結構與原始紀錄不變。coach 事件以唯一識別碼保存，從既有私人同步與備份重播。刪除標籤保留移除事件，筆記保留歷史，發生不同裝置重複提交同卷且內容不同時記錄衝突。測量與分類為可選欄位。舊程式不應重寫新事件。若須回退，用反向提交還原程式並保留資料庫，先以內建匯出保留私人備份。

DINOv2 權重比對 SHA-256 後留在瀏覽器。參考特徵依使用者及課程隔離，能從原始 PPTX 重新建立，不進入私人同步。請核對頁面標題、排除混合頁或示意圖。相似視野和原檔箭尖不能直接計分。只有逐項核對、補上位置及可見依據並經原驗證流程才可採用。

閱讀器回歸發現 WinAnsi 不支援中文。inkCoords 只在示範 PDF 將混合語言行轉成系統字型圖片，原檔維持唯讀。已驗證本機閱讀與題庫連結。

根網址曾在新版本部署後仍回應前一版 HTML，即使略過瀏覽器快取亦然。public/sw.js 僅對無查詢字串的首頁採分鐘分桶更新，保留帶參數連結。確認所有入口依賴可用才替換離線頁。coachShell.test.ts 覆蓋未完成下載、明確版本與斷線回退。已在本機實測離線中文 PDF。

下一步在額外獨立講義及人工金標上檢查拒答率、定位與正確率，另做實機離線與私人同步衝突驗證。
