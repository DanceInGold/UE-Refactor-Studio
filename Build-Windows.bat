@echo off
setlocal
title UE Refactor Studio - build the Windows version
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Please install the LTS version from https://nodejs.org.
  pause
  exit /b 1
)
if not exist "node_modules\electron-builder" (
  call npm install
  if errorlevel 1 (
    echo The installation failed.
    pause
    exit /b 1
  )
)
call npm test
if errorlevel 1 (
  echo The tests failed - nothing is built.
  pause
  exit /b 1
)
call npm run dist:win
if errorlevel 1 (
  echo The build failed.
  pause
  exit /b 1
)
echo.
echo Done. Installer and portable EXE are in the "dist" folder.
start "" "%~dp0dist"
pause
