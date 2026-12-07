# Start the AutoEdit dashboard: builds the web app if needed, then serves API + PWA on
# http :8000 for this PC and phones on the same Wi-Fi, plus https :8443 for phones when mkcert
# is installed (needed on iPhone for Save to Photos, copy buttons and the installed app).
#   powershell -ExecutionPolicy Bypass -File scripts\dashboard.ps1 [-Rebuild] [-Port 8000] [-HttpsPort 8443]
# One-time https setup (PC and each phone): see "dashboard" in CLAUDE.md. -HttpsPort 0 = http only.
param([switch]$Rebuild, [int]$Port = 8000, [int]$HttpsPort = 8443)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

Push-Location "$root\web"
if ($Rebuild -or -not (Test-Path dist\index.html)) {
    if (-not (Test-Path node_modules)) { npm install }
    npm run build
}
Pop-Location

$ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -ExpandProperty IPAddress)

# HTTPS: a certificate from the local mkcert CA for every LAN address and the PC's name.
# Phones trust the CA (installed once from /ca.cer), so reissuing the certificate when the
# Wi-Fi address changes needs nothing on the phones.
$serveArgs = @('--port', $Port)
$mkcert = Get-Command mkcert -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $mkcert) {  # installed by winget but this shell's PATH predates it
    $mkcert = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\FiloSottile.mkcert_*\mkcert.exe" -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
}
$https = $false
if ($HttpsPort -gt 0 -and $mkcert) {
    $tls = "$env:LOCALAPPDATA\autoeditaff\tls"
    $cert = "$tls\dashboard.pem"; $key = "$tls\dashboard-key.pem"; $stamp = "$tls\names.txt"
    $pc = $env:COMPUTERNAME.ToLower()
    $names = @(@('localhost', '127.0.0.1', $pc, "$pc.local") + $ips | Sort-Object -Unique)
    $want = $names -join ' '
    $have = if (Test-Path $stamp) { (Get-Content $stamp -Raw).Trim() } else { '' }
    $expiring = $true
    if (Test-Path $cert) {
        try { $expiring = ([Security.Cryptography.X509Certificates.X509Certificate2]::new($cert)).NotAfter -lt (Get-Date).AddDays(30) } catch { }
    }
    if ($expiring -or $have -ne $want -or -not (Test-Path $key)) {
        Write-Host "Issuing HTTPS certificate for: $want"
        New-Item -ItemType Directory -Force $tls | Out-Null
        $ErrorActionPreference = 'Continue'  # mkcert reports on stderr
        & $mkcert -cert-file $cert -key-file $key @names
        $ErrorActionPreference = 'Stop'
        if ($LASTEXITCODE -ne 0) { throw "mkcert failed ($LASTEXITCODE)" }
        Set-Content $stamp $want -Encoding ascii
    }
    $env:AUTOEDITAFF_CA_CERT = Join-Path (& $mkcert -CAROOT) 'rootCA.pem'
    $serveArgs += @('--https-port', $HttpsPort, '--certfile', $cert, '--keyfile', $key)
    $https = $true
}

Write-Host "AutoEdit dashboard"
Write-Host "  this PC: http://localhost:$Port"
foreach ($ip in $ips) {
    if ($https) {
        Write-Host "  phone:   https://${ip}:$HttpsPort   (first time on a phone: open http://${ip}:$Port/ca.cer in Safari)"
    }
    Write-Host "  phone:   http://${ip}:$Port$(if ($https) { '    (no Save to Photos on iPhone)' })"
}
if ($HttpsPort -gt 0 -and -not $mkcert) {
    Write-Host "  (https for phones is off: install mkcert, see CLAUDE.md)"
}

Push-Location "$root\backend"
uv run python -m app.serve @serveArgs
Pop-Location
