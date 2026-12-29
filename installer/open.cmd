@echo off
rem Opens the pharmacy system in its own window. Receipts print without a print dialog.
rem %1 = address, for example http://localhost:3000
setlocal
set "URL=%~1"
if "%URL%"=="" set "URL=http://localhost:3000"
rem Just after the PC starts, the system needs a moment. Wait up to 90 seconds.
for /l %%i in (1,1,45) do (
  curl.exe -s -f -m 2 -o nul "%URL%/api/health" && goto open
  if %%i==2 echo Starting the pharmacy system, please wait...
  ping -n 2 127.0.0.1 >nul
)
:open
set "B=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%B%" set "B=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%B%" set "B=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%B%" set "B=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if exist "%B%" (
  start "" "%B%" --app="%URL%" --kiosk-printing --no-first-run --start-maximized --user-data-dir="%LOCALAPPDATA%\PharmacyPMS-window"
) else (
  start "" "%URL%"
)
