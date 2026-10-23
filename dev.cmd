@echo off
rem Starts the TV OS dev setup (same as "npm run dev"). Double-click it, or run .\dev.cmd.
rem Works in terminals opened before Node was installed (old PATH) and where
rem PowerShell scripts such as npm.ps1 are blocked. Extra arguments go to the dev script
rem (e.g. "dev.cmd --no-electron"). Stop with Ctrl+C.
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%APPDATA%\npm;%PATH%"
where node >nul 2>nul || (echo Node.js is not installed. Install it with: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)
if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)
if "%~1"=="" (call npm run dev) else (call npm run dev -- %*)
