@echo off
setlocal
title UE Refactor Studio
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden.
  echo Bitte die LTS-Version von https://nodejs.org installieren und diese Datei erneut starten.
  pause
  exit /b 1
)
if not exist "node_modules\electron" (
  echo Erster Start: Electron wird einmalig heruntergeladen. Das dauert ein bis zwei Minuten ...
  call npm install
  if errorlevel 1 (
    echo Die Installation ist fehlgeschlagen. Bitte die Internetverbindung pruefen.
    pause
    exit /b 1
  )
)
call npm start
