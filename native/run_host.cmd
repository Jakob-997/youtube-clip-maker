@echo off
where python >nul 2>&1
if not errorlevel 1 (
  python -u "%~dp0clip_host.py"
  exit /b %errorlevel%
)
where py >nul 2>&1
if not errorlevel 1 (
  py -3 -u "%~dp0clip_host.py"
  exit /b %errorlevel%
)
if exist "C:\Python314\python.exe" (
  "C:\Python314\python.exe" -u "%~dp0clip_host.py"
  exit /b %errorlevel%
)
exit /b 1
