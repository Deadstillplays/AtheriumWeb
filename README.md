# AtheriumWeb — Powered 100% by WebAtherium (`.wath`)

Official website for the **Atherium** programming language (`v0.35.0`), **AtheriumExtra**, and **Atherium Studio** — compiled directly from pure Atherium source code (`src/site.ath`) into a CRC32-verified WebAtherium binary module (**`site.wath`**) running live in the browser via WebAssembly SIMD128 and compiler-emitted `.athbin` → GLSL ES 3.00 GPU shaders (`WATH_SEC_GPU`).

> **Zero Hosted Downloads:** AtheriumWeb contains **no** downloadable binaries, libraries, plugins, themes, or zip archives. Every link points cleanly to its external GitHub repository (`Deadstillplays/Atherium`, `Deadstillplays/AtheriumExtra`, `Deadstillplays/AtheriumStudio`).

## Architecture
- **`src/site.ath`** + `src/site_{styles,catalog,demos,license}.athlib` — 100% pure Atherium source code for the entire responsive website (layout, styles, routing, 54-library live search/filter, License v2.0, and live 1080p/4K GPU + Wasm SIMD128 demos).
- **`site.wath`** — Compiled CRC32-verified WebAtherium container (`ATHB` + `WASM` + `META` + `GPU`).
- **`wath_runtime.js`** — Minimal WebAtherium browser loader verifying `.wath` integrity and bridging `print`, `arg_count`/`arg_get`, `fb_blit` (`SYSCALL 0x7D`), and `gpu_dispatch_2d` (`SYSCALL 0x97`).
- **`index.html` / `libraries.html` / `license.html`** — Thin WATH boot shells for GitHub Pages.

## Rebuild `site.wath`

```bash
./build.sh
```

## Check the 1080p renderer

Serve this directory with `python3 -m http.server 8000` and open [the frame regression](http://localhost:8000/tests/renderer.html) in a WebGL2 browser. It compares two 15-part GPU frames against the CPU renderer and reports the mean RGB error.

[The large-scene regression](http://localhost:8000/tests/large-renderer.html) switches from 15 to 8,000 parts at 1080p, exercises all three noise settings and deterministic replay, then scales to 50,000 parts at 1080p and native 4K UHD (using zero-VBO GPU-driven instancing and 16-bit VisBuf IDs), including round-trip resource cleanup back through 15 parts. [Run with idle warmup](http://localhost:8000/tests/large-renderer.html?warm) to check shader preparation before switching, on browsers with parallel shader compilation and idle callbacks.
