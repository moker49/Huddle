@echo off
setlocal
title Huddle upload diagnostics
echo Comparing Windows and container health using one Docker session.
echo Monitoring for 90 seconds by default.
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0diagnose-upload.ps1" %*
set "RESULT=%ERRORLEVEL%"
echo.
if not "%RESULT%"=="0" echo Diagnostics failed with exit code %RESULT%.
pause
exit /b %RESULT%
