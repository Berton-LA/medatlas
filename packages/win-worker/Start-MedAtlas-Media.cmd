@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist ".venv\Scripts\python.exe" (
  choice /M "Install private Python dependencies here from PyPI? Python 3.11+ required"
  if errorlevel 2 exit /b 1
  py -3 -m venv .venv || goto fail
)
if not exist ".venv\media-15.ok" (
  ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r media-requirements.txt || goto fail
  echo ready> ".venv\media-15.ok"
)
".venv\Scripts\python.exe" -X utf8 start_media.py
:fail
pause
