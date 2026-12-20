@echo off
rem Skycord Open-Source Online Installer Launcher
if exist "%~dp0installer\skycord-setup.ps1" (
  start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -WindowStyle Hidden -File "%~dp0installer\skycord-setup.ps1"
  exit /b 0
)
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -WindowStyle Hidden -Command "irm https://raw.githubusercontent.com/loy-123/Skycord/main/installer/skycord-setup.ps1 | iex"
exit /b 0
