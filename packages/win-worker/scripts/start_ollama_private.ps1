# MedAtlas Safe Local-Only Ollama Startup Script (Windows PowerShell)
# Strictly binds to 127.0.0.1:11434 ONLY (NEVER 0.0.0.0 public exposure!)
# Allows CORS ONLY for MedAtlas GitHub Pages and local dev/preview origins.

$env:OLLAMA_HOST = "127.0.0.1:11434"
$env:OLLAMA_ORIGINS = "https://berton-la.github.io,http://127.0.0.1:*,http://localhost:*"

Write-Host "啟動安全本機 Ollama (127.0.0.1:11434)..." -ForegroundColor Green
Write-Host "OLLAMA_ORIGINS = $env:OLLAMA_ORIGINS" -ForegroundColor Gray
Write-Host "若需從 iPad 透過 HTTPS 私人連線，請另開視窗執行：" -ForegroundColor Yellow
Write-Host "  tailscale serve --https=443 http://127.0.0.1:11434" -ForegroundColor Cyan
Write-Host "切勿在路由器開啟 Port Forwarding 暴露至公網！" -ForegroundColor Red

& ollama serve
