#!/usr/bin/env bash
# Builds a self-contained folder for Catalyst AppSail's managed Node.js runtime:
# compiled code + production dependencies only. Secrets are never copied in.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=appsail-build
rm -rf "$OUT"
mkdir -p "$OUT"

npm run build
cp -R dist package.json package-lock.json "$OUT"/
(cd "$OUT" && npm ci --omit=dev --ignore-scripts)

echo "AppSail bundle ready: $(pwd)/$OUT"
echo "Start command: node dist/index.js"
