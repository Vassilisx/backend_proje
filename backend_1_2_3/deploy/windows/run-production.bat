@echo off
setlocal EnableExtensions EnableDelayedExpansion

cd /d "%~dp0\..\.."

if not exist "logs" mkdir "logs" >nul 2>&1

set "NODE_ENV=production"
set "ENV_FILE_PATH=.env.production"
set "DATABASE_URL="

if exist ".env.production" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env.production") do (
    if /I "%%A"=="DATABASE_URL" set "DATABASE_URL=%%B"
  )
)

if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"

:loop
echo [%date% %time%] Starting backend >> "logs\app.log"
node dist\main.js >> "logs\app.log" 2>&1
set "EXIT_CODE=!ERRORLEVEL!"
echo [%date% %time%] Backend exited with code !EXIT_CODE!. Restarting in 5 seconds. >> "logs\app.log"
timeout /t 5 /nobreak >nul
goto loop
