# AtheriumWeb — Powered 100% by WebAtherium (`.wath`)

Official website for the **Atherium** programming language (`v0.26.0`), **Atherium Studio**, and **Gitath Desktop** — compiled directly from pure Atherium source code (`src/site.ath`) into a CRC32-verified WebAtherium binary module (**`site.wath`**) running live in the browser via WebAssembly 1.0.

## Architecture
- **`src/site.ath`** + `src/site_{styles,catalog,demos,license}.athlib` — 100% pure Atherium source code for the entire website (layout, styles, routing, 53-library live search/filter, License v2.0, and live 60 FPS canvas shaders + prime sieve + CRC32/FNV-1a/DJB2 hasher).
- **`site.wath`** — Compiled CRC32-verified WebAtherium container (`ATHB` + `WASM` + `META`).
- **`wath_runtime.js`** — Minimal WebAtherium browser loader verifying `.wath` integrity and bridging `print`, `arg_count`/`arg_get`, and `fb_blit` (`SYSCALL 0x7D`).
- **`index.html` / `libraries.html` / `license.html`** — Thin WATH boot shells for GitHub Pages.

## Rebuild `site.wath`

```bash
./build.sh
```
