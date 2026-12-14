# MedAtlas ee-class Windows Chrome 擴充功能（個人專用）

## 設計與合規邊界
1. `host_permissions` 嚴格鎖定 `https://eclass.ndmutsgh.edu.tw/*`，**不申請 `cookies` 或全網權限**。
2. 僅在您本人於學校官方頁面登入後，針對您主動勾選的課程讀取可見教材並呼叫瀏覽器原生下載，導向受限收件夾 `Downloads/MedAtlas_Inbox/<course_id>/`。
3. 明確排除登入欄位、作業繳交、測驗、成績、同學名單、討論區；遇僅供檢視（無下載鈕）之教材僅記錄標題與原頁網址，絕不繞過。
4. 預設排程：台灣時間每日 `07:00` 與 `19:00`，並於 Windows Chrome 啟動時補查一次（錯過多次不重複轟炸）。

## Windows 階段 1 驗證與安裝步驟（NT$0）
1. 開啟 Windows Chrome，前往 `chrome://extensions/`。
2. 開啟右上角「開發人員模式（Developer mode）」。
3. 點選「載入未封裝項目（Load unpacked）」，選擇本資料夾 `packages/eeclass-extension`。
4. 親自於 `https://eclass.ndmutsgh.edu.tw/` 登入並開啟一門已選修課程的教材清單頁。
5. 點擊擴充功能圖示 → 按下「**檢查目前課程頁 DOM 結構（無個資）**」，即可取得去識別化的 DOM 結構報告（不含帳號、Cookie 或檔名），確認校方頁面是否有官方匯出鈕及實際下載按鈕結構。
