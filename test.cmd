@echo off
setlocal enabledelayedexpansion
rem Blockfall quick regression tests (see tests/run.mjs)
rem   double-click    : fast (~15s)
rem   test.cmd --standard / --full / --update / --only=...
rem Needs Node: uses PATH node, else DSH runtime node.

set "NODE="
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if not defined NODE (
  set "CAND=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
  if exist "!CAND!" set "NODE=!CAND!"
)
if not defined NODE (
  echo [x] Node.js not found. Install Node LTS or edit CAND in this file.
  pause
  exit /b 1
)
echo Node: !NODE!
"!NODE!" tests\run.mjs %*
set "CODE=%ERRORLEVEL%"
echo.
if "%CODE%"=="0" echo [ok] tests passed.
if not "%CODE%"=="0" echo [x] tests failed with code %CODE%.
pause
exit /b %CODE%
