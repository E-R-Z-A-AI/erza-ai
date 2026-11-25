@echo off
rem The command line of the installed app, on the Node.js it ships; it reads the same .env as the app.
setlocal
if defined ACC_DATA_DIR (set "ERZA_DATA=%ACC_DATA_DIR%") else (set "ERZA_DATA=%LOCALAPPDATA%\agent-command-center")
if not defined ACC_ENV_FILE set "ACC_ENV_FILE=%ERZA_DATA%\.env"
"%~dp0resources\node\node.exe" "%~dp0resources\app\cli\main.ts" %*
