# Installs the TvosWatchdog Windows service (run as admin, after install-autostart.ps1).
# The service only re-runs the \TVOS\Supervisor logon task when its heartbeat stops.
#
#   powershell -ExecutionPolicy Bypass -File scripts\install-service.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'packages\watchdog\bin\TvosWatchdog.exe'
if (-not (Test-Path $exe)) { throw "Build first: npm run build:watchdog" }

if (Get-Service -Name TvosWatchdog -ErrorAction SilentlyContinue) {
  Stop-Service TvosWatchdog -ErrorAction SilentlyContinue
  sc.exe delete TvosWatchdog | Out-Null
  Start-Sleep -Seconds 1
}
New-Service -Name TvosWatchdog -BinaryPathName "`"$exe`"" -DisplayName 'TV OS Watchdog' -Description 'Keeps the TV OS supervisor running in the user session.' -StartupType Automatic | Out-Null
sc.exe failure TvosWatchdog reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
Start-Service TvosWatchdog
Write-Host 'TvosWatchdog installed and started.'
