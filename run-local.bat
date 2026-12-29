@echo off
REM Runs the app at http://localhost:3000 with a local demo database.
cd /d "%~dp0"
node scripts\run-local.mjs
pause
