# Installs Brave (ad-free Chromium browser) on the media PC for the kiosk "Browser" app and streaming apps.
# Run in PowerShell on the media PC:  powershell -ExecutionPolicy Bypass -File tools\install-browser.ps1
if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Host "winget isn't available. Install Brave from https://brave.com/download/ instead."; exit 1
}
winget install --id Brave.Brave -e --accept-package-agreements --accept-source-agreements
