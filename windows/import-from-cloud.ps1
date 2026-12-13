# Copies ALL 24i POS data from the online database (Supabase) into this PC.
# Used once by install.ps1. Run it again (as Administrator) only if you want to
# replace the PC's data with the online data - the PC's current data is backed up first.
param([string]$Root = 'C:\24iPOS', [switch]$FromInstall, [string]$Url = '')

$ErrorActionPreference = 'Stop'
$pgBin = "$Root\pgsql\bin"; $PgPort = 5433
$posPw = (Get-Content "$Root\config\db-pos.txt" -Raw).Trim()

if ($Url) { $conn = $Url }
else {
  Write-Host ""
  Write-Host "Paste the online database address (DATABASE_URL from Hostinger -> Environment variables)." -ForegroundColor Cyan
  Write-Host "It starts with postgresql://   Paste with Ctrl+V or right-click, then press Enter. Leave empty to skip."
  $conn = Read-Host "DATABASE_URL"
  Clear-Host
}
$conn = "$conn".Trim().Trim('"').Trim("'")
if (-not $conn) {
  Write-Host "  skipped - the PC starts with an EMPTY database. Run C:\24iPOS\import-from-cloud.ps1 later." -ForegroundColor Yellow
  return
}
if ($conn -notlike 'postgres*://*') { throw "That does not look like a postgresql:// address." }

# pg_dump needs a session connection: drop app options (?schema=pos&pgbouncer=...) and use port 5432
$conn = $conn.Split('?')[0] -replace ':6543/', ':5432/'
$conn = "$conn`?sslmode=require"

$dump = "$Root\downloads\cloud-$(Get-Date -Format yyyyMMdd-HHmmss).sql"
Write-Host "  downloading the data from the online system..."
& "$pgBin\pg_dump.exe" "--dbname=$conn" --schema=pos --no-owner --no-privileges --encoding=UTF8 -f $dump
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $dump)) { throw "Could not read the online database. Check the address and the internet." }

$task = Get-ScheduledTask -TaskName '24iPOS-App' -ErrorAction SilentlyContinue
if ($task) { Stop-ScheduledTask -TaskName '24iPOS-App' -ErrorAction SilentlyContinue }
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Root\node\*" } | Stop-Process -Force

$env:PGPASSWORD = $posPw
$psql = @("-w", "-h", "127.0.0.1", "-p", "$PgPort", "-U", "pos", "-d", "pos24i")
$exists = & "$pgBin\psql.exe" @psql -tAc "select 1 from information_schema.schemata where schema_name='pos'"
if ("$exists".Trim() -eq '1') {
  Write-Host "  backing up the PC's current data first..."
  & "$Root\backup.ps1" -Root $Root -Tag 'before-import'
  $env:PGPASSWORD = $posPw   # backup.ps1 clears it when it finishes
  & "$pgBin\psql.exe" @psql -q -v ON_ERROR_STOP=1 -c "set client_min_messages=warning; drop schema pos cascade" | Out-Null
}
Write-Host "  loading the data into this PC..."
& "$pgBin\psql.exe" @psql -v ON_ERROR_STOP=1 -q -f $dump | Out-Null
if ($LASTEXITCODE -ne 0) { Remove-Item Env:\PGPASSWORD; if ($task) { Start-ScheduledTask -TaskName '24iPOS-App' }; throw "Loading the data failed. Nothing was changed online. Restore the backup from C:\24iPOS\backups if the app is empty." }
$n = & "$pgBin\psql.exe" @psql -tAc 'select count(*) from pos.\"ProductVariant\" where active'
Remove-Item Env:\PGPASSWORD
Remove-Item $dump
Write-Host "  OK  data copied ($("$n".Trim()) active items)" -ForegroundColor Green

if ($task) { Start-ScheduledTask -TaskName '24iPOS-App' }
