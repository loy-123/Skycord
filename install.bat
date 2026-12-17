@echo off
title Skycord installer
rem Requires Node.js (https://nodejs.org). Extract this whole folder first, then double-click install.bat.
echo Installing Skycord...
echo.
set "NODE_EXE=node"
where node >nul 2>&1
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
)
"%NODE_EXE%" "%~dp0data\install.js"
if errorlevel 1 (
  echo.
  echo === Install failed. Make sure Node.js is installed ^(https://nodejs.org^), then run install.bat again. ===
  pause
  exit /b 1
)
echo.
echo Done. If Discord is open, it will restart to apply Skycord.
pause
