@echo off
setlocal
title MedAtlas Gemini
cd /d "%~dp0"
where node.exe >nul 2>nul || (echo Please install Node.js 22 or later. & pause & exit /b 1)
echo MedAtlas - use a Gemini API project you control. Requests may incur charges.
echo The key stays in this process. Do not share it or paste it into a chat.
if /I "%~1"=="test" (
  echo Test mode - daily limit 1. Checks model access with Google before pairing. No image in the check.
  set "MEDATLAS_GEMINI_LIMIT=1"
  set "MEDATLAS_CHECK_MODEL=yes"
  goto ready
)
set "MEDATLAS_CHECK_MODEL="
echo One request per revealed slide. Type a daily request limit from 1 to 1000.
echo Press Enter for 10. This does not change your Google API quota or billing.
set "MEDATLAS_GEMINI_LIMIT="
set /p "MEDATLAS_GEMINI_LIMIT=Daily limit [10]: "
if not defined MEDATLAS_GEMINI_LIMIT set "MEDATLAS_GEMINI_LIMIT=10"
:ready
node.exe -e "if(Number(process.versions.node.split('.')[0])<22)process.exit(1);const s=require('node:net').createServer();s.on('error',()=>process.exit(2));s.listen(11437,'127.0.0.1',()=>s.close())"
if errorlevel 2 (
  echo Port 11437 is in use. Check for another MedAtlas Gemini window.
  goto failed
)
if errorlevel 1 (
  echo Install Node.js 22 or later.
  goto failed
)
node.exe .\medatlas-gemini.mjs --check-local
if errorlevel 1 goto failed
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; if (!$env:GEMINI_API_KEY) { $secret=Read-Host 'Gemini API key (hidden)' -AsSecureString; $env:GEMINI_API_KEY=[System.Net.NetworkCredential]::new('', $secret).Password }; try { if ($env:MEDATLAS_CHECK_MODEL -eq 'yes') { node.exe .\medatlas-gemini.mjs --test-model } else { node.exe .\medatlas-gemini.mjs }; exit $LASTEXITCODE } finally { Remove-Item Env:GEMINI_API_KEY -ErrorAction SilentlyContinue }"
if errorlevel 1 goto failed
echo MedAtlas Gemini stopped.
pause
exit /b 0
:failed
echo MedAtlas Gemini could not start. Keep your key and pairing code private.
pause
exit /b 1
