# SPDX-License-Identifier: MIT
# CVS HTTP CONNECT exit proxy for Windows Server / Windows 10-11.
# Run in an elevated PowerShell:
#   powershell -NoProfile -ExecutionPolicy Bypass -File C:\cvs-proxy\windows-http-proxy.ps1
#
# It installs Gost as a Windows service on TCP 7443 with HTTP CONNECT,
# username MHH06 and the configured password, then opens the firewall and
# tests locally. It does not touch other services.

#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'

$Port = 7443
$User = 'MHH06'
$Pass = 'S271m31h41,.,.,.'
$Dir = 'C:\cvs-proxy'
$Exe = Join-Path $Dir 'gost.exe'
$Zip = Join-Path $Dir 'gost.zip'
$Url = 'https://github.com/go-gost/gost/releases/download/v3.3.3/gost_3.3.3_windows_amd64.zip'
$Service = 'CVSHTTP'

Write-Host '== CVS Windows HTTP proxy ==' -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $Dir | Out-Null

$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
    Write-Host "Port $Port is already in use by PID $($busy.OwningProcess). Choose another port in this script." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $Exe)) {
    Write-Host "Downloading Gost..."
    Invoke-WebRequest -Uri $Url -OutFile $Zip -UseBasicParsing
    Expand-Archive -LiteralPath $Zip -DestinationPath $Dir -Force
}
if (-not (Test-Path $Exe)) { throw 'gost.exe was not extracted' }

Write-Host 'Stopping old CVSHTTP service...'
if (Get-Service $Service -ErrorAction SilentlyContinue) {
    Stop-Service $Service -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
    sc.exe delete $Service | Out-Null
    Start-Sleep -Seconds 1
}

$binPath = "`"$Exe`" -L http://${User}:${Pass}@:${Port}"
Write-Host 'Creating service...'
New-Service -Name $Service -BinaryPathName $binPath -StartupType Automatic -Description 'CVS HTTP CONNECT exit proxy' | Out-Null

Remove-NetFirewallRule -DisplayName "CVS HTTP $Port" -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "CVS HTTP $Port" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow | Out-Null

Write-Host 'Starting service...'
Start-Service $Service
Start-Sleep -Seconds 3

Write-Host 'Service status:'
Get-Service $Service | Format-Table Name, Status, StartType -AutoSize
Write-Host 'Listener:'
Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Format-Table LocalAddress, LocalPort, State, OwningProcess -AutoSize

Write-Host 'Local HTTP CONNECT test (expect 204):'
curl.exe --noproxy "*" -s -o NUL -w "LOCAL_HTTP=%{http_code}`n" --proxy "http://127.0.0.1:$Port" --proxy-user "${User}:${Pass}" "https://www.google.com/generate_204"

Write-Host ''
Write-Host 'Use in CVS panel:' -ForegroundColor Green
Write-Host "  Network -> ProxyIP fallbacks -> HTTP CONNECT"
Write-Host "  Host = <this VPS public IP or DNS-only domain>"
Write-Host "  Port = $Port"
Write-Host "  Username = $User"
Write-Host "  Password = $Pass"
Write-Host "Then test from outside with:"
Write-Host "  curl --proxy http://<VPS_IP>:${Port} --proxy-user '${User}:${Pass}' https://www.google.com/generate_204"
