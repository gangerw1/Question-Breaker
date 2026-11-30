#!/bin/bash
# 天天师兄题库 —— APK 构建脚本
# 依赖：JDK（javac/keytool）、Android SDK build-tools 34 + platform android-34
# 用法：bash mobile/build.sh
#
# 说明：aapt2/d8/apksigner 是 Windows 程序，无法解析含中文的路径，
#       因此先把工程复制到 %TEMP%/ttsx-build（纯英文）再构建，最后把 APK 拷回。
set -e

cd "$(dirname "$0")/.." || exit 1
SRC_ROOT="$(cygpath -m "$(pwd)")"
SRC_MOBILE="$SRC_ROOT/mobile"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$LOCALAPPDATA/Android/Sdk}}"
SDK="$(cygpath -m "$SDK" 2>/dev/null || echo "$SDK")"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
[ -x "$BT/aapt2.exe" ] || { echo "找不到 aapt2：$BT"; exit 1; }
[ -f "$PLATFORM" ] || { echo "找不到 android.jar：$PLATFORM"; exit 1; }

WORK="$(cygpath -m "$TEMP")/ttsx-build"
VER_CODE=$(date +%y%j%H%M)
VER_NAME=$(python -c "import json,os; p='version.json'; print(json.load(open(p,encoding='utf-8')).get('version','2.1.0').lstrip('vV') if os.path.isfile(p) else '2.1.0')" 2>/dev/null || echo "2.1.0")

echo "==> 0/8 准备英文构建目录"
rm -rf "$WORK"
mkdir -p "$WORK"
cp -r "$SRC_MOBILE/app" "$WORK/app"

echo "==> 1/8 同步网页到 assets"
cp "$SRC_ROOT/刷题.html" "$WORK/app/assets/index.html"
echo "    $(du -h "$WORK/app/assets/index.html" | cut -f1)"

mkdir -p "$WORK/gen" "$WORK/classes" "$WORK/dex"

echo "==> 2/8 编译资源"
"$BT/aapt2.exe" compile --dir "$WORK/app/res" -o "$WORK/res.zip"

echo "==> 3/8 链接资源与清单"
"$BT/aapt2.exe" link \
  -o "$WORK/base.apk" \
  -I "$PLATFORM" \
  --manifest "$WORK/app/AndroidManifest.xml" \
  -A "$WORK/app/assets" \
  --java "$WORK/gen" \
  --min-sdk-version 21 \
  --target-sdk-version 34 \
  --version-code "$VER_CODE" \
  --version-name "$VER_NAME" \
  "$WORK/res.zip"

echo "==> 4/8 编译 Java"
javac -encoding UTF-8 -source 8 -target 8 -nowarn \
  -bootclasspath "$PLATFORM" -classpath "$PLATFORM" \
  -d "$WORK/classes" \
  $(find "$WORK/app/java" -name "*.java") \
  "$WORK/gen/com/ttsx/quiz/R.java" 2>&1 | grep -viE "警告|warning|bootstrap" || true

echo "==> 5/8 转 dex"
"$BT/d8.bat" --lib "$PLATFORM" --min-api 21 --output "$WORK/dex" \
  $(find "$WORK/classes" -name "*.class") >/dev/null

echo "==> 6/8 打包 dex"
python - "$WORK" <<'PY'
import sys, os, zipfile
w = sys.argv[1]
apk = os.path.join(w, 'base.apk')
dex = os.path.join(w, 'dex', 'classes.dex')
with zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(dex, 'classes.dex')
print('    classes.dex 已写入 base.apk')
PY

"$BT/zipalign.exe" -f -p 4 "$WORK/base.apk" "$WORK/aligned.apk"

echo "==> 7/8 签名"
KS="$WORK/debug.keystore"
if [ -f "$SRC_MOBILE/debug.keystore" ]; then
  cp "$SRC_MOBILE/debug.keystore" "$KS"
else
  keytool -genkeypair -v \
    -keystore "$KS" -alias androiddebugkey \
    -storepass android -keypass android \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=TTsx Quiz, OU=Dev, O=TTsx, L=NA, ST=NA, C=CN" >/dev/null 2>&1
  cp "$KS" "$SRC_MOBILE/debug.keystore"
fi

"$BT/apksigner.bat" sign \
  --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --v1-signing-enabled true --v2-signing-enabled true \
  --out "$WORK/signed.apk" "$WORK/aligned.apk"

echo "==> 8/8 输出"
OUT="$SRC_ROOT/天天师兄题库.apk"
cp "$WORK/signed.apk" "$OUT"

echo
echo "构建完成"
"$BT/apksigner.bat" verify --print-certs "$OUT" 2>/dev/null | head -2 || true
ls -lh "$OUT" | awk '{print "文件：" $9 "\n大小：" $5}'
