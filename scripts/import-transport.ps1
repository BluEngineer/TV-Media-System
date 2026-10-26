# Puts the settings from a transport package (made by export-transport.ps1 on the old PC) in
# place on this PC: TV OS data in ProgramData\TVOS, the phone-mirror key in the user's .android
# folder. Run as the TV user, with TV OS stopped (it stops it if it runs), before its first
# real start:
#
#   powershell -ExecutionPolicy Bypass -File scripts\import-transport.ps1 -From C:\TVOS-transport\TVOS-transport-<stamp>
#
# The API keys and sign-ins arrive decrypted (secrets.insecure.json); the agent encrypts them
# with this PC's Windows key on its first start and deletes the plain file.

param(
  [Parameter(Mandatory = $true)][string]$From,
  [string]$DataDir = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "   $text" -ForegroundColor Green }
function Note($text) { Write-Host "   $text" -ForegroundColor Yellow }

if (-not (Test-Path (Join-Path $From 'manifest.json'))) { throw "$From is not a TV OS transport package (no manifest.json). Point -From at the unzipped folder." }
$manifest = Get-Content (Join-Path $From 'manifest.json') -Raw | ConvertFrom-Json
# -DataDir elsewhere (a trial run): leave a running TV OS alone, it isn't using those files.
$live = -not $DataDir
if (-not $DataDir) { $DataDir = if ($env:TVOS_DATA_DIR) { $env:TVOS_DATA_DIR } else { Join-Path $env:ProgramData 'TVOS' } }
Write-Host "Importing TV OS from $($manifest.fromComputer) ($($manifest.branch) at $($manifest.commit), $($manifest.exportedAt)) into $DataDir"

# ── TV OS must not run while its files change ───────────────────────────────
try {
  $up = $live -and (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:8420/api/health').StatusCode -eq 200
} catch { $up = $false }
if ($up) {
  Step 'Stopping TV OS'
  node (Join-Path $root 'scripts\tv.mjs') stop
  Start-Sleep -Seconds 3
}

# ── Keep what is there now, just in case ────────────────────────────────────
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
if (Test-Path (Join-Path $DataDir 'config.json')) {
  $keep = Join-Path $DataDir ("backups\before-import-" + (Get-Date -Format 'yyyyMMdd-HHmm'))
  New-Item -ItemType Directory -Force -Path $keep | Out-Null
  # Not the plain-text keys: the agent deletes that file, a copy here would outlive it.
  Get-ChildItem $DataDir -File | Where-Object { $_.Extension -in '.json', '.dat' -and $_.Name -ne 'secrets.insecure.json' } | Copy-Item -Destination $keep
  Ok "Existing settings saved in $keep"
}

# ── Settings and data ───────────────────────────────────────────────────────
Step 'Settings and data'
# robocopy merges into folders that already exist (Copy-Item -Recurse can nest them instead).
robocopy (Join-Path $From 'data') $DataDir /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copying the settings failed (robocopy $LASTEXITCODE)" }
# A secrets.dat from an earlier start on this PC would win over the imported keys.
$dat = Join-Path $DataDir 'secrets.dat'
if ((Test-Path (Join-Path $DataDir 'secrets.insecure.json')) -and (Test-Path $dat)) { Remove-Item $dat -Force }
# The old PC's sound devices and a pending "after restart" step mean nothing here.
$cfg = Join-Path $DataDir 'config.json'
node -e "const fs=require('fs');const f=process.argv[1];const c=JSON.parse(fs.readFileSync(f,'utf8'));c.audio={...c.audio,speakersetDeviceId:null,tvDeviceId:null,mirrorMuted:null};c.power={...c.power,restoreAfterRestart:null};fs.writeFileSync(f,JSON.stringify(c,null,2));" "$cfg"
if ($LASTEXITCODE -ne 0) { throw 'Could not adjust config.json (is Node installed?)' }
Ok 'Settings copied; sound devices will be detected again on this PC'
if (Test-Path (Join-Path $DataDir 'secrets.insecure.json')) { Ok ('API keys and sign-ins: ' + ($manifest.secrets -join ', ') + ' (encrypted on first start)') }

# ── Phone mirror key ────────────────────────────────────────────────────────
$keys = Join-Path $From 'android'
if (Test-Path (Join-Path $keys 'adbkey')) {
  Step 'Phone mirror key (adb)'
  $adb = Join-Path $env:USERPROFILE '.android'
  New-Item -ItemType Directory -Force -Path $adb | Out-Null
  if (Test-Path (Join-Path $adb 'adbkey')) {
    $old = Join-Path $adb ("before-import-" + (Get-Date -Format 'yyyyMMdd-HHmm'))
    New-Item -ItemType Directory -Force -Path $old | Out-Null
    Get-ChildItem $adb -File | Copy-Item -Destination $old
  }
  Get-Process adb -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Copy-Item (Join-Path $keys '*') $adb -Force
  Ok 'The phone paired with the old PC trusts this one too'
}

Write-Host ''
Ok 'Import done. Start TV OS (Start TV, or schtasks /Run /TN "\TVOS\Supervisor") once setup-media-pc.ps1 has run.'
Note 'Delete the transport package (folder and zip) once everything works: it holds your keys in plain text.'
