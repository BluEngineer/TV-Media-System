# One-shot production setup for the media PC (OptiPlex), §5.1 / M10.
# Run in an elevated PowerShell from the project folder, signed in as the TV user:
#
#   powershell -ExecutionPolicy Bypass -File scripts\setup-media-pc.ps1
#
# Options:
#   -SkipInstall        don't install tools with winget
#   -NoTweaks           don't change Windows settings (notifications, Game Bar, taskbar, power)
#   -KeepTaskbar        leave taskbar auto-hide alone
#   -Windowed           launcher windowed instead of fullscreen (testing)
#   -ShellReplacement   replace Explorer with the TV launcher for this user (phase 2; revert with -RestoreShell)
#   -RestoreShell       put Explorer back as the shell
#   -MdcInterface "Ethernet"   give the wired NIC 10.0.0.1/24 for MDC

param(
  [switch]$SkipInstall,
  [switch]$NoTweaks,
  [switch]$KeepTaskbar,
  [switch]$Windowed,
  [switch]$ShellReplacement,
  [switch]$RestoreShell,
  [string]$MdcInterface = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "   $text" -ForegroundColor Green }
function Note($text) { Write-Host "   $text" -ForegroundColor Yellow }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Run this from an elevated (administrator) PowerShell.' }

function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

if ($RestoreShell) {
  Step 'Restoring Explorer as the shell'
  Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name Shell -ErrorAction SilentlyContinue
  Ok 'Done. Sign out and back in.'
  return
}

# ── 1. Tools ────────────────────────────────────────────────────────────────
if (-not $SkipInstall) {
  Step 'Installing tools (winget)'
  $pkgs = @('OpenJS.NodeJS.LTS', 'Git.Git', 'shinchiro.mpv', 'Gyan.FFmpeg', 'yt-dlp.yt-dlp', 'tailscale.tailscale', 'Genymobile.scrcpy')
  foreach ($id in $pkgs) {
    $installed = winget list --id $id --exact --accept-source-agreements 2>$null | Select-String $id
    if ($installed) { Ok "$id already installed"; continue }
    winget install --id $id --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) { Note "${id}: winget exit $LASTEXITCODE (install it by hand if needed)" } else { Ok "$id installed" }
  }
  Refresh-Path
}

# ── 2. Build ────────────────────────────────────────────────────────────────
Step 'Installing dependencies and building'
npm install --no-audit --no-fund
npm install-scripts approve koffi 2>$null | Out-Null
npm install-scripts approve esbuild 2>$null | Out-Null
npm rebuild koffi esbuild | Out-Null
node node_modules/electron/install.js
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
node scripts/make-icons.mjs | Out-Null
Ok 'Built'

# ── 3. Windows: make it behave like a TV ────────────────────────────────────
if (-not $NoTweaks) {
  Step 'Windows settings for a TV'
  function Set-Reg($path, $name, $value, $type = 'DWord') {
    if (-not (Test-Path $path)) { New-Item -Path $path -Force | Out-Null }
    New-ItemProperty -Path $path -Name $name -Value $value -PropertyType $type -Force | Out-Null
  }
  # No toast popups over video, ever (§5.2): alerts go to the phone instead.
  Set-Reg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications' 'ToastEnabled' 0
  Set-Reg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings' 'NOC_GLOBAL_SETTING_TOASTS_ENABLED' 0
  Ok 'Notifications and toasts off'
  # Xbox Game Bar grabs the Guide button (§5.3).
  Set-Reg 'HKCU:\Software\Microsoft\GameBar' 'UseNexusForGameBarEnabled' 0
  Set-Reg 'HKCU:\Software\Microsoft\GameBar' 'ShowStartupPanel' 0
  Set-Reg 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled' 0
  Set-Reg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled' 0
  Ok 'Game Bar off (Guide button free)'
  # Never sleep while "PC when TV is off = Always on"; the panel handles the display.
  powercfg /change standby-timeout-ac 0
  powercfg /change monitor-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
  Set-Reg 'HKCU:\Control Panel\Desktop' 'ScreenSaveActive' '0' 'String'
  Ok 'Sleep, display off and screen saver disabled'
  # Windows Update: no restarts from 07:00 to 01:00 (the weekly restart is at 04:00).
  Set-Reg 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings' 'ActiveHoursStart' 7
  Set-Reg 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings' 'ActiveHoursEnd' 1
  Set-Reg 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings' 'SmartActiveHoursState' 0
  Ok 'Windows Update active hours 07:00–01:00'
  if (-not $KeepTaskbar) {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3'
    $v = (Get-ItemProperty -Path $key).Settings
    if ($v -and $v[8] -ne 3) {
      $v[8] = 3
      Set-ItemProperty -Path $key -Name Settings -Value $v
      Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
      Ok 'Taskbar set to auto-hide'
    }
  }
}

# ── 4. Direct cable to the panel ────────────────────────────────────────────
if ($MdcInterface) {
  Step "MDC network on $MdcInterface"
  & (Join-Path $PSScriptRoot 'setup-mdc-nic.ps1') -InterfaceAlias $MdcInterface
}

# ── 5. Autostart + watchdog ─────────────────────────────────────────────────
Step 'Autostart and watchdog'
$autostartArgs = @{}
if ($Windowed) { $autostartArgs['Windowed'] = $true }
& (Join-Path $PSScriptRoot 'install-autostart.ps1') @autostartArgs
& (Join-Path $PSScriptRoot 'install-service.ps1')
& (Join-Path $PSScriptRoot 'make-shortcuts.ps1')
Ok 'Start TV / Stop TV shortcuts on the desktop'

if ($ShellReplacement) {
  Step 'Replacing Explorer with the TV launcher for this user (phase 2)'
  $launcher = Join-Path $PSScriptRoot 'shell-launch.vbs'
  Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name Shell -Value "wscript.exe `"$launcher`""
  Note 'Explorer will not start at sign-in any more. TeamViewer and Tailscale run as services and keep working.'
  Note 'Undo with: scripts\setup-media-pc.ps1 -RestoreShell (Ctrl+Shift+Esc → Run new task → explorer.exe in an emergency).'
}

# ── 6. Tailscale serve (HTTPS for the phone app) ────────────────────────────
Refresh-Path
$ts = Get-Command tailscale.exe -ErrorAction SilentlyContinue
if ($ts) {
  Step 'Tailscale'
  $status = & $ts.Source status 2>&1
  if ($LASTEXITCODE -eq 0) {
    & $ts.Source serve --bg 8420
    Ok 'Published http://localhost:8420 as https://<this-pc>.<tailnet>.ts.net on your tailnet'
  } else {
    Note 'Sign in to Tailscale first (tailscale up), then run: tailscale serve --bg 8420'
  }
}

# ── 7. What's left by hand ──────────────────────────────────────────────────
Step 'By hand (once)'
Note 'Auto sign-in: run "netplwiz" (or Sysinternals Autologon) for this user, so the TV starts without a password prompt.'
Note 'BIOS: Fast Boot = Minimal, AC Recovery = Power On.'
Note 'Panel: MDC over TCP on, IP 10.0.0.2/24, Network Standby on, auto source switching off.'
Note 'Router: give this PC a fixed address (DHCP reservation for its Wi-Fi MAC), so the LAN link never changes.'
Note 'Start now: double-click "Start TV" on the desktop (or sign out and back in). "Stop TV" stops it for maintenance.'
Ok 'Setup finished.'
