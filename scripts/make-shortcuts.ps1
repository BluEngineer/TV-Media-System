# Puts "Start TV" and "Stop TV" shortcuts on the desktop (and in the Start menu), so
# TV OS can be started and stopped without typing commands, also over TeamViewer.
# The installer points them at C:\TVOS\current, so they keep working after every update.
#
#   powershell -ExecutionPolicy Bypass -File scripts\make-shortcuts.ps1 [-Root <folder with Start TV.cmd>]
# ASCII only (Windows PowerShell reads a script without a byte-order mark as ANSI).

param([string]$Root = (Split-Path -Parent $PSScriptRoot))

$ErrorActionPreference = 'Stop'
$icon = Join-Path $Root 'packages\shell\icon.ico'
if (-not (Test-Path $icon) -and (Get-Command node -ErrorAction SilentlyContinue)) {
  node (Join-Path $Root 'scripts\make-icons.mjs') | Out-Null
}

$shell = New-Object -ComObject WScript.Shell
$places = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'TV OS'))
foreach ($dir in $places) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  foreach ($name in @('Start TV', 'Stop TV')) {
    $lnk = $shell.CreateShortcut((Join-Path $dir "$name.lnk"))
    $lnk.TargetPath = Join-Path $Root "$name.cmd"
    $lnk.WorkingDirectory = $Root
    $lnk.Description = "$name OS"
    # Start: the TV OS icon. Stop: Windows' own power icon, so the two are easy to tell apart.
    if ($name -eq 'Stop TV') { $lnk.IconLocation = "$env:SystemRoot\System32\shell32.dll,27" }
    elseif (Test-Path $icon) { $lnk.IconLocation = "$icon,0" }
    $lnk.Save()
  }
  Write-Host "Shortcuts in $dir"
}
