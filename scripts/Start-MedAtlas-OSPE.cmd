@echo off
setlocal
set "OLLAMA_HOST=127.0.0.1:11435"
set "OLLAMA_NO_CLOUD=1"
set "OLLAMA_ORIGINS=https://berton-la.github.io,http://127.0.0.1:5193"
set "OLLAMA_NUM_PARALLEL=1"
set "OLLAMA_MAX_LOADED_MODELS=1"
set "OLLAMA_KEEP_ALIVE=2m"
set "OLLAMA_CONTEXT_LENGTH=4096"
set "NO_PROXY=127.0.0.1,localhost"
if exist "C:\workspace\MedAtlasLocal\models\manifests\registry.ollama.ai\library\qwen3-vl" set "OLLAMA_MODELS=C:\workspace\MedAtlasLocal\models"
set "BIN=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
if not exist "%BIN%" set "BIN=%USERPROFILE%\AppData\Local\Programs\Ollama\ollama.exe"
if not exist "%BIN%" set "BIN=%ProgramFiles%\Ollama\ollama.exe"
if not exist "%BIN%" (
  echo Install Ollama for Windows first. No model has been downloaded.
  pause
  exit /b 1
)
echo MedAtlas - Windows local vision - 127.0.0.1:11435
curl.exe -fsS --noproxy "*" -m 3 http://127.0.0.1:11435/api/version >nul 2>nul
if errorlevel 1 (
  powershell.exe -NoProfile -NonInteractive -Command "Start-Process -FilePath $env:BIN -ArgumentList 'serve' -WindowStyle Hidden"
  if errorlevel 1 goto failed
)
for /L %%i in (1,1,25) do (
  curl.exe -fsS --noproxy "*" -m 2 http://127.0.0.1:11435/api/version >nul 2>nul && goto ready
  powershell.exe -NoProfile -NonInteractive -Command "Start-Sleep -Seconds 1"
)
:failed
echo Cannot start the local service. Check port 11435 and Ollama.
pause
exit /b 1
:ready
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 8 -Uri 'http://127.0.0.1:11435/api/tags' -Headers @{Origin='https://berton-la.github.io'}; if ($r.Headers['Access-Control-Allow-Origin'] -ne 'https://berton-la.github.io'){throw 'Site origin unavailable'}; $m=($r.Content|ConvertFrom-Json).models.name -match '^qwen3-vl:(2b|4b|8b)$'; if(!$m){throw 'No Qwen3-VL model found in this store'}; Write-Host ('Ready: '+($m -join ', '))"
if errorlevel 1 goto failed
echo Return to MedAtlas and retry. This window can now be closed.
echo Run again after signing out or restarting Windows.
powershell.exe -NoProfile -NonInteractive -Command "Start-Sleep -Seconds 5"
endlocal
exit /b 0
