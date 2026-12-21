param(
  [Parameter(Mandatory = $true)]
  [string]$DumpFile,
  [string]$DatabaseUrl = $env:ROM_DB_URL,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $DumpFile)) { throw "Dump not found: $DumpFile" }
if (-not $DatabaseUrl) {
  $DatabaseUrl = 'postgresql://roms:roms_dev_password@127.0.0.1:5432/roms'
}
if (-not $Force) {
  $answer = Read-Host "This will DROP existing objects in the target database. Continue? (yes/no)"
  if ($answer -ne 'yes') { Write-Host 'Aborted.'; exit 0 }
}

$pgRestore = 'C:\tools\pgsql\bin\pg_restore.exe'
if (-not (Test-Path $pgRestore)) { $pgRestore = 'pg_restore' }

Write-Host "Restoring $DumpFile into target database..."
& $pgRestore --clean --if-exists --no-owner --no-privileges --dbname=$DatabaseUrl $DumpFile
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE" }
Write-Host 'Restore complete. Run `pnpm db:seed` if the target is a fresh development database.'
