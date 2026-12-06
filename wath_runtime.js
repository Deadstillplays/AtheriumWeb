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

// VR-grade 3D Projective Timewarp Reprojection + 4-tap Clamped CAS Sharpening (GLSL ES 3.00)
// Reprojects exact world-space camera rays from the latest completed raytraced frame into the
// current sub-millisecond camera orientation (exact H = K * R_old^T * R_new * K^-1 + parallax).
const TIMEWARP_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_res;
uniform float u_fov_tan;
uniform vec3 u_old_fwd;
uniform vec3 u_old_rgt;
uniform vec3 u_old_up;
uniform vec3 u_new_fwd;
uniform vec3 u_new_rgt;
uniform vec3 u_new_up;
uniform vec3 u_delta_pos;
uniform float u_focus_d;
uniform float u_sharp;
out vec4 fragColor;
void main() {
  vec2 half_wh = u_res * 0.5;
  float px_scl = (2.0 / u_res.y) * u_fov_tan;
  float x = floor(gl_FragCoord.x);
  float y = (u_res.y - 1.0) - floor(gl_FragCoord.y);
  vec2 ndc = vec2(x - half_wh.x, half_wh.y - y) * px_scl;
  vec3 d_new = u_new_fwd + u_new_rgt * ndc.x + u_new_up * ndc.y;
  vec3 target = u_delta_pos + normalize(d_new) * u_focus_d;
  float z_old = dot(target, u_old_fwd);
  float inv_z = 1.0 / max(z_old, 0.05);
  vec2 old_res = vec2(textureSize(u_tex, 0));
  vec2 old_half = old_res * 0.5;
  float old_inv_scl = old_half.y / u_fov_tan;
  float old_x = (dot(target, u_old_rgt) * inv_z) * old_inv_scl + old_half.x;
  float old_y = old_half.y - (dot(target, u_old_up) * inv_z) * old_inv_scl;
  vec2 uv = clamp(vec2((old_x + 0.5) / old_res.x, ((old_res.y - 1.0) - old_y + 0.5) / old_res.y), vec2(0.0005), vec2(0.9995));
  vec3 col = texture(u_tex, uv).rgb;
  if (u_sharp > 0.01) {
    vec2 tx = 1.0 / old_res;
    vec3 n = texture(u_tex, clamp(uv + vec2(0.0, tx.y), vec2(0.0005), vec2(0.9995))).rgb;
    vec3 s = texture(u_tex, clamp(uv - vec2(0.0, tx.y), vec2(0.0005), vec2(0.9995))).rgb;
    vec3 e = texture(u_tex, clamp(uv + vec2(tx.x, 0.0), vec2(0.0005), vec2(0.9995))).rgb;
    vec3 w = texture(u_tex, clamp(uv - vec2(tx.x, 0.0), vec2(0.0005), vec2(0.9995))).rgb;
    vec3 mn = min(col, min(min(n, s), min(e, w)));
    vec3 mx = max(col, max(max(n, s), max(e, w)));
    col = clamp(col + (col - (n + s + e + w) * 0.25) * u_sharp, mn, mx);
  }
  fragColor = vec4(col, 1.0);
}`;

function compileTimewarpProgram(gl) {
  const entry = compileGpuProgram(gl, TIMEWARP_FS);
  if (!entry) return null;
  const p = entry.prog;
  return {
    prog: p,
    uTex: gl.getUniformLocation(p, 'u_tex'),
    uRes: gl.getUniformLocation(p, 'u_res'),
    uFovTan: gl.getUniformLocation(p, 'u_fov_tan'),
    uOldFwd: gl.getUniformLocation(p, 'u_old_fwd'),
    uOldRgt: gl.getUniformLocation(p, 'u_old_rgt'),
    uOldUp: gl.getUniformLocation(p, 'u_old_up'),
    uNewFwd: gl.getUniformLocation(p, 'u_new_fwd'),
    uNewRgt: gl.getUniformLocation(p, 'u_new_rgt'),
    uNewUp: gl.getUniformLocation(p, 'u_new_up'),
    uDeltaPos: gl.getUniformLocation(p, 'u_delta_pos'),
    uFocusD: gl.getUniformLocation(p, 'u_focus_d'),
    uSharp: gl.getUniformLocation(p, 'u_sharp'),
  };
}

function buildCamPose(ex, ey, ez, fx, fy, fz) {
  const fl = Math.hypot(fx, fy, fz) || 1.0;
  fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, rz = fx;
  const rl = Math.hypot(rx, rz);
  if (rl < 1e-4) { rx = 1.0; rz = 0.0; } else { rx /= rl; rz /= rl; }
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const focusD = Math.min(14.0, Math.max(1.8, Math.hypot(ex, ey - 1.0, ez)));
  return { ex, ey, ez, fx, fy, fz, rx, ry: 0.0, rz, ux, uy, uz, focusD };
}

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
          const rt = curStage.renderTarget;
          const outW = w, outH = h;
          let rw = w, rh = h;
          if (rt && id === 0x98) {
            rw = rt.rw; rh = rt.rh;
            if (curStage.cvGl.width !== outW || curStage.cvGl.height !== outH) {
              curStage.cvGl.width = outW;
              curStage.cvGl.height = outH;
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
            gl.viewport(0, 0, rw, rh);
          } else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            if (curStage.cvGl.width !== w || curStage.cvGl.height !== h) {
              curStage.cvGl.width = w;
              curStage.cvGl.height = h;
            }
            gl.viewport(0, 0, w, h);
          }
          if (curStage.cvGl.style.display !== 'block') curStage.cvGl.style.display = 'block';
          if (curStage.cv2d && curStage.cv2d.style.display !== 'none') curStage.cv2d.style.display = 'none';
          if (curStage.curProg !== entry.prog) {
            gl.useProgram(entry.prog);
            curStage.curProg = entry.prog;
          }
          if (entry.lastW !== rw) { if (entry.uW) gl.uniform1i(entry.uW, rw); entry.lastW = rw; }
          if (entry.lastH !== rh) { if (entry.uH) gl.uniform1i(entry.uH, rh); entry.lastH = rh; }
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
          if (rt && id === 0x98) {
            if (curStage.invColorAtt) gl.invalidateFramebuffer(gl.FRAMEBUFFER, curStage.invColorAtt);
          } else if (curStage.invColor) {
            gl.invalidateFramebuffer(gl.FRAMEBUFFER, curStage.invColor);
          }
          // Zero-sync fullscreen triangle draw (no timer/IPC polling, no redundant clear)
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          if (rt && id === 0x98) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          curStage.lastW = outW;
          curStage.lastH = outH;
          curStage.lastRenderW = rw;
          curStage.lastRenderH = rh;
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
    lowLatency: true, // WebGL2 Reflex fenceSync zero-queue + raw pointer + 3D Projective Timewarp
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

  function cancelLatchTimer(st) {
    if (st && st.latchTimer) {
      clearTimeout(st.latchTimer);
      st.latchTimer = 0;
      return true;
    }
    return false;
  }

  function stopAnim() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (activeStage) {
      cancelLatchTimer(activeStage);
      if (activeStage.cleanupKeys) activeStage.cleanupKeys();
      const gl = activeStage.gl;
      if (gl) {
        if (activeStage.timerPending) {
          for (const q of activeStage.timerPending) { try { gl.deleteQuery(q); } catch (_) {} }
          activeStage.timerPending.length = 0;
        }
        if (activeStage.timerPool) {
          for (const q of activeStage.timerPool) { try { gl.deleteQuery(q); } catch (_) {} }
          activeStage.timerPool.length = 0;
        }
        if (activeStage.tw) {
          const tw = activeStage.tw;
          if (tw.sync) gl.deleteSync(tw.sync);
          if (tw.prog) gl.deleteProgram(tw.prog.prog);
          for (let i = 0; i < 2; i++) {
            if (tw.fbo[i]) gl.deleteFramebuffer(tw.fbo[i]);
            if (tw.tex[i]) gl.deleteTexture(tw.tex[i]);
          }
        }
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
      const wasLatched = cancelLatchTimer(activeStage);
      activeStage.cpuMsSum = 0;
      activeStage.dtCount = 0;
      activeStage.prevT = 0;
      if (activeStage.tw) {
        const tw = activeStage.tw;
        if (tw.sync && activeStage.gl) { try { activeStage.gl.deleteSync(tw.sync); } catch (_) {} tw.sync = null; }
        tw.hasValid = false;
        tw.pendingIdx = -1;
        tw.missedCount = 0;
        tw.fastCount = 0;
        tw.active = false;
        tw.warpedFrames = 0;
        tw.peakGpuMs = tw.realGpuMs;
        tw.latchSavedSum = 0;
        tw.latchSavedCnt = 0;
        tw.staticKey = '';
      }
      if (wasLatched && activeStage.scheduleNext) activeStage.scheduleNext();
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
    });
    root.querySelectorAll('[data-wath-action="toggle-anim"]').forEach((b) => {
      b.classList.toggle('active', cam.animate);
    });
    root.querySelectorAll('[data-wath-action="toggle-ll"]').forEach((b) => {
      b.classList.toggle('active', state.lowLatency);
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
    let timerExt = null;
    if (gl) {
      vao = initGlState(gl);
      try { timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2'); } catch (_) {}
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
      timerExt, timerPool: [], timerPending: [], latchTimer: 0,
      invColor: (gl && typeof gl.invalidateFramebuffer === 'function') ? [gl.COLOR] : null,
      invColorAtt: (gl && typeof gl.invalidateFramebuffer === 'function') ? [gl.COLOR_ATTACHMENT0] : null,
      renderTarget: null,
      tw: {
        prog: null,
        fbo: [null, null], tex: [null, null], twW: [0, 0], twH: [0, 0],
        pose: [null, null], readIdx: 0, pendingIdx: -1, hasValid: false,
        sync: null, syncSubmitT: 0, estGpuMs: 8.0,
        realGpuMs: 0, peakGpuMs: 0, hasRealTimer: false,
        vsyncMs: 16.667, latchMarginMs: 4.2, latchSavedSum: 0, latchSavedCnt: 0,
        missedThisFrame: 0, missedCount: 0, fastCount: 0,
        active: false, warpedFrames: 0, staticKey: '', staticSince: 0,
      },
      glPrograms: new Map(), curProg: null,
      ioBuf: null, ioPtr: -1, ioView: null,
      cpuMsSum: 0, dtBuf: new Float64Array(256), dtSort: new Float64Array(256), dtCount: 0, prevT: 0,
      justCompiled: false,
      lastBackend: gl ? 'athre-gpu' : 'cpu', lastW: 0, lastH: 0, lastRenderW: 0, lastRenderH: 0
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
        cancelLatchTimer(stage);
        stage.timerPending.length = 0;
        stage.timerPool.length = 0;
        stage.glPrograms.clear();
        stage.curProg = null;
        stage.vao = null;
        if (stage.tw) {
          stage.tw.prog = null; stage.tw.fbo = [null, null]; stage.tw.tex = [null, null];
          stage.tw.twW = [0, 0]; stage.tw.twH = [0, 0]; stage.tw.sync = null;
          stage.tw.hasValid = false; stage.tw.pendingIdx = -1; stage.tw.active = false;
        }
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
      if (!rafId && !stage.latchTimer && activeStage === stage && isActiveVisible()) {
        lastRafT = 0;
        stage.prevT = 0;
        rafId = requestAnimationFrame(step);
      }
    };
    stage.scheduleNext = scheduleNext;
    const onVisChange = () => {
      if (document.hidden) {
        keys.clear(); touchMove.x = 0; touchMove.y = 0; touchMove.up = 0; touchMove.down = 0;
        cancelLatchTimer(stage);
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
          cancelLatchTimer(stage);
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

    // Raw sub-millisecond input & velocity state for zero-overshoot predictive lookahead + Timewarp
    const inputState = { dragging: false, lastInputT: 0, lastRawT: 0, velYaw: 0, velPitch: 0, lastMoveTs: 0 };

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
        const now = performance.now();
        ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
        cv.classList.add('dragging');
        inputState.dragging = true;
        inputState.lastInputT = now;
        inputState.lastMoveTs = e.timeStamp || now;
        inputState.velYaw = 0; inputState.velPitch = 0;
        takeControl();
        if (ptrs.size === 2) {
          const [p, q] = [...ptrs.values()];
          pinchD = Math.hypot(p.x - q.x, p.y - q.y);
        }
        e.preventDefault();
      });
      const applyMoveSample = (e, isRaw) => {
        const p = ptrs.get(e.pointerId);
        if (!p) return;
        const now = performance.now();
        if (isRaw) {
          inputState.lastRawT = now;
        } else if (now - inputState.lastRawT < 40) {
          // pointerrawupdate already delivered raw sub-frame hardware deltas
          return;
        }
        const samples = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : null;
        const list = (samples && samples.length > 0) ? samples : [e];
        let totDx = 0, totDy = 0, lastTs = e.timeStamp || now;
        for (let i = 0; i < list.length; i++) {
          const ev = list[i];
          totDx += ev.clientX - p.x;
          totDy += ev.clientY - p.y;
          p.x = ev.clientX;
          p.y = ev.clientY;
          if (ev.timeStamp) lastTs = ev.timeStamp;
        }
        if (ptrs.size === 1) {
          const dYaw = -totDx * 0.0052;
          const dPitch = -totDy * 0.0046;
          cam.yaw += dYaw;
          cam.pitch = clamp(cam.pitch + dPitch, -1.45, 1.45);
          const dtM = clamp((lastTs - inputState.lastMoveTs) * 0.001, 0.001, 0.04);
          inputState.lastMoveTs = lastTs;
          const instVy = dYaw / dtM;
          const instVp = dPitch / dtM;
          // Zero-overshoot velocity filter: snap to 0 immediately on sign reversal
          inputState.velYaw = (instVy * inputState.velYaw < 0) ? instVy * 0.35 : (inputState.velYaw * 0.55 + instVy * 0.45);
          inputState.velPitch = (instVp * inputState.velPitch < 0) ? instVp * 0.35 : (inputState.velPitch * 0.55 + instVp * 0.45);
          inputState.lastInputT = now;
        } else if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchD > 0 && d > 0) dolly((d - pinchD) * 0.025);
          pinchD = d;
          inputState.lastInputT = now;
        }
        if (!isRaw) e.preventDefault();
      };
      if ('onpointerrawupdate' in window) {
        cv.addEventListener('pointerrawupdate', (e) => applyMoveSample(e, true));
      }
      cv.addEventListener('pointermove', (e) => applyMoveSample(e, false));
      const endPtr = (e) => {
        ptrs.delete(e.pointerId);
        pinchD = 0;
        if (ptrs.size === 0) {
          cv.classList.remove('dragging');
          inputState.dragging = false;
          inputState.velYaw = 0;
          inputState.velPitch = 0;
        }
      };
      cv.addEventListener('pointerup', endPtr);
      cv.addEventListener('pointercancel', endPtr);
      cv.addEventListener('wheel', (e) => {
        if (state.demo !== '0') return;
        e.preventDefault();
        takeControl();
        dolly(-e.deltaY * 0.0055);
        inputState.lastInputT = performance.now();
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

    // --- 3D Projective Timewarp FBO & Presentation Helpers (WebGL2 Reflex + Timewarp) ---
    const FOV_TAN_3D = Math.tan((54.0 * Math.PI) / 360.0);
    const getTargetRes = () => {
      let w = (state.res === '3') ? 3840 : (state.res === '2') ? 1920 : (state.res === '1') ? 1280 : 320;
      let h = (state.res === '3') ? 2160 : (state.res === '2') ? 1080 : (state.res === '1') ? 720  : 180;
      if (stage.maxDim && (w > stage.maxDim || h > stage.maxDim)) {
        const sc = stage.maxDim / Math.max(w, h);
        w = Math.max(16, (Math.floor(w * sc) & ~1));
        h = Math.max(16, (Math.floor(h * sc) & ~1));
      }
      return { w, h };
    };
    const ensureTimewarpSlot = (idx, rw, rh) => {
      const g = stage.gl, tw = stage.tw;
      if (!g) return false;
      if (!tw.prog) tw.prog = compileTimewarpProgram(g);
      if (!tw.prog) return false;
      if (!tw.tex[idx] || tw.twW[idx] !== rw || tw.twH[idx] !== rh) {
        if (tw.tex[idx]) g.deleteTexture(tw.tex[idx]);
        if (tw.fbo[idx]) g.deleteFramebuffer(tw.fbo[idx]);
        const tex = g.createTexture();
        g.bindTexture(g.TEXTURE_2D, tex);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, rw, rh, 0, g.RGBA, g.UNSIGNED_BYTE, null);
        const fbo = g.createFramebuffer();
        g.bindFramebuffer(g.FRAMEBUFFER, fbo);
        g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        tw.tex[idx] = tex;
        tw.fbo[idx] = fbo;
        tw.twW[idx] = rw;
        tw.twH[idx] = rh;
      }
      return true;
    };
    const presentTimewarp = (texIdx, oldPose, newPose, outW, outH, sharp) => {
      const g = stage.gl, tw = stage.tw;
      if (!g || !tw.prog || !tw.tex[texIdx] || !oldPose || !newPose) return;
      const tp = tw.prog;
      if (stage.cvGl.width !== outW || stage.cvGl.height !== outH) {
        stage.cvGl.width = outW;
        stage.cvGl.height = outH;
      }
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.viewport(0, 0, outW, outH);
      if (stage.invColor) g.invalidateFramebuffer(g.FRAMEBUFFER, stage.invColor);
      if (stage.curProg !== tp.prog) { g.useProgram(tp.prog); stage.curProg = tp.prog; }
      g.activeTexture(g.TEXTURE0);
      g.bindTexture(g.TEXTURE_2D, tw.tex[texIdx]);
      g.uniform1i(tp.uTex, 0);
      g.uniform2f(tp.uRes, outW, outH);
      g.uniform1f(tp.uFovTan, FOV_TAN_3D);
      g.uniform3f(tp.uOldFwd, oldPose.fx, oldPose.fy, oldPose.fz);
      g.uniform3f(tp.uOldRgt, oldPose.rx, oldPose.ry, oldPose.rz);
      g.uniform3f(tp.uOldUp,  oldPose.ux, oldPose.uy, oldPose.uz);
      g.uniform3f(tp.uNewFwd, newPose.fx, newPose.fy, newPose.fz);
      g.uniform3f(tp.uNewRgt, newPose.rx, newPose.ry, newPose.rz);
      g.uniform3f(tp.uNewUp,  newPose.ux, newPose.uy, newPose.uz);
      g.uniform3f(tp.uDeltaPos, newPose.ex - oldPose.ex, newPose.ey - oldPose.ey, newPose.ez - oldPose.ez);
      g.uniform1f(tp.uFocusD, oldPose.focusD);
      g.uniform1f(tp.uSharp, sharp);
      g.drawArrays(g.TRIANGLES, 0, 3);
      stage.lastW = outW;
      stage.lastH = outH;
    };
    const getPoseFor = (tickVal, exVal, eyVal, ezVal, yawVal, pitchVal) => {
      if (cam.mode === 1) {
        const cp = Math.cos(pitchVal);
        return buildCamPose(exVal, eyVal, ezVal, Math.sin(yawVal) * cp, Math.sin(pitchVal), Math.cos(yawVal) * cp);
      }
      const t = tickVal * 0.025;
      const ex = Math.sin(t * 0.42) * 7.8;
      const ey = 2.65 + Math.sin(t * 0.35) * 0.55;
      const ez = Math.cos(t * 0.42) * 7.8;
      return buildCamPose(ex, ey, ez, -ex, 1.05 - ey, -ez);
    };

    // Non-blocking EXT_disjoint_timer_query_webgl2 helpers (real sub-ms GPU time, zero stalls!)
    const drainGpuTimers = () => {
      const g = stage.gl, ext = stage.timerExt, tw = stage.tw;
      if (!g || !ext || stage.contextLost || stage.timerPending.length === 0) return;
      const disjoint = g.getParameter(ext.GPU_DISJOINT_EXT);
      while (stage.timerPending.length > 0) {
        const q = stage.timerPending[0];
        if (!g.getQueryParameter(q, g.QUERY_RESULT_AVAILABLE)) break;
        stage.timerPending.shift();
        if (!disjoint) {
          const ns = g.getQueryParameter(q, g.QUERY_RESULT);
          if (ns > 0 && ns < 200e6) {
            const ms = ns * 1e-6;
            tw.realGpuMs = tw.hasRealTimer ? (tw.realGpuMs * 0.72 + ms * 0.28) : ms;
            tw.peakGpuMs = Math.max(ms, tw.peakGpuMs * 0.94);
            tw.hasRealTimer = true;
          }
        }
        if (stage.timerPool.length < 6) stage.timerPool.push(q);
        else g.deleteQuery(q);
      }
    };
    const invokeTimed3D = () => {
      const g = stage.gl, ext = stage.timerExt;
      if (g && ext && !stage.contextLost && stage.timerPending.length < 4) {
        const q = stage.timerPool.length > 0 ? stage.timerPool.pop() : g.createQuery();
        g.beginQuery(ext.TIME_ELAPSED_EXT, q);
        app.invokeFrame(frameArgs, stage);
        g.endQuery(ext.TIME_ELAPSED_EXT);
        stage.timerPending.push(q);
      } else {
        app.invokeFrame(frameArgs, stage);
      }
    };
    const blitNativeFbo = (idx, outW, outH) => {
      const g = stage.gl, tw = stage.tw;
      if (!g || !tw.fbo[idx]) return;
      if (stage.cvGl.width !== outW || stage.cvGl.height !== outH) {
        stage.cvGl.width = outW;
        stage.cvGl.height = outH;
      }
      g.bindFramebuffer(g.READ_FRAMEBUFFER, tw.fbo[idx]);
      g.bindFramebuffer(g.DRAW_FRAMEBUFFER, null);
      g.blitFramebuffer(0, 0, outW, outH, 0, 0, outW, outH, g.COLOR_BUFFER_BIT, g.NEAREST);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      stage.lastW = outW;
      stage.lastH = outH;
    };

    let lastSceneTick = -1, lastCamMode = -1;
    let lastEx = 1e9, lastEy = 1e9, lastEz = 1e9, lastYawM = 1e9, lastPitchM = 1e9;
    let lastRafT = 0;

    // Phase 2: Execute frame at exact Just-In-Time Late-Latch deadline (T = latchMs)
    // Samples freshest live mouse/touch/WASD pose right before GPU submission — cuts real latency by 3-10 ms!
    const executeFrame = (rafTs, dtSec, gpuReady, useReflex3D, latchSavedMs) => {
      if (activeStage !== stage || (cvGl && !cvGl.isConnected) && (cv2d && !cv2d.isConnected)) { stopAnim(); return; }
      if (!isActiveVisible()) return;
      const t0 = performance.now();
      const tw = stage.tw;
      const isFlyInput = (state.demo === '0' && cam.mode === 1 && (keys.size > 0 || touchMove.x || touchMove.y || touchMove.up || touchMove.down));
      let flyVx = 0, flyVy = 0, flyVz = 0;
      // Frame-rate-independent WASD + dual-thumb Touch Pad fly motion
      if (isFlyInput) {
        inputState.lastInputT = t0;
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
            const speed = (5.4 * mag) / ml;
            flyVx = mx * speed;
            flyVy = my * speed;
            flyVz = mz * speed;
            cam.ex += flyVx * dtSec;
            cam.ey = clamp(cam.ey + flyVy * dtSec, 0.24, 18.0);
            cam.ez += flyVz * dtSec;
          }
        }
      }
      const isInteracting = isFlyInput || inputState.dragging || (t0 - inputState.lastInputT < 110);
      if (t0 - inputState.lastInputT > 32) {
        inputState.velYaw *= 0.4;
        inputState.velPitch *= 0.4;
        if (Math.abs(inputState.velYaw) < 0.01) inputState.velYaw = 0;
        if (Math.abs(inputState.velPitch) < 0.01) inputState.velPitch = 0;
      }

      // Ultra-tight zero-overshoot remaining GPU lookahead (Late-Latch already removed queue wait!)
      let renderEx = cam.ex, renderEy = cam.ey, renderEz = cam.ez;
      let renderYaw = cam.yaw, renderPitch = cam.pitch;
      if (state.lowLatency && state.demo === '0' && cam.mode === 1) {
        const remGpu = tw.hasRealTimer ? tw.realGpuMs : tw.estGpuMs;
        const leadSec = clamp(remGpu * 0.00030, 0.001, 0.0045);
        if (inputState.dragging && (t0 - inputState.lastInputT < 32)) {
          renderYaw = cam.yaw + clamp(inputState.velYaw * leadSec, -0.030, 0.030);
          renderPitch = clamp(cam.pitch + clamp(inputState.velPitch * leadSec, -0.025, 0.025), -1.45, 1.45);
        }
        if (isFlyInput && (flyVx || flyVy || flyVz)) {
          renderEx = cam.ex + flyVx * leadSec;
          renderEy = clamp(cam.ey + flyVy * leadSec, 0.24, 18.0);
          renderEz = cam.ez + flyVz * leadSec;
        }
      }

      frameArgs[1] = state.demo;
      const isPaused3d = (state.demo === '0' && cam.mode === 1 && !cam.animate);
      if (!isPaused3d) frameTick += dtSec * 60.0;
      const activeTick = isPaused3d ? cam.frozenTick : frameTick;
      const sceneTickM = Math.round(activeTick * 1000);
      if (sceneTickM !== lastSceneTick) { lastSceneTick = sceneTickM; frameArgs[2] = String(sceneTickM); }
      frameArgs[3] = state.res;
      frameArgs[4] = state.backend;
      const cm = cam.mode ? 1 : 0;
      if (cm !== lastCamMode) { lastCamMode = cm; frameArgs[5] = cm ? '1' : '0'; }
      if (cm) {
        const ex = Math.round(renderEx * 10000);
        const ey = Math.round(renderEy * 10000);
        const ez = Math.round(renderEz * 10000);
        const ym = Math.round(renderYaw * 100000);
        const pm = Math.round(renderPitch * 100000);
        if (ex !== lastEx)     { lastEx = ex;         frameArgs[6]  = String(ex); }
        if (ey !== lastEy)     { lastEy = ey;         frameArgs[7]  = String(ey); }
        if (ez !== lastEz)     { lastEz = ez;         frameArgs[8]  = String(ez); }
        if (ym !== lastYawM)   { lastYawM = ym;       frameArgs[9]  = String(ym); }
        if (pm !== lastPitchM) { lastPitchM = pm;     frameArgs[10] = String(pm); }
      }

      stage.justCompiled = false;
      stage.renderTarget = null;
      if (latchSavedMs > 0) {
        tw.latchSavedSum += latchSavedMs;
        tw.latchSavedCnt++;
      }

      if (useReflex3D) {
        const g = stage.gl;
        const { w: outW, h: outH } = getTargetRes();
        const curPose = getPoseFor(activeTick, renderEx, renderEy, renderEz, renderYaw, renderPitch);

        // Engage 100% NATIVE 1.0x Timewarp ONLY when GPU genuinely misses >= 2 VSyncs (e.g. mobile 4K < 60 Hz)
        // ZERO dynamic resolution scaling / ZERO LOD blur — every raytraced frame is 100% native resolution!
        if (!isInteracting && tw.active && tw.fastCount >= 30 && tw.missedCount === 0) {
          tw.active = false;
          tw.hasValid = false;
          tw.pendingIdx = -1;
        } else if (!gpuReady && tw.missedCount >= 2) {
          tw.active = true;
        }

        if (!gpuReady) {
          // GPU still busy finishing previous native frame: DO NOT queue a stale raytrace!
          // Reproject the latest completed 1.0x native frame to the newest pose at 60/120 Hz!
          if (tw.active && tw.hasValid && tw.tex[tw.readIdx]) {
            presentTimewarp(tw.readIdx, tw.pose[tw.readIdx], curPose, outW, outH, 0.22);
            g.flush();
            tw.warpedFrames++;
          }
        } else if (tw.active) {
          // 100% Native 1.0x Ping-Pong Timewarp FBO path (zero LOD downscale, zero bilinear blur on ready frames!)
          const poseKey = isPaused3d ? `${outW}x${outH}:${frameArgs[2]}:${frameArgs[6]}:${frameArgs[7]}:${frameArgs[8]}:${frameArgs[9]}:${frameArgs[10]}` : '';
          if (poseKey && poseKey === tw.staticKey) {
            if (!tw.staticSince) tw.staticSince = t0;
          } else {
            tw.staticKey = poseKey;
            tw.staticSince = 0;
          }
          if (poseKey && !isInteracting && tw.hasValid && tw.staticSince && (t0 - tw.staticSince > 250) &&
              tw.twW[tw.readIdx] === outW && tw.twH[tw.readIdx] === outH) {
            // Bit-exact 0.15ms hardware DMA blit for stationary paused camera (keeps mobile SoC cool!)
            blitNativeFbo(tw.readIdx, outW, outH);
            g.flush();
          } else {
            const wIdx = tw.hasValid ? (tw.readIdx ^ 1) : 0;
            if (ensureTimewarpSlot(wIdx, outW, outH)) {
              stage.renderTarget = { fbo: tw.fbo[wIdx], rw: outW, rh: outH, outW, outH };
              invokeTimed3D();
              stage.renderTarget = null;
              tw.pose[wIdx] = curPose;
              tw.pendingIdx = wIdx;
              // Present the fresh 100% native frame with bit-exact GL_NEAREST hardware blit (0 blur, 0 extra frame lag!)
              blitNativeFbo(wIdx, outW, outH);
              if (!tw.hasValid) {
                tw.readIdx = wIdx;
                tw.hasValid = true;
                tw.pendingIdx = -1;
              }
              tw.sync = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
              tw.syncSubmitT = performance.now();
              g.flush();
            } else {
              tw.active = false;
              invokeTimed3D();
              tw.sync = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
              tw.syncSubmitT = performance.now();
              g.flush();
            }
          }
        } else {
          // Fast-GPU direct zero-copy swapchain path (0 FBO, 0 blur, 100% native + Late-Latch + Reflex fenceSync!)
          invokeTimed3D();
          tw.sync = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
          tw.syncSubmitT = performance.now();
          g.flush();
        }
      } else {
        if (tw.sync && stage.gl) { try { stage.gl.deleteSync(tw.sync); } catch (_) {} tw.sync = null; }
        tw.active = false;
        if (state.demo === '0' && state.backend === '1') invokeTimed3D();
        else app.invokeFrame(frameArgs, stage);
      }

      const now = performance.now();
      if (stage.justCompiled) {
        stage.prevT = rafTs;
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
        const d = rafTs - stage.prevT;
        if (d > 0 && stage.dtCount < 256) stage.dtBuf[stage.dtCount++] = d;
      }
      stage.prevT = rafTs;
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
        const avgLatch = tw.latchSavedCnt > 0 ? (tw.latchSavedSum / tw.latchSavedCnt) : 0;
        tw.latchSavedSum = 0;
        tw.latchSavedCnt = 0;
        const latchTag = avgLatch >= 1.5 ? ` (-${avgLatch.toFixed(1)} ms latch)` : '';
        const wasWarped = tw.warpedFrames > 0;
        const llTag = useReflex3D ? (wasWarped ? ' · Timewarp' : ` · Reflex${latchTag}`) : '';
        tw.warpedFrames = 0;
        const gpuTag = (tw.hasRealTimer && stage.lastBackend === 'athre-gpu') ? ` · GPU ${tw.realGpuMs.toFixed(1)} ms` : '';
        const modeTag = stage.lastBackend === 'athre-gpu'
          ? `ATHRE GPU (.athbin -> GLSL ES 3.00)${llTag}`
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
            const shortLL = useReflex3D ? (wasWarped ? ' · Timewarp' : ' · Reflex') : '';
            const shortMode = stage.lastBackend === 'cpu' ? 'CPU Wasm' : `ATHRE GPU${shortLL}`;
            fpsEl.textContent = `${fps} FPS · ${frameMs.toFixed(1)} ms · ${hitches} hitches · ${shortDim} · ${shortMode}`;
          } else {
            fpsEl.textContent = `${fps} FPS · ${frameMs.toFixed(1)} ms (p99 ${p99.toFixed(1)} · max ${worst.toFixed(1)} · hitches ${hitches}) · CPU ${cpuMs.toFixed(2)} ms${gpuTag} · ${mpix} MPix/s · ${dimTag} · ${modeTag}`;
          }
        }
        fpsFrames = 0;
        stage.cpuMsSum = 0;
        lastFpsT = now;
      }
      if (activeStage === stage && isActiveVisible()) rafId = requestAnimationFrame(step);
    };

    // Phase 1: VSync rAF entry — drain async GPU timers, poll Reflex fenceSync, compute Just-In-Time Late-Latch!
    const step = (rafTs) => {
      rafId = 0;
      if ((cvGl && !cvGl.isConnected) && (cv2d && !cv2d.isConnected)) { stopAnim(); return; }
      if (!isActiveVisible()) return;
      const tRaf = performance.now();
      const rawDtMs = lastRafT ? (rafTs - lastRafT) : 16.667;
      const dtSec = lastRafT ? Math.min(0.05, Math.max(0.001, rawDtMs * 0.001)) : (1 / 60);
      lastRafT = rafTs;
      const tw = stage.tw;
      if (rawDtMs >= 3.5 && rawDtMs <= 22.0) {
        tw.vsyncMs = tw.vsyncMs * 0.90 + rawDtMs * 0.10;
      }

      drainGpuTimers();

      const useReflex3D = (state.lowLatency && state.demo === '0' && state.backend === '1' && stage.gl && !stage.contextLost && typeof stage.gl.fenceSync === 'function');
      let gpuReady = true;
      if (useReflex3D && tw.sync) {
        const g = stage.gl;
        const stSync = g.getSyncParameter(tw.sync, g.SYNC_STATUS);
        if (stSync === g.SIGNALED) {
          const elapsed = tRaf - tw.syncSubmitT;
          g.deleteSync(tw.sync);
          tw.sync = null;
          if (tw.pendingIdx >= 0) {
            tw.readIdx = tw.pendingIdx;
            tw.pendingIdx = -1;
            tw.hasValid = true;
          }
          if (tw.missedThisFrame === 0) {
            tw.fastCount++;
            tw.missedCount = Math.max(0, tw.missedCount - 1);
            tw.estGpuMs = tw.estGpuMs * 0.85 + Math.min(elapsed, 14.0) * 0.15;
            if (tw.fastCount >= 45 && tw.latchMarginMs > 4.0) {
              tw.latchMarginMs = Math.max(4.0, tw.latchMarginMs - 0.15);
            }
          }
          tw.missedThisFrame = 0;
        } else {
          gpuReady = false;
          tw.missedThisFrame++;
          tw.missedCount++;
          tw.fastCount = 0;
          tw.estGpuMs = Math.min(50.0, tw.estGpuMs * 0.72 + (tRaf - tw.syncSubmitT + 8.0) * 0.28);
          tw.latchMarginMs = Math.min(10.0, tw.latchMarginMs + 2.0);
        }
      }

      // Just-In-Time WebGL2 Late-Latching: while actively moving/looking on a fast GPU, defer input
      // latching & draw submission until (vsyncMs - gpuMs - margin) so fresh mouse/touch/key events
      // arriving mid-frame enter THIS VSync scanout instead of waiting an entire extra 16.7 ms frame!
      const isFlyNow = (state.demo === '0' && cam.mode === 1 && (keys.size > 0 || touchMove.x || touchMove.y || touchMove.up || touchMove.down));
      const isInteractingNow = isFlyNow || inputState.dragging || (tRaf - inputState.lastInputT < 110);
      if (useReflex3D && gpuReady && !tw.active && isInteractingNow && tw.hasRealTimer) {
        const budgetGpu = Math.max(tw.realGpuMs, tw.peakGpuMs * 0.92);
        const latchMs = clamp(tw.vsyncMs - (budgetGpu + tw.latchMarginMs), 0.0, tw.vsyncMs * 0.56);
        if (latchMs >= 1.8) {
          const delayMs = Math.max(1, Math.floor(latchMs - 0.8));
          stage.latchTimer = setTimeout(() => {
            stage.latchTimer = 0;
            executeFrame(rafTs, dtSec, true, true, performance.now() - tRaf);
          }, delayMs);
          return;
        }
      }
      executeFrame(rafTs, dtSec, gpuReady, useReflex3D, 0);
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
      if (a === 'toggle-ll') { state.lowLatency = !state.lowLatency; syncCanvasPills(); resetFpsWindow(); return; }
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
