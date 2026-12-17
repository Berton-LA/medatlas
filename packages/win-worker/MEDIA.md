# MedAtlas 本機影音 15
請將整個壓縮檔解到私人、未同步的資料夾。使用 Python 3.11 或 3.12、FFmpeg 和 ffprobe。執行 Start-MedAtlas-Media.cmd，首次同意安裝套件。核准單一課程專用目錄，避免選到工作目錄。亦可用現有 Python 環境安裝 media-requirements.txt 再執行 start_media.py。以 CPU int8 small 起步，記憶體足夠且已安裝其他 CTranslate2 模型才選品質模式。模型與 FFmpeg 不隨包發行。

同名 .mp4、.vtt 或 .srt、.pdf、.chapters.json、.notes.txt 會配對。章節用 JSON 陣列，欄位 startSec、title、page。ECM 不明版本請由原廠軟體匯出。所有輸出、雜湊索引和檢查點留在 PrivateMedia，請勿分享。每次啟動顯示新配對碼。開啟正式站的影音中心，輸入配對碼並允許本機網路。學習前核對字幕與頁碼。關閉視窗即停止，重新啟動相同來源可續作。更新時保留 PrivateMedia，重新安裝依賴並重新配對。

依賴專案包含 MIT 的 faster-whisper、Whisper、FastAPI、Pillow 的 MIT-CMU、BSD 的 Uvicorn、Apache 2.0 的 OpenCV 與 OpenCC 衍生套件。各套件以安裝時上游授權為準。FFmpeg 的授權依本機選用的建置而定。

### Native Messaging 本機字幕

以 install-native.ps1 的 -Lib 指定用分號分隔的 Worker 與 faster-whisper 依賴資料夾，-SpeechModel 指向已下載且含 model.bin 的 CTranslate2 模型資料夾。FFmpeg 和 ffprobe 需在 PATH。只處理使用者已授權下載並由 Worker 驗證的影音，僅觀看頁不排隊。未指定模型時不自動執行。原始音訊不外傳。

Windows 執行本機助手目錄 %LOCALAPPDATA%\MedAtlasEEClass\host\speech.cmd，參數可用 status、pause、resume、cancel 編號、retry 編號。每段最長 180 秒，暫停或取消在段落邊界生效，保留本機斷點。重開助手時會檢查未完成項目。失敗需手動重試。相同教材頁已有官方字幕時優先使用。書庫重新核對後可開啟字幕並選取已授權的本機影音進行逐段重播。生成文字為待核對草稿。
