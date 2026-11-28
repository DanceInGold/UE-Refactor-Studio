@echo off
setlocal
title UE Refactor Studio
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found.
  echo Please install the LTS version from https://nodejs.org and start this file again.
  pause
  exit /b 1
)
if not exist "node_modules\electron" (
  echo First start: downloading Electron once. This takes a minute or two ...
  call npm install
  if errorlevel 1 (
    echo The installation failed. Please check your internet connection.
    pause
    exit /b 1
  )
)
call npm start
