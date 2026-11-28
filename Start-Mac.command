#!/bin/bash
# Start UE Refactor Studio on macOS. The first start downloads Electron once.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found."
  echo "Please install the LTS version from https://nodejs.org and start this file again."
  read -r -p "Press Enter to close ..."
  exit 1
fi
if [ ! -d node_modules/electron ]; then
  echo "First start: downloading Electron once. This takes a minute or two ..."
  if ! npm install; then
    echo "The installation failed. Please check your internet connection."
    read -r -p "Press Enter to close ..."
    exit 1
  fi
fi
npm start
