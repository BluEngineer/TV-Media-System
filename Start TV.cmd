@echo off
rem Starts TV OS in the background. Double-click it (or use the desktop shortcut).
rem On the media PC it starts the installed autostart task; on a development PC the
rem dev setup with sample data. Stop it again with "Stop TV.cmd".
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%PATH%"
title TV OS
node scripts\tv.mjs start
if errorlevel 1 (pause) else (timeout /t 4 >nul)
