@echo off
setlocal
cd /d "%~dp0"
set "OLLAMA_HOST=127.0.0.1:11435"
set "OLLAMA_NO_CLOUD=1"
set "OLLAMA_ORIGINS=http://127.0.0.1:5193,https://berton-la.github.io"
if not defined OLLAMA_MODELS if exist "C:\workspace\MedAtlasLocal\models\manifests" set "OLLAMA_MODELS=C:\workspace\MedAtlasLocal\models"
echo Starting the local-only MedAtlas model service on port 11435.
echo Leave this window open while practicing. Ctrl+C to stop.
ollama serve
if errorlevel 1 pause
