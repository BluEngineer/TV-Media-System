# Installs TV OS from the release package this script is in, or upgrades a PC that already
# runs TV OS (the Dell's old git install, or an earlier package). Started by
# "Install TV OS.cmd" (which asks for admin rights). Settings, sign-ins and paired phones in
# C:\ProgramData\TVOS are never overwritten.
#
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 [-Root C:\TVOS] [-DataDir <folder>]
#              [-SkipDeps] [-SkipWindows] [-NoStart] [-LayoutOnly]
#
# -LayoutOnly lays out the folders only (versions\<N>, current, service); used by the tests.
# Windows itself (edition, Windows Update, account, auto sign-in) is prepared by hand.
# ASCII only: Windows PowerShell reads a script without a byte-order mark as ANSI.

param(
  [string]$Root = 'C:\TVOS',
  [string]$DataDir = (Join-Path $env:ProgramData 'TVOS'),
  [switch]$SkipDeps,
  [switch]$SkipWindows,
  [switch]$NoStart,
  [switch]$LayoutOnly
)

$ErrorActionPreference = 'Stop'
$pkg = Split-Path -Parent $PSScriptRoot
$Root = $Root.TrimEnd('\')

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "   $text" -ForegroundColor Green }
function Note($text) { Write-Host "   $text" -ForegroundColor Yellow }
# Windows PowerShell turns a native command's stderr into errors, which 'Stop' makes fatal.
function Native([scriptblock]$cmd) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $cmd 2>$null } finally { $ErrorActionPreference = $old }
}
function Test-Health {
  try { $h = Invoke-RestMethod -Uri 'http://127.0.0.1:8420/api/health' -TimeoutSec 3; return [bool]$h.ok } catch { return $false }
}

$version = Get-Content (Join-Path $pkg 'version.json') -Raw | ConvertFrom-Json
$N = [int]$version.version
$verDir = Join-Path $Root "versions\$N"
$later = New-Object System.Collections.ArrayList
Write-Host "TV OS version $N" -ForegroundColor Cyan
Write-Host "Install folder: $Root    Data: $DataDir"

if (-not $LayoutOnly) {
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $admin) { throw 'Run this as administrator (double-click "Install TV OS.cmd", it asks for that).' }
}

# -- 1. Stop a TV OS that runs now --------------------------------------------
Native { schtasks /Query /TN '\TVOS\Supervisor' } | Out-Null
$hadTask = ($LASTEXITCODE -eq 0)
$upgrade = $hadTask -or (Test-Path $Root) -or (Test-Path (Join-Path $DataDir 'config.json'))
if ($upgrade) { Ok 'TV OS is already on this PC: upgrading (settings and sign-ins stay).' }

if (-not $LayoutOnly -and $upgrade) {
  Step 'Stopping TV OS'
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
  Set-Content -Path (Join-Path $DataDir 'stopped') -Value (Get-Date -Format s)
  for ($i = 0; $i -lt 30 -and (Test-Health); $i++) { Start-Sleep -Seconds 1 }
  if (Get-Service -Name TvosWatchdog -ErrorAction SilentlyContinue) {
    Stop-Service TvosWatchdog -Force -ErrorAction SilentlyContinue
    Native { sc.exe delete TvosWatchdog } | Out-Null
  }
  if ($hadTask) { Unregister-ScheduledTask -TaskName 'Supervisor' -TaskPath '\TVOS\' -Confirm:$false -ErrorAction SilentlyContinue }
  # Whatever still runs from the install folder (node, Electron, the old git copy's processes).
  $like = "*$Root\*"
  Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='electron.exe'" | Where-Object {
    ($_.ExecutablePath -like $like) -or ($_.CommandLine -like $like)
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
  Ok 'Stopped'
}

# -- 2. An old git install (the Dell): keep it aside, report its own work ------
function Get-FreeName($base) {
  if (-not (Test-Path $base)) { return $base }
  return "$base-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
}
if (Test-Path (Join-Path $Root '.git')) {
  Step 'Old git install found'
  $known = @{}
  $listFile = Join-Path $PSScriptRoot 'pre-github-commits.txt'
  if (Test-Path $listFile) { Get-Content $listFile | Where-Object { $_ -match '^[0-9a-f]{40}$' } | ForEach-Object { $known[$_] = $true } }
  $dirty = @(Native { git -C $Root status --porcelain }) | Where-Object { $_ }
  $own = @(Native { git -C $Root rev-list HEAD }) | Where-Object { $_ -match '^[0-9a-f]{40}$' -and -not $known.ContainsKey($_) }
  $aside = Get-FreeName "$Root-old-git"
  Rename-Item -Path $Root -NewName (Split-Path -Leaf $aside)
  Ok "Kept the old code folder as $aside (delete it after a week without trouble)"
  if ($dirty.Count -or $own.Count) {
    [void]$later.Add("The old code folder has work of its own ($($dirty.Count) changed file(s), $($own.Count) commit(s) not on GitHub). It is kept in $aside; ask Claude to bring it to GitHub.")
  }
} elseif ((Test-Path $Root) -and -not (Test-Path (Join-Path $Root 'versions'))) {
  $aside = Get-FreeName "$Root-old"
  Rename-Item -Path $Root -NewName (Split-Path -Leaf $aside)
  Note "$Root held something else; kept it as $aside"
}

# -- 3. This version into versions\<N>, the current link, the service ---------
Step "Installing version $N"
New-Item -ItemType Directory -Force -Path (Join-Path $Root 'versions'), (Join-Path $Root 'service'), $DataDir | Out-Null
$same = (Test-Path $verDir) -and ((Resolve-Path $verDir).Path -eq (Resolve-Path $pkg).Path)
if (-not $same) {
  Native { robocopy $pkg $verDir /MIR /NFL /NDL /NJH /NJS /NP /R:2 /W:1 } | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying the package failed (robocopy exit $LASTEXITCODE)" }
}
Get-ChildItem -Path $verDir -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
Set-Content -Path (Join-Path $verDir '.ready') -Value (Get-Date -Format s)

$link = Join-Path $Root 'current'
if (Test-Path $link) {
  $item = Get-Item $link -Force
  if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "$link is a real folder, not a link; move it away first" }
  Native { cmd /c rmdir "$link" } | Out-Null
}
Native { cmd /c mklink /J "$link" "$verDir" } | Out-Null
if (-not (Test-Path (Join-Path $link 'version.json'))) { throw "Could not make the link $link" }
Copy-Item (Join-Path $verDir 'packages\watchdog\bin\TvosWatchdog.exe') (Join-Path $Root 'service\TvosWatchdog.exe') -Force
Ok "Version $N in $verDir; $link points at it"

if ($LayoutOnly) { Ok 'Layout only: done.'; return }

# -- 4. Programs TV OS uses (all except Steam) -----------------------------------
if (-not $SkipDeps) {
  Step 'Programs TV OS uses'
  & (Join-Path $verDir 'scripts\ensure-deps.ps1') -DataDir $DataDir
  $st = Get-Content (Join-Path $DataDir 'update\deps-status.json') -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
  if ($st) { foreach ($p in $st.PSObject.Properties) { if ($p.Value -like 'failed*') { [void]$later.Add("Install $($p.Name) by hand: $($p.Value)") } } }
}

# -- 5. Windows settings TV OS needs ------------------------------------------
if (-not $SkipWindows) {
  Step 'Windows settings for a TV'
  function Set-Reg($path, $name, $value, $type = 'DWord') {
    if (-not (Test-Path $path)) { New-Item -Path $path -Force | Out-Null }
    New-ItemProperty -Path $path -Name $name -Value $value -PropertyType $type -Force | Out-Null
  }
  Set-Reg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications' 'ToastEnabled' 0
  Set-Reg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings' 'NOC_GLOBAL_SETTING_TOASTS_ENABLED' 0
  Ok 'No pop-up notifications over video'
  Set-Reg 'HKCU:\Software\Microsoft\GameBar' 'UseNexusForGameBarEnabled' 0
  Set-Reg 'HKCU:\Software\Microsoft\GameBar' 'ShowStartupPanel' 0
  Set-Reg 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled' 0
  Set-Reg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled' 0
  Ok 'Game Bar off (the controller Guide button stays free)'
  foreach ($s in @('monitor-timeout-ac', 'monitor-timeout-dc', 'standby-timeout-ac', 'standby-timeout-dc', 'hibernate-timeout-ac', 'hibernate-timeout-dc')) { Native { powercfg /change $s 0 } | Out-Null }
  Set-Reg 'HKCU:\Control Panel\Desktop' 'ScreenSaveActive' '0' 'String'
  Ok 'Screen and sleep timers: never; screen saver off'
  $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3'
  $v = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).Settings
  if ($v -and $v[8] -ne 3) {
    $v[8] = 3
    Set-ItemProperty -Path $key -Name Settings -Value $v
    Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
    Ok 'Taskbar hides itself'
  }
}

# -- 6. The panel's network port (direct cable, 10.0.0.1) --------------------
$hasMdc = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -eq '10.0.0.1' }
if ($hasMdc) { Ok "Panel port already set up ($($hasMdc.InterfaceAlias), 10.0.0.1)" }
else {
  Step "The panel's network port"
  $nics = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -ne 'Disabled' } | Sort-Object Name)
  for ($i = 0; $i -lt $nics.Count; $i++) { Write-Host ("   {0}. {1}  ({2}, {3})" -f ($i + 1), $nics[$i].Name, $nics[$i].InterfaceDescription, $nics[$i].Status) }
  $pick = Read-Host '   Number of the port the panel cable is in (Enter to skip)'
  if ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $nics.Count) {
    & (Join-Path $verDir 'scripts\setup-mdc-nic.ps1') -InterfaceAlias $nics[[int]$pick - 1].Name
  } else {
    [void]$later.Add("Panel port not set up: later run scripts\setup-mdc-nic.ps1 -InterfaceAlias ""<port>"" (in $link)")
  }
}

# -- 7. Firewall: the phone and the gaming PC reach TV OS on port 8420 ---------
Step 'Firewall'
Get-NetFirewallRule -DisplayName 'TV OS (port 8420)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'TV OS (port 8420)' -Direction Inbound -Protocol TCP -LocalPort 8420 -RemoteAddress LocalSubnet -Profile Any -Action Allow | Out-Null
# Node by both of its paths (this version's folder, and the current link the task starts it
# through), so Windows never asks about the firewall after an update.
foreach ($r in @(@("TV OS node $N", "$verDir\node\node.exe"), @('TV OS node (current)', "$link\node\node.exe"))) {
  Native { netsh advfirewall firewall show rule "name=$($r[0])" } | Out-Null
  if ($LASTEXITCODE -ne 0) { Native { netsh advfirewall firewall add rule "name=$($r[0])" dir=in action=allow "program=$($r[1])" enable=yes profile=any } | Out-Null }
}
Ok 'Port 8420 open on the home network'

# -- 8. Autostart at sign-in, and the watchdog service -------------------------
Step 'Autostart and watchdog'
$node = Join-Path $link 'node\node.exe'
$supervisor = Join-Path $link 'packages\watchdog\dist\supervisor.js'
$user = "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$supervisor`"" -WorkingDirectory $link
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
# Highest: the agent drives other apps' windows and input, so it must not run below them.
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
Register-ScheduledTask -TaskName 'Supervisor' -TaskPath '\TVOS\' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Ok "Starts at every sign-in of $user"
$svcExe = Join-Path $Root 'service\TvosWatchdog.exe'
if (Get-Service -Name TvosWatchdog -ErrorAction SilentlyContinue) { Stop-Service TvosWatchdog -Force -ErrorAction SilentlyContinue; Native { sc.exe delete TvosWatchdog } | Out-Null; Start-Sleep -Seconds 1 }
New-Service -Name TvosWatchdog -BinaryPathName "`"$svcExe`"" -DisplayName 'TV OS Watchdog' -Description 'Keeps TV OS running in the user session and rescues an update that was cut off.' -StartupType Automatic | Out-Null
Native { sc.exe failure TvosWatchdog reset= 86400 actions= restart/5000/restart/5000/restart/30000 } | Out-Null
Start-Service TvosWatchdog
Ok 'Watchdog service running'
& (Join-Path $verDir 'scripts\make-shortcuts.ps1') -Root $link

# -- 9. Tailscale: https for the phone app -----------------------------------
$ts = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
if (Test-Path $ts) {
  Native { & $ts status } | Out-Null
  if ($LASTEXITCODE -eq 0) { Native { & $ts serve --bg 8420 } | Out-Null; Ok 'Tailscale serves TV OS over https' }
  else { [void]$later.Add('Tailscale: sign in (tailscale up), then run: tailscale serve --bg 8420') }
}

# -- 10. Start ----------------------------------------------------------------
if (-not $NoStart) {
  Step 'Starting TV OS'
  Remove-Item (Join-Path $DataDir 'stopped') -Force -ErrorAction SilentlyContinue
  Native { schtasks /Run /TN '\TVOS\Supervisor' } | Out-Null
  $up = $false
  for ($i = 0; $i -lt 90 -and -not $up; $i++) { Start-Sleep -Seconds 1; $up = Test-Health }
  if ($up) { Ok 'TV OS is running.' } else { Note "TV OS did not answer within 90 s. Logs: $DataDir\logs" }
}

# -- Summary ------------------------------------------------------------------
Step 'Still to do by hand'
foreach ($l in $later) { Note $l }
Note 'Sign in where needed: Stremio, Spotify, Firefox (YouTube), Tailscale, TeamViewer (unattended access).'
Note 'Steam and Wallpaper Engine: install by hand if this TV uses Decor scenes from Wallpaper Engine.'
Note 'Phone: open the TV address and pair it (TV > Settings > Pair a phone).'
Ok "TV OS $N is installed. It updates itself from GitHub from now on."
