@echo off
rem Session launcher: MetaTrader 5 must already be open. Ctrl+C stops bridge and tunnel.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_bridge.ps1"
if errorlevel 1 pause
