# Registers the TV OS supervisor as a logon task in the user's session (run as admin,
# once, on the media PC). "Highest" run level keeps the agent at the same or higher
# integrity than the apps it drives, so input injection isn't blocked by UIPI.
#
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 [-Windowed]

param([switch]$Windowed)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe).Source
$supervisor = Join-Path $root 'packages\watchdog\dist\supervisor.js'
if (-not (Test-Path $supervisor)) { throw "Build first: npm run build" }

$taskArgs = "`"$supervisor`""
if ($Windowed) { $taskArgs += ' --windowed' }

$action = New-ScheduledTaskAction -Execute $node -Argument $taskArgs -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest

Register-ScheduledTask -TaskName 'Supervisor' -TaskPath '\TVOS\' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Write-Host "Registered \TVOS\Supervisor (runs at logon for $env:USERNAME)."
Write-Host "Start it now with: schtasks /Run /TN `"\TVOS\Supervisor`""
