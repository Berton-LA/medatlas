# 智慧跑台

從 `?unit=OSPE` 進入。選好範圍後按「開始正式考」，純構造頁 `?unit=OSPE&scope=bone` 不加入其他單元。按名稱定位限已核對範圍。多箭尖題每組最多五點，換玻片排除同源與近重複，雙視野要求已核的正常／病理類型與器官或共用知識點。在「考點複核」填寫病理變化、別名及難度。候選、原圖箭尖、範圍建議、教材查找皆不得直接核准。

單一考點在選入前獨立檢查，開卷再次讀取圖版、答案、手動遮罩與局部位置並解碼。正式考不能回頭，統一交卷存檔。練習可暫停接續，版本比對不符則拒絕重建。未完成練習寫入現有 coach 事件，圖片和影音另走原有流程。成績及影像排程按模式區分，單元成績不能補構造熟練度。請先在來源裝置完成同步，接收端需有相同圖版與答案版本，再選「恢復已存練習」。

從 `?audit=library` 用未分類圖片的本機讀字，字詞只供核對。色調近似只供比較。可檢視已避開遮罩的原圖箭尖及建議區域，核對前均為草稿。從 `?audit=gallery&quick=1` 對照原圖、裁圖及預覽。更正和拆分不會直接核准，退回保留原紀錄。每次核對後重讀考點，已核答案不需要等待本機推論。

## 驗證與速度

用 `?audit=blind` 填寫去識別病人群、玻片、近似群和來源。不能把同源裁圖當成獨立樣本。鎖定後首試保留失敗及拒答，列 Wilson 區間。公開測試影像和標註依來源分組，無病人群時只能聲稱新的影像或來源群。血抹片背景與細胞定位分開計算。

DINOv2 特徵由圖像 SHA、遮罩、模型、視野、帳號及演算法隔離，檢查向量尺寸與內容雜湊，仍重跑參考排序、投票和拒答校驗。快取無效或額滿時可以重新運算。既有本機 Qwen 圖片請求加入相同工作合併，個別頁面取消不影響其他仍在等待的訂閱者。健康檢查可選預熱、讀取載入模型資源、回線後檢查及 4B 停滯後改用 2B。檢查與完整回答時間分開統計。

## 本機模型選型與授權

|工具及官方說明|取得方式、硬體、採用界限|
|---|---|
|[DINOv2](https://github.com/facebookresearch/dinov2)、[原始 small 模型卡](https://huggingface.co/facebook/dinov2-small)、[Xenova ONNX](https://huggingface.co/Xenova/dinov2-small)|原始模型卡 Apache 2.0。沿用既有固定版量化權重。公開下載後以長度與雜湊驗證，CPU WASM，向量只存在本人裝置。|
|[Qwen3-VL 2B](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct)、[4B](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct) 和 [Ollama 量化版](https://ollama.com/library/qwen3-vl)|原版 Apache 2.0，沿用 Windows 本機 Ollama 已安裝權重。磁碟大小不代表執行時記憶體，採單工作推論、2B 預設、4B 複核。|
|[OpenCLIP](https://github.com/mlfoundations/open_clip)、[授權](https://github.com/mlfoundations/open_clip/blob/main/LICENSE) 與 [BiomedCLIP](https://huggingface.co/microsoft/BiomedCLIP-PubMedBERT_256-vit_base_patch16_224)|OpenCLIP 程式依倉庫授權，特定權重另查。BiomedCLIP 模型卡 MIT，需另取權重及相符分詞器。均可用 PyTorch CPU 路徑，缺可比的獨立醫學測試結果，未加入評分。|
|[SAM](https://github.com/facebookresearch/segment-anything)|Apache 2.0，需獨立 checkpoint 與影像編碼器。原版推論負載較高，未安裝，分割不構成構造名稱的證據。|
|[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)、[Tesseract](https://github.com/tesseract-ocr/tesseract)、[OpenCV](https://github.com/opencv/opencv)|這三個上游目前程式以 Apache 2.0 發行，各分發權重與字典另依其條件。OCR 可走 CPU。沿用既有本機 Tesseract 語言檔與 Canvas，沒有增加 Paddle 模型及 OpenCV 二進位相依。|

本次沒有重新散布外部模型權重。沒有安裝的模型沒有實測效益聲稱。僅作學習用途，不適用於臨床診斷。
