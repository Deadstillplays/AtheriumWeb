#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ATH_DIR="${ATH_DIR:-$SCRIPT_DIR/../Atherium}"
ATH_BIN="${ATH_BIN:-$ATH_DIR/build/atherium}"

if [ ! -x "$ATH_BIN" ]; then
    echo "Building Atherium toolchain first..."
    make -C "$ATH_DIR"
fi

echo "=== Compiling src/site.ath -> site.wath (WebAtherium binary module) ==="
"$ATH_BIN" wath --lib "$ATH_DIR/lib" --lib "$SCRIPT_DIR/src" --mem 6MiB "$SCRIPT_DIR/src/site.ath" -o "$SCRIPT_DIR/site.wath"
ls -lh "$SCRIPT_DIR/site.wath"
