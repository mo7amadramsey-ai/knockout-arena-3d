#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  echo "📦 جاري تثبيت الحزم لأول مرة..."
  npm install
fi

echo "🚀 جاري تشغيل سيرفر لعبة ساحة الدفع 3D..."
node server.js
