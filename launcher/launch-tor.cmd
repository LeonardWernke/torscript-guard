@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0brave-tor-js.ps1" -Mode launch
endlocal
