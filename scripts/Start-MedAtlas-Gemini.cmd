@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || (echo Please install Node.js 22 or later. & pause & exit /b 1)
echo MedAtlas - use a Gemini API project you control. Requests may incur charges.
echo The key stays in this process. Do not share it or paste it into a chat.
echo One request per revealed slide. Type a daily request limit from 1 to 1000.
echo Press Enter for 10. This does not change your Google API quota or billing.
set "MEDATLAS_GEMINI_LIMIT="
set /p "MEDATLAS_GEMINI_LIMIT=Daily limit [10]: "
if not defined MEDATLAS_GEMINI_LIMIT set "MEDATLAS_GEMINI_LIMIT=10"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; if (!$env:GEMINI_API_KEY) { $secret=Read-Host 'Gemini API key (hidden)' -AsSecureString; $env:GEMINI_API_KEY=[System.Net.NetworkCredential]::new('', $secret).Password }; try { node.exe .\medatlas-gemini.mjs; exit $LASTEXITCODE } finally { Remove-Item Env:GEMINI_API_KEY -ErrorAction SilentlyContinue }"
if errorlevel 1 pause
