@echo off
rem Installs TV OS on this PC from this folder (a release package), or upgrades a PC that
rem already runs TV OS. It asks for admin rights once. Settings and sign-ins stay.
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
title Install TV OS
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" %*
echo.
pause
