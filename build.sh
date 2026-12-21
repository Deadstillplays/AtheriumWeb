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
STAMP="$(cat site.wath wath_runtime.js | sha256sum | cut -c1-12)"
python3 - "$SCRIPT_DIR/index.html" "$STAMP" <<'PY'
import re, sys
path, stamp = sys.argv[1], sys.argv[2]
with open(path, "r", encoding="utf-8") as f:
    src = f.read()
out, n = re.subn(r"const V = '[^']*';", f"const V = '{stamp}';", src, count=1)
if n != 1:
    raise SystemExit(f"Expected 1 const V match in {path}, got {n}")
with open(path, "w", encoding="utf-8") as f:
    f.write(out)
PY
echo "Stamped index.html cache-buster V=$STAMP"
ls -lh "$SCRIPT_DIR/site.wath"
