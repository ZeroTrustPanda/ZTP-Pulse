#!/usr/bin/env bash
# Builds standalone ZTP Pulse programs that need no Node.js on the target machine.
# Needs Bun (https://bun.sh) on the build machine only. Cross-compiling for other operating
# systems downloads that platform's runtime the first time, so the build machine needs internet.
#   ./build/build-binaries.sh            # this machine's platform only
#   ./build/build-binaries.sh all        # Windows, macOS (Intel + Apple silicon) and Linux
# Then sign everything with: node build/sign.js sign dist   (or let the GitHub release workflow do it).
set -euo pipefail
cd "$(dirname "$0")/.."
node build/bundle.js
VERSION=$(node -p "require('./package.json').version")
targets=("")
if [[ "${1:-}" == "all" ]]; then
  targets=(bun-windows-x64 bun-darwin-arm64 bun-darwin-x64 bun-linux-x64 bun-linux-arm64)
fi
for t in "${targets[@]}"; do
  if [[ -z "$t" ]]; then
    bun build dist/ztp-pulse.js --compile --minify --outfile dist/ztp-pulse
  else
    ext=""; [[ "$t" == *windows* ]] && ext=".exe"
    bun build dist/ztp-pulse.js --compile --minify --target="$t" --outfile "dist/ztp-pulse-${VERSION}-${t#bun-}${ext}"
  fi
done
ls -lh dist/
