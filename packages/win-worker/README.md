# MedAtlas v2 — Windows 本機 ee-class 同步與教材處理器

本模組嚴格於您的個人 Windows 本機執行（**額外費用 NT$0**，不對外開放通訊埠，僅綁定 `127.0.0.1`）。

## 1. Windows 安裝與測試（Python 3.12）

```powershell
cd packages\win-worker
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m unittest discover -s tests -v
```

## 2. 啟動本機 FastAPI 同步服務（僅限 127.0.0.1）

```powershell
uvicorn medatlas_worker.api_server:create_app --factory --host 127.0.0.1 --port 8765
```

啟動後，在 MedAtlas 網站「同步與獨立啟用 → 教材同步中心」點擊「連線 Windows 本機服務」即可即時檢視與執行同步。

## 3. 註冊 Windows 工作排程器（預設每日一次，可調整或停用）

```powershell
# 安裝每日 07:00 排程（含開機補跑）
powershell -ExecutionPolicy Bypass -File .\scripts\register_windows_scheduler.ps1 -Action Install -Time "07:00" -CourseId "biochem2" -WatchDir "$HOME\MedAtlas_Inbox"

# 停用或移除
powershell -ExecutionPolicy Bypass -File .\scripts\register_windows_scheduler.ps1 -Action Disable
powershell -ExecutionPolicy Bypass -File .\scripts\register_windows_scheduler.ps1 -Action Remove
```

## 4. 三種資料來源連接器原則
- **LocalFolderConnector（已完整實作並通過測試）**：第一階段主力，支援 PDF、PPTX、影片中繼資料、線上閱讀連結與多份同名「講義」辨識。
- **OfficialAPIConnector（尚未確認）**：未確認校方學生端官方 API 前絕不假設存在。
- **BrowserConnector（Playwright，預設停用）**：須確認校方允許後才手動啟用，不儲存明文密碼、不自動播片、不碰測驗／作業／問卷／成績。
