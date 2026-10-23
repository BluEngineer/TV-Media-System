@echo off
rem Stops TV OS: the agent, the TV window and (on the media PC) the supervisor.
rem The watchdog leaves it off until "Start TV.cmd" or the next sign-in.
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%PATH%"
title TV OS
node scripts\tv.mjs stop
if errorlevel 1 (pause) else (timeout /t 4 >nul)
