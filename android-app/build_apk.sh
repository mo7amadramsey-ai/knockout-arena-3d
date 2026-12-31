#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

SDK="/opt/android-sdk"
BT="$SDK/build-tools/35.0.0"
PLATFORM="$SDK/platforms/android-35/android.jar"
OUT_APK="/home/antigravity/KnockoutArena3D.apk"
BUILD="build"

rm -rf "$BUILD"
mkdir -p "$BUILD/gen" "$BUILD/obj" "$BUILD/res_compiled" "$BUILD/apk"

echo "1/6 Compiling Android resources (aapt2)..."
"$BT/aapt2" compile --dir res -o "$BUILD/res_compiled/resources.zip"

echo "2/6 Linking resources & generating R.java (aapt2)..."
"$BT/aapt2" link \
  -o "$BUILD/unsigned.apk" \
  -I "$PLATFORM" \
  --manifest AndroidManifest.xml \
  --java "$BUILD/gen" \
  --auto-add-overlay \
  -A assets \
  "$BUILD/res_compiled/resources.zip"

echo "3/6 Compiling Java sources (javac)..."
javac -source 11 -target 11 -encoding UTF-8 \
  -classpath "$PLATFORM" \
  -d "$BUILD/obj" \
  "$BUILD"/gen/com/knockoutarena/app/R.java \
  src/com/knockoutarena/app/*.java

echo "4/6 Converting bytecode to DEX (d8)..."
CLASS_FILES=$(find "$BUILD/obj" -name '*.class')
"$BT/d8" --lib "$PLATFORM" --min-api 24 --output "$BUILD/apk" $CLASS_FILES

echo "5/6 Adding classes.dex and aligning APK (zipalign)..."
cp "$BUILD/unsigned.apk" "$BUILD/with_dex.apk"
(cd "$BUILD/apk" && zip -u -9 "../with_dex.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$BUILD/with_dex.apk" "$BUILD/aligned.apk"

echo "6/6 Signing APK (v1 + v2 + v3)..."
KEYSTORE="$BUILD/knockout.keystore"
keytool -genkeypair -noprompt \
  -keystore "$KEYSTORE" \
  -storepass knockout3d \
  -keypass knockout3d \
  -alias knockout \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=KnockoutArena3D, O=LocalGame, C=PS" >/dev/null 2>&1

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:knockout3d \
  --key-pass pass:knockout3d \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD/aligned.apk"

echo "Verifying APK signature..."
"$BT/apksigner" verify --verbose "$OUT_APK" | head -n 12
ls -lh "$OUT_APK"
