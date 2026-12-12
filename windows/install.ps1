# 24i POS - offline install for a Windows 10/11 shop PC.
# Run INSTALL.cmd (it starts this script as Administrator). Safe to run again:
# every step skips itself if it is already done.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # makes Invoke-WebRequest much faster on PowerShell 5
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root    = 'C:\24iPOS'
$Pkg     = $PSScriptRoot
$NodeVer = 'v22.24.0'
$PgVer   = '17.12-1'
$PgPort  = 5433
$AppPort = 3000

function Step($t) { Write-Host ""; Write-Host "=== $t ===" -ForegroundColor Cyan }
function Ok($t)   { Write-Host "  OK  $t" -ForegroundColor Green }
function Warn($t) { Write-Host "  !!  $t" -ForegroundColor Yellow }
function NewPassword { -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ }) }
function Download($url, $out) {
  if (Test-Path $out) { return }
  Write-Host "  downloading $url"
  Invoke-WebRequest -Uri $url -OutFile "$out.part" -UseBasicParsing
  Move-Item "$out.part" $out
}

# --- 0. Administrator check ---
$me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host "Please run INSTALL.cmd (it asks for Administrator)." -ForegroundColor Red
  exit 1
}
if (-not (Test-Path "$Pkg\app\server.js")) { Write-Host "The 'app' folder is missing next to install.ps1. Unzip the whole package first." -ForegroundColor Red; exit 1 }

foreach ($d in 'downloads','backups','logs','config') { New-Item -ItemType Directory -Force -Path "$Root\$d" | Out-Null }
Start-Transcript -Path "$Root\logs\install-$(Get-Date -Format yyyyMMdd-HHmmss).log" | Out-Null

# --- 1. Microsoft Visual C++ runtime (needed by PostgreSQL) ---
Step "1/8 Visual C++ runtime"
$vc = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -ErrorAction SilentlyContinue
if ($vc -and $vc.Installed -eq 1 -and $vc.Major -ge 14 -and $vc.Minor -ge 30) { Ok "already installed" }
else {
  Download 'https://aka.ms/vs/17/release/vc_redist.x64.exe' "$Root\downloads\vc_redist.x64.exe"
  Start-Process "$Root\downloads\vc_redist.x64.exe" -ArgumentList '/install','/quiet','/norestart' -Wait
  Ok "installed"
}

# --- 2. Node.js (portable, private to 24i POS) ---
Step "2/8 Node.js $NodeVer"
if (Test-Path "$Root\node\node.exe") { Ok "already there" }
else {
  $z = "$Root\downloads\node-$NodeVer-win-x64.zip"
  Download "https://nodejs.org/dist/$NodeVer/node-$NodeVer-win-x64.zip" $z
  Expand-Archive $z -DestinationPath "$Root\downloads\node-x" -Force
  Move-Item "$Root\downloads\node-x\node-$NodeVer-win-x64" "$Root\node"
  Remove-Item "$Root\downloads\node-x" -Recurse -Force
  Ok "installed in $Root\node"
}

# --- 3. PostgreSQL (portable binaries, runs as a Windows service) ---
Step "3/8 PostgreSQL $PgVer"
$pgBin = "$Root\pgsql\bin"
if (Test-Path "$pgBin\pg_ctl.exe") { Ok "already there" }
else {
  $z = "$Root\downloads\postgresql-$PgVer-windows-x64-binaries.zip"
  Download "https://get.enterprisedb.com/postgresql/postgresql-$PgVer-windows-x64-binaries.zip" $z
  Write-Host "  unzipping (takes a few minutes)..."
  Expand-Archive $z -DestinationPath $Root -Force     # creates C:\24iPOS\pgsql
  Remove-Item "$Root\pgsql\pgAdmin 4" -Recurse -Force -ErrorAction SilentlyContinue
  Ok "installed in $Root\pgsql"
}

# --- 4. Database cluster + service ---
Step "4/8 Database"
$pgData = "$Root\pgdata"
$superPwFile = "$Root\config\db-super.txt"
$posPwFile   = "$Root\config\db-pos.txt"
if (-not (Test-Path "$pgData\PG_VERSION")) {
  NewPassword | Set-Content $superPwFile -NoNewline
  NewPassword | Set-Content $posPwFile -NoNewline
  $tmp = "$Root\config\pw.tmp"; Copy-Item $superPwFile $tmp
  & "$pgBin\initdb.exe" -D $pgData -U postgres -A scram-sha-256 "--pwfile=$tmp" -E UTF8 --locale=C
  Remove-Item $tmp
  if ($LASTEXITCODE -ne 0) { throw "initdb failed" }
  Add-Content "$pgData\postgresql.conf" "`nport = $PgPort`nlisten_addresses = 'localhost'`nmax_connections = 50`n"
  Ok "database created"
}
# lock the config folder (passwords) to Administrators + SYSTEM
icacls "$Root\config" /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" | Out-Null
# the service runs as NETWORK SERVICE: give it the data folder
icacls $pgData /grant "*S-1-5-20:(OI)(CI)F" /T /Q | Out-Null
if (-not (Get-Service '24iPOS-DB' -ErrorAction SilentlyContinue)) {
  & "$pgBin\pg_ctl.exe" register -N '24iPOS-DB' -D $pgData -S auto
  if ($LASTEXITCODE -ne 0) { throw "could not register the database service" }
}
Start-Service '24iPOS-DB'
$env:PGPASSWORD = Get-Content $superPwFile -Raw
for ($i = 0; $i -lt 30; $i++) { & "$pgBin\pg_isready.exe" -h 127.0.0.1 -p $PgPort -q; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 1 }
$posPw = Get-Content $posPwFile -Raw
$hasRole = & "$pgBin\psql.exe" -h 127.0.0.1 -p $PgPort -U postgres -d postgres -tAc "select 1 from pg_roles where rolname='pos'"
if ("$hasRole".Trim() -ne '1') {
  & "$pgBin\psql.exe" -h 127.0.0.1 -p $PgPort -U postgres -d postgres -v ON_ERROR_STOP=1 -c "create role pos login password '$posPw'" | Out-Null
  & "$pgBin\psql.exe" -h 127.0.0.1 -p $PgPort -U postgres -d postgres -v ON_ERROR_STOP=1 -c "create database pos24i owner pos encoding 'UTF8' template template0" | Out-Null
}
Remove-Item Env:\PGPASSWORD
Ok "service 24iPOS-DB running on port $PgPort"

# --- 5. App files + start script ---
Step "5/8 24i POS app"
$task = Get-ScheduledTask -TaskName '24iPOS-App' -ErrorAction SilentlyContinue
if ($task) { Stop-ScheduledTask -TaskName '24iPOS-App' -ErrorAction SilentlyContinue }
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Root\node\*" } | Stop-Process -Force
robocopy "$Pkg\app" "$Root\app" /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying the app failed" }
Copy-Item "$Pkg\backup.ps1", "$Pkg\import-from-cloud.ps1", "$Pkg\update.ps1" $Root -Force
Copy-Item "$Pkg\README-AR.html", "$Pkg\icon.ico" $Root -Force -ErrorAction SilentlyContinue
@"
@echo off
rem 24i POS app - started at boot by the scheduled task "24iPOS-App"
set NODE_ENV=production
set PORT=$AppPort
set HOSTNAME=0.0.0.0
set COOKIE_SECURE=false
set DB_POOL_SIZE=10
set DATABASE_URL=postgresql://pos:$posPw@127.0.0.1:$PgPort/pos24i?schema=pos
cd /d "$Root\app"
"$Root\node\node.exe" server.js >> "$Root\logs\app.log" 2>&1
"@ | Set-Content "$Root\config\start.cmd" -Encoding ASCII
Ok "app copied to $Root\app"

# --- 6. Data: copy everything from the online system (first install only) ---
Step "6/8 Data"
$env:PGPASSWORD = $posPw
$hasData = & "$pgBin\psql.exe" -h 127.0.0.1 -p $PgPort -U pos -d pos24i -tAc "select 1 from information_schema.tables where table_schema='pos' and table_name='Organization'"
Remove-Item Env:\PGPASSWORD
if ("$hasData".Trim() -eq '1') { Ok "data already imported (to re-import later run import-from-cloud.ps1)" }
else { & "$Root\import-from-cloud.ps1" -Root $Root -FromInstall }

# --- 7. Start at boot, backups, firewall ---
Step "7/8 Auto-start, nightly backup, network"
$act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Root\config\start.cmd`""
$trg = New-ScheduledTaskTrigger -AtStartup
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
        -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
$prn = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName '24iPOS-App' -Action $act -Trigger $trg -Settings $set -Principal $prn -Force | Out-Null
Start-ScheduledTask -TaskName '24iPOS-App'
Ok "app starts by itself when the PC turns on"

$bAct = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Root\backup.ps1`""
$bTrg = New-ScheduledTaskTrigger -Daily -At '23:30'
$bSet = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -StartWhenAvailable
$bPrn = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName '24iPOS-Backup' -Action $bAct -Trigger $bTrg -Settings $bSet -Principal $bPrn -Force | Out-Null
Ok "backup every night 23:30 -> $Root\backups (kept 30 days)"

Get-NetFirewallRule -DisplayName '24i POS' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName '24i POS' -Direction Inbound -Protocol TCP -LocalPort $AppPort -Action Allow `
  -Profile Any -RemoteAddress LocalSubnet,'100.64.0.0/10' | Out-Null
Ok "shop Wi-Fi and Tailscale can open port $AppPort"

# --- 8. Desktop shortcut + check ---
Step "8/8 Shortcut"
$browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
             "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
             "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
             "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
             "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
# silent printing must go to the Windows default printer (not "Save as PDF")
foreach ($k in 'HKLM:\SOFTWARE\Policies\Google\Chrome','HKLM:\SOFTWARE\Policies\Microsoft\Edge') {
  New-Item -Path $k -Force | Out-Null
  New-ItemProperty -Path $k -Name 'PrintPreviewUseSystemDefaultPrinter' -Value 1 -PropertyType DWord -Force | Out-Null
}
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut("$env:PUBLIC\Desktop\24i POS.lnk")
if ($browser) { $lnk.TargetPath = $browser; $lnk.Arguments = "--user-data-dir=`"$Root\browser`" --app=http://localhost:$AppPort --kiosk-printing" }
else { $lnk.TargetPath = "http://localhost:$AppPort" }
if (Test-Path "$Root\icon.ico") { $lnk.IconLocation = "$Root\icon.ico" }
$lnk.Save()
Ok "'24i POS' icon on the desktop"

Write-Host "  waiting for the app to start..."
$up = $false
for ($i = 0; $i -lt 60; $i++) {
  try { $r = Invoke-WebRequest "http://localhost:$AppPort/api/health" -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { $up = $true; break } } catch { }
  Start-Sleep 2
}
Write-Host ""
if ($up) {
  Write-Host "DONE - 24i POS is running offline on this PC." -ForegroundColor Green
  Write-Host "Open the '24i POS' icon on the desktop. Same usernames and passwords as before."
  $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } | Select-Object -First 1).IPAddress
  if ($ip) { Write-Host "From a phone on the shop Wi-Fi: http://${ip}:$AppPort" }
} else {
  Warn "The app did not answer yet. Restart the PC; if it still does not open, send $Root\logs\app.log"
}
Stop-Transcript | Out-Null
