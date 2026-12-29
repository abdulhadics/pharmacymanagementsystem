<#
  Installs a new version without losing data (NFR-10).
  Run in PowerShell as Administrator, from the project folder, after closing billing on both counters:
      .\scripts\windows\update.ps1
  Steps: backup -> stop -> get new code -> install -> migrate database -> build -> start.
  Both counters use the new version as soon as they reload the page, because they run it from this PC.
#>
$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $root
Write-Host "1/6 Backup before update"; npm run backup:now
Write-Host "2/6 Stopping the app"; Stop-ScheduledTask -TaskName "Pharmacy PMS" -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*next*start*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Host "3/6 Getting the new version"; if (Test-Path ".git") { git pull --ff-only }
Write-Host "4/6 Installing packages"; npm ci; npx prisma generate
Write-Host "5/6 Updating the database and building"; npx prisma migrate deploy; npm run build
Write-Host "6/6 Starting"; Start-ScheduledTask -TaskName "Pharmacy PMS"
Write-Host "Updated. Ask both counters to press F5." -ForegroundColor Green
