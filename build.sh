#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ATH_DIR="${ATH_DIR:-$SCRIPT_DIR/../Atherium}"
ATH_BIN="${ATH_BIN:-$ATH_DIR/build/atherium}"

# Resolve overrides before switching to the site directory for a stable module title.
[[ $ATH_DIR == /* ]] || ATH_DIR="$PWD/$ATH_DIR"
[[ $ATH_BIN == /* ]] || ATH_BIN="$PWD/$ATH_BIN"

if [ ! -x "$ATH_BIN" ]; then
    echo "Building Atherium toolchain first..."
    make -C "$ATH_DIR"
fi

echo "=== Compiling src/site.ath -> site.wath (WebAtherium binary module) ==="
cd "$SCRIPT_DIR"
"$ATH_BIN" wath --lib "$ATH_DIR/lib" --lib src --mem 6MiB src/site.ath -o site.wath
ls -lh "$SCRIPT_DIR/site.wath"
