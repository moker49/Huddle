@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy-backend.ps1" %*
set "RESULT=%errorlevel%"
echo.
if not "%RESULT%"=="0" echo Backend deployment failed with exit code %RESULT%.
pause
exit /b %RESULT%
