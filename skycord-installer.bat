@echo off
rem Skycord themed installer (opens the dark imgui-style window).
rem Needs Node.js (nodejs.org) and Discord launched at least once.
if not exist "%~dp0installer\skycord-setup.ps1" (
  echo Error: installer\skycord-setup.ps1 not found. Extract the full Skycord folder first.
  pause
  exit /b 1
)
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -WindowStyle Hidden -File "%~dp0installer\skycord-setup.ps1"
