@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "NODE_PATH=%~dp0..\app\node_modules"
start "" "..\app\node_modules\electron\dist\electron.exe" .
