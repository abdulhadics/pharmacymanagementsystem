<#
  Pharmacy Management System - one-time setup on the MAIN shop PC (Windows 10/11, 64-bit).

  Before running:
    1. Install Node.js 22 LTS (https://nodejs.org) - tick "Add to PATH".
    2. Install PostgreSQL 16 or 17 (https://www.postgresql.org/download/windows/).
       Remember the password you give the "postgres" user. Keep port 5432.
    3. Copy this project folder to C:\PMS (or anywhere without spaces).

  Run in PowerShell AS ADMINISTRATOR, from the project folder:
      Set-ExecutionPolicy -Scope Process Bypass
      .\scripts\windows\install.ps1

  What it does (safe to run again):
    - creates the database "pms" and a database user "pms_app" with a random password
    - writes .env with that password and a random backup passphrase
    - installs packages, creates the tables, creates the Admin account and Counter 1 / Counter 2
    - builds the app
    - opens port 3000 on the PRIVATE network only, so the counters can connect
    - registers a Windows task that starts the app when the PC starts
#>
param(
  [string]$PgBin = "",
  [int]$Port = 3000
)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $root
Write-Host "Project folder: $root" -ForegroundColor Cyan

function Find-PgBin {
  if ($PgBin -and (Test-Path "$PgBin\psql.exe")) { return $PgBin }
  $c = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\psql.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
  if ($c) { return $c.DirectoryName }
  throw "PostgreSQL not found. Install it, or pass -PgBin 'C:\Program Files\PostgreSQL\16\bin'"
}
function New-Secret([int]$len = 32) {
  $chars = (48..57) + (65..90) + (97..122)
  -join (1..$len | ForEach-Object { [char]($chars | Get-Random) })
}

node --version | Out-Null
$pg = Find-PgBin
Write-Host "PostgreSQL tools: $pg"

# 1. .env
if (-not (Test-Path ".env")) {
  $appPass = New-Secret 24
  $backupKey = New-Secret 40
  $backupDir = Join-Path $root "backups"
  (Get-Content ".env.example") `
    -replace 'postgresql://pms_app:CHANGE_ME@localhost:5432/pms', "postgresql://pms_app:$appPass@localhost:5432/pms" `
    -replace 'CHANGE_ME_TO_A_LONG_RANDOM_PASSPHRASE', $backupKey `
    -replace 'C:/PMS/backups', ($backupDir -replace '\\', '/') `
    -replace 'C:/Program Files/PostgreSQL/16/bin', ($pg -replace '\\', '/') |
    Set-Content ".env" -Encoding UTF8

  Write-Host "`nIMPORTANT: write down this BACKUP PASSPHRASE and keep it somewhere safe (not on this PC)." -ForegroundColor Yellow
  Write-Host "Without it, backups cannot be restored:  $backupKey`n" -ForegroundColor Yellow

  # 2. database and user
  $su = Read-Host "Password of the 'postgres' superuser (from the PostgreSQL installer)" -AsSecureString
  $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($su))
  & "$pg\psql.exe" -U postgres -h localhost -v ON_ERROR_STOP=1 -c "DO `$`$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pms_app') THEN CREATE ROLE pms_app LOGIN PASSWORD '$appPass'; ELSE ALTER ROLE pms_app PASSWORD '$appPass'; END IF; END `$`$;"
  $exists = & "$pg\psql.exe" -U postgres -h localhost -tAc "SELECT 1 FROM pg_database WHERE datname='pms'"
  if (-not $exists) { & "$pg\psql.exe" -U postgres -h localhost -c "CREATE DATABASE pms OWNER pms_app" }
  Remove-Item Env:PGPASSWORD
} else {
  Write-Host ".env already exists - keeping it."
}

# 3. packages, tables, first users
npm ci
npx prisma generate
npx prisma migrate deploy
npm run db:seed

# 4. build
npm run build

# 5. firewall: allow the counters on the private (shop) network only
if (-not (Get-NetFirewallRule -DisplayName "Pharmacy PMS" -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName "Pharmacy PMS" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private | Out-Null
}
Write-Host "Make sure the shop Wi-Fi/LAN is set to 'Private network' in Windows settings." -ForegroundColor Yellow

# 6. start automatically when the PC starts
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$root\scripts\windows\start-pms.bat`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "Pharmacy PMS" -Action $action -Trigger $trigger -Settings $settings -User "SYSTEM" -RunLevel Highest -Force | Out-Null
Start-ScheduledTask -TaskName "Pharmacy PMS"

$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.PrefixOrigin -ne "WellKnown" } | Select-Object -First 1).IPAddress
Write-Host "`nDone. Open http://localhost:$Port on this PC, and http://$($ip):$Port on the counters." -ForegroundColor Green
Write-Host "Sign in as 'admin' with the password shown above, then change it." -ForegroundColor Green
Write-Host "Tip: give this PC a fixed IP address in the router so the counters' bookmark never changes."
