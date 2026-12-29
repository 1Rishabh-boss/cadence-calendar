@echo off
rem Starts Cadence in the background (if it isn't running already) and opens it in the browser.
cd /d "%~dp0"
wscript "scripts\start-hidden.vbs"
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:3000
