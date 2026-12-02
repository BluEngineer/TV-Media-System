# Installs every program TV OS uses (scripts\deps.json) that isn't on this PC yet.
# Steam and Wallpaper Engine are not in the list: those are installed by hand where wanted.
# Run by the installer and, in the background, after every update, so a version that needs a
# new program gets it by itself. Anything already installed is left alone.
#
#   powershell -ExecutionPolicy Bypass -File scripts\ensure-deps.ps1 [-DataDir <folder>] [-Quiet]
#
# Writes <data>\update\deps-status.json ({ "<id>": "ok" | "installed" | "failed: <reason>" });
# TV OS shows the failed ones under Advanced Settings > Health. (ASCII only: Windows PowerShell
# reads a script without a byte-order mark in the ANSI code page.)

param(
  [string]$DataDir = (Join-Path $env:ProgramData 'TVOS'),
  [switch]$Quiet
)

$ErrorActionPreference = 'Continue'
$logDir = Join-Path $DataDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir, (Join-Path $DataDir 'update') | Out-Null
$logFile = Join-Path $logDir 'deps.log'

function Say($text, $color = 'Gray') {
  Add-Content -Path $logFile -Value ("{0} {1}" -f (Get-Date -Format s), $text)
  if (-not $Quiet) { Write-Host "   $text" -ForegroundColor $color }
}

function Expand($p) { [Environment]::ExpandEnvironmentVariables($p) }

# Where winget puts command-line tools, and PATH as it is now (installs may have just changed it).
function Find-Tool($exe) {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  if (Get-Command $exe -ErrorAction SilentlyContinue) { return $true }
  $links = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\$exe"
  if (Test-Path $links) { return $true }
  $pkgs = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
  if ((Test-Path $pkgs) -and (Get-ChildItem $pkgs -Recurse -Filter $exe -Depth 4 -ErrorAction SilentlyContinue | Select-Object -First 1)) { return $true }
  return $false
}

function Test-Dep($dep) {
  foreach ($c in $dep.check) {
    if ($c -match '\\') { if (Test-Path (Expand $c)) { return $true } }
    elseif (Find-Tool $c) { return $true }
  }
  return $false
}

$winget = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\winget.exe'
if (-not (Test-Path $winget)) { $cmd = Get-Command winget.exe -ErrorAction SilentlyContinue; if ($cmd) { $winget = $cmd.Source } else { $winget = $null } }
$wingetArgs = '--exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity'
# winget's "already installed / nothing newer" codes count as success.
$okCodes = @(0, -1978335189, -1978335135)

# Programs that refuse admin rights (Spotify): a one-off task that runs winget as the signed-in
# user without elevation, waited for (at most 10 minutes) and removed again.
function Install-AsUser($id) {
  $user = (Get-CimInstance Win32_ComputerSystem).UserName
  if (-not $user) { $user = "$env:USERDOMAIN\$env:USERNAME" }
  $name = "Install $id"
  $action = New-ScheduledTaskAction -Execute $winget -Argument "install --id $id $wingetArgs"
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $name -TaskPath '\TVOS\' -Action $action -Principal $principal -Force | Out-Null
  Start-ScheduledTask -TaskName $name -TaskPath '\TVOS\'
  $until = (Get-Date).AddMinutes(10)
  Start-Sleep -Seconds 3
  while ((Get-Date) -lt $until -and (Get-ScheduledTask -TaskName $name -TaskPath '\TVOS\').State -eq 'Running') { Start-Sleep -Seconds 3 }
  $code = (Get-ScheduledTaskInfo -TaskName $name -TaskPath '\TVOS\').LastTaskResult
  Unregister-ScheduledTask -TaskName $name -TaskPath '\TVOS\' -Confirm:$false
  return [int]$code
}

function Install-Dep($dep) {
  if (-not $winget) { return 'failed: winget is not available on this PC' }
  if ($dep.user) { $code = Install-AsUser $dep.winget }
  else {
    $p = Start-Process -FilePath $winget -ArgumentList "install --id $($dep.winget) $wingetArgs" -Wait -PassThru -WindowStyle Hidden
    $code = $p.ExitCode
  }
  if ($okCodes -contains $code) { return 'installed' }
  return ('failed: winget exit {0}' -f $code)
}

$deps = Get-Content (Join-Path $PSScriptRoot 'deps.json') -Raw | ConvertFrom-Json
$status = [ordered]@{}
foreach ($dep in $deps) {
  if (Test-Dep $dep) { $status[$dep.id] = 'ok'; Say "$($dep.name): already installed" 'Green'; continue }
  Say "$($dep.name): installing..." 'Cyan'
  try { $result = Install-Dep $dep } catch { $result = "failed: $($_.Exception.Message)" }
  $status[$dep.id] = $result
  if ($result -like 'failed*') { Say "$($dep.name): $result" 'Yellow' } else { Say "$($dep.name): installed" 'Green' }
}
# UTF-8 without a byte-order mark, so the agent's JSON.parse reads it.
[IO.File]::WriteAllText((Join-Path $DataDir 'update\deps-status.json'), ($status | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
$failed = @($status.Values | Where-Object { $_ -like 'failed*' }).Count
if ($failed) { Say "$failed program(s) could not be installed; see $logFile" 'Yellow' }
