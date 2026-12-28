# Makes the media PC open the Media Dashboard full screen at sign-in (run once on the media PC).
# Creates a Startup shortcut that starts the server, then opens /media in Edge/Brave kiosk mode.
$root = Split-Path -Parent $PSScriptRoot
$startup = [Environment]::GetFolderPath('Startup')
$cmd = Join-Path $startup 'Anything Media Player.cmd'
$browser = @(
  "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
@"
@echo off
start "" /min python "$root\server.py"
timeout /t 3 /nobreak >nul
start "" "$browser" --kiosk http://localhost:8484/media --user-data-dir="$root\data\tv-profile" --no-first-run
"@ | Set-Content -Encoding ascii $cmd
Write-Host "Added $cmd"
