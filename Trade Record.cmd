@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\open-trade-record.ps1"
if errorlevel 1 pause
