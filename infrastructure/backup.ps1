param(
  [string]$DumpRoot = (Join-Path $PSScriptRoot 'backups'),
  [string]$DatabaseUrl = $env:ROM_DB_URL
)

$ErrorActionPreference = 'Stop'

if (-not $DatabaseUrl) {
  $DatabaseUrl = 'postgresql://roms:roms_dev_password@127.0.0.1:5432/roms'
}

$pgDump = 'C:\tools\pgsql\bin\pg_dump.exe'
if (-not (Test-Path $pgDump)) {
  $pgDump = 'pg_dump'
}

if (-not (Test-Path $DumpRoot)) { New-Item -ItemType Directory -Path $DumpRoot -Force | Out-Null }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dump = Join-Path $DumpRoot "roms-$stamp.dump"

Write-Host "Creating backup: $dump"
& $pgDump --format=custom --no-owner --no-privileges --dbname=$DatabaseUrl --file=$dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE" }

Write-Host "Backup complete: $dump"
Write-Host "Restore with: ./restore.ps1 -DumpFile '$dump'"
