<#
  Used by the installer (as Administrator) on the main PC.
    service.ps1 stop      stop the system before an update or uninstall
    service.ps1 install   protect the data folder, start with Windows, open the shop network, start now
    service.ps1 remove    undo "install" (the data stays)
#>
param([Parameter(Mandatory)][ValidateSet("install", "stop", "remove")][string]$Do)
$ErrorActionPreference = "Stop"
$task = "PharmacyPMS"
$rule = "Pharmacy PMS (shop network)"
$app = $PSScriptRoot
$data = Join-Path $env:ProgramData "PharmacyPMS"
New-Item -ItemType Directory -Force $data | Out-Null
Start-Transcript -Path (Join-Path $data "install.log") -Append | Out-Null

function Stop-Pms {
  $t = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  if ($t -and $t.State -eq "Running") {
    # Ask it to close the database properly; only force it if that takes too long.
    New-Item -ItemType File -Force (Join-Path $data "stop.request") | Out-Null
    for ($i = 0; $i -lt 60 -and (Get-ScheduledTask -TaskName $task).State -eq "Running"; $i++) { Start-Sleep 1 }
    Stop-ScheduledTask -TaskName $task
  }
  Get-Process node, postgres -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($app, "OrdinalIgnoreCase") } | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $data "stop.request") -Force -ErrorAction SilentlyContinue
}

try {
  if ($Do -eq "stop") { Stop-Pms }

  if ($Do -eq "remove") {
    Stop-Pms
    Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
    Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue
  }

  if ($Do -eq "install") {
    # Only Windows, administrators and the system itself may read the data and passwords.
    # S-1-5-19 = Local Service, a limited account. PostgreSQL refuses to run as an administrator.
    & icacls.exe $data /inheritance:r /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-19:(OI)(CI)F" /Q
    if ($LASTEXITCODE -ne 0) { throw "Could not protect $data" }

    $action = New-ScheduledTaskAction -Execute "$app\node\node.exe" -Argument "`"$app\pms.mjs`" run" -WorkingDirectory $app
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 4
    $who = New-ScheduledTaskPrincipal -UserId "LOCALSERVICE" -LogonType ServiceAccount
    Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $who -Force | Out-Null

    # Windows often marks shop Wi-Fi as "Public", so allow any profile but only computers on the same network.
    Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName $rule -Direction Inbound -Protocol TCP -LocalPort 3000 -RemoteAddress LocalSubnet -Action Allow -Profile Any | Out-Null

    Start-ScheduledTask -TaskName $task
    $up = $false
    for ($i = 0; $i -lt 240 -and -not $up; $i++) {
      Start-Sleep 1
      try { $up = (Invoke-RestMethod "http://127.0.0.1:3000/api/health" -TimeoutSec 3).ok } catch { }
    }
    if (-not $up) { throw "The system did not start. See $data\logs\pms.log" }

    $key = (Get-Content (Join-Path $data "config.json") -Raw | ConvertFrom-Json).backupKey
    $note = Join-Path ([Environment]::GetFolderPath("CommonDesktopDirectory")) "Pharmacy - PRINT AND KEEP SAFE.txt"
    @(
      "PHARMACY SYSTEM - PRINT THIS, KEEP IT SAFE, THEN DELETE THIS FILE", "",
      "Backup key:  $key",
      "Needed to open the backups if this computer breaks.", "",
      "Main computer name:  $env:COMPUTERNAME",
      "Type this name when installing on the second counter."
    ) | Set-Content $note -Encoding UTF8
  }
  Stop-Transcript | Out-Null
  exit 0
} catch {
  Write-Host "ERROR: $_"
  Stop-Transcript | Out-Null
  exit 1
}
