@echo off
setlocal
title YouTube Clip Maker - Installer
set "EXT_DIR=%~dp0"
if "%EXT_DIR:~-1%"=="\" set "EXT_DIR=%EXT_DIR:~0,-1%"
set "HOST_MANIFEST=%EXT_DIR%\native\com.ytclipmaker.host.json"
set "HOST_RUNNER=%EXT_DIR%\native\run_host.cmd"

echo ================================================
echo   YouTube Clip Maker - Browser Extension Setup
echo ================================================
echo.

:: 1. Check Python
set "PY_CMD="
where python >nul 2>&1 && set "PY_CMD=python"
if not defined PY_CMD where py >nul 2>&1 && set "PY_CMD=py -3"
if not defined PY_CMD (
  echo Python 3 was not found. Installing via winget...
  winget install -e --id Python.Python.3.13 --accept-package-agreements --accept-source-agreements
  where python >nul 2>&1 && set "PY_CMD=python"
  if not defined PY_CMD where py >nul 2>&1 && set "PY_CMD=py -3"
)
if not defined PY_CMD (
  echo [!] Please install Python 3 from https://www.python.org/downloads/ and re-run this script.
  pause
  exit /b 1
)

:: 2. Install/update yt-dlp
%PY_CMD% -c "import yt_dlp" >nul 2>&1
if errorlevel 1 (
  echo Installing yt-dlp...
  %PY_CMD% -m pip install --user -U "yt-dlp[default]" --quiet
)

:: 3. Check FFmpeg
where ffmpeg >nul 2>&1
if errorlevel 1 (
  echo FFmpeg was not found. Installing via winget...
  winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements
)

:: 4. Generate portable Native Messaging host manifest with current folder path
powershell -NoProfile -Command "$json = @{ name='com.ytclipmaker.host'; description='YouTube Clip Maker fast yt-dlp + FFmpeg background helper'; path='%HOST_RUNNER%'; type='stdio'; allowed_origins=@('chrome-extension://olfboomenobbobdnbeiagonghhagndnd/') } | ConvertTo-Json; [System.IO.File]::WriteAllText('%HOST_MANIFEST%', $json, (New-Object System.Text.UTF8Encoding $false))"

:: 5. Register Native Messaging host for all Chromium-based browsers
for %%K in (
  "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.ytclipmaker.host"
  "HKCU\Software\Vivaldi\NativeMessagingHosts\com.ytclipmaker.host"
  "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.ytclipmaker.host"
  "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.ytclipmaker.host"
  "HKCU\Software\Chromium\NativeMessagingHosts\com.ytclipmaker.host"
) do (
  reg add %%K /ve /t REG_SZ /d "%HOST_MANIFEST%" /f >nul
)

:: 6. Copy extension folder path to clipboard & open the user's active/installed Chromium browser
powershell -NoProfile -Command "Set-Clipboard -Value '%EXT_DIR%'" >nul 2>&1
powershell -NoProfile -Command ^
  "$browsers = @(" ^
  "  @{ proc='vivaldi'; url='vivaldi://extensions'; paths=@($env:LOCALAPPDATA+'\Vivaldi\Application\vivaldi.exe', $env:ProgramFiles+'\Vivaldi\Application\vivaldi.exe') }," ^
  "  @{ proc='brave';   url='brave://extensions';   paths=@($env:ProgramFiles+'\BraveSoftware\Brave-Browser\Application\brave.exe', $env:LOCALAPPDATA+'\BraveSoftware\Brave-Browser\Application\brave.exe') }," ^
  "  @{ proc='chrome';  url='chrome://extensions';  paths=@($env:ProgramFiles+'\Google\Chrome\Application\chrome.exe', ${env:ProgramFiles(x86)}+'\Google\Chrome\Application\chrome.exe', $env:LOCALAPPDATA+'\Google\Chrome\Application\chrome.exe') }," ^
  "  @{ proc='msedge';  url='edge://extensions';    paths=@(${env:ProgramFiles(x86)}+'\Microsoft\Edge\Application\msedge.exe', $env:ProgramFiles+'\Microsoft\Edge\Application\msedge.exe') }," ^
  "  @{ proc='opera';   url='opera://extensions';   paths=@($env:LOCALAPPDATA+'\Programs\Opera\opera.exe', $env:LOCALAPPDATA+'\Programs\Opera GX\opera.exe') }" ^
  ");" ^
  "$chosen = $null;" ^
  "foreach ($b in $browsers) { if (Get-Process $b.proc -ErrorAction SilentlyContinue) { $exe = $b.paths | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($exe) { $chosen = @{ exe=$exe; url=$b.url }; break } } }" ^
  "if (-not $chosen) { foreach ($b in $browsers) { $exe = $b.paths | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($exe) { $chosen = @{ exe=$exe; url=$b.url }; break } } }" ^
  "if ($chosen) { Start-Process $chosen.exe $chosen.url }"

start "" explorer.exe /select,"%EXT_DIR%"

echo.
echo Setup complete! Works with Vivaldi, Chrome, Brave, Edge, Opera, and other Chromium browsers.
echo.
echo Your extension folder is copied to your clipboard and highlighted in Explorer:
echo   %EXT_DIR%
echo.
echo Final step (takes 5 seconds):
echo   1. Turn on "Developer mode" (top right on the Extensions page).
echo   2. Drag and drop the highlighted folder onto the page
echo      (or click "Load unpacked", press Ctrl+V, and hit Enter).
echo.
pause
