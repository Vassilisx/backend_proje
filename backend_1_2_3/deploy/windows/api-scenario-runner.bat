@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0api-scenario-runner.ps1" %*
set "EXIT_CODE=%errorlevel%"
if "%EXIT_CODE%"=="0" if "%~1"=="" (
  echo.
  pause
)
exit /b %EXIT_CODE%