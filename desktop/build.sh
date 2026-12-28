#!/bin/sh
# desktop/build/glimmer chat.app を作り、~/Applications に入れる。
# 使い方: sh desktop/build.sh [--no-install] [swiftc の追加オプション]
set -eu
cd "$(dirname "$0")/.."
install=1
if [ "${1:-}" = "--no-install" ]; then install=0; shift; fi
name="glimmer chat"
work=desktop/build
app="$work/$name.app"
[ -f dist/index.html ] || { echo "dist/ がありません。pnpm app を使ってください"; exit 1; }

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/server" "$work/icon.iconset"
swiftc -O "$@" desktop/main.swift -o "$app/Contents/MacOS/glimmer-chat"

if [ ! -f "$work/icon.icns" ] || [ desktop/icon.swift -nt "$work/icon.icns" ]; then
  swiftc desktop/icon.swift -o "$work/icon"
  for s in 16 32 128 256 512; do
    "$work/icon" "$work/icon.iconset/icon_${s}x${s}.png" $s
    "$work/icon" "$work/icon.iconset/icon_${s}x${s}@2x.png" $((s * 2))
  done
  iconutil -c icns "$work/icon.iconset" -o "$work/icon.icns"
fi
mkdir -p "$app/Contents/Resources/icons"
cp desktop/icons/*.icns "$app/Contents/Resources/icons/"
cp "$work/icon.icns" "$app/Contents/Resources/icons/neutral.icns"
cp desktop/icons/yuki.icns "$app/Contents/Resources/icon.icns"  # Finder に出るアイコン
cp server/app.py server/repo.py "$app/Contents/Resources/server/"
cp -R dist "$app/Contents/Resources/dist"

cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>glimmer chat</string>
  <key>CFBundleDisplayName</key><string>glimmer chat</string>
  <key>CFBundleIdentifier</key><string>local.glimmer-chat</string>
  <key>CFBundleExecutable</key><string>glimmer-chat</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.7.1</string>
  <key>CFBundleVersion</key><string>8</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - "$app"

if [ $install = 1 ]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/$name.app"
  cp -R "$app" "$HOME/Applications/"
  echo "入れました: ~/Applications/$name.app"
fi
