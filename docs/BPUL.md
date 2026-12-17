# BPUL 呼吸系統 I

開啟 `?unit=BPUL` 或選首頁、課程、解剖與機轉、題庫中的「開始呼吸實驗」。M125 的 PUL／BPUL 行程保留原搜尋及實驗入口。首輪可在呼吸力學先預測，按「快淺呼吸」後對照五張圖，遮答輸入肺泡通氣量。每輪一題。自編題不加入原題統計。回首頁選「繼續上次 · BPUL」、到期或錯題。重複提交沿用第一次紀錄，排程以單元及台北日期去重。衝突保留兩份內容供比對。

## 教材與權限

在單元下方選班別相符的講次。原頁索引限本機可讀、明確指定 PUL 或 BPUL 的教材。影音中心需指定區段後儲存並加入授權時間碼。其他私人書架的命中只供參考。關鍵字、講次與題源不同時需分開核對。題庫只顯示符合原題規則的已核國考與校內原題。確認關聯後才可練習，改版需重核。測驗中隱藏教材和解析。交卷後可回原頁、原題及字幕。自編示例、模型線索及正式原題各自保留身分。

PWA 首次連線完成載入後可離線練習基本單元，額外圖譜資產及本機教材需先備妥。圖譜沿用 BodyParts3D 與原核准清單。簡圖沒有細部肺段或顯微定位精度，不用於正式計分。真實圖庫仍須本人核對圖面及答案，不能從講義命中直接轉正式題。未導入外部推論、付費服務或資料庫重置。

## 教學依據及限制

- [支氣管](https://www.ncbi.nlm.nih.gov/sites/books/NBK537353/)和[呼吸上皮](https://www.ncbi.nlm.nih.gov/sites/books/NBK534789/)用於氣道分支、纖毛上皮、軟骨及交換區比較。四站圖省略中間分支。肺內支氣管與肺外主支氣管的軟骨形狀有別。
- [肺泡通氣](https://www.ncbi.nlm.nih.gov/sites/books/NBK482501/)採 (VT − VD) × f。以 mL 輸入，除以 1000 得 L/min。[呼吸系統力學](https://pmc.ncbi.nlm.nih.gov/articles/PMC8360707/)採單室近似，指定吸氣波與指數呼氣並使用 V/C + R × 流量推算所需驅動壓。40% 吸氣時間與預設參數是示範設定。
- [ERS/ATS 2022](https://doi.org/10.1183/13993003.01499-2021) 依題給的 LLN 判讀。比值低代表阻塞，限制需 TLC 低。低 FVC 單獨無法確認。RV 與 DLCO 需適切參考值及校正。無品質或參考資料不作臨床診斷。[流量容積環](https://www.msdmanuals.com/professional/pulmonary-disorders/tests-of-pulmonary-function-pft/airflow%2C-lung-volumes%2C-and-flow-volume-loop)的內凹與窄幅用於對照，曲線形狀為示意。
- [通氣灌流與簡化肺泡氣體公式](https://www.ncbi.nlm.nih.gov/sites/books/NBK526127/)採 FiO₂ × (PB − PH₂O) − PaCO₂/R。FiO₂ 需明示單位。只以 0.8 作示例比較，不從區域平均推導 PaO₂。[低血氧](https://pmc.ncbi.nlm.nih.gov/articles/PMC5234199/)列機轉與給氧反應的定性趨勢。
- [酸鹼與陰離子間隙](https://pmc.ncbi.nlm.nih.gov/articles/PMC12067511/)採 6.1 + log₁₀(HCO₃⁻/(0.03 × PaCO₂))，偏差 0.05 是本練習的資料一致性檢查。AG 不含鉀，不校正白蛋白。[MSD 代償表](https://www.msdmanuals.com/professional/multimedia/table/primary-changes-and-compensations-in-simple-acid-base-disorders)採 Winter 1.5 × HCO₃⁻ + 8 ± 2、代謝鹼中毒每單位上升 0.60–0.75 mmHg 與急慢性呼吸變化範圍。其他經驗法不併算。pH 接近正常時並列原發假設。模型無法涵蓋所有混合病況。

執行 `npm run test -- pulmonary` 驗算固定值、錯置單位、未四捨五入的邊界、混合機轉、離線衝突與重送。以實際部署與設備測試另驗資產、離線及同步。
