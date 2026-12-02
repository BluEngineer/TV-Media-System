@echo off
rem Starts TV OS in the background. Double-click it (or use the desktop shortcut).
rem On an installed TV it starts the autostart task; on a development PC the
rem dev setup with sample data. Stop it again with "Stop TV.cmd".
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0node\node.exe" (set "NODE=%~dp0node\node.exe") else (set "PATH=%ProgramFiles%\nodejs;%PATH%")
title TV OS
"%NODE%" scripts\tv.mjs start
if errorlevel 1 (pause) else (timeout /t 4 >nul)
