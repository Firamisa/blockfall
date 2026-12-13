@echo off
setlocal enabledelayedexpansion

rem Blockfall online-room launcher (in-game: Multiplayer -> Melee -> Setup -> Online room)
rem   double-click       : relay server on http://127.0.0.1:8787; opens the LOCAL player page
rem                        (same file:// origin as normal play, so keys / DAS / settings are kept)
rem   lianji --lan       : allow LAN friends (they open http://<your-ip>:8787/game)
rem   lianji --dist      : open dist\*-single-file player page instead of the root one
rem                        (use this if your normal settings live in the single-file build)
rem Advanced: node tools\server\relay-server.mjs --port=9000 --host=0.0.0.0 --open
rem The relay server serves the dev player page too; game fields run on each client's engine.
rem
rem Why not just open http://127.0.0.1:8787/game ?  localStorage is per-origin:
rem the local file:// player page and http://127.0.0.1:8787 are DIFFERENT origins,
rem so the server page starts with default settings. Opening the local file keeps it.

set "NODE="
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if not defined NODE (
  set "CAND=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
  if exist "!CAND!" set "NODE=!CAND!"
)
if not defined NODE (
  echo.
  echo [x] Node.js not found.
  echo     Install Node LTS, or edit CAND in this file to point at node.exe.
  echo.
  pause
  exit /b 1
)

set "PORT=8787"
set "HOST=127.0.0.1"
set "DIST="
if /I "%~1"=="--lan" set "HOST=0.0.0.0"
if /I "%~2"=="--lan" set "HOST=0.0.0.0"
if /I "%~1"=="--dist" set "DIST=1"
if /I "%~2"=="--dist" set "DIST=1"

echo Node: !NODE!
echo Port: !PORT!   Host: !HOST!
echo.
if defined DIST (
  echo Opening the local single-file player page ^(keeps its settings^) ...
) else (
  echo Opening the local player page ^(keeps its settings^) ...
)
echo In the game: Multiplayer -^> Melee -^> Setup -^> Online room.
echo Fill a name, join, then press Ready.
echo When everyone is ready, a 3-second countdown starts the match.
echo LAN friends open http://^<your-ip^>:!PORT!/game
echo Press Ctrl+C in this window to stop the server.
echo.

rem Find the player page by content marker (BLOCKFALL), not by its localized file name.
rem This avoids encoding issues with localized player file names in a .cmd file.
set "GAMEDIR=%~dp0"
if defined DIST set "GAMEDIR=%~dp0dist\"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=Get-ChildItem -LiteralPath $env:GAMEDIR -Filter *.html -File | Where-Object { Select-String -LiteralPath $_.FullName -Pattern 'BLOCKFALL' -Quiet } | Sort-Object Length -Descending | Select-Object -First 1; if($f){ Start-Process -FilePath $f.FullName } else { exit 1 }"
if errorlevel 1 (
  echo [warn] local player page not found; falling back to the server page.
  start "" "http://127.0.0.1:!PORT!/game"
)

"!NODE!" tools\server\relay-server.mjs --port=!PORT! --host=!HOST!
set "CODE=%ERRORLEVEL%"
echo.
if not "%CODE%"=="0" echo [x] server exited with code %CODE%.
if "%CODE%"=="0" echo [ok] server stopped.
pause
exit /b %CODE%
