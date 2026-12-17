# Stage 26 微免跨課閱讀
基準 02f71d2。開啟 ?unit=BINF#mhc-book。自編內容見 MhcBook.tsx，沿用 infPilot 的六個練習及來源。來源為 British Society for Immunology 與 PMC6300129。未使用第三方站台教材。
沿用既有正式作答鎖、教材索引、錯因、FSRS。新增五節、十張翻卡、兩表、路徑回想與本機書籤。以來源類別、考次、科目與題號去重。未核關聯只計文字命中。未完成二階、AI 編書與教室、私人題驗證、實機及跨裝置驗收。新增授權教材仍走原教材匯入與索引，文字章節需編輯原始碼。
驗收 Windows Edge 1440/390/820/1180 四寬，切換、回書籤、重載、自編錯答保留、載入後斷網切節。npm run build 成功。npm test -- --testTimeout=30000 全數 458 通過。Worker unittest 16 通過。
還原可在乾淨分支 revert 本次 commit。沒有資料庫升級，不清除 IndexedDB。
