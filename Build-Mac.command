#!/bin/bash
# UE Refactor Studio als macOS-App bauen (.dmg fuer Apple Silicon und Intel). Muss auf einem Mac laufen.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js wurde nicht gefunden. Bitte die LTS-Version von https://nodejs.org installieren."
  read -r -p "Eingabetaste zum Schliessen ..."
  exit 1
fi
if [ ! -d node_modules/electron-builder ]; then
  npm install || { echo "Die Installation ist fehlgeschlagen."; read -r -p "Eingabetaste ..."; exit 1; }
fi
npm test || { echo "Die Tests sind fehlgeschlagen - es wird nichts gebaut."; read -r -p "Eingabetaste ..."; exit 1; }
# Ohne Apple-Entwicklerzertifikat: zuerst mit Ad-hoc-Signatur, sonst ganz ohne Signatur bauen.
export CSC_IDENTITY_AUTO_DISCOVERY=false
if ! npx electron-builder --mac -c.mac.identity=-; then
  echo "Ad-hoc-Signatur nicht moeglich - baue ohne Signatur ..."
  npx electron-builder --mac -c.mac.identity=null || { echo "Der Build ist fehlgeschlagen."; read -r -p "Eingabetaste ..."; exit 1; }
fi
echo
echo "Fertig. Die .dmg-Dateien liegen im Ordner dist."
open dist
