@echo off
REM Starts the Pharmacy Management System server. Used by the Windows startup task.
cd /d "%~dp0\..\.."
set NODE_ENV=production
set NEXT_TELEMETRY_DISABLED=1
if not exist logs mkdir logs
call npm start >> logs\server.log 2>&1
