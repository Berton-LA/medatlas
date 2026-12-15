<#
.SYNOPSIS
  MedAtlas — Safe Localhost-Only Windows Auto-Start for Ollama
  (No admin required, NEVER binds 0.0.0.0, NEVER opens firewall ports, zero global security changes)

.DESCRIPTION
  Configures current-user environment variables (OLLAMA_HOST=127.0.0.1:11434 and
  strictly scoped OLLAMA_ORIGINS for MedAtlas GitHub Pages & localhost) and registers
  a Current-User Logon Task so Ollama starts automatically and safely after Windows reboot.
#>

param(
  [switch]$Uninstall
)

$TaskName = "MedAtlas-Local-Ollama-SafeAutoStart"

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "[OK] Removed Current-User auto-start task '$TaskName'." -ForegroundColor Green
  exit 0
}

$ollamaExe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $ollamaExe) {
  $defaultPath = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
  if (Test-Path $defaultPath) { $ollamaExe = $defaultPath }
}
if (-not $ollamaExe) {
  Write-Host "[ERROR] Could not locate ollama.exe. Please install Ollama from https://ollama.com/download first." -ForegroundColor Red
  exit 1
}

# 1. Strictly bind to loopback 127.0.0.1:11434 (NEVER 0.0.0.0 / NEVER expose to public internet!)
[Environment]::SetEnvironmentVariable("OLLAMA_HOST", "127.0.0.1:11434", "User")
# 2. Strictly scope CORS to MedAtlas official GitHub Pages & local dev origins
[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "https://berton-la.github.io,http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173", "User")

# 3. Register a Current-User (non-admin) logon scheduled task running `ollama serve` hidden
$action = New-ScheduledTaskAction -Execute $ollamaExe -Argument "serve"
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Days 365)

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description "MedAtlas localhost-only (127.0.0.1:11434) Ollama auto-start for current user." `
  -Force | Out-Null

Write-Host "[OK] Registered safe localhost-only auto-start task '$TaskName'." -ForegroundColor Green
Write-Host "  OLLAMA_HOST    = 127.0.0.1:11434 (loopback only; not reachable from public internet)"
Write-Host "  OLLAMA_ORIGINS = https://berton-la.github.io,http://localhost:5173,http://127.0.0.1:5173,..."
Write-Host "  To remove later: .\scripts\windows-ollama-autostart.ps1 -Uninstall"
