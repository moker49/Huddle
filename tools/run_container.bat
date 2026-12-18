@echo off
setlocal
if not exist "%~dp0current-release.txt" (
  echo No backend release is configured. Run deploy-backend.ps1 first.
  set "RESULT=1"
  goto finish
)
set /p "RELEASE=" < "%~dp0current-release.txt"
if not defined RELEASE (
  echo The backend release marker is empty.
  set "RESULT=1"
  goto finish
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0%RELEASE%\run-backend-container.ps1" %*
set "RESULT=%errorlevel%"
:finish
echo.
if not "%RESULT%"=="0" echo Backend startup failed with exit code %RESULT%.
pause
exit /b %RESULT%
