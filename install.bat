@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>&1

set "REPO_DIR=%~dp0"
if "%REPO_DIR:~-1%"=="\" set "REPO_DIR=%REPO_DIR:~0,-1%"
set "INSTALL_MJS=%REPO_DIR%\scripts\install.mjs"

if not exist "%INSTALL_MJS%" (
  echo [ERROR] Installer script not found: "%INSTALL_MJS%"
  exit /b 1
)

set "NODE_BIN="
set "NEED_ELECTRON_NODE="
where node >nul 2>&1
if %ERRORLEVEL%==0 (
  set "NODE_BIN=node"
) else if exist "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe" (
  set "NODE_BIN=%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
  set "NEED_ELECTRON_NODE=1"
) else if exist "%APPDATA%\Antigravity\bin\agy-node.cmd" (
  set "NODE_BIN=%APPDATA%\Antigravity\bin\agy-node.cmd"
) else (
  echo [ERROR] Neither Node.js nor Antigravity bundled runtime was found.
  echo Please install Antigravity or Node.js 18+ and retry.
  pause
  exit /b 1
)

if not "%~1"=="" goto :run_cli
goto :run_interactive

:run_cli
if defined NEED_ELECTRON_NODE set "ELECTRON_RUN_AS_NODE=1"
if /i "%NODE_BIN:~-4%"==".cmd" (
  call "%NODE_BIN%" "%INSTALL_MJS%" %*
) else (
  "%NODE_BIN%" "%INSTALL_MJS%" %*
)
exit /b %ERRORLEVEL%

:run_interactive
if defined NEED_ELECTRON_NODE set "ELECTRON_RUN_AS_NODE=1"
if /i "%NODE_BIN:~-4%"==".cmd" (
  call "%NODE_BIN%" "%INSTALL_MJS%" interactive
) else (
  "%NODE_BIN%" "%INSTALL_MJS%" interactive
)
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
