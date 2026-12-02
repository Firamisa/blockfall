@echo off
setlocal enabledelayedexpansion

rem Blockfall build launcher (no Node install needed if DSH runtime exists)
rem   double-click : build dev pages + dist single-file bundles
rem   build.cmd --check    : syntax check only
rem   build.cmd player     : build one page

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
  echo     Option A: winget install OpenJS.NodeJS.LTS
  echo     Option B: edit CAND in this file to point at node.exe
  echo.
  echo Note: daily edits do NOT need this build. Just edit files under src\
  echo       and refresh the HTML in the browser. This script is only for
  echo       producing the single-file bundle in dist\.
  echo.
  pause
  exit /b 1
)

if "%~1"=="" (
  set "ARGS=--share"
) else (
  set "ARGS=%*"
)

echo Node: !NODE!
"!NODE!" tools\build.mjs !ARGS!
set "CODE=%ERRORLEVEL%"
echo.
if "%CODE%"=="0" echo [ok] build finished.
if "%CODE%"=="0" if "!ARGS!"=="--share" echo     single-file bundles are in dist\
if not "%CODE%"=="0" echo [x] build failed with code %CODE%.
echo.
pause
exit /b %CODE%
