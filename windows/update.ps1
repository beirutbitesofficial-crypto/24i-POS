# Installs a new version of the 24i POS app sent by 24i (data is kept).
# Unzip the new package, then run UPDATE.cmd from it.
$ErrorActionPreference = 'Stop'
$Root = 'C:\24iPOS'
$Pkg = $PSScriptRoot
if (-not (Test-Path "$Pkg\app\server.js")) { throw "No 'app' folder next to update.ps1" }
Write-Host "Backing up the data first..."
& "$Root\backup.ps1" -Root $Root -Tag 'before-update'
Stop-ScheduledTask -TaskName '24iPOS-App' -ErrorAction SilentlyContinue
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Root\node\*" } | Stop-Process -Force
robocopy "$Pkg\app" "$Root\app" /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copy failed" }
if (Test-Path "$Pkg\migrate.sql") {
  $env:PGPASSWORD = Get-Content "$Root\config\db-pos.txt" -Raw
  & "$Root\pgsql\bin\psql.exe" -h 127.0.0.1 -p 5433 -U pos -d pos24i -v ON_ERROR_STOP=1 -f "$Pkg\migrate.sql"
  Remove-Item Env:\PGPASSWORD
  if ($LASTEXITCODE -ne 0) { throw "database update failed - send C:\24iPOS\logs to 24i" }
}
Start-ScheduledTask -TaskName '24iPOS-App'
Write-Host "DONE - new version installed." -ForegroundColor Green
