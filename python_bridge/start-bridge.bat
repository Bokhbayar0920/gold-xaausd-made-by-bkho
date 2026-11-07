@echo off
rem Starts the MT5 bridge and, if NGROK_URL is set in python_bridge\.env, the ngrok
rem tunnel that lets the Vercel site reach it. Open MetaTrader 5 (logged in, Algo
rem Trading on) first. Double-click to run; close both windows to stop.
setlocal
cd /d "%~dp0.."

if not exist "python_bridge\.env" (
  echo python_bridge\.env is missing. Copy python_bridge\.env.example to python_bridge\.env and fill it in.
  pause
  exit /b 1
)

set "NGROK_URL="
for /f "usebackq eol=# tokens=1,* delims==" %%A in ("python_bridge\.env") do (
  if /i "%%A"=="NGROK_URL" set "NGROK_URL=%%B"
)

start "Gold Desk MT5 bridge" cmd /k python python_bridge\main.py

if defined NGROK_URL (
  rem 127.0.0.1, not localhost: the bridge listens on IPv4 only, and localhost can resolve to IPv6.
  start "Gold Desk tunnel (ngrok)" cmd /k ngrok http 127.0.0.1:8000 --url=%NGROK_URL%
  echo Bridge and tunnel starting. Vercel reaches the bridge at %NGROK_URL%
) else (
  echo Bridge starting on http://127.0.0.1:8000 ^(local only: NGROK_URL isn't set in python_bridge\.env^).
)
endlocal
