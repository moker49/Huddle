@echo off
setlocal
title Huddle - migrate to Windows
set "HUDDLE_LAUNCHER=%~f0"
if /i "%~1"=="elevated" goto run
powershell.exe -NoProfile -Command "if (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')) {exit 0}; try {Start-Process -FilePath $env:HUDDLE_LAUNCHER -ArgumentList 'elevated' -Verb RunAs -ErrorAction Stop; exit 2} catch {Write-Host $_; exit 1}"
if errorlevel 2 exit /b
if errorlevel 1 goto finish
:run
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0migrate-native.ps1"
:finish
echo.
pause
