# MedAtlas 本機影音 15
請將整個壓縮檔解到私人、未同步的資料夾。使用 Python 3.11 或 3.12、FFmpeg 和 ffprobe。執行 Start-MedAtlas-Media.cmd，首次同意安裝套件。核准單一課程專用目錄，避免選到工作目錄。亦可用現有 Python 環境安裝 media-requirements.txt 再執行 start_media.py。以 CPU int8 small 起步，記憶體足夠且已安裝其他 CTranslate2 模型才選品質模式。模型與 FFmpeg 不隨包發行。

同名 .mp4、.vtt 或 .srt、.pdf、.chapters.json、.notes.txt 會配對。章節用 JSON 陣列，欄位 startSec、title、page。ECM 不明版本請由原廠軟體匯出。所有輸出、雜湊索引和檢查點留在 PrivateMedia，請勿分享。每次啟動顯示新配對碼。開啟正式站的影音中心，輸入配對碼並允許本機網路。學習前核對字幕與頁碼。關閉視窗即停止，重新啟動相同來源可續作。更新時保留 PrivateMedia，重新安裝依賴並重新配對。

依賴專案包含 MIT 的 faster-whisper、Whisper、FastAPI、Pillow 的 MIT-CMU、BSD 的 Uvicorn、Apache 2.0 的 OpenCV 與 OpenCC 衍生套件。各套件以安裝時上游授權為準。FFmpeg 的授權依本機選用的建置而定。
