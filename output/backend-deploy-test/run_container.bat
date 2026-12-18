@echo off
setlocal
if not exist "%~dp0current-release.txt" (
  echo No backend release is configured. Run deploy-backend.ps1 first.
  exit /b 1
)
set /p "RELEASE=" < "%~dp0current-release.txt"
if not defined RELEASE (
  echo The backend release marker is empty.
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0%RELEASE%\run-backend-container.ps1" %*
exit /b %errorlevel%
