#!/bin/bash
# Double-click to start the aranyā site builder (needs Node.js — https://nodejs.org)
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js isn't installed. Get it from https://nodejs.org, then double-click this file again."
  echo "(Or open editor/index.html in Chrome and use 'Connect folder'.)"
  read -n 1 -s -r -p "Press any key to close."
  exit 1
fi
node server.js
