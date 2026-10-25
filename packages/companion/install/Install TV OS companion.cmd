@echo off
rem Installs the TV OS companion on this gaming PC (asks for the pairing code shown on the TV).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
pause
