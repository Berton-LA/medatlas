# MedAtlas 12.5.4 · Windows 10 2004 以上 x64

下載 ZIP 與 .sha256 後，使用 Get-FileHash 核對 SHA-256。此為未簽章的自包含建置，請遵循電腦安全政策。先在通知區結束舊助手，解壓至 %LOCALAPPDATA%\MedAtlasApp 並執行 MedAtlasWindowsSync.exe。設定和快取在 %LOCALAPPDATA%\MedAtlasWindowsSync，不會隨更新移除。

沿用原有 Google 授權。首次登入需要 Google Auth Platform → Clients → Create client → Desktop app 的 JSON，請只在助手本機選取。授權僅限 drive.readonly。網站在同步頁 B 區設定同一帳號與教材目錄。首頁展開 Windows 助手，在電腦產生配對碼，按「檢查本機配對」，允許本機網路存取，比對指紋後核准。只接受 https://berton-la.github.io 來源，同來源其他網站也可能使用相同儲存，請只在受信任的瀏覽器設定。

按「啟用教材清冊同步」並在電腦核對範圍。舊版使用者須重新核准一次，才會下載允許的教材並建立本機文字索引。預設每 30 分鐘，單次下載最多 60 份，每檔最多 48 MiB，保留 1 GiB 磁碟空間。OCR 依 Windows 已裝語言，文字與圖片均待核。登入自啟請自行勾選，在 HKCU 軟體的 Windows CurrentVersion Run 下新增 MedAtlasSync。關閉視窗會留在通知區。移除前先取消自啟，撤銷配對，必要時在通知區中斷授權，按結束後移除程式資料夾。預設保留快取、學習與同步資料。

可從原始碼在 apps/web 使用 npm ci 及 MEDATLAS_WINDOWS_BUILD=1 執行 node build-helper.mjs。需要 .NET 10 SDK。僅允許重新散布套件使用其原授權。包含 Microsoft .NET / Windows Desktop / ASP.NET Core (MIT，https://github.com/dotnet/runtime/blob/main/THIRD-PARTY-NOTICES.TXT)、Microsoft.Data.Sqlite (MIT)、SQLitePCLRaw (Apache-2.0)、SQLite (public domain)、PdfPig (Apache-2.0，https://github.com/UglyToad/PdfPig) 與 Microsoft Windows SDK 投影。
