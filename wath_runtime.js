// WebAtherium (.wath) Browser App Runtime v1.2
// Pure binary .wath container parser + IEEE 802.3 CRC32 verifier + WebAssembly 1.0 SIMD128 host
// + Generic WebGL2 executor for compiler-emitted .athbin -> GLSL ES 3.00 shaders (WATH_SEC_GPU).
// Zero hardcoded website content or fragment shaders — 100% of UI, routing, filtering & shaders
// are compiled directly from pure Atherium source into site.wath.

const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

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
  const dec = new TextDecoder();
  const meta = sections[3] ? JSON.parse(dec.decode(sections[3])) : {};
  const gpuShaders = new Map();
  if (sections[5] && sections[5].length >= 2) {
    const g = sections[5];
    const gdv = new DataView(g.buffer, g.byteOffset, g.byteLength);
    const cnt = gdv.getUint16(0, true);
    let gp = 2;
    for (let i = 0; i < cnt && gp + 8 <= g.length; i++) {
      const fnPc = gdv.getUint32(gp, true);
      const glslLen = gdv.getUint32(gp + 4, true);
      gp += 8;
      if (gp + glslLen > g.length) break;
      gpuShaders.set(fnPc, dec.decode(g.subarray(gp, gp + glslLen)));
      gp += glslLen;
    }
  }
  meta.crc32_hex = '0x' + expectCrc.toString(16).toUpperCase().padStart(8, '0');
  meta.total_bytes = u8.length;
  meta.mem_pages = memPages;
  meta.entry = entry;
  meta.gpu_shader_count = gpuShaders.size;
  return { meta, athbin: sections[1], wasm: sections[2], gpuShaders };
}

function compileGpuProgram(gl, rawSrc) {
  let vsSrc = FULLSCREEN_VS;
  let fsSrc = rawSrc;
  if (rawSrc.startsWith('//WATH_VS\n')) {
    const idx = rawSrc.indexOf('\n//WATH_FS\n');
    if (idx > 0) {
      vsSrc = rawSrc.slice(10, idx);
      fsSrc = rawSrc.slice(idx + 11);
    }
  }
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    console.warn('WATH GPU VS error:', gl.getShaderInfoLog(vs));
    gl.deleteShader(vs);
    return null;
  }
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    console.warn('WATH GPU FS error:', gl.getShaderInfoLog(fs));
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('WATH GPU link error:', gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return {
    prog,
    uW: gl.getUniformLocation(prog, 'u_w'),
    uH: gl.getUniformLocation(prog, 'u_h'),
    uArg0: gl.getUniformLocation(prog, 'u_arg0'),
    uIo: gl.getUniformLocation(prog, 'u_io'),
    lastW: -1,
    lastH: -1,
    lastArg0: null,
  };
}

export async function loadWath(url) {
  const tStart = performance.now();
  const resp = await fetch(url, { cache: 'no-cache' });
  if (!resp.ok) throw new Error(`Failed to fetch ${url} (HTTP ${resp.status})`);
  const buf = await resp.arrayBuffer();
  const mod = parseWath(buf);
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  const BI = Array.from({ length: 65 }, (_, i) => BigInt(i));

  let mem = null;
  let memBuf = null;
  let memU8 = null;
  let memDv = null;
  let curArgs = [];
  let outChunks = [];
  let curStage = null; // { ctx2d, cv2d, gl, cvGl, glPrograms, lastBackend, lastW, lastH, timerExt, timerRing, ... }
  let curImageData = null;
  const t0 = BigInt(Math.floor(performance.now() * 1e6));

  function syncMemViews() {
    if (memBuf !== mem.buffer) {
      memBuf = mem.buffer;
      memU8 = new Uint8Array(memBuf);
      memDv = new DataView(memBuf);
    }
  }

  const env = {
    wath: {
      print_str: (ptr, len) => {
        syncMemViews();
        outChunks.push(dec.decode(memU8.subarray(ptr >>> 0, (ptr >>> 0) + (len >>> 0))));
      },
      print_int: (v) => { outChunks.push(v.toString()); },
      print_float: (v) => { outChunks.push(String(v)); },
      print_char: (c) => { outChunks.push(String.fromCharCode(c & 0xFF)); },
      newline: () => { outChunks.push('\n'); },
      time_ns: () => BigInt(Math.floor(performance.now() * 1e6)) - t0,
      sin: Math.sin,
      cos: Math.cos,
      sys: (id, r0, r1, r2, r3) => {
        syncMemViews();
        const u8 = memU8;
        const dv = memDv;
        // SYS_ARG_COUNT (0x2D)
        if (id === 0x2D) return curArgs.length < 65 ? BI[curArgs.length] : BigInt(curArgs.length);
        // SYS_ARG_GET (0x2E) — zero-allocation ASCII fast path for per-frame calls
        if (id === 0x2E) {
          const idx = Number(r0), dst = Number(r1) >>> 0, cap = Number(r2) >>> 0;
          if (idx < 0 || idx >= curArgs.length || cap === 0) return 0n;
          const s = curArgs[idx];
          let n = s.length;
          let ascii = true;
          for (let i = 0; i < n; i++) {
            if (s.charCodeAt(i) >= 0x80) { ascii = false; break; }
          }
          if (ascii) {
            if (n > cap) n = cap;
            for (let i = 0; i < n; i++) u8[dst + i] = s.charCodeAt(i);
            if (n < cap) u8[dst + n] = 0;
            return n < 65 ? BI[n] : BigInt(n);
          }
          const bytes = enc.encode(s);
          n = Math.min(bytes.length, cap);
          u8.set(bytes.subarray(0, n), dst);
          if (n < cap) u8[dst + n] = 0;
          return n < 65 ? BI[n] : BigInt(n);
        }
        // SYS_GPU_DISPATCH_2D (0x97) & SYS_GPU_DISPATCH_IO (0x98):
        //   0x97: R0=fn_pc, R1=w, R2=h, R3=arg0
        //   0x98: R0=fn_pc, R1=w, R2=h, R3=io_ptr (1024 B = 64 vec4 Smart I/O block -> u_io[64])
        if (id === 0x97 || id === 0x98) {
          if (!curStage || !curStage.gl || curStage.contextLost) return -1n;
          const fnPc = Number(r0) >>> 0;
          let w = Number(r1) | 0, h = Number(r2) | 0;
          if (w <= 0 || h <= 0) return -1n;
          // Universal GPU safety: clamp proportionally to hardware MAX_TEXTURE/RENDERBUFFER/VIEWPORT size
          if (curStage.maxDim && (w > curStage.maxDim || h > curStage.maxDim)) {
            const sc = curStage.maxDim / Math.max(w, h);
            w = Math.max(16, (Math.floor(w * sc) & ~1));
            h = Math.max(16, (Math.floor(h * sc) & ~1));
          }
          const fragSrc = mod.gpuShaders.get(fnPc);
          if (!fragSrc) return -1n;
          const gl = curStage.gl;
          if (gl.isContextLost && gl.isContextLost()) { curStage.contextLost = true; return -1n; }
          let entry = curStage.glPrograms.get(fnPc);
          if (entry === undefined) {
            entry = compileGpuProgram(gl, fragSrc);
            curStage.glPrograms.set(fnPc, entry);
            curStage.justCompiled = true;
          }
          if (!entry) return -1n;
          if (curStage.cvGl.width !== w || curStage.cvGl.height !== h) {
            curStage.cvGl.width = w;
            curStage.cvGl.height = h;
            gl.viewport(0, 0, w, h);
          }
          if (curStage.cvGl.style.display !== 'block') curStage.cvGl.style.display = 'block';
          if (curStage.cv2d && curStage.cv2d.style.display !== 'none') curStage.cv2d.style.display = 'none';
          if (curStage.curProg !== entry.prog) {
            gl.useProgram(entry.prog);
            curStage.curProg = entry.prog;
          }
          if (entry.lastW !== w) { if (entry.uW) gl.uniform1i(entry.uW, w); entry.lastW = w; }
          if (entry.lastH !== h) { if (entry.uH) gl.uniform1i(entry.uH, h); entry.lastH = h; }
          if (id === 0x98) {
            const ioPtr = Number(r3) >>> 0;
            if (entry.uIo && ioPtr + 1024 <= memBuf.byteLength) {
              if (!curStage.ioView || curStage.ioBuf !== memBuf || curStage.ioPtr !== ioPtr) {
                curStage.ioBuf = memBuf;
                curStage.ioPtr = ioPtr;
                curStage.ioView = new Float32Array(memBuf, ioPtr, 256);
              }
              gl.uniform4fv(entry.uIo, curStage.ioView);
            }
            if (entry.uArg0 && entry.lastArg0 !== 0) { gl.uniform1i(entry.uArg0, 0); entry.lastArg0 = 0; }
            curStage.lastBackend = 'athre-gpu';
          } else {
            const a0 = Number(r3) | 0;
            if (entry.uArg0 && entry.lastArg0 !== a0) { gl.uniform1i(entry.uArg0, a0); entry.lastArg0 = a0; }
            curStage.lastBackend = 'gpu';
          }
          // Mobile TBDR (Adreno/Mali/Apple Metal) zero-DRAM-load hint before fullscreen overwrite
          if (curStage.invColor) gl.invalidateFramebuffer(gl.FRAMEBUFFER, curStage.invColor);
          // Zero-sync fullscreen triangle draw (no timer/IPC polling, no redundant clear)
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          curStage.lastW = w;
          curStage.lastH = h;
          return 0n;
        }
        // SYS_FB_BLIT (0x7D): R0=fb_id, R1=rgba_ptr, R2=w, R3=h -> 0
        if (id === 0x7D) {
          if (!curStage || !curStage.ctx2d) return -1n;
          const ptr = Number(r1) >>> 0, w = Number(r2) | 0, h = Number(r3) | 0;
          if (w <= 0 || h <= 0) return -1n;
          if (curStage.cvGl && curStage.cvGl.style.display !== 'none') curStage.cvGl.style.display = 'none';
          if (curStage.cv2d.style.display !== 'block') curStage.cv2d.style.display = 'block';
          if (curStage.cv2d.width !== w || curStage.cv2d.height !== h) {
            curStage.cv2d.width = w;
            curStage.cv2d.height = h;
          }
          if (!curImageData || curImageData.width !== w || curImageData.height !== h) {
            curImageData = curStage.ctx2d.createImageData(w, h);
          }
          curImageData.data.set(u8.subarray(ptr, ptr + w * h * 4));
          curStage.ctx2d.putImageData(curImageData, 0, 0);
          curStage.lastBackend = 'cpu';
          curStage.lastW = w;
          curStage.lastH = h;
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
    invoke(args = [], stage = null) {
      curArgs = args.map(String);
      outChunks = [];
      curStage = stage;
      const rc = Number(instance.exports.main());
      return { rc, out: outChunks.join('') };
    },
    invokeFrame(args, stage) {
      curArgs = args;
      curStage = stage;
      instance.exports.main();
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

  const isCoarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const isSmallMobile = isCoarsePointer || (Math.min(window.innerWidth || 1024, screen.width || 1024) < 768);
  const state = {
    route: hashRoute(),
    cat: 'all',
    query: '',
    demo: '0',
    res: isSmallMobile ? '1' : '2', // 720p default on mobile phones (60 FPS + low heat), 1080p on desktop
    userPickedRes: false,
    backend: '1',  // default: GPU WebGL2 (.athbin -> GLSL ES 3.00), auto-falls back to CPU Wasm if unavailable
    touchPad: isCoarsePointer,
    theme: (() => { try { return localStorage.getItem('ath_theme') || 'auto'; } catch (_) { return 'auto'; } })(),
    hashInput: 'Atherium v0.27.0',
  };
  applyTheme(state.theme);

  const metaLine = `${app.meta.crc32_hex}|${app.meta.total_bytes}|${app.meta.wasm_bytes}|${app.meta.athbin_bytes}|${app.meta.mem_pages}|${app.meta.boot_ms}|${app.meta.gpu_shader_count}`;
  // User free-fly camera (ATHRE 3D). mode 0 = auto orbit, 1 = WASD + look free-fly.
  const cam = { mode: 0, ex: 0, ey: 2.65, ez: 7.8, yaw: Math.PI, pitch: -0.20, animate: false, frozenTick: 0 };
  let rafId = 0;
  let activeStage = null;
  let frameTick = 0;
  let lastFpsT = performance.now();
  let fpsFrames = 0;

  function stopAnim() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (activeStage) {
      if (activeStage.cleanupKeys) activeStage.cleanupKeys();
      const gl = activeStage.gl;
      if (gl) {
        if (activeStage.vao) gl.deleteVertexArray(activeStage.vao);
        for (const e of activeStage.glPrograms.values()) {
          if (e && e.prog) gl.deleteProgram(e.prog);
        }
        activeStage.glPrograms.clear();
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      }
      activeStage = null;
    }
  }

  function resetFpsWindow() {
    lastFpsT = performance.now();
    fpsFrames = 0;
    if (activeStage) {
      activeStage.cpuMsSum = 0;
      activeStage.dtCount = 0;
      activeStage.prevT = 0;
    }
  }

  function syncCanvasPills() {
    root.querySelectorAll('[data-wath-demo]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-wath-demo') === state.demo);
    });
    root.querySelectorAll('[data-wath-res]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-wath-res') === state.res);
    });
    root.querySelectorAll('[data-wath-backend]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-wath-backend') === state.backend);
    });    root.querySelectorAll('[data-wath-action="toggle-anim"]').forEach((b) => {
      b.classList.toggle('active', cam.animate);
    });
    root.querySelectorAll('[data-wath-action="toggle-pad"]').forEach((b) => {
      b.classList.toggle('active', state.touchPad);
    });
    const padEl = document.getElementById('wath-touch-pad');
    if (padEl) padEl.classList.toggle('touch-on', state.touchPad && state.demo === '0');
  }

  function startCanvasIfPresent() {
    stopAnim();
    const cv2d = document.getElementById('wath-canvas');
    const cvGl = document.getElementById('wath-gl-canvas');
    if (!cv2d && !cvGl) return;

    const ctx2d = cv2d ? cv2d.getContext('2d', { alpha: false }) : null;
    // Universal WebGL2 context (mobile + desktop):
    // - alpha: true avoids ANGLE/Mesa RGB emulation & unlocks hardware fast-clear / DMA-BUF zero-copy
    // - desynchronized: false prevents overlay-demotion hitches across Windows/Linux/macOS/iOS/Android
    // - failIfMajorPerformanceCaveat: false allows universal fallback; software renderers are detected below
    const gl = cvGl ? cvGl.getContext('webgl2', {
      alpha: true,
      desynchronized: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      failIfMajorPerformanceCaveat: false,
      powerPreference: 'high-performance',
    }) : null;
    const initGlState = (g) => {
      g.viewport(0, 0, cvGl.width, cvGl.height);
      g.clearColor(0.0, 0.0, 0.0, 1.0);
      g.disable(g.DITHER);
      g.disable(g.BLEND);
      g.disable(g.DEPTH_TEST);
      g.disable(g.STENCIL_TEST);
      g.disable(g.CULL_FACE);
      const v = g.createVertexArray();
      g.bindVertexArray(v);
      return v;
    };
    let vao = null;
    let maxDim = 4096;
    if (gl) {
      vao = initGlState(gl);
      try {
        const mTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
        const mRb  = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096;
        const mVp  = gl.getParameter(gl.MAX_VIEWPORT_DIMS) || [4096, 4096];
        maxDim = Math.max(320, Math.min(mTex, mRb, mVp[0] || 4096, mVp[1] || 4096));
        // Auto-detect software WebGL renderers (SwiftShader/llvmpipe) to keep low-end/VM browsers smooth
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const rend = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '');
        if (!state.userPickedRes && /SwiftShader|llvmpipe|Software|Basic Render|Subzero/i.test(rend)) {
          state.res = '0';
        }
      } catch (_) {}
    } else if (state.backend === '1') {
      // Universal graceful fallback when WebGL2 is unavailable
      state.backend = '0';
    }
    syncCanvasPills();
    const stage = {
      ctx2d, cv2d, gl, cvGl, vao, maxDim, contextLost: false,
      invColor: (gl && typeof gl.invalidateFramebuffer === 'function') ? [gl.COLOR] : null,
      glPrograms: new Map(), curProg: null,
      ioBuf: null, ioPtr: -1, ioView: null,
      cpuMsSum: 0, dtBuf: new Float64Array(256), dtSort: new Float64Array(256), dtCount: 0, prevT: 0,
      justCompiled: false,
      lastBackend: gl ? 'athre-gpu' : 'cpu', lastW: 0, lastH: 0
    };
    activeStage = stage;

    const fpsEl = document.getElementById('wath-fps');
    lastFpsT = performance.now();
    fpsFrames = 0;
    const frameArgs = ['frame', state.demo, '0', state.res, state.backend, '0', '0', '26500', '78000', '314159', '-20000'];

    // --- Free-Fly WASD + Mouse/Touch Look camera control (ATHRE 3D) ---
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const takeControl = () => {
      if (cam.mode === 0) {
        const t = frameTick * 0.025;
        cam.ex = Math.sin(t * 0.42) * 7.8;
        cam.ey = 2.65 + Math.sin(t * 0.35) * 0.55;
        cam.ez = Math.cos(t * 0.42) * 7.8;
        const dx = -cam.ex, dy = 1.05 - cam.ey, dz = -cam.ez;
        cam.yaw = Math.atan2(dx, dz);
        cam.pitch = Math.atan2(dy, Math.hypot(dx, dz));
        cam.frozenTick = frameTick;
        cam.mode = 1;
      }
    };
    const returnAuto = () => {
      if (!cam.animate && cam.mode === 1) frameTick = cam.frozenTick;
      cam.mode = 0;
    };
    const dolly = (distDelta) => {
      const cp = Math.cos(cam.pitch);
      cam.ex += Math.sin(cam.yaw) * cp * distDelta;
      cam.ey = clamp(cam.ey + Math.sin(cam.pitch) * distDelta, 0.24, 18.0);
      cam.ez += Math.cos(cam.yaw) * cp * distDelta;
    };

    const keys = new Set();
    const FLY_CODES = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyC',
      'Space', 'ShiftLeft', 'ShiftRight',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ]);
    const isTyping = () => {
      const el = document.activeElement;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };
    const onKeyDown = (e) => {
      if (state.demo !== '0' || e.ctrlKey || e.metaKey || e.altKey || isTyping()) return;
      if (e.code === 'KeyR') {
        keys.clear();
        returnAuto();
        e.preventDefault();
        return;
      }
      if (!FLY_CODES.has(e.code)) return;
      e.preventDefault();
      takeControl();
      keys.add(e.code);
    };
    const onKeyUp = (e) => { keys.delete(e.code); };
    const onBlur = () => { keys.clear(); };
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    // Analog touch joystick & virtual buttons state (independent of canvas look drag for dual-thumb flight!)
    const touchMove = { x: 0, y: 0, up: 0, down: 0 };
    const joyEl = document.getElementById('wath-joy');
    const joyKnob = document.getElementById('wath-joy-knob');
    if (joyEl && joyKnob) {
      let joyPtr = -1;
      const updateJoy = (cx, cy) => {
        const rect = joyEl.getBoundingClientRect();
        const maxR = Math.max(20, rect.width * 0.38);
        let dx = cx - (rect.left + rect.width * 0.5);
        let dy = cy - (rect.top + rect.height * 0.5);
        const dist = Math.hypot(dx, dy);
        if (dist > maxR) { dx = (dx / dist) * maxR; dy = (dy / dist) * maxR; }
        joyKnob.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`;
        const nx = dx / maxR, ny = -dy / maxR;
        touchMove.x = Math.abs(nx) < 0.12 ? 0 : nx;
        touchMove.y = Math.abs(ny) < 0.12 ? 0 : ny;
      };
      const resetJoy = () => {
        joyPtr = -1;
        touchMove.x = 0; touchMove.y = 0;
        joyKnob.style.transform = 'translate3d(0,0,0)';
      };
      joyEl.addEventListener('pointerdown', (e) => {
        if (state.demo !== '0') return;
        joyPtr = e.pointerId;
        try { joyEl.setPointerCapture(e.pointerId); } catch (_) {}
        takeControl();
        updateJoy(e.clientX, e.clientY);
        e.preventDefault();
        e.stopPropagation();
      });
      joyEl.addEventListener('pointermove', (e) => {
        if (e.pointerId !== joyPtr) return;
        updateJoy(e.clientX, e.clientY);
        e.preventDefault();
      });
      joyEl.addEventListener('pointerup', (e) => { if (e.pointerId === joyPtr) resetJoy(); });
      joyEl.addEventListener('pointercancel', (e) => { if (e.pointerId === joyPtr) resetJoy(); });
    }
    root.querySelectorAll('[data-wath-fly]').forEach((btn) => {
      const act = btn.getAttribute('data-wath-fly');
      if (act === 'reset') {
        btn.addEventListener('pointerdown', (e) => {
          keys.clear(); touchMove.x = 0; touchMove.y = 0; touchMove.up = 0; touchMove.down = 0;
          returnAuto();
          e.preventDefault(); e.stopPropagation();
        });
        return;
      }
      const setHold = (on) => {
        if (act === 'up') touchMove.up = on ? 1 : 0;
        if (act === 'down') touchMove.down = on ? 1 : 0;
        btn.classList.toggle('active', on);
      };
      btn.addEventListener('pointerdown', (e) => {
        if (state.demo !== '0') return;
        try { btn.setPointerCapture(e.pointerId); } catch (_) {}
        takeControl();
        setHold(true);
        e.preventDefault(); e.stopPropagation();
      });
      btn.addEventListener('pointerup', () => setHold(false));
      btn.addEventListener('pointercancel', () => setHold(false));
    });

    // WebGL2 context-loss recovery (critical for iOS Safari / Android Chrome app switching)
    let onCtxLost = null, onCtxRestored = null;
    if (cvGl) {
      onCtxLost = (e) => {
        e.preventDefault();
        stage.contextLost = true;
        stage.glPrograms.clear();
        stage.curProg = null;
        stage.vao = null;
        if (fpsEl) fpsEl.textContent = 'WebGL2 context paused (restoring on return)...';
      };
      onCtxRestored = () => {
        if (!stage.gl) return;
        stage.vao = initGlState(stage.gl);
        stage.glPrograms.clear();
        stage.curProg = null;
        stage.contextLost = false;
        resetFpsWindow();
        scheduleNext();
      };
      cvGl.addEventListener('webglcontextlost', onCtxLost, false);
      cvGl.addEventListener('webglcontextrestored', onCtxRestored, false);
    }

    // Battery & thermal auto-pause when tab is backgrounded or canvas is scrolled off-screen
    let inViewport = true;
    let visObs = null;
    const isActiveVisible = () => !document.hidden && inViewport && !stage.contextLost;
    const scheduleNext = () => {
      if (!rafId && activeStage === stage && isActiveVisible()) {
        lastRafT = 0;
        stage.prevT = 0;
        rafId = requestAnimationFrame(step);
      }
    };
    const onVisChange = () => {
      if (document.hidden) {
        keys.clear(); touchMove.x = 0; touchMove.y = 0; touchMove.up = 0; touchMove.down = 0;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      } else {
        resetFpsWindow();
        scheduleNext();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    const stageWrap = (cvGl || cv2d).closest('.canvas-stage') || cvGl || cv2d;
    if (typeof IntersectionObserver !== 'undefined' && stageWrap) {
      visObs = new IntersectionObserver((entries) => {
        inViewport = entries.some((en) => en.isIntersecting);
        if (!inViewport) {
          if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        } else {
          resetFpsWindow();
          scheduleNext();
        }
      }, { threshold: 0.02 });
      visObs.observe(stageWrap);
    }

    stage.cleanupKeys = () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisChange);
      if (visObs) { visObs.disconnect(); visObs = null; }
      if (cvGl && onCtxLost) cvGl.removeEventListener('webglcontextlost', onCtxLost);
      if (cvGl && onCtxRestored) cvGl.removeEventListener('webglcontextrestored', onCtxRestored);
      keys.clear();
    };

    const bindCanvasPointer = (cv) => {
      if (!cv) return;
      const ptrs = new Map();
      let pinchD = 0;
      let lastTap = 0;
      const blockGesture = (e) => { if (state.demo === '0') e.preventDefault(); };
      cv.addEventListener('gesturestart', blockGesture, { passive: false });
      cv.addEventListener('gesturechange', blockGesture, { passive: false });
      cv.addEventListener('pointerdown', (e) => {
        if (state.demo !== '0') return;
        try { cv.setPointerCapture(e.pointerId); } catch (_) {}
        ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
        cv.classList.add('dragging');
        takeControl();
        if (ptrs.size === 2) {
          const [p, q] = [...ptrs.values()];
          pinchD = Math.hypot(p.x - q.x, p.y - q.y);
        }
        e.preventDefault();
      });
      cv.addEventListener('pointermove', (e) => {
        const p = ptrs.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        if (ptrs.size === 1) {
          cam.yaw -= dx * 0.0052;
          cam.pitch = clamp(cam.pitch - dy * 0.0046, -1.45, 1.45);
        } else if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchD > 0 && d > 0) dolly((d - pinchD) * 0.025);
          pinchD = d;
        }
        e.preventDefault();
      });
      const endPtr = (e) => {
        ptrs.delete(e.pointerId);
        pinchD = 0;
        if (ptrs.size === 0) cv.classList.remove('dragging');
      };
      cv.addEventListener('pointerup', endPtr);
      cv.addEventListener('pointercancel', endPtr);
      cv.addEventListener('wheel', (e) => {
        if (state.demo !== '0') return;
        e.preventDefault();
        takeControl();
        dolly(-e.deltaY * 0.0055);
      }, { passive: false });
      cv.addEventListener('dblclick', returnAuto);
      cv.addEventListener('pointerup', (e) => {
        if (e.pointerType !== 'touch') return;
        const now = performance.now();
        if (now - lastTap < 300) returnAuto();
        lastTap = now;
      });
    };
    bindCanvasPointer(cvGl);
    bindCanvasPointer(cv2d);

    let lastSceneTick = -1, lastCamMode = -1;
    let lastEx = 1e9, lastEy = 1e9, lastEz = 1e9, lastYawM = 1e9, lastPitchM = 1e9;
    let lastRafT = 0;
    const step = (rafTs) => {
      rafId = 0;
      if ((cvGl && !cvGl.isConnected) && (cv2d && !cv2d.isConnected)) { stopAnim(); return; }
      if (!isActiveVisible()) return;
      const t0 = performance.now();
      const dtSec = lastRafT ? Math.min(0.05, Math.max(0.001, (rafTs - lastRafT) * 0.001)) : (1 / 60);
      lastRafT = rafTs;
      // Frame-rate-independent WASD + dual-thumb Touch Pad fly motion
      if (state.demo === '0' && cam.mode === 1 && (keys.size > 0 || touchMove.x || touchMove.y || touchMove.up || touchMove.down)) {
        const fwdIn = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + touchMove.y;
        const strIn = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) + touchMove.x;
        const upIn  = (keys.has('Space') || keys.has('KeyE') ? 1 : 0) - (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyQ') || keys.has('KeyC') ? 1 : 0) + (touchMove.up - touchMove.down);
        if (fwdIn || strIn || upIn) {
          const cp = Math.cos(cam.pitch);
          const fx = Math.sin(cam.yaw) * cp, fy = Math.sin(cam.pitch), fz = Math.cos(cam.yaw) * cp;
          const rx = -Math.cos(cam.yaw), rz = Math.sin(cam.yaw);
          const mx = fx * fwdIn + rx * strIn;
          const my = fy * fwdIn + upIn;
          const mz = fz * fwdIn + rz * strIn;
          const ml = Math.hypot(mx, my, mz);
          if (ml > 1e-4) {
            const mag = Math.min(1.0, ml);
            const sp = (5.4 * mag * dtSec) / ml;
            cam.ex += mx * sp;
            cam.ey = clamp(cam.ey + my * sp, 0.24, 18.0);
            cam.ez += mz * sp;
          }
        }
      }
      frameArgs[1] = state.demo;
      const isPaused3d = (state.demo === '0' && cam.mode === 1 && !cam.animate);
      if (!isPaused3d) frameTick += dtSec * 60.0;
      const sceneTickM = Math.round((isPaused3d ? cam.frozenTick : frameTick) * 1000);
      if (sceneTickM !== lastSceneTick) { lastSceneTick = sceneTickM; frameArgs[2] = String(sceneTickM); }
      frameArgs[3] = state.res;
      frameArgs[4] = state.backend;
      const cm = cam.mode ? 1 : 0;
      if (cm !== lastCamMode) { lastCamMode = cm; frameArgs[5] = cm ? '1' : '0'; }
      if (cm) {
        const ex = Math.round(cam.ex * 10000);
        const ey = Math.round(cam.ey * 10000);
        const ez = Math.round(cam.ez * 10000);
        const ym = Math.round(cam.yaw * 100000);
        const pm = Math.round(cam.pitch * 100000);
        if (ex !== lastEx)     { lastEx = ex;         frameArgs[6]  = String(ex); }
        if (ey !== lastEy)     { lastEy = ey;         frameArgs[7]  = String(ey); }
        if (ez !== lastEz)     { lastEz = ez;         frameArgs[8]  = String(ez); }
        if (ym !== lastYawM)   { lastYawM = ym;       frameArgs[9]  = String(ym); }
        if (pm !== lastPitchM) { lastPitchM = pm;     frameArgs[10] = String(pm); }
      }
      stage.justCompiled = false;
      app.invokeFrame(frameArgs, stage);
      const now = performance.now();
      if (stage.justCompiled) {
        stage.prevT = now;
        lastFpsT = now;
        fpsFrames = 0;
        stage.cpuMsSum = 0;
        stage.dtCount = 0;
        rafId = requestAnimationFrame(step);
        return;
      }
      stage.cpuMsSum += now - t0;
      fpsFrames++;
      if (stage.prevT) {
        const d = now - stage.prevT;
        if (stage.dtCount < 256) stage.dtBuf[stage.dtCount++] = d;
      }
      stage.prevT = now;
      if (now - lastFpsT >= 750) {
        const dt = now - lastFpsT;
        const fps = Math.round((fpsFrames * 1000) / dt);
        const frameMs = dt / fpsFrames;
        const cpuMs = stage.cpuMsSum / fpsFrames;
        const mpix = ((stage.lastW * stage.lastH * fpsFrames) / (dt * 1000)).toFixed(0);
        const dimTag = (stage.lastW === 3840) ? '3840x2160 (4K UHD)'
                     : (stage.lastW === 1920) ? '1920x1080 (1080p)'
                     : (stage.lastW === 1280) ? '1280x720 (720p)'
                     : `${stage.lastW}x${stage.lastH}`;
        const modeTag = stage.lastBackend === 'athre-gpu'
          ? 'ATHRE GPU (.athbin -> GLSL ES 3.00)'
          : stage.lastBackend === 'gpu'
          ? 'GPU WebGL2 (.athbin -> GLSL ES 3.00)'
          : 'CPU Wasm SIMD128 (fb_blit)';
        const nDt = stage.dtCount;
        let p99 = 0, worst = 0, hitches = 0;
        if (nDt > 0) {
          const sub = stage.dtSort.subarray(0, nDt);
          sub.set(stage.dtBuf.subarray(0, nDt));
          sub.sort();
          p99 = sub[Math.min(nDt - 1, Math.floor(nDt * 0.99))];
          worst = sub[nDt - 1];
          for (let k = nDt - 1; k >= 0 && sub[k] > 25; k--) hitches++;
        }
        stage.dtCount = 0;
        if (fpsEl) {
          if ((window.innerWidth || 1024) < 640) {
            const shortDim = (stage.lastW === 3840) ? '4K' : (stage.lastW === 1920) ? '1080p' : (stage.lastW === 1280) ? '720p' : `${stage.lastW}x${stage.lastH}`;
            const shortMode = stage.lastBackend === 'cpu' ? 'CPU Wasm' : 'ATHRE GPU';
            fpsEl.textContent = `${fps} FPS · ${frameMs.toFixed(1)} ms · ${hitches} hitches · ${shortDim} · ${shortMode}`;
          } else {
            fpsEl.textContent = `${fps} FPS · ${frameMs.toFixed(1)} ms (p99 ${p99.toFixed(1)} · max ${worst.toFixed(1)} · hitches ${hitches}) · CPU ${cpuMs.toFixed(2)} ms · ${mpix} MPix/s · ${dimTag} · ${modeTag}`;
          }
        }
        fpsFrames = 0;
        stage.cpuMsSum = 0;
        lastFpsT = now;
      }
      if (isActiveVisible()) rafId = requestAnimationFrame(step);
    };
    scheduleNext();
  }

  function updateHashBox() {
    const outEl = document.getElementById('wath-hash-out');
    if (!outEl) return;
    const r = app.invoke(['hash', state.hashInput]);
    outEl.textContent = r.out;
  }

  function render(preserveSearchFocus = false) {
    const prevSel = preserveSearchFocus ? (document.getElementById('wath-search')?.selectionStart ?? state.query.length) : -1;
    stopAnim();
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
  root.addEventListener('click', (ev) => {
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
      syncCanvasPills();
      resetFpsWindow();
      return;
    }
    const resBtn = ev.target.closest('[data-wath-res]');
    if (resBtn) {
      state.res = resBtn.getAttribute('data-wath-res');
      state.userPickedRes = true;
      syncCanvasPills();
      resetFpsWindow();
      return;
    }
    const bkBtn = ev.target.closest('[data-wath-backend]');
    if (bkBtn) {
      state.backend = bkBtn.getAttribute('data-wath-backend');
      syncCanvasPills();
      resetFpsWindow();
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
      if (a === 'toggle-anim') { cam.animate = !cam.animate; syncCanvasPills(); return; }
      if (a === 'toggle-pad') { state.touchPad = !state.touchPad; syncCanvasPills(); return; }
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
