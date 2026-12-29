@echo off
rem Keeps the Cadence server running in the background; restarts it if it stops.
rem Started hidden by scripts\start-hidden.vbs (at Windows login and from "Start Cadence.bat").
cd /d "%~dp0.."
if not exist logs mkdir logs

:loop
rem Already running (or something else owns port 3000)? Then there is nothing to do.
netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul && exit /b 0
echo [%date% %time%] starting server>> logs\server.log
node --env-file-if-exists=.env server.js >> logs\server.log 2>&1
echo [%date% %time%] server stopped (exit %errorlevel%), restarting in 5s>> logs\server.log
timeout /t 5 /nobreak >nul
goto loop
