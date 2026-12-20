@echo off
rem Skycord Standalone Online Installer launcher
if exist "%~dp0skycord-installer.exe" (
  start "" "%~dp0skycord-installer.exe"
  exit /b 0
)
if exist "%~dp0installer\skycord-setup.ps1" (
  start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -WindowStyle Hidden -File "%~dp0installer\skycord-setup.ps1"
  exit /b 0
)
echo Error: skycord-installer.exe not found.
pause
exit /b 1
