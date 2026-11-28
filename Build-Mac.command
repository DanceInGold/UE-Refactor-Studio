#!/bin/bash
# Build UE Refactor Studio as a macOS app (.dmg for Apple Silicon and Intel). Has to run on a Mac.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Please install the LTS version from https://nodejs.org."
  read -r -p "Press Enter to close ..."
  exit 1
fi
if [ ! -d node_modules/electron-builder ]; then
  npm install || { echo "The installation failed."; read -r -p "Press Enter ..."; exit 1; }
fi
npm test || { echo "The tests failed - nothing is built."; read -r -p "Press Enter ..."; exit 1; }
# Without an Apple developer certificate: try an ad-hoc signature first, otherwise build unsigned.
export CSC_IDENTITY_AUTO_DISCOVERY=false
if ! npx electron-builder --mac --publish never -c.mac.identity=-; then
  echo "Ad-hoc signing is not available - building without a signature ..."
  npx electron-builder --mac --publish never -c.mac.identity=null || { echo "The build failed."; read -r -p "Press Enter ..."; exit 1; }
fi
echo
echo "Done. The .dmg files are in the dist folder."
open dist
