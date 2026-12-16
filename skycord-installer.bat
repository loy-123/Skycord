@echo off
rem Skycord themed installer (opens the dark imgui-style window).
rem Needs Node.js (nodejs.org) and Discord launched at least once.
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -WindowStyle Hidden -File "%~dp0installer\skycord-setup.ps1"
