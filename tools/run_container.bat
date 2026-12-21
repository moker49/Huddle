@echo off
setlocal
if not exist "%~dp0backend\run-backend-container.ps1" (
  echo No backend files found. Run deploy-backend.ps1 first.
  set "RESULT=1"
  goto finish
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0backend\run-backend-container.ps1" %*
set "RESULT=%errorlevel%"
:finish
echo.
if not "%RESULT%"=="0" echo Backend startup failed with exit code %RESULT%.
pause
exit /b %RESULT%
