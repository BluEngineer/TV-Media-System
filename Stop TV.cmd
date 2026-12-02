@echo off
rem Stops TV OS: the agent, the TV window and (on an installed TV) the supervisor.
rem The watchdog leaves it off until "Start TV.cmd" or the next sign-in.
rem An installed TV uses the Node that came with its package (node\node.exe).
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0node\node.exe" (set "NODE=%~dp0node\node.exe") else (set "PATH=%ProgramFiles%\nodejs;%PATH%")
title TV OS
"%NODE%" scripts\tv.mjs stop
if errorlevel 1 (pause) else (timeout /t 4 >nul)
