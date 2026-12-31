@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "node_modules" (
  echo Installing dependencies for first run...
  npm install
)

echo Starting Knockout Arena 3D Hotspot Server...
node server.js
pause
