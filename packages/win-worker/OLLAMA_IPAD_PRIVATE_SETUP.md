# MedAtlas Windows 本機 AI（Ollama）安裝與 iPad 安全私人連線指南（NT\$0）

> **安全鐵則**：**嚴禁將 Ollama 直接綁定 `0.0.0.0` 並在路由器開啟 Port Forwarding 暴露至公網**。MedAtlas 前端亦在 `isSafePrivateOllamaUrl()` 內建安全閘門，自動攔截任何非本機／非內網／非 Tailscale 的公網位址。

---

## 1. 檢測您的 Windows 實際硬體

在 Windows 開啟 PowerShell 執行：

```powershell
powershell -ExecutionPolicy Bypass -File .\packages\win-worker\scripts\detect_windows_ai_hardware.ps1
```

| Windows 硬體級別 | 推薦免費文字模型（繁中＋醫學英文） | 推薦免費圖表視覺模型（框選圖表解析） |
|---|---|---|
| **GPU VRAM ≥ 12 GB** | `qwen2.5:14b-instruct` | `qwen2.5vl:7b` |
| **GPU VRAM 6–11 GB** | `qwen2.5:7b-instruct` | `qwen2.5vl:3b` 或 `gemma3:4b` |
| **VRAM 4 GB / CPU + 16 GB RAM** | `qwen2.5:3b-instruct` | `gemma3:4b` |
| **輕量筆電 CPU + 8 GB RAM** | `qwen2.5:1.5b` | 文字模型＋本機 OCR |

---

## 2. 官方安裝與安全啟動（Windows）

1. **官方安裝（二選一，NT\$0）**：
   - 指令安裝：`winget install Ollama.Ollama`
   - 官方網站下載安裝檔：`https://ollama.com/download/windows`
2. **下載模型**：
   ```powershell
   ollama pull qwen2.5:7b-instruct
   ```
3. **以安全 CORS 啟動（僅監聽 `127.0.0.1:11434`）**：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\packages\win-worker\scripts\start_ollama_private.ps1
   ```
   > 若已作為 Windows 系統常駐服務執行，請於「系統環境變數」新增 `OLLAMA_ORIGINS=https://berton-la.github.io,http://127.0.0.1:*,http://localhost:*` 並重啟 Ollama（**不要**將 `OLLAMA_HOST` 改為公網 IP）。

---

## 3. iPad ↔ Windows 安全私人連線方案（解決 HTTPS Mixed Content）

因為 MedAtlas 正式站位於 `https://berton-la.github.io/medatlas/`（HTTPS），iPad Safari 基於安全規範會阻擋 HTTPS 網頁呼叫未加密的 `http://192.168.x.x:11434`（Mixed Content）。

### 方案 A（強烈推薦，NT\$0）：Tailscale 私人 WireGuard 加密通道 + 自動 HTTPS
1. Windows 與 iPad 均安裝免費版 **Tailscale**（個人方案最多 100 台裝置免費，端對端 WireGuard 加密，完全不經過公網開放埠）。
2. 在 Tailscale Admin Console 開啟 **MagicDNS** 與 **HTTPS Certificates**。
3. 在 Windows PowerShell 執行（將僅限 `127.0.0.1:11434` 的 Ollama 轉發至**僅您自己帳號能存取的私人 HTTPS 網域**）：
   ```powershell
   tailscale serve --https=443 http://127.0.0.1:11434
   ```
4. 在 iPad Safari 開啟 MedAtlas →「iPad 閱讀與 AI 家教」→ 家教設定 → 填入 `https://<您的電腦名稱>.<tailnet>.ts.net` → 點「連線測試」，即出現 **🟢 本機 AI 已連線**！

### 方案 B（僅限同區網 Wi-Fi）：本機反向代理（Caddy / mkcert）
- 在 Windows 使用免費開源 Caddy 監聽私有 LAN IP（如 `192.168.1.50:8443`）並以 Windows 防火牆限定僅允許家用區網子網連線，反向代理至 `127.0.0.1:11434`。

---

## 4. Windows 關機或離線時的行為
- 當 Windows 關機、休眠或未連上 Tailscale 時，iPad 端 MedAtlas 會在 4 秒內安全逾時並顯示 **🔴 AI 未設定或連線失敗** 或自動降級為 **🟡 本機教材檢索**（僅顯示實際 PDF 頁內關鍵字原文，絕不以固定罐頭文字冒充即時 AI），且您仍可正常閱讀快取 PDF、手寫 Apple Pencil 筆記與將問題加入「Windows 待問清單」。
