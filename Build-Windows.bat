@echo off
setlocal
title UE Refactor Studio - Windows-Version bauen
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte die LTS-Version von https://nodejs.org installieren.
  pause
  exit /b 1
)
if not exist "node_modules\electron-builder" (
  call npm install
  if errorlevel 1 (
    echo Die Installation ist fehlgeschlagen.
    pause
    exit /b 1
  )
)
call npm test
if errorlevel 1 (
  echo Die Tests sind fehlgeschlagen - es wird nichts gebaut.
  pause
  exit /b 1
)
call npm run dist:win
if errorlevel 1 (
  echo Der Build ist fehlgeschlagen.
  pause
  exit /b 1
)
echo.
echo Fertig. Installer und portable EXE liegen im Ordner "dist".
start "" "%~dp0dist"
pause
