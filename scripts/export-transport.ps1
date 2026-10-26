# Packs TV OS up for a move to another PC: the code (a git bundle with all history), the
# settings and connections (API keys and sign-ins, decrypted, since Windows' encryption only
# works for this user on this PC), wallpapers, art, the phone-mirror key, and the guide for
# the new PC (START-HERE.md). Run on the old PC as the TV user:
#
#   powershell -ExecutionPolicy Bypass -File scripts\export-transport.ps1 [-Out <folder>] [-DataDir <folder>]
#
# The result (a folder and a .zip of it, in transport\ by default, which git ignores) holds
# passwords-equivalent tokens in plain text: move it on your own USB stick or network, and
# delete it once the new PC runs. On the new PC: scripts\import-transport.ps1.

param(
  [string]$Out = '',
  [string]$DataDir = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "   $text" -ForegroundColor Green }
function Note($text) { Write-Host "   $text" -ForegroundColor Yellow }
# Windows PowerShell turns a native command's stderr (git's progress) into errors, which 'Stop' makes fatal.
function Native([scriptblock]$cmd) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $cmd 2>$null } finally { $ErrorActionPreference = $old }
}

# Where this PC keeps its data: the installed media PC uses ProgramData\TVOS, a development PC .data.
if (-not $DataDir) {
  Native { schtasks /Query /TN '\TVOS\Supervisor' } | Out-Null
  if ($env:TVOS_DATA_DIR) { $DataDir = $env:TVOS_DATA_DIR }
  elseif ($LASTEXITCODE -eq 0) { $DataDir = Join-Path $env:ProgramData 'TVOS' }
  else { $DataDir = Join-Path $root '.data' }
}
if (-not (Test-Path (Join-Path $DataDir 'config.json'))) { throw "No TV OS data in $DataDir (use -DataDir)." }

$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
if (-not $Out) { $Out = Join-Path $root 'transport' }
$pkg = Join-Path $Out "TVOS-transport-$stamp"
New-Item -ItemType Directory -Force -Path $pkg, (Join-Path $pkg 'code'), (Join-Path $pkg 'data'), (Join-Path $pkg 'android') | Out-Null
Write-Host "Packing TV OS from $DataDir into $pkg"

# ── Code ────────────────────────────────────────────────────────────────────
Step 'Code (git bundle)'
$dirty = Native { git status --porcelain }
if ($dirty) { Note 'There are uncommitted changes; they are NOT in the bundle (commit first to take them along).' }
$bundle = Join-Path $pkg 'code\tvos.bundle'
Native { git bundle create "$bundle" --all } | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'git bundle failed' }
Native { git bundle verify "$bundle" } | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'The bundle does not verify' }
$commit = (Native { git rev-parse --short HEAD }).Trim()
$branch = (Native { git rev-parse --abbrev-ref HEAD }).Trim()
Ok "$branch at $commit"

# ── Settings and data ───────────────────────────────────────────────────────
Step 'Settings and data'
# Settings that matter; caches that rebuild themselves (music videos, IMDb ratings, logs,
# thumbnails, drops) stay behind.
$files = @('config.json', 'apps.json', 'decor.json', 'devices.json', 'gaming.json', 'presets.json', 'nightlight.json', 'music-videos.json', 'phone-mirror.json', 'trending.json')
$dirs = @('wallpapers', 'art-cache', 'backups')
foreach ($f in $files) {
  $src = Join-Path $DataDir $f
  if (Test-Path $src) { Copy-Item $src (Join-Path $pkg 'data') -Force; Ok $f } else { Note "$f not there (skipped)" }
}
foreach ($d in $dirs) {
  $src = Join-Path $DataDir $d
  if (Test-Path $src) {
    Copy-Item $src (Join-Path $pkg 'data') -Recurse -Force
    $mb = [math]::Round(((Get-ChildItem $src -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
    Ok "$d\ ($mb MB)"
  }
}

# ── Secrets: decrypted, so the new PC can encrypt them with its own key ─────
Step 'API keys and sign-ins'
$plainOut = Join-Path $pkg 'data\secrets.insecure.json'
$dat = Join-Path $DataDir 'secrets.dat'
$plain = Join-Path $DataDir 'secrets.insecure.json'
if (Test-Path $dat) {
  Add-Type -AssemblyName System.Security
  $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String((Get-Content $dat -Raw).Trim()), $null, 'CurrentUser')
  # UTF-8 without a byte-order mark: the agent reads it with JSON.parse.
  [IO.File]::WriteAllText($plainOut, [Text.Encoding]::UTF8.GetString($bytes))
} elseif (Test-Path $plain) {
  Copy-Item $plain $plainOut -Force
} else {
  Note 'No secrets on this PC.'
}
$secretNames = @()
if (Test-Path $plainOut) {
  $secretNames = @((Get-Content $plainOut -Raw | ConvertFrom-Json).PSObject.Properties.Name)
  Ok ('Included: ' + ($secretNames -join ', ') + ' (values not shown)')
}

# ── Phone mirror: adb's key, so the paired phone keeps trusting the new PC ──
Step 'Phone mirror key (adb)'
$adb = Join-Path $env:USERPROFILE '.android'
foreach ($f in @('adbkey', 'adbkey.pub', 'adb_known_hosts.pb')) {
  $src = Join-Path $adb $f
  if (Test-Path $src) { Copy-Item $src (Join-Path $pkg 'android') -Force; Ok $f }
}

# ── Guide and manifest ──────────────────────────────────────────────────────
Step 'Guide for the new PC'
Copy-Item (Join-Path $root 'docs\NEW-MEDIA-PC.md') (Join-Path $pkg 'START-HERE.md') -Force
$manifest = [ordered]@{
  kind = 'tvos-transport'
  exportedAt = (Get-Date).ToString('o')
  fromComputer = $env:COMPUTERNAME
  fromUser = $env:USERNAME
  fromDataDir = $DataDir
  branch = $branch
  commit = $commit
  uncommittedChangesLeftBehind = [bool]$dirty
  secrets = $secretNames
}
$manifest | ConvertTo-Json | Set-Content (Join-Path $pkg 'manifest.json') -Encoding UTF8
Ok 'START-HERE.md, manifest.json'

# ── Zip ─────────────────────────────────────────────────────────────────────
Step 'Zip'
$zip = "$pkg.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $pkg '*') -DestinationPath $zip
$zipMb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Ok "$zip ($zipMb MB)"

Write-Host ''
Note 'This package contains your API keys and sign-ins in plain text. Copy it to the new PC'
Note 'yourself (USB stick, home network), and delete it everywhere once the new PC runs.'
Write-Host "On the new PC, open START-HERE.md (or give it to Claude there)." -ForegroundColor Cyan
