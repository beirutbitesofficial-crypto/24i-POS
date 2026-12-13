#!/usr/bin/env bash
# Builds the offline Windows package: dist/24i-POS-Windows.zip
# (prebuilt app + install scripts). Usage: npm run build && bash scripts/build-windows-package.sh
set -euo pipefail
cd "$(dirname "$0")/.."
grep -q '"windows"' prisma/schema.prisma || { echo "prisma binaryTargets must include windows"; exit 1; }
[ -f node_modules/.prisma/client/query_engine-windows.dll.node ] || { echo "run npm run build first"; exit 1; }
OUT=dist/24i-POS-Windows
rm -rf "$OUT" dist/24i-POS-Windows.zip
mkdir -p "$OUT/app"
cp -r .next/standalone/. "$OUT/app/"
mkdir -p "$OUT/app/.next" && cp -r .next/static "$OUT/app/.next/static"
cp -r public "$OUT/app/public"
# nothing machine-specific or Linux-only in the package
rm -f "$OUT/app/.env" "$OUT/app/.env."* "$OUT"/app/node_modules/.prisma/client/libquery_engine-*.so.node
rm -rf "$OUT"/app/node_modules/@img/*linux*
cp windows/INSTALL.cmd windows/UPDATE.cmd windows/SYNC-FROM-ONLINE.cmd windows/*.ps1 windows/README-AR.html windows/icon.ico "$OUT/"
echo "build $(git rev-parse --short HEAD) $(date -u +%F)" > "$OUT/VERSION.txt"
(cd dist && zip -qr9 24i-POS-Windows.zip 24i-POS-Windows)
ls -lh dist/24i-POS-Windows.zip
