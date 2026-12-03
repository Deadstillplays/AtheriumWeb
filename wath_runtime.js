// WebAtherium (.wath) Browser App Runtime v1.1
// Pure binary .wath container parser + IEEE 802.3 CRC32 verifier + WebAssembly 1.0 host
// Bridges standard Atherium syscalls (print, arg_count/0x2D, arg_get/0x2E, fb_blit/0x7D, mem_*)
// with zero hardcoded website content — 100% of UI, routing, filtering, and shaders run in .wath.

export function wathCrc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b++) crc = (crc & 1) ? ((crc >>> 1) ^ 0xEDB88320) : (crc >>> 1);
  }
  return (~crc) >>> 0;
}

export function parseWath(buffer) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  if (u8.length < 24 || dv.getUint32(0, true) !== 0x48544157) throw new Error('Invalid .wath magic');
  if (dv.getUint16(4, true) !== 1) throw new Error('Unsupported .wath version');
  if (dv.getUint32(8, true) !== u8.length) throw new Error('Truncated .wath container');
  const expectCrc = dv.getUint32(12, true);
  const gotCrc = wathCrc32(u8.subarray(24));
  if (gotCrc !== expectCrc) throw new Error(`.wath CRC32 mismatch (0x${gotCrc.toString(16)} != 0x${expectCrc.toString(16)})`);
  const memPages = dv.getUint16(16, true);
  const scnt = dv.getUint16(18, true);
  const entry = dv.getUint32(20, true);
  const sections = {};
  let pos = 24;
  for (let i = 0; i < scnt; i++) {
    const tag = u8[pos], slen = dv.getUint32(pos + 4, true);
    sections[tag] = u8.slice(pos + 8, pos + 8 + slen);
    pos += 8 + slen;
  }
  const meta = sections[3] ? JSON.parse(new TextDecoder().decode(sections[3])) : {};
  meta.crc32_hex = '0x' + expectCrc.toString(16).toUpperCase().padStart(8, '0');
  meta.total_bytes = u8.length;
  meta.mem_pages = memPages;
  meta.entry = entry;
  return { meta, athbin: sections[1], wasm: sections[2] };
}

export async function loadWath(url) {
  const tStart = performance.now();
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to fetch ${url} (HTTP ${resp.status})`);
  const buf = await resp.arrayBuffer();
  const mod = parseWath(buf);
  const dec = new TextDecoder();
  const enc = new TextEncoder();

  let mem = null;
  let curArgs = [];
  let outChunks = [];
  let curCanvasCtx = null;
  let curImageData = null;
  const t0 = BigInt(Math.floor(performance.now() * 1e6));

  const env = {
    wath: {
      print_str: (ptr, len) => {
        outChunks.push(dec.decode(new Uint8Array(mem.buffer, ptr >>> 0, len >>> 0)));
      },
      print_int: (v) => { outChunks.push(v.toString()); },
      print_float: (v) => { outChunks.push(String(v)); },
      print_char: (c) => { outChunks.push(String.fromCharCode(c & 0xFF)); },
      newline: () => { outChunks.push('\n'); },
      time_ns: () => BigInt(Math.floor(performance.now() * 1e6)) - t0,
      sin: Math.sin,
      cos: Math.cos,
      sys: (id, r0, r1, r2, r3) => {
        const u8 = new Uint8Array(mem.buffer);
        const dv = new DataView(mem.buffer);
        // SYS_ARG_COUNT (0x2D)
        if (id === 0x2D) return BigInt(curArgs.length);
        // SYS_ARG_GET (0x2E): R0=idx, R1=dst_ptr, R2=max_len -> bytes copied
        if (id === 0x2E) {
          const idx = Number(r0), dst = Number(r1) >>> 0, cap = Number(r2) >>> 0;
          if (idx < 0 || idx >= curArgs.length || cap === 0) return 0n;
          const bytes = enc.encode(curArgs[idx]);
          const n = Math.min(bytes.length, cap);
          u8.set(bytes.subarray(0, n), dst);
          if (n < cap) u8[dst + n] = 0;
          return BigInt(n);
        }
        // SYS_FB_BLIT (0x7D): R0=fb_id, R1=rgba_ptr, R2=w, R3=h -> 0
        if (id === 0x7D) {
          if (!curCanvasCtx) return -1n;
          const ptr = Number(r1) >>> 0, w = Number(r2) | 0, h = Number(r3) | 0;
          if (w <= 0 || h <= 0) return -1n;
          if (curCanvasCtx.canvas.width !== w || curCanvasCtx.canvas.height !== h) {
            curCanvasCtx.canvas.width = w;
            curCanvasCtx.canvas.height = h;
          }
          if (!curImageData || curImageData.width !== w || curImageData.height !== h) {
            curImageData = curCanvasCtx.createImageData(w, h);
          }
          curImageData.data.set(u8.subarray(ptr, ptr + w * h * 4));
          curCanvasCtx.putImageData(curImageData, 0, 0);
          return 0n;
        }
        // Memory & string builtins
        if (id === 0x1D) { u8.fill(Number(r2) & 0xFF, Number(r0), Number(r0) + Number(r1)); return 0n; }
        if (id === 0x1E) { u8.copyWithin(Number(r0), Number(r1), Number(r1) + Number(r2)); return 0n; }
        if (id === 0x1A) {
          const a = Number(r0), n = Number(r1);
          for (let i = 0; i < n; i++) dv.setBigInt64(a + i * 8, r2, true);
          return 0n;
        }
        if (id === 0x1B) { u8.copyWithin(Number(r0), Number(r1), Number(r1) + Number(r2) * 8); return 0n; }
        if (id === 0x18) {
          const a = Number(r0), b = Number(r1), la = dv.getUint16(a - 2, true), lb = dv.getUint16(b - 2, true);
          const n = Math.min(la, lb);
          for (let i = 0; i < n; i++) if (u8[a + i] !== u8[b + i]) return u8[a + i] < u8[b + i] ? -1n : 1n;
          return la === lb ? 0n : (la < lb ? -1n : 1n);
        }
        if (id === 0x19) {
          const d = Number(r0), s = Number(r1), l = dv.getUint16(s - 2, true);
          dv.setUint16(d - 2, l, true); u8.copyWithin(d, s, s + l); return r0;
        }
        if (id === 0x2B) { outChunks.push(dec.decode(u8.subarray(Number(r0), Number(r0) + Number(r1)))); return 0n; }
        if (id === 0x2C) return 0n;
        if (id === 0x30) {
          const a = Number(r0), b = Number(r1), n = Number(r2);
          for (let i = 0; i < n; i++) if (u8[a + i] !== u8[b + i]) return u8[a + i] < u8[b + i] ? -1n : 1n;
          return 0n;
        }
        if (id === 0x31) {
          const a = Number(r0), c = Number(r1) & 0xFF, n = Number(r2);
          for (let i = 0; i < n; i++) if (u8[a + i] === c) return BigInt(i);
          return -1n;
        }
        return -1n;
      }
    }
  };

  const { instance } = await WebAssembly.instantiate(mod.wasm, env);
  mem = instance.exports.memory;
  mod.meta.boot_ms = Math.max(1, Math.round(performance.now() - tStart));

  return {
    meta: mod.meta,
    invoke(args = [], canvasCtx = null) {
      curArgs = args.map(String);
      outChunks = [];
      curCanvasCtx = canvasCtx;
      const rc = Number(instance.exports.main());
      return { rc, out: outChunks.join('') };
    }
  };
}

function applyTheme(mode) {
  try { localStorage.setItem('ath_theme', mode); } catch (_) {}
  const dark = mode === 'dark' || (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', mode);
  document.documentElement.className = dark ? 'theme-dark' : 'theme-light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

export async function mountWathApp(wathUrl, rootId = 'wath-root', defaultRoute = 'home') {
  const root = document.getElementById(rootId);
  const app = await loadWath(wathUrl);

  // Inject pure-Atherium CSS emitted directly by site.wath
  const cssRes = app.invoke(['styles']);
  let st = document.getElementById('wath-styles');
  if (!st) { st = document.createElement('style'); st.id = 'wath-styles'; document.head.appendChild(st); }
  st.textContent = cssRes.out;

  const validRoutes = new Set(['home', 'features', 'wath', 'libraries', 'studio', 'license']);
  const hashRoute = () => {
    const h = (location.hash || '').replace(/^#/, '').split('?')[0].toLowerCase();
    return validRoutes.has(h) ? h : defaultRoute;
  };

  const state = {
    route: hashRoute(),
    cat: 'all',
    query: '',
    demo: '0',
    res: '1',
    theme: (() => { try { return localStorage.getItem('ath_theme') || 'auto'; } catch (_) { return 'auto'; } })(),
    hashInput: 'Atherium v0.26.0',
  };
  applyTheme(state.theme);

  const metaLine = `${app.meta.crc32_hex}|${app.meta.total_bytes}|${app.meta.wasm_bytes}|${app.meta.athbin_bytes}|${app.meta.mem_pages}|${app.meta.boot_ms}`;
  let rafId = 0;
  let frameTick = 0;
  let lastFpsT = performance.now();
  let fpsFrames = 0;

  function stopAnim() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }

  function syncResPills() {
    root.querySelectorAll('[data-wath-res]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-wath-res') === state.res);
    });
  }

  function startCanvasIfPresent() {
    stopAnim();
    const cv = document.getElementById('wath-canvas');
    if (!cv) return;
    syncResPills();
    const ctx = cv.getContext('2d');
    const fpsEl = document.getElementById('wath-fps');
    lastFpsT = performance.now();
    fpsFrames = 0;
    let sumMs = 0;
    const step = () => {
      if (!document.getElementById('wath-canvas')) { stopAnim(); return; }
      const t0 = performance.now();
      app.invoke(['frame', state.demo, String(frameTick++), state.res], ctx);
      sumMs += performance.now() - t0;
      fpsFrames++;
      const now = performance.now();
      if (now - lastFpsT >= 400) {
        const fps = Math.round((fpsFrames * 1000) / (now - lastFpsT));
        const avgMs = sumMs / fpsFrames;
        const dim = state.res === '2' ? '640x360 HD' : (state.res === '1' ? '480x270' : '320x180');
        if (fpsEl) fpsEl.textContent = `${fps} FPS · ${avgMs.toFixed(1)} ms/frame · ${dim} RGBA via fb_blit (Wasm SIMD128)`;
        fpsFrames = 0;
        sumMs = 0;
        lastFpsT = now;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  function updateHashBox() {
    const outEl = document.getElementById('wath-hash-out');
    if (!outEl) return;
    const r = app.invoke(['hash', state.hashInput]);
    outEl.textContent = r.out;
  }

  function render(preserveSearchFocus = false) {
    const prevSel = preserveSearchFocus ? (document.getElementById('wath-search')?.selectionStart ?? state.query.length) : -1;
    const res = app.invoke(['render', state.route, state.cat, state.query, state.demo, state.theme, metaLine]);
    root.innerHTML = res.out;

    if (preserveSearchFocus) {
      const inp = document.getElementById('wath-search');
      if (inp) { inp.focus(); inp.setSelectionRange(prevSel, prevSel); }
    }
    const hInp = document.getElementById('wath-hash-input');
    if (hInp) { hInp.value = state.hashInput; updateHashBox(); }
    startCanvasIfPresent();
  }

  // Event delegation — all state transitions call back into site.wath
  root.addEventListener('click', async (ev) => {
    const nav = ev.target.closest('[data-wath-nav]');
    if (nav) {
      ev.preventDefault();
      state.route = nav.getAttribute('data-wath-nav');
      if (nav.hasAttribute('data-wath-cat-init')) state.cat = nav.getAttribute('data-wath-cat-init');
      history.replaceState(null, '', '#' + state.route);
      render(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const cat = ev.target.closest('[data-wath-cat]');
    if (cat) {
      state.cat = cat.getAttribute('data-wath-cat');
      render(false);
      return;
    }
    const demo = ev.target.closest('[data-wath-demo]');
    if (demo) {
      state.demo = demo.getAttribute('data-wath-demo');
      render(false);
      return;
    }
    const resBtn = ev.target.closest('[data-wath-res]');
    if (resBtn) {
      state.res = resBtn.getAttribute('data-wath-res');
      syncResPills();
      return;
    }
    const th = ev.target.closest('[data-wath-theme]');
    if (th) {
      state.theme = state.theme === 'auto' ? 'dark' : (state.theme === 'dark' ? 'light' : 'auto');
      applyTheme(state.theme);
      render(false);
      return;
    }
    const act = ev.target.closest('[data-wath-action]');
    if (act) {
      const a = act.getAttribute('data-wath-action');
      if (a === 'clear-search') { state.query = ''; render(false); return; }
      if (a === 'sieve') {
        const out = document.getElementById('wath-sieve-out');
        if (out) {
          const t0 = performance.now();
          const r = app.invoke(['sieve', '200000']);
          const ms = (performance.now() - t0).toFixed(2);
          out.textContent = `${r.out.trim()} (wall: ${ms} ms in site.wath Wasm JIT)`;
        }
        return;
      }
      if (a === 'close-modal') {
        const m = document.getElementById('wath-src-modal');
        if (m) m.style.display = 'none';
        return;
      }
    }
    const vw = ev.target.closest('[data-wath-view]');
    if (vw) {
      const url = vw.getAttribute('data-wath-view');
      const title = vw.getAttribute('data-wath-title') || url;
      const m = document.getElementById('wath-src-modal');
      const mt = document.getElementById('wath-modal-title');
      const mc = document.getElementById('wath-modal-code');
      if (m && mt && mc) {
        mt.textContent = title;
        mc.textContent = 'Loading ' + url + '...';
        m.style.display = 'flex';
        try {
          const txt = await (await fetch(url)).text();
          mc.textContent = txt;
        } catch (e) { mc.textContent = 'Could not load source: ' + e; }
      }
      return;
    }
    const cp = ev.target.closest('[data-wath-copy]');
    if (cp) {
      const pre = cp.closest('.code-wrap')?.querySelector('pre');
      if (pre && navigator.clipboard) {
        navigator.clipboard.writeText(pre.textContent).then(() => {
          const old = cp.textContent;
          cp.textContent = 'Copied';
          setTimeout(() => { cp.textContent = old; }, 1100);
        });
      }
      return;
    }
  });

  root.addEventListener('input', (ev) => {
    if (ev.target && ev.target.id === 'wath-search') {
      state.query = ev.target.value;
      const box = document.getElementById('wath-cat-results');
      if (box) {
        box.innerHTML = app.invoke(['catalog', state.cat, state.query]).out;
      } else {
        render(true);
      }
    } else if (ev.target && ev.target.id === 'wath-hash-input') {
      state.hashInput = ev.target.value;
      updateHashBox();
    }
  });

  window.addEventListener('hashchange', () => {
    const r = hashRoute();
    if (r !== state.route) { state.route = r; render(false); }
  });

  render(false);
  return app;
}
