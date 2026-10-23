# Puts "Start TV" and "Stop TV" shortcuts on the desktop (and in the Start menu), so
# TV OS can be started and stopped without typing commands, also over TeamViewer.
#
#   powershell -ExecutionPolicy Bypass -File scripts\make-shortcuts.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$icon = Join-Path $root 'packages\shell\icon.ico'
if (-not (Test-Path $icon)) {
  node (Join-Path $root 'scripts\make-icons.mjs') | Out-Null
}

$shell = New-Object -ComObject WScript.Shell
$places = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'TV OS'))
foreach ($dir in $places) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  foreach ($name in @('Start TV', 'Stop TV')) {
    $lnk = $shell.CreateShortcut((Join-Path $dir "$name.lnk"))
    $lnk.TargetPath = Join-Path $root "$name.cmd"
    $lnk.WorkingDirectory = $root
    $lnk.Description = "$name OS"
    # Start: the TV OS icon. Stop: Windows' own power icon, so the two are easy to tell apart.
    if ($name -eq 'Stop TV') { $lnk.IconLocation = "$env:SystemRoot\System32\shell32.dll,27" }
    elseif (Test-Path $icon) { $lnk.IconLocation = "$icon,0" }
    $lnk.Save()
  }
  Write-Host "Shortcuts in $dir"
}
