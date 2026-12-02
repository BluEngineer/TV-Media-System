# Removes TV OS from this PC: the autostart task, the watchdog service, the shortcuts, the
# firewall rules and the install folder. The data (settings, sign-ins, paired phones) in
# C:\ProgramData\TVOS stays; delete that folder by hand to remove everything.
#
#   powershell -ExecutionPolicy Bypass -File C:\TVOS\current\scripts\uninstall.ps1 [-Root C:\TVOS]
# ASCII only (Windows PowerShell reads a script without a byte-order mark as ANSI).

param(
  [string]$Root = 'C:\TVOS',
  [string]$DataDir = (Join-Path $env:ProgramData 'TVOS')
)

$ErrorActionPreference = 'Continue'
$Root = $Root.TrimEnd('\')
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Run this from an elevated (administrator) PowerShell.' }

# Run from a copy outside the folder that is about to go.
if ($PSScriptRoot -like "$Root\*") {
  $copy = Join-Path $env:TEMP 'tvos-uninstall.ps1'
  Copy-Item $PSCommandPath $copy -Force
  & powershell -NoProfile -ExecutionPolicy Bypass -File $copy -Root $Root -DataDir $DataDir
  return
}

Write-Host 'Stopping TV OS'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Set-Content -Path (Join-Path $DataDir 'stopped') -Value (Get-Date -Format s)
Start-Sleep -Seconds 5
if (Get-Service -Name TvosWatchdog -ErrorAction SilentlyContinue) {
  Stop-Service TvosWatchdog -Force
  sc.exe delete TvosWatchdog | Out-Null
}
Unregister-ScheduledTask -TaskName 'Supervisor' -TaskPath '\TVOS\' -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='electron.exe'" | Where-Object { $_.ExecutablePath -like "$Root\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Write-Host 'Removing shortcuts and firewall rules'
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'TV OS'))) {
  foreach ($name in @('Start TV', 'Stop TV')) { Remove-Item (Join-Path $dir "$name.lnk") -Force -ErrorAction SilentlyContinue }
}
Get-NetFirewallRule -DisplayName 'TV OS*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule

Write-Host "Removing $Root"
$link = Join-Path $Root 'current'
if (Test-Path $link) { cmd /c rmdir "$link" | Out-Null }
Remove-Item $Root -Recurse -Force
Write-Host "TV OS is removed. Settings are still in $DataDir." -ForegroundColor Green
