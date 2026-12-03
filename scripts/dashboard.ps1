# Start the AutoEdit dashboard: builds the web app if needed, then serves API + PWA
# on port 8000 for this PC and phones on the same Wi-Fi.
#   powershell -ExecutionPolicy Bypass -File scripts\dashboard.ps1 [-Rebuild] [-Port 8000]
param([switch]$Rebuild, [int]$Port = 8000)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

Push-Location "$root\web"
if ($Rebuild -or -not (Test-Path dist\index.html)) {
    if (-not (Test-Path node_modules)) { npm install }
    npm run build
}
Pop-Location

$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -ExpandProperty IPAddress
Write-Host "AutoEdit dashboard"
Write-Host "  this PC: http://localhost:$Port"
foreach ($ip in $ips) { Write-Host "  phone:   http://${ip}:$Port" }

Push-Location "$root\backend"
uv run uvicorn app.main:app --host 0.0.0.0 --port $Port
Pop-Location
