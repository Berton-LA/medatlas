# MedAtlas v2｜個人醫學學習系統

[六科跑台與本機 AI 解析開發計畫、操作及驗收](OSPE_LOCAL_AI.md)

本專案為依據個人學習需求打造的離線優先（Offline-First）醫學學習系統，針對 **iPad + Apple Pencil**、**iPhone 短練** 與 **Windows 本機同步與 AI 處理** 設計，額外預算嚴格為 **NT$0**。

> **隱私與安全聲明**：所有私有檔案、考題、影片連結、憑證、本機收件夾與同步資料庫均已列於 `.gitignore`，不寫入前端建置包，亦不得提交公開儲存庫。

## 專案結構

- `apps/web`：TypeScript + React + Vite 可安裝 PWA（iPad 橫直向閱讀器 + PDF.js + 歸一化向量手寫層、智慧題庫/申覆計分/FSRS、影片「記下此刻」與 `-10s` 回放、MUS/INT/微免互動模組、Google Drive `appDataFolder` 同步客戶端與 JSON 匯出還原）
- `packages/eeclass-extension`：Windows 專用 Chrome Extension（Manifest V3，僅限 `eclass.ndmutsgh.edu.tw` 已勾選課程，不觸碰帳密/Cookie/作業/成績/同學名單，含階段 1 唯讀結構探勘模式）
- `packages/win-worker`：Windows 本機 Python 背景處理器（受限收件夾解析、Magic Bytes 校驗防登入 HTML、去重與改版差異比對、8 態狀態機、Google Drive 唯讀清冊與捷徑解析器、合規字幕匯入與授權本機音檔 `faster-whisper` 管線）

## 快速啟動與測試

### 1. 前端 PWA（`apps/web`）
```bash
cd apps/web
npm install
npm run test     # 執行全部核心引擎與驗收自動化測試（Vitest）
npm run build    # TypeScript 檢查與生產建置
npm run dev      # 啟動開發伺服器
```

### 2. Windows 背景處理器（`packages/win-worker`）
```bash
cd packages/win-worker
python3 -m unittest discover -s tests -v
```
