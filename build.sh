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
"$ATH_BIN" wath --lib "$ATH_DIR/lib" --lib src --mem 24MiB src/site.ath -o site.wath
STAMP="$(cat site.wath wath_runtime.js | sha256sum | cut -c1-12)"
python3 - "$STAMP" index.html libraries.html license.html <<'PYTHON'
import re, sys
from pathlib import Path
stamp = sys.argv[1]
for name in sys.argv[2:]:
    path = Path(name)
    src = path.read_text(encoding="utf-8")
    out, n = re.subn(r"const V = '[^']*';", f"const V = '{stamp}';", src)
    if n != 1:
        raise SystemExit(f"Expected 1 const V match in {path}, got {n}")
    path.write_text(out, encoding="utf-8")
PYTHON
echo "Stamped WebAtherium entry pages V=$STAMP"
ls -lh "$SCRIPT_DIR/site.wath"
