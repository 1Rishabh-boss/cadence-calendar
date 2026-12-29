@echo off
rem Stops the background Cadence server (it starts again at next login, or via "Start Cadence.bat").
powershell -NoProfile -Command ^
  "Get-CimInstance Win32_Process -Filter \"Name='cmd.exe'\" | Where-Object { $_.CommandLine -like '*cadence-calendar*run-forever.cmd*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force };" ^
  "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; if ($p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force } }"
echo Cadence stopped.
timeout /t 2 /nobreak >nul
