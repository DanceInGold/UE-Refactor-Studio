#!/bin/bash
# UE Refactor Studio starten (macOS). Beim ersten Start wird Electron einmalig heruntergeladen.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js wurde nicht gefunden."
  echo "Bitte die LTS-Version von https://nodejs.org installieren und diese Datei erneut starten."
  read -r -p "Eingabetaste zum Schliessen ..."
  exit 1
fi
if [ ! -d node_modules/electron ]; then
  echo "Erster Start: Electron wird einmalig heruntergeladen. Das dauert ein bis zwei Minuten ..."
  if ! npm install; then
    echo "Die Installation ist fehlgeschlagen. Bitte die Internetverbindung pruefen."
    read -r -p "Eingabetaste zum Schliessen ..."
    exit 1
  fi
fi
npm start
