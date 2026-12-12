@echo off
rem Restarts the Anything Media Player server (after an update). The TV page reconnects by itself.
cd /d "%~dp0"
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'python%%'\" | Where-Object { $_.CommandLine -like '*server.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
timeout /t 2 /nobreak >nul
start "Anything Media Player server" /min python server.py %*
