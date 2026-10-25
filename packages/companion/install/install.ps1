# TV OS companion for the gaming PC: lets the TV list this PC's games and start them.
#
# Easiest, in PowerShell on the gaming PC (the TV fills in its own address):
#   irm http://<TV PC>:8420/companion/install.ps1 | iex
# or run "Install TV OS companion.cmd" from a copy of this folder.
# It asks for the pairing code shown on the TV (Advanced Settings -> Gaming -> Pair the gaming PC).
#
#   -Tv <address> -Code <code> -Name <name>   skip the questions
#   -Uninstall                                remove the companion (task, files)
#
# No admin rights needed. It installs Node.js with winget when missing, copies the companion
# to %LOCALAPPDATA%\TVOS Companion, pairs it, and starts it now and at every sign-in.

param([string]$Tv = '', [string]$Code = '', [string]$Name = '', [switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$served = '__TVOS_URL__'
if (-not $Tv -and $served -notlike '__TVOS*') { $Tv = $served }
$dir = Join-Path $env:LOCALAPPDATA 'TVOS Companion'
$task = 'TVOS Companion'
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'TVOS Companion.lnk'

function Stop-Companion {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { ($_.Name -eq 'wscript.exe' -and $_.CommandLine -like '*start-companion.vbs*') -or ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*tvos-companion.mjs*') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
  Stop-Companion
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Remove-Item $startup -Force -ErrorAction SilentlyContinue
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'TV OS companion removed. (Advanced Settings -> Gaming -> Unpair forgets it on the TV.)'
  return
}

# 1. Node.js 22 or newer
function Find-Node {
  $c = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $p = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path $p) { return $p }
  return $null
}
$node = Find-Node
if (-not $node) {
  Write-Host 'Installing Node.js (LTS) with winget...'
  winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $node = Find-Node
  if (-not $node) { throw 'Node.js did not install. Install it from https://nodejs.org, then run this again.' }
}
$major = [int]((& $node --version).TrimStart('v').Split('.')[0])
if ($major -lt 22) { throw "Node.js $major is too old; 22 or newer is needed (winget upgrade OpenJS.NodeJS.LTS)." }

# 2. The companion itself
if (-not $Tv) { $Tv = Read-Host 'Address of the TV PC (for example http://192.168.2.72:8420)' }
$Tv = $Tv.Trim().TrimEnd('/')
if ($Tv -notmatch '^https?://') { $Tv = "http://$Tv" }
if ($Tv -notmatch ':\d+$') { $Tv = "$($Tv):8420" }
New-Item -ItemType Directory -Force $dir | Out-Null
Stop-Companion
$script = Join-Path $dir 'tvos-companion.mjs'
$local = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'tvos-companion.mjs' } else { '' }
if ($local -and (Test-Path $local)) { Copy-Item $local $script -Force }
else { Invoke-WebRequest "$Tv/companion/tvos-companion.mjs" -OutFile $script -UseBasicParsing }

# Runs node without a console window, and starts it again if it crashes
# (exit code 0: another copy runs; 3: not paired).
$vbs = @"
' Starts the TV OS companion without a console window; the logon task runs this.
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "$dir"
Do
  code = sh.Run("""$node"" ""$script""", 0, True)
  If code = 0 Or code = 3 Then Exit Do
  WScript.Sleep 15000
Loop
"@
Set-Content -Path (Join-Path $dir 'start-companion.vbs') -Value $vbs -Encoding Unicode

# 3. Pairing
if (-not $Name) {
  $Name = Read-Host "Name for this PC on the TV [$env:COMPUTERNAME]"
  if (-not $Name) { $Name = $env:COMPUTERNAME }
}
if (-not $Code) { $Code = Read-Host 'Pairing code (TV: Advanced Settings -> Gaming -> Pair the gaming PC)' }
& $node $script --pair $Code.Trim() --tv $Tv --name $Name --quiet
if ($LASTEXITCODE) { throw "Pairing failed: see $dir\companion.log. Get a fresh code on the TV and run this again." }

# 4. Start at sign-in, in this user's session (games must open on the desktop)
$vbsPath = Join-Path $dir 'start-companion.vbs'
try {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbsPath`"" -WorkingDirectory $dir
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  Remove-Item $startup -Force -ErrorAction SilentlyContinue
  Start-ScheduledTask -TaskName $task
  Write-Host "Logon task '$task' registered."
} catch {
  # Some PCs only let administrators add logon tasks: a Startup shortcut does the same.
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut($startup)
  $lnk.TargetPath = 'wscript.exe'
  $lnk.Arguments = "`"$vbsPath`""
  $lnk.WorkingDirectory = $dir
  $lnk.Save()
  Start-Process wscript.exe -ArgumentList "`"$vbsPath`""
  Write-Host 'Added to the Startup folder.'
}
Write-Host "Done: the companion runs now and at every sign-in. Log: $dir\companion.log"
