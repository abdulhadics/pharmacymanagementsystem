@echo off
REM Put a shortcut to this file on each COUNTER computer's desktop.
REM Opens the PMS in Chrome as an app window with silent receipt printing (no print dialog).
REM Change MAIN-PC below to the main computer's name or IP address.
set PMS_URL=http://MAIN-PC:3000/pos
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --app=%PMS_URL% --kiosk-printing
