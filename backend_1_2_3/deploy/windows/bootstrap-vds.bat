@echo off
setlocal EnableExtensions

set "SCRIPT_DIR=%~dp0"
set "PS1_FILE=%SCRIPT_DIR%bootstrap-vds.ps1"
set "POWERSHELL_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"

if not exist "%PS1_FILE%" (
  echo [ERROR] bootstrap-vds.ps1 was not found: "%PS1_FILE%"
  exit /b 1
)

"%POWERSHELL_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%PS1_FILE%" %*
exit /b %errorlevel%
