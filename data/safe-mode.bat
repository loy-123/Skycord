@echo off
title Skycord safe mode
rem Starts Discord without Skycord plugins and themes (the Skycord panel still works).
rem Use it when a plugin makes Discord freeze or crash. Leave safe mode in Discord: Plug-in icon > Status.
cd /d "%~dp0"
echo delete this file (or use the button in Skycord ^> Status) to leave safe mode> "%~dp0..\safe-mode"
echo Safe mode is ON. Restarting Discord...
taskkill /f /im Discord.exe >nul 2>&1
timeout /t 2 /nobreak >nul
start "" "%LOCALAPPDATA%\Discord\Update.exe" --processStart Discord.exe
echo Done. To leave safe mode: Discord Plug-in icon ^> Status ^> Leave safe mode.
pause
