@echo off
REM Makes an encrypted backup right now (also runs automatically every day).
cd /d "%~dp0\..\.."
call npm run backup:now
pause
