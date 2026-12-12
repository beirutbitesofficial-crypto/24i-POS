# 24i POS nightly backup (scheduled task "24iPOS-Backup", 23:30).
# Keeps 30 days in C:\24iPOS\backups. To also copy each backup to Google Drive / a USB disk,
# write the folder path in C:\24iPOS\config\backup-copy-to.txt (e.g. G:\My Drive\24i-backups).
param([string]$Root = 'C:\24iPOS', [string]$Tag = 'daily')

$ErrorActionPreference = 'Stop'
$pgBin = "$Root\pgsql\bin"
$out = "$Root\backups\pos-$(Get-Date -Format yyyy-MM-dd_HHmm)-$Tag.dump"
$env:PGPASSWORD = Get-Content "$Root\config\db-pos.txt" -Raw
& "$pgBin\pg_dump.exe" -h 127.0.0.1 -p 5433 -U pos -d pos24i -Fc -f $out
Remove-Item Env:\PGPASSWORD
if ($LASTEXITCODE -ne 0) { Add-Content "$Root\logs\backup.log" "$(Get-Date -Format s) FAILED"; exit 1 }
Add-Content "$Root\logs\backup.log" "$(Get-Date -Format s) OK $out"

Get-ChildItem "$Root\backups\pos-*.dump" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Force

$copyCfg = "$Root\config\backup-copy-to.txt"
if (Test-Path $copyCfg) {
  $dest = (Get-Content $copyCfg -Raw).Trim()
  try { New-Item -ItemType Directory -Force -Path $dest | Out-Null; Copy-Item $out $dest -Force; Add-Content "$Root\logs\backup.log" "   copied to $dest" }
  catch { Add-Content "$Root\logs\backup.log" "   copy to $dest FAILED: $($_.Exception.Message)" }
}
