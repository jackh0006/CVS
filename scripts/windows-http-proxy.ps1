# SPDX-License-Identifier: MIT
# CVS HTTP CONNECT exit proxy for Windows Server 2016+ / Windows 10-11.
#
# Run in an elevated PowerShell (RDP is fine):
#   powershell -NoProfile -ExecutionPolicy Bypass -File C:\cvs-proxy\windows-http-proxy.ps1
#
# It installs Gost as a Windows service on TCP 7443 with HTTP CONNECT and Basic
# auth, opens Windows Firewall, adds a Defender exclusion for the install
# folder, configures service recovery, and tests locally. It only touches the
# CVSHTTP service, C:\cvs-proxy, and the CVS HTTP firewall rule.

#Requires -RunAsAdministrator
param(
    [int]$Port = 7443,
    [string]$User = 'MHH06',
    [string]$Pass = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Dir = 'C:\cvs-proxy'
$Exe = Join-Path $Dir 'gost.exe'
$Zip = Join-Path $Dir 'gost.zip'
$Config = Join-Path $Dir 'config.yaml'
$Url = 'https://github.com/go-gost/gost/releases/download/v3.3.3/gost_3.3.3_windows_amd64.zip'
$Service = 'CVSHTTP'

if (-not $Pass) {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 32
    $rng.GetBytes($bytes)
    $Pass = ([Convert]::ToBase64String($bytes) -replace '[^A-Za-z0-9]', '').Substring(0, 24)
}
if ($Pass.Length -lt 12 -or $Pass.Length -gt 128 -or $Pass -match '[\r\n]') {
    throw 'Pass must be 12-128 characters on one line.'
}
if ($Pass -notmatch '^[A-Za-z0-9._,-]+$') {
    throw 'Pass may contain only letters, digits, dot, comma, underscore and hyphen.'
}
$LowerUser = $User.ToLowerInvariant()

Write-Host '== CVS Windows HTTP proxy ==' -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $Dir | Out-Null

# Gost is a single unsigned Go binary. Defender sometimes quarantines it while
# it is being unpacked, so exclude only this folder/process before downloading.
try {
    Add-MpPreference -ExclusionPath $Dir -ErrorAction SilentlyContinue
    Add-MpPreference -ExclusionProcess $Exe -ErrorAction SilentlyContinue
} catch {
    Write-Host 'Defender is not available; continuing.' -ForegroundColor Yellow
}

# Stop the old service first: otherwise the port preflight would always fail on
# a re-run even though CVSHTTP itself owns the listener.
if (Get-Service $Service -ErrorAction SilentlyContinue) {
    Write-Host 'Stopping old CVSHTTP service...'
    Stop-Service $Service -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
    sc.exe delete $Service | Out-Null
    Start-Sleep -Seconds 2
}

$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
    Write-Host "Port $Port is already in use by PID $($busy.OwningProcess). Choose another port in this script." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $Exe)) {
    if (Test-Path $Zip) { Remove-Item $Zip -Force }
    Write-Host 'Downloading Gost...'
    $ok = $false
    for ($i = 1; $i -le 3; $i++) {
        try {
            Invoke-WebRequest -Uri $Url -OutFile $Zip -UseBasicParsing
            $ok = $true
            break
        } catch {
            Write-Host "Download attempt $i failed: $($_.Exception.Message)" -ForegroundColor Yellow
            Start-Sleep -Seconds 3
        }
    }
    if (-not $ok) { throw 'Could not download gost.zip after 3 attempts' }
    Write-Host 'Extracting...'
    Expand-Archive -LiteralPath $Zip -DestinationPath $Dir -Force
    Remove-Item $Zip -Force -ErrorAction SilentlyContinue
}
if (-not (Test-Path $Exe)) { throw 'gost.exe was not extracted' }

# A small YAML config gives Gost an authenticator with both the exact and the
# lowercase username, matching the Linux Squid setup. It also keeps the
# password out of the service command line.
$yaml = @"
services:
- name: service-0
  addr: ":$Port"
  handler:
    type: http
    authers:
    - auther-0
  listener:
    type: tcp
authers:
- name: auther-0
  auths:
  - username: $User
    password: $Pass
"@
if ($LowerUser -cne $User) {
    $yaml += "`n  - username: $LowerUser`n    password: $Pass`n"
}
Set-Content -Path $Config -Value $yaml -Encoding ASCII
try {
    icacls $Config /inheritance:r /grant:r 'BUILTIN\Administrators:F' 'NT AUTHORITY\SYSTEM:F' | Out-Null
} catch {}

$binPath = "`"$Exe`" -C `"$Config`""
Write-Host 'Creating service...'
New-Service -Name $Service -BinaryPathName $binPath -StartupType Automatic -Description 'CVS HTTP CONNECT exit proxy' | Out-Null
sc.exe config $Service start= auto | Out-Null
# Restart on crash, and again after 5 s; reset the failure counter daily.
sc.exe failure $Service reset= 86400 actions= restart/5000/restart/5000/restart/5000 | Out-Null

Remove-NetFirewallRule -DisplayName "CVS HTTP $Port" -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "CVS HTTP $Port" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow | Out-Null

Write-Host 'Starting service...'
Start-Service $Service
Start-Sleep -Seconds 3

$svc = Get-Service $Service
Write-Host 'Service status:'
$svc | Format-Table Name, Status, StartType -AutoSize
if ($svc.Status -ne 'Running') { throw "CVSHTTP is $($svc.Status); check Event Viewer and C:\cvs-proxy" }

Write-Host 'Listener:'
Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Format-Table LocalAddress, LocalPort, State, OwningProcess -AutoSize

Write-Host 'Local HTTP CONNECT test (expect 204):'
$testUsers = @($User)
if ($LowerUser -cne $User) { $testUsers += $LowerUser }
foreach ($testUser in $testUsers) {
    curl.exe --noproxy "*" -s -o NUL -w "LOCAL_HTTP[$testUser]=%{http_code}`n" --proxy "http://127.0.0.1:$Port" --proxy-user "${testUser}:${Pass}" "https://www.google.com/generate_204"
}
$userList = $testUsers -join ', '

$credFile = Join-Path $Dir 'credentials.txt'
@(
    'CVS Windows HTTP CONNECT proxy',
    "Host: <this VPS public IP or DNS-only domain>",
    "Port: $Port",
    "Username: $userList",
    "Password: $Pass",
    "Service: $Service",
    "Installed: $(Get-Date -Format o)"
) | Set-Content -Path $credFile -Encoding ASCII
try {
    icacls $credFile /inheritance:r /grant:r 'BUILTIN\Administrators:F' 'NT AUTHORITY\SYSTEM:F' | Out-Null
} catch {}

Write-Host ''
Write-Host "Password: $Pass" -ForegroundColor Yellow
Write-Host "Credentials saved to $credFile"
Write-Host ''
Write-Host 'Use in CVS panel:' -ForegroundColor Green
Write-Host "  Network -> ProxyIP fallbacks -> HTTP CONNECT"
Write-Host "  Host = <this VPS public IP or DNS-only domain>"
Write-Host "  Port = $Port"
Write-Host "  Username = $userList (both cases accepted)"
Write-Host "  Password = $Pass"
Write-Host "Then test from outside with:"
Write-Host "  curl --proxy http://<VPS_IP>:${Port} --proxy-user '${User}:${Pass}' https://www.google.com/generate_204"
