#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
SDK="/root/workspace/sdk"
PLATFORM="$SDK/platform-35/android-35/android.jar"
AAPT_PLATFORM="$SDK/platform-30/android-11/android.jar"
BT="$SDK/build-tools-35/android-15"
OUT="$ROOT/build"
APK_NAME="${APK_NAME:-NoveliaReader-1.0.0.apk}"
EDITION="${EDITION:-pure}"
if [ "$EDITION" != "full" ]; then EDITION="pure"; fi
printf "(function () { window.NOVELIA_EDITION = '%s'; })();\n" "$EDITION" > "$ROOT/assets/www/edition.js"

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/dex"

echo "[1/5] packaging resources + assets"
/usr/bin/aapt package -f \
  -M "$ROOT/AndroidManifest.xml" \
  -S "$ROOT/res" \
  -A "$ROOT/assets" \
  -I "$AAPT_PLATFORM" \
  -F "$OUT/base.apk" \
  --min-sdk-version 26 --target-sdk-version 35

echo "[2/5] compiling java"
find "$ROOT/java" -name '*.java' > "$OUT/sources.txt"
javac -encoding UTF-8 -source 17 -target 17 -Xlint:-options \
  -classpath "$PLATFORM" -d "$OUT/classes" @"$OUT/sources.txt"

echo "[3/5] dexing"
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$BT/d8" --release --lib "$PLATFORM" --min-api 26 --output "$OUT/dex" @"$OUT/classes.txt"

echo "[4/5] assembling"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT" && zip -q -j unsigned.apk dex/classes.dex)
zipalign -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

echo "[5/5] signing"
KS="$ROOT/keystore/novelia.jks"
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias novelia -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass novelia-reader -keypass novelia-reader \
    -dname "CN=Novelia Reader, OU=Personal, O=NoveliaReader, L=China, ST=China, C=CN" >/dev/null
fi
apksigner sign --ks "$KS" --ks-key-alias novelia \
  --ks-pass pass:novelia-reader --key-pass pass:novelia-reader \
  --out "$OUT/$APK_NAME" "$OUT/aligned.apk"
apksigner verify --print-certs "$OUT/$APK_NAME" | head -8
ls -lh "$OUT/$APK_NAME"
echo "$OUT/$APK_NAME"
