@echo off
rem Starts the Anything Media Player server. Leave this window open.
cd /d "%~dp0"
python server.py %*
pause
