// WebAtherium (.wath) Browser App Runtime v1.3
// Pure binary .wath container parser + IEEE 802.3 CRC32 verifier + WebAssembly 1.0 SIMD128 host
// + Generic WebGL2 executor for compiler-emitted .athbin -> GLSL ES 3.00 shaders (WATH_SEC_GPU)
// + First-class Browser Storage, DOM, HTTP Fetch & WebSocket syscalls (0x99..0xA6) directly from bytecode.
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
  let isTiled = false;
  if (rawSrc.startsWith('//WATH_VS_TILED\n')) {
    const idx = rawSrc.indexOf('\n//WATH_FS\n');
    if (idx > 0) {
      vsSrc = rawSrc.slice(16, idx);
      fsSrc = rawSrc.slice(idx + 11);
      isTiled = true;
    }
  } else if (rawSrc.startsWith('//WATH_VS\n')) {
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
  const uGbuf = gl.getUniformLocation(prog, 'u_gbuf');
  const uVis  = gl.getUniformLocation(prog, 'u_vis');
  const uSmap = gl.getUniformLocation(prog, 'u_smap');
  if (uGbuf || uVis || uSmap) {
    gl.useProgram(prog);
    if (uGbuf) gl.uniform1i(uGbuf, 0);
    if (uVis)  gl.uniform1i(uVis, 1);
    if (uSmap) gl.uniform1i(uSmap, 2);
  }
  return {
    prog,
    isTiled,
    uW: gl.getUniformLocation(prog, 'u_w'),
    uH: gl.getUniformLocation(prog, 'u_h'),
    uArg0: gl.getUniformLocation(prog, 'u_arg0'),
    uIo: gl.getUniformLocation(prog, 'u_io'),
    lastW: -1,
    lastH: -1,
    lastArg0: null,
    lastIoGen: -1,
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

  // Host state tables for WebAtherium browser platform syscalls (0x99..0xA6):
  // DOM handles, non-blocking HTTP fetch requests, and live WebSocket connections.
  const domNodes = new Map();
  let nextDomId = 1;
  const fetchReqs = new Map();
  let nextFetchId = 1;
  const wsConns = new Map();
  let nextWsId = 1;
  const BLOCKED_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'style']);

  function readAthStr(ptrRaw) {
    const p = Number(ptrRaw) >>> 0;
    if (p < 2 || p > memU8.byteLength) return '';
    let len = memDv.getUint16(p - 2, true);
    if (len === 0xFFFF && p >= 6) len = memDv.getUint32(p - 6, true);
    const end = Math.min(memU8.byteLength, p + len);
    return dec.decode(memU8.subarray(p, end));
  }
  function writeBytesBuf(bytes, dstRaw, capRaw) {
    const dst = Number(dstRaw) >>> 0;
    const cap = Number(capRaw) | 0;
    if (cap <= 0 || dst >= memU8.byteLength) return 0n;
    const avail = Math.min(cap, memU8.byteLength - dst);
    const n = Math.min(bytes.length, avail);
    memU8.set(bytes.subarray(0, n), dst);
    if (n < avail) memU8[dst + n] = 0;
    return BigInt(n);
  }
  function writeUtf8Buf(str, dstRaw, capRaw) {
    return writeBytesBuf(enc.encode(String(str)), dstRaw, capRaw);
  }
  function isSafeFetchUrl(urlStr) {
    if (!urlStr) return false;
    try {
      const u = new URL(urlStr, (typeof location !== 'undefined' && location.href) ? location.href : 'http://localhost/');
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (_) { return false; }
  }
  function isSafeWsUrl(urlStr) {
    if (!urlStr) return false;
    try {
      const u = new URL(urlStr, (typeof location !== 'undefined' && location.href) ? location.href : 'http://localhost/');
      return u.protocol === 'ws:' || u.protocol === 'wss:';
    } catch (_) { return false; }
  }

  const numDigits = new Uint8Array(24);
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
        // SYS_ARG_GET (0x2E) — zero-allocation integer & ASCII fast path for per-frame calls
        if (id === 0x2E) {
          const idx = Number(r0), dst = Number(r1) >>> 0, cap = Number(r2) >>> 0;
          if (idx < 0 || idx >= curArgs.length || cap === 0) return 0n;
          const v = curArgs[idx];
          if (typeof v === 'number') {
            let x = Math.trunc(v), pos = 0;
            if (x < 0) {
              if (pos < cap) u8[dst + pos++] = 45;
              x = -x;
            }
            if (x === 0) {
              if (pos < cap) u8[dst + pos++] = 48;
            } else {
              let dn = 0;
              while (x > 0 && dn < 24) {
                const q = Math.floor(x / 10);
                numDigits[dn++] = 48 + (x - q * 10);
                x = q;
              }
              while (dn > 0 && pos < cap) u8[dst + pos++] = numDigits[--dn];
            }
            if (pos < cap) u8[dst + pos] = 0;
            return pos < 65 ? BI[pos] : BigInt(pos);
          }
          const s = v;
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
          let entry = curStage.glPrograms.get(fnPc);
          if (entry === undefined) {
            entry = compileGpuProgram(gl, fragSrc);
            curStage.glPrograms.set(fnPc, entry);
            curStage.justCompiled = true;
          }
          if (!entry) return -1n;
          if (curStage.curTarget !== 0) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.disable(gl.DEPTH_TEST);
            gl.depthMask(false);
            gl.colorMask(true, true, true, true);
            if (curStage.visTex) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, curStage.visTex); }
            if (curStage.smapTex) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, curStage.smapTex); }
            curStage.curTarget = 0;
            curStage.lastW = -1;
          }
          if (curStage.cvGl.width !== w || curStage.cvGl.height !== h) {
            curStage.cvGl.width = w;
            curStage.cvGl.height = h;
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, w, h);
          } else if (curStage.lastW !== w || curStage.lastH !== h) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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
          if (curStage.curVao !== curStage.vao) {
            gl.bindVertexArray(curStage.vao);
            curStage.curVao = curStage.vao;
          }
          // Mobile TBDR (Adreno/Mali/Apple Metal) zero-DRAM-load hint before fullscreen overwrite
          if (curStage.invColor) gl.invalidateFramebuffer(gl.FRAMEBUFFER, curStage.invColor);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          curStage.lastW = w;
          curStage.lastH = h;
          return 0n;
        }
        // SYS_GPU_SET_BUF (0xA8): Generic RGBA32F GPU buffer texture upload (TEXTURE0 -> u_gbuf)
        //   R0=ptr, R1=n_vec4 | (dst_row << 32) | (flags << 48) (width=1024 texels)
        //   flags=0: rotate triple-buffered texture ring & upload at dst_row (backwards-compatible default)
        //   flags=1: upload dirty slice at dst_row into the CURRENT active ring slot
        //   flags=2: broadcast static slice at dst_row into ALL 3 ring slots (one-time scene load!)
        if (id === 0xA8) {
          if (!curStage || !curStage.gl || curStage.contextLost) return -1n;
          const ptr = Number(r0) >>> 0;
          const nVec4 = Number(r1 & 0xFFFFFFFFn) | 0;
          const dstRow = Number((r1 >> 32n) & 0xFFFFn) | 0;
          const bufFlags = Number((r1 >> 48n) & 0xFFFFn) | 0;
          if (nVec4 <= 0) return 0n;
          if (ptr + nVec4 * 16 > memBuf.byteLength) return -1n;
          const gl = curStage.gl;
          const rows = (nVec4 + 1023) >> 10;
          const needRows = dstRow + rows;
          if (!curStage.memF32 || curStage.memF32Buf !== memBuf) {
            curStage.memF32Buf = memBuf;
            curStage.memF32 = new Float32Array(memBuf);
          }
          const srcF32 = curStage.memF32;
          const baseF = ptr >>> 2;
          const fullRows = nVec4 >> 10;
          const rem = nVec4 & 1023;
          const ensureSlot = (s) => {
            let tex = curStage.gbufRing[s];
            if (!tex || needRows > curStage.gbufRows[s]) {
              if (tex) gl.deleteTexture(tex);
              tex = gl.createTexture();
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
              const allocRows = Math.max(needRows, 40);
              gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 1024, allocRows);
              curStage.gbufRing[s] = tex;
              curStage.gbufRows[s] = allocRows;
            } else {
              gl.bindTexture(gl.TEXTURE_2D, tex);
            }
          };
          const uploadSub = () => {
            if (fullRows > 0) {
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, dstRow, 1024, fullRows, gl.RGBA, gl.FLOAT, srcF32, baseF);
            }
            if (rem > 0) {
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, dstRow + fullRows, rem, 1, gl.RGBA, gl.FLOAT, srcF32, baseF + fullRows * 4096);
            }
          };
          gl.activeTexture(gl.TEXTURE0);
          if (bufFlags === 2) {
            for (let s = 0; s < 3; s++) {
              ensureSlot(s);
              uploadSub();
            }
            if (curStage.gbufRing[curStage.gbufIdx]) {
              gl.bindTexture(gl.TEXTURE_2D, curStage.gbufRing[curStage.gbufIdx]);
            }
          } else {
            const slot = (bufFlags === 1) ? curStage.gbufIdx : (curStage.gbufIdx = (curStage.gbufIdx + 1) % 3);
            ensureSlot(slot);
            uploadSub();
          }
          return 0n;
        }
        // SYS_GPU_SET_TARGET (0xA9): Generic offscreen render target switch
        //   R0=target_id (0=swapchain RGBA8, 1=R16UI+D16 vis FBO, 2=D24 PCF shadow FBO),
        //   R1=w, R2=h, R3=flags (bit0=clear)
        if (id === 0xA9) {
          if (!curStage || !curStage.gl || curStage.contextLost) return -1n;
          const tgt = Number(r0) | 0;
          let w = Number(r1) | 0, h = Number(r2) | 0;
          const flags = Number(r3) | 0;
          if (w <= 0 || h <= 0) return -1n;
          if (curStage.maxDim && (w > curStage.maxDim || h > curStage.maxDim)) {
            const sc = curStage.maxDim / Math.max(w, h);
            w = Math.max(16, (Math.floor(w * sc) & ~1));
            h = Math.max(16, (Math.floor(h * sc) & ~1));
          }
          const gl = curStage.gl;
          if (tgt === 0) {
            if (curStage.curTarget === 0 && curStage.lastW === w && curStage.lastH === h &&
                curStage.cvGl.width === w && curStage.cvGl.height === h) {
              return 0n;
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.disable(gl.DEPTH_TEST);
            gl.depthMask(false);
            gl.colorMask(true, true, true, true);
            if (curStage.cvGl.width !== w || curStage.cvGl.height !== h) {
              curStage.cvGl.width = w;
              curStage.cvGl.height = h;
            }
            gl.viewport(0, 0, w, h);
            if (curStage.visTex) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, curStage.visTex); }
            if (curStage.smapTex) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, curStage.smapTex); }
            curStage.curTarget = 0;
            curStage.lastW = w;
            curStage.lastH = h;
            return 0n;
          }
          if (tgt === 1) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, null);
            if (!curStage.visFbo || curStage.visW !== w || curStage.visH !== h) {
              if (curStage.visTex) gl.deleteTexture(curStage.visTex);
              if (curStage.visDrb) gl.deleteRenderbuffer(curStage.visDrb);
              if (curStage.visFbo) gl.deleteFramebuffer(curStage.visFbo);
              const vt = gl.createTexture();
              gl.bindTexture(gl.TEXTURE_2D, vt);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
              gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16UI, w, h);
              gl.bindTexture(gl.TEXTURE_2D, null);
              const drb = gl.createRenderbuffer();
              gl.bindRenderbuffer(gl.RENDERBUFFER, drb);
              gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
              const fbo = gl.createFramebuffer();
              gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
              gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, vt, 0);
              gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, drb);
              curStage.visTex = vt; curStage.visDrb = drb; curStage.visFbo = fbo;
              curStage.visW = w; curStage.visH = h;
            } else {
              gl.bindFramebuffer(gl.FRAMEBUFFER, curStage.visFbo);
            }
            gl.viewport(0, 0, w, h);
            gl.colorMask(true, true, true, true);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LESS);
            gl.depthMask(true);
            if (flags & 1) {
              gl.clearBufferuiv(gl.COLOR, 0, curStage.zeroU4);
              gl.clearDepth(1.0);
              gl.clear(gl.DEPTH_BUFFER_BIT);
            }
            curStage.curTarget = 1;
            return 0n;
          }
          if (tgt === 2) {
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, null);
            if (!curStage.sunFbo || curStage.sunW !== w || curStage.sunH !== h) {
              if (curStage.smapTex) gl.deleteTexture(curStage.smapTex);
              if (curStage.sunFbo) gl.deleteFramebuffer(curStage.sunFbo);
              const st = gl.createTexture();
              gl.bindTexture(gl.TEXTURE_2D, st);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LESS);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
              gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
              gl.bindTexture(gl.TEXTURE_2D, null);
              const fbo = gl.createFramebuffer();
              gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
              gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, st, 0);
              gl.drawBuffers([gl.NONE]);
              gl.readBuffer(gl.NONE);
              curStage.smapTex = st; curStage.sunFbo = fbo;
              curStage.sunW = w; curStage.sunH = h;
            } else {
              gl.bindFramebuffer(gl.FRAMEBUFFER, curStage.sunFbo);
            }
            gl.viewport(0, 0, w, h);
            gl.colorMask(false, false, false, false);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LESS);
            gl.depthMask(true);
            if (flags & 1) {
              gl.clearDepth(1.0);
              gl.clear(gl.DEPTH_BUFFER_BIT);
            }
            curStage.curTarget = 2;
            return 0n;
          }
          return -1n;
        }
        // SYS_GPU_TILES_IO (0xA7), SYS_GPU_TILES_VIS (0xAA), SYS_GPU_TILES_DEPTH (0xAB):
        //   Generic instanced tile/impostor-quad WebGL2 dispatch
        //   R0=fn_pc, R1=w|(h<<16)|(flags<<32), R2=io_ptr, R3=tiles_ptr|(count<<32)
        //   Each instance is 24 bytes: vec4 clip_rect (f32 x4) + uvec2 meta (u32 x2)
        if (id === 0xA7 || id === 0xAA || id === 0xAB) {
          if (!curStage || !curStage.gl || curStage.contextLost) return -1n;
          const fnPc = Number(r0) >>> 0;
          let w = Number(r1 & 0xFFFFn) | 0;
          let h = Number((r1 >> 16n) & 0xFFFFn) | 0;
          const flags = Number((r1 >> 32n) & 0xFFFFn) | 0;
          const ioPtr = Number(r2) >>> 0;
          const tilesPtr = Number(r3 & 0xFFFFFFFFn) >>> 0;
          const count = Number((r3 >> 32n) & 0xFFFFFFFFn) | 0;
          if (w <= 0 || h <= 0) return -1n;
          if (count <= 0) return 0n;
          if (curStage.maxDim && (w > curStage.maxDim || h > curStage.maxDim)) {
            const sc = curStage.maxDim / Math.max(w, h);
            w = Math.max(16, (Math.floor(w * sc) & ~1));
            h = Math.max(16, (Math.floor(h * sc) & ~1));
          }
          const tileBytes = count * 24;
          if (tilesPtr + tileBytes > memBuf.byteLength) return -1n;
          const fragSrc = mod.gpuShaders.get(fnPc);
          if (!fragSrc) return -1n;
          const gl = curStage.gl;
          let entry = curStage.glPrograms.get(fnPc);
          if (entry === undefined) {
            entry = compileGpuProgram(gl, fragSrc);
            curStage.glPrograms.set(fnPc, entry);
            curStage.justCompiled = true;
          }
          if (!entry || !entry.isTiled) return -1n;
          if (id === 0xA7) {
            if (curStage.curTarget !== 0) {
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              gl.disable(gl.DEPTH_TEST);
              gl.depthMask(false);
              gl.colorMask(true, true, true, true);
              if (curStage.visTex) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, curStage.visTex); }
              if (curStage.smapTex) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, curStage.smapTex); }
              curStage.curTarget = 0;
              curStage.lastW = -1;
            }
            if (curStage.cvGl.width !== w || curStage.cvGl.height !== h) {
              curStage.cvGl.width = w;
              curStage.cvGl.height = h;
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              gl.viewport(0, 0, w, h);
            } else if (curStage.lastW !== w || curStage.lastH !== h) {
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              gl.viewport(0, 0, w, h);
            }
            if (curStage.cvGl.style.display !== 'block') curStage.cvGl.style.display = 'block';
            if (curStage.cv2d && curStage.cv2d.style.display !== 'none') curStage.cv2d.style.display = 'none';
          }
          const isFirst = (flags & 1) !== 0;
          if (isFirst) {
            curStage.ioGen++;
            if (id === 0xA7 && curStage.invColor) gl.invalidateFramebuffer(gl.FRAMEBUFFER, curStage.invColor);
          }
          if ((flags & 2) !== 0 && curStage.retainedVao && curStage.retainedVbo) {
            // Generic GPU-resident retained instance VBO path (0 bytes IPC when bit2=0 and already uploaded!)
            if (curStage.curVao !== curStage.retainedVao) {
              gl.bindVertexArray(curStage.retainedVao);
              curStage.curVao = curStage.retainedVao;
            }
            const needUpload = ((flags & 4) !== 0) || !curStage.retainedReady || curStage.retainedCount !== count || curStage.retainedPtr !== tilesPtr;
            if (needUpload) {
              if (curStage.curArrayBuf !== curStage.retainedVbo) {
                gl.bindBuffer(gl.ARRAY_BUFFER, curStage.retainedVbo);
                curStage.curArrayBuf = curStage.retainedVbo;
              }
              if (count > curStage.retainedCap) {
                curStage.retainedCap = Math.max(count, 8192);
                gl.bufferData(gl.ARRAY_BUFFER, curStage.retainedCap * 24, gl.DYNAMIC_DRAW);
              }
              gl.bufferSubData(gl.ARRAY_BUFFER, 0, u8, tilesPtr, tileBytes);
              curStage.retainedReady = true;
              curStage.retainedCount = count;
              curStage.retainedPtr = tilesPtr;
            }
          } else {
            const slot = curStage.tileSlot;
            const curVao = curStage.tileVaos[slot];
            if (curStage.curVao !== curVao) {
              gl.bindVertexArray(curVao);
              curStage.curVao = curVao;
            }
            const curVbo = curStage.tileVbos[slot];
            if (curStage.curArrayBuf !== curVbo) {
              gl.bindBuffer(gl.ARRAY_BUFFER, curVbo);
              curStage.curArrayBuf = curVbo;
            }
            if (curStage.tileOff + count > curStage.tileCap) {
              if (count * 2 > curStage.tileCap) {
                curStage.tileCap = count * 2;
                for (let s = 0; s < curStage.tileVbos.length; s++) {
                  gl.bindBuffer(gl.ARRAY_BUFFER, curStage.tileVbos[s]);
                  gl.bufferData(gl.ARRAY_BUFFER, curStage.tileCap * 24, gl.STREAM_DRAW);
                }
                gl.bindBuffer(gl.ARRAY_BUFFER, curVbo);
                curStage.curArrayBuf = curVbo;
              } else {
                gl.bufferData(gl.ARRAY_BUFFER, curStage.tileCap * 24, gl.STREAM_DRAW);
              }
              curStage.tileOff = 0;
            }
            const byteOff = curStage.tileOff * 24;
            gl.bufferSubData(gl.ARRAY_BUFFER, byteOff, u8, tilesPtr, tileBytes);
            if (curStage.tileLastOff[slot] !== byteOff) {
              gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, byteOff);
              gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_INT, 24, byteOff + 16);
              curStage.tileLastOff[slot] = byteOff;
            }
            curStage.tileOff += count;
          }
          if (curStage.curProg !== entry.prog) {
            gl.useProgram(entry.prog);
            curStage.curProg = entry.prog;
          }
          if (entry.lastW !== w) { if (entry.uW) gl.uniform1i(entry.uW, w); entry.lastW = w; }
          if (entry.lastH !== h) { if (entry.uH) gl.uniform1i(entry.uH, h); entry.lastH = h; }
          if (entry.uArg0 && entry.lastArg0 !== 0) { gl.uniform1i(entry.uArg0, 0); entry.lastArg0 = 0; }
          if (entry.uIo && entry.lastIoGen !== curStage.ioGen && ioPtr + 1024 <= memBuf.byteLength) {
            if (!curStage.ioView || curStage.ioBuf !== memBuf || curStage.ioPtr !== ioPtr) {
              curStage.ioBuf = memBuf;
              curStage.ioPtr = ioPtr;
              curStage.ioView = new Float32Array(memBuf, ioPtr, 256);
            }
            gl.uniform4fv(entry.uIo, curStage.ioView);
            entry.lastIoGen = curStage.ioGen;
          }
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
          if (id === 0xA7) {
            curStage.lastBackend = 'athre-gpu';
            curStage.lastW = w;
            curStage.lastH = h;
          }
          return 0n;
        }
        // --- Browser Storage Syscalls (0x99..0x9B): localStorage (0) & sessionStorage (1) ---
        if (id === 0x99) {
          try {
            const st = (Number(r0) === 1) ? sessionStorage : localStorage;
            st.setItem(readAthStr(r1), readAthStr(r2));
            return 0n;
          } catch (_) { return -1n; }
        }
        if (id === 0x9A) {
          try {
            const st = (Number(r0) === 1) ? sessionStorage : localStorage;
            const v = st.getItem(readAthStr(r1));
            if (v === null) return -1n;
            return writeUtf8Buf(v, r2, r3);
          } catch (_) { return -1n; }
        }
        if (id === 0x9B) {
          try {
            const st = (Number(r0) === 1) ? sessionStorage : localStorage;
            const k = readAthStr(r1);
            if (!k) st.clear(); else st.removeItem(k);
            return 0n;
          } catch (_) { return -1n; }
        }
        // --- DOM Manipulation Syscalls (0x9C..0x9F) ---
        if (id === 0x9C) {
          if (typeof document === 'undefined') return -1n;
          try {
            const el = document.querySelector(readAthStr(r0));
            if (!el) return 0n;
            const hid = nextDomId++;
            domNodes.set(hid, el);
            return BigInt(hid);
          } catch (_) { return -1n; }
        }
        if (id === 0x9D) {
          if (typeof document === 'undefined') return -1n;
          try {
            const tag = readAthStr(r0).toLowerCase().trim();
            if (!tag || !/^[a-z][a-z0-9-]*$/.test(tag) || BLOCKED_TAGS.has(tag)) return -1n;
            const el = document.createElement(tag);
            const ph = Number(r1) | 0;
            if (ph > 0) {
              const parent = domNodes.get(ph);
              if (parent) parent.appendChild(el);
            }
            const hid = nextDomId++;
            domNodes.set(hid, el);
            return BigInt(hid);
          } catch (_) { return -1n; }
        }
        if (id === 0x9E) {
          const el = domNodes.get(Number(r0) | 0);
          if (!el) return -1n;
          const op = Number(r1) | 0;
          const key = readAthStr(r2);
          const val = readAthStr(r3);
          try {
            if (op === 0) { el.textContent = val; }
            else if (op === 1) {
              const lk = key.toLowerCase().trim();
              if (!lk || lk.startsWith('on') || lk === 'srcdoc') return -1n;
              if ((lk === 'href' || lk === 'src' || lk === 'action') && /^\s*(javascript|data|vbscript):/i.test(val)) return -1n;
              el.setAttribute(key, val);
            }
            else if (op === 2) { el.style.setProperty(key, val); }
            else if (op === 3) { if (val) el.classList.add(val); }
            else if (op === 4) { if (val) el.classList.remove(val); }
            else if (op === 5) { if (val) el.classList.toggle(val); }
            else if (op === 6) { el.value = val; }
            else if (op === 7) { el.remove(); domNodes.delete(Number(r0) | 0); }
            else return -1n;
            return 0n;
          } catch (_) { return -1n; }
        }
        if (id === 0x9F) {
          const el = domNodes.get(Number(r0) | 0);
          if (!el) return -1n;
          const op = Number(r1) | 0;
          const txt = (op === 0) ? (el.textContent || '')
                    : (op === 1) ? String(el.value !== undefined ? el.value : '')
                    : (op === 2) ? (el.tagName || '')
                    : (op === 3) ? (el.className || '') : null;
          if (txt === null) return -1n;
          return writeUtf8Buf(txt, r2, r3);
        }
        // --- Non-Blocking HTTP Fetch Syscalls (0xA0..0xA2) ---
        if (id === 0xA0) {
          if (typeof fetch !== 'function') return -1n;
          const method = (readAthStr(r0) || 'GET').toUpperCase();
          const url = readAthStr(r1);
          const body = readAthStr(r2);
          const hdrsRaw = readAthStr(r3);
          if (!isSafeFetchUrl(url)) return -1n;
          const reqId = nextFetchId++;
          const rec = { status: 0, bytes: null, done: false, err: false };
          fetchReqs.set(reqId, rec);
          const init = { method };
          if (hdrsRaw) {
            const h = {};
            for (const line of hdrsRaw.split(/\r?\n/)) {
              const ci = line.indexOf(':');
              if (ci > 0) h[line.slice(0, ci).trim()] = line.slice(ci + 1).trim();
            }
            init.headers = h;
          }
          if (body && method !== 'GET' && method !== 'HEAD') init.body = body;
          fetch(url, init).then(async (resp) => {
            rec.status = resp.status || 200;
            const ab = await resp.arrayBuffer();
            rec.bytes = new Uint8Array(ab);
            rec.done = true;
          }).catch(() => {
            rec.err = true;
            rec.done = true;
          });
          return BigInt(reqId);
        }
        if (id === 0xA1) {
          const rec = fetchReqs.get(Number(r0) | 0);
          if (!rec) return -1n;
          if (!rec.done) return 0n;
          if (rec.err) return -1n;
          return BigInt(rec.status);
        }
        if (id === 0xA2) {
          const rid = Number(r0) | 0;
          const rec = fetchReqs.get(rid);
          if (!rec || !rec.done || rec.err || !rec.bytes) return -1n;
          const n = writeBytesBuf(rec.bytes, r1, r2);
          if (Number(r3) !== 0) fetchReqs.delete(rid);
          return n;
        }
        // --- WebSocket Syscalls (0xA3..0xA6) ---
        if (id === 0xA3) {
          if (typeof WebSocket !== 'function') return -1n;
          const url = readAthStr(r0);
          const proto = readAthStr(r1);
          if (!isSafeWsUrl(url)) return -1n;
          try {
            const ws = proto ? new WebSocket(url, proto) : new WebSocket(url);
            ws.binaryType = 'arraybuffer';
            const wid = nextWsId++;
            const entry = { ws, queue: [] };
            ws.onmessage = (ev) => {
              if (entry.queue.length >= 64) entry.queue.shift();
              if (typeof ev.data === 'string') entry.queue.push(enc.encode(ev.data));
              else if (ev.data instanceof ArrayBuffer) entry.queue.push(new Uint8Array(ev.data));
            };
            wsConns.set(wid, entry);
            return BigInt(wid);
          } catch (_) { return -1n; }
        }
        if (id === 0xA4) {
          const entry = wsConns.get(Number(r0) | 0);
          if (!entry) return -1n;
          return BigInt(entry.ws.readyState);
        }
        if (id === 0xA5) {
          const entry = wsConns.get(Number(r0) | 0);
          if (!entry || entry.ws.readyState !== 1) return -1n;
          try {
            const binPtr = Number(r2) >>> 0;
            const binLen = Number(r3) | 0;
            if (binLen > 0) {
              entry.ws.send(memU8.slice(binPtr, Math.min(memU8.byteLength, binPtr + binLen)));
            } else {
              entry.ws.send(readAthStr(r1));
            }
            return 0n;
          } catch (_) { return -1n; }
        }
        if (id === 0xA6) {
          const wid = Number(r0) | 0;
          const entry = wsConns.get(wid);
          if (!entry) return -1n;
          if (Number(r3) !== 0) {
            try { entry.ws.close(1000); } catch (_) {}
            wsConns.delete(wid);
            return 0n;
          }
          if (entry.queue.length === 0) return -2n; // EAGAIN (empty)
          const msg = entry.queue.shift();
          return writeBytesBuf(msg, r1, r2);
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
    parts: '15',
    noise: '1',
    res: isSmallMobile ? '1' : '2', // 720p default on mobile phones (60 FPS + low heat), 1080p on desktop
    userPickedRes: false,
    backend: '1',  // default: GPU WebGL2 (.athbin -> GLSL ES 3.00), auto-falls back to CPU Wasm if unavailable
    lowLatency: true, // Direct zero-copy WebGL2 Reflex + raw unadjusted Pointer Lock camera
    touchPad: isCoarsePointer,
    theme: (() => { try { return localStorage.getItem('ath_theme') || 'auto'; } catch (_) { return 'auto'; } })(),
    hashInput: 'Atherium v0.31.0',
  };
  applyTheme(state.theme);

  const metaLine = `${app.meta.crc32_hex}|${app.meta.total_bytes}|${app.meta.wasm_bytes}|${app.meta.athbin_bytes}|${app.meta.mem_pages}|${app.meta.boot_ms}|${app.meta.gpu_shader_count}`;
  // User free-fly camera (ATHRE 3D). mode 0 = auto orbit, 1 = WASD + look free-fly / spin stress.
  const cam = { mode: 0, ex: 0, ey: 2.65, ez: 7.8, yaw: Math.PI, pitch: -0.20, animate: false, spin: false, spinT: 0, frozenTick: 0 };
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
        if (activeStage.timerRing) {
          for (let i = 0; i < activeStage.timerRing.length; i++) {
            const slot = activeStage.timerRing[i];
            if (slot && slot.q) { try { gl.deleteQuery(slot.q); } catch (_) {} slot.q = null; }
          }
          activeStage.timerHead = 0;
          activeStage.timerTail = 0;
          activeStage.timerCount = 0;
        }
        if (activeStage.timerPool) {
          for (const q of activeStage.timerPool) { try { gl.deleteQuery(q); } catch (_) {} }
          activeStage.timerPool.length = 0;
        }
        if (activeStage.reflex && activeStage.reflex.syncs) {
          while (activeStage.reflex.syncs.length > 0) gl.deleteSync(activeStage.reflex.syncs.pop());
        }
        if (activeStage.gbufRing) {
          for (const t of activeStage.gbufRing) if (t) gl.deleteTexture(t);
          activeStage.gbufRing = [null, null, null];
        }
        if (activeStage.visTex) gl.deleteTexture(activeStage.visTex);
        if (activeStage.visDrb) gl.deleteRenderbuffer(activeStage.visDrb);
        if (activeStage.visFbo) gl.deleteFramebuffer(activeStage.visFbo);
        if (activeStage.smapTex) gl.deleteTexture(activeStage.smapTex);
        if (activeStage.sunFbo) gl.deleteFramebuffer(activeStage.sunFbo);
        if (activeStage.tileVbos) {
          for (const b of activeStage.tileVbos) if (b) gl.deleteBuffer(b);
          activeStage.tileVbos = [];
        }
        if (activeStage.tileVaos) {
          for (const va of activeStage.tileVaos) if (va) gl.deleteVertexArray(va);
          activeStage.tileVaos = [];
        }
        if (activeStage.retainedVbo) gl.deleteBuffer(activeStage.retainedVbo);
        if (activeStage.retainedVao) gl.deleteVertexArray(activeStage.retainedVao);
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
      activeStage.frameSeq = 0;
      if (activeStage.reflex) {
        activeStage.reflex.hasRealTimer = false;
        activeStage.reflex.realGpuMs = 0;
        if (activeStage.reflex.syncs && activeStage.gl) {
          while (activeStage.reflex.syncs.length > 0) { try { activeStage.gl.deleteSync(activeStage.reflex.syncs.pop()); } catch (_) {} }
        }
      }
      if (activeStage.timerRing && activeStage.gl) {
        for (let i = 0; i < activeStage.timerRing.length; i++) {
          const slot = activeStage.timerRing[i];
          if (slot && slot.q) { try { activeStage.gl.deleteQuery(slot.q); } catch (_) {} slot.q = null; }
        }
        activeStage.timerHead = 0;
        activeStage.timerTail = 0;
        activeStage.timerCount = 0;
      }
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
    root.querySelectorAll('[data-wath-action="toggle-spin"]').forEach((b) => {
      b.classList.toggle('active', cam.spin);
    });
    root.querySelectorAll('[data-wath-action="toggle-ll"]').forEach((b) => {
      b.classList.toggle('active', state.lowLatency);
    });
    root.querySelectorAll('[data-wath-action="toggle-pad"]').forEach((b) => {
      b.classList.toggle('active', state.touchPad);
    });
    root.querySelectorAll('[data-wath-parts]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-wath-parts') === state.parts);
    });
    root.querySelectorAll('[data-wath-noise]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-wath-noise') === state.noise);
    });
    const scaleRow = document.getElementById('wath-scale-row');
    if (scaleRow) scaleRow.style.display = (state.demo === '0') ? '' : 'none';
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
    // - alpha: true avoids ANGLE/Mesa RGB8 alpha-emulation blit (saves ~3.5 ms/frame at 4K on Intel/Mesa!)
    //   and unlocks hardware DMA-BUF zero-copy scanout (all ATHRE shaders output opaque alpha = 1.0)
    // - desynchronized: false keeps strict VSync frame pacing with zero tearing/overlay-demotion hitches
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
      const tcap = 32768;
      const tvas = [g.createVertexArray(), g.createVertexArray(), g.createVertexArray()];
      const tbs = [g.createBuffer(), g.createBuffer(), g.createBuffer()];
      for (let s = 0; s < 3; s++) {
        g.bindVertexArray(tvas[s]);
        g.bindBuffer(g.ARRAY_BUFFER, tbs[s]);
        g.bufferData(g.ARRAY_BUFFER, tcap * 24, g.STREAM_DRAW);
        g.enableVertexAttribArray(0);
        g.vertexAttribPointer(0, 4, g.FLOAT, false, 24, 0);
        g.vertexAttribDivisor(0, 1);
        g.enableVertexAttribArray(1);
        g.vertexAttribIPointer(1, 2, g.UNSIGNED_INT, 24, 16);
        g.vertexAttribDivisor(1, 1);
      }
      const rcap = 8192;
      const rvao = g.createVertexArray();
      const rvbo = g.createBuffer();
      g.bindVertexArray(rvao);
      g.bindBuffer(g.ARRAY_BUFFER, rvbo);
      g.bufferData(g.ARRAY_BUFFER, rcap * 24, g.DYNAMIC_DRAW);
      g.enableVertexAttribArray(0);
      g.vertexAttribPointer(0, 4, g.FLOAT, false, 24, 0);
      g.vertexAttribDivisor(0, 1);
      g.enableVertexAttribArray(1);
      g.vertexAttribIPointer(1, 2, g.UNSIGNED_INT, 24, 16);
      g.vertexAttribDivisor(1, 1);
      g.bindVertexArray(v);
      return { vao: v, tileVaos: tvas, tileVbos: tbs, tileCap: tcap, retainedVao: rvao, retainedVbo: rvbo, retainedCap: rcap };
    };
    let vao = null, tileVaos = [], tileVbos = [], tileCap = 32768, retainedVao = null, retainedVbo = null, retainedCap = 8192;
    let maxDim = 4096;
    let timerExt = null;
    if (gl) {
      const gs = initGlState(gl);
      vao = gs.vao; tileVaos = gs.tileVaos; tileVbos = gs.tileVbos; tileCap = gs.tileCap;
      retainedVao = gs.retainedVao; retainedVbo = gs.retainedVbo; retainedCap = gs.retainedCap;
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
    const isMobileTbdr = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    const stage = {
      ctx2d, cv2d, gl, cvGl, vao, tileVaos, tileVbos, tileSlot: 0, tileCap, tileOff: 0, tileLastOff: [0, 0, 0],
      retainedVao, retainedVbo, retainedCap, retainedReady: false, retainedCount: 0, retainedPtr: -1,
      curVao: vao, curArrayBuf: null, ioGen: 0, maxDim, contextLost: false,
      curTarget: 0, gbufRing: [null, null, null], gbufRows: [0, 0, 0], gbufIdx: 2, memF32Buf: null, memF32: null,
      visFbo: null, visTex: null, visDrb: null, visW: 0, visH: 0, zeroU4: new Uint32Array(4),
      sunFbo: null, smapTex: null, sunW: 0, sunH: 0,
      timerExt, timerPool: [], timerRing: [{ q: null, frame: 0 }, { q: null, frame: 0 }], timerHead: 0, timerTail: 0, timerCount: 0, timerScheduled: false, frameSeq: 0,
      invColor: (isMobileTbdr && gl && typeof gl.invalidateFramebuffer === 'function') ? [gl.COLOR] : null,
      reflex: { syncs: [], realGpuMs: 0, hasRealTimer: false },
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
    // Pre-allocated packed frame arg tuples (zero per-frame array allocation, pure Smi integers):
    //   Orbit: ['f', cfg, tick_m] (3 args -> skips all 5 camera syscalls)
    //   Fly:   ['f', cfg, tick_m, ex, ey, ez, yaw, pitch] (8 args -> 100% register-passed)
    const frameArgsOrbit = ['f', 0, 0];
    const frameArgsFly   = ['f', 0, 0, 0, 0, 0, 0, 0];

    // --- Free-Fly WASD + Mouse/Touch Look camera control (ATHRE 3D) ---
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const takeControl = () => {
      if (cam.spin) {
        cam.spin = false;
        cam.frozenTick = frameTick;
        syncCanvasPills();
      }
      if (cam.mode === 0) {
        const t = frameTick * 0.025;
        const np = Number(state.parts) || 15;
        if (np > 15) {
          const orbR = np <= 256 ? 13.0 : (np <= 1024 ? 18.0 : (np <= 2048 ? 22.0 : (np <= 4000 ? 26.0 : 31.0)));
          const orbY = np <= 256 ? 4.4  : (np <= 1024 ? 5.8  : (np <= 2048 ? 7.0  : (np <= 4000 ? 8.4  : 10.2)));
          cam.ex = Math.sin(t * 0.36) * orbR;
          cam.ey = orbY + Math.sin(t * 0.28) * 1.6;
          cam.ez = Math.cos(t * 0.36) * orbR;
          const dx = -cam.ex, dy = 1.6 - cam.ey, dz = -cam.ez;
          cam.yaw = Math.atan2(dx, dz);
          cam.pitch = Math.atan2(dy, Math.hypot(dx, dz));
        } else {
          cam.ex = Math.sin(t * 0.42) * 7.8;
          cam.ey = 2.65 + Math.sin(t * 0.35) * 0.55;
          cam.ez = Math.cos(t * 0.42) * 7.8;
          const dx = -cam.ex, dy = 1.05 - cam.ey, dz = -cam.ez;
          cam.yaw = Math.atan2(dx, dz);
          cam.pitch = Math.atan2(dy, Math.hypot(dx, dz));
        }
        cam.frozenTick = frameTick;
        cam.mode = 1;
      }
    };
    const returnAuto = () => {
      if (!cam.animate && !cam.spin && cam.mode === 1) frameTick = cam.frozenTick;
      cam.spin = false;
      cam.mode = 0;
      syncCanvasPills();
    };
    const dolly = (distDelta) => {
      const cp = Math.cos(cam.pitch);
      const scale = (Number(state.parts) > 15) ? 1.8 : 1.0;
      cam.ex += Math.sin(cam.yaw) * cp * distDelta * scale;
      cam.ey = clamp(cam.ey + Math.sin(cam.pitch) * distDelta * scale, 0.24, 34.0);
      cam.ez += Math.cos(cam.yaw) * cp * distDelta * scale;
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
        for (let i = 0; i < stage.timerRing.length; i++) stage.timerRing[i].q = null;
        stage.timerHead = 0;
        stage.timerTail = 0;
        stage.timerCount = 0;
        stage.timerPool.length = 0;
        stage.glPrograms.clear();
        stage.curProg = null;
        stage.vao = null;
        stage.tileVaos = [];
        stage.tileVbos = [];
        stage.tileSlot = 0;
        stage.tileLastOff = [0, 0, 0];
        stage.retainedVao = null;
        stage.retainedVbo = null;
        stage.retainedReady = false;
        stage.retainedCount = 0;
        stage.curVao = null;
        stage.curArrayBuf = null;
        stage.tileOff = 0;
        stage.curTarget = 0;
        stage.gbufRing = [null, null, null]; stage.gbufRows = [0, 0, 0]; stage.gbufIdx = 2;
        stage.visFbo = null; stage.visTex = null; stage.visDrb = null; stage.visW = 0; stage.visH = 0;
        stage.sunFbo = null; stage.smapTex = null; stage.sunW = 0; stage.sunH = 0;
        stage.reflex.syncs.length = 0;
        if (fpsEl) fpsEl.textContent = 'WebGL2 context paused (restoring on return)...';
      };
      onCtxRestored = () => {
        if (!stage.gl) return;
        const gs = initGlState(stage.gl);
        stage.vao = gs.vao;
        stage.tileVaos = gs.tileVaos;
        stage.tileVbos = gs.tileVbos;
        stage.tileSlot = 0;
        stage.tileCap = gs.tileCap;
        stage.tileLastOff = [0, 0, 0];
        stage.retainedVao = gs.retainedVao;
        stage.retainedVbo = gs.retainedVbo;
        stage.retainedCap = gs.retainedCap;
        stage.retainedReady = false;
        stage.retainedCount = 0;
        stage.curVao = gs.vao;
        stage.curArrayBuf = null;
        stage.tileOff = 0;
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
        if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (_) {} }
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

    const ptrCleanups = [];
    stage.cleanupKeys = () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisChange);
      if (visObs) { visObs.disconnect(); visObs = null; }
      if (cvGl && onCtxLost) cvGl.removeEventListener('webglcontextlost', onCtxLost);
      if (cvGl && onCtxRestored) cvGl.removeEventListener('webglcontextrestored', onCtxRestored);
      for (let i = 0; i < ptrCleanups.length; i++) ptrCleanups[i]();
      ptrCleanups.length = 0;
      if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (_) {} }
      keys.clear();
    };

    // Instant 1:1 raw hardware camera input:
    // - Desktop mouse hold-drag engages Pointer Lock ({ unadjustedMovement: true }) so the cursor stays
    //   locked in place with zero OS acceleration or edge clipping, releasing right back in place on mouseup/Esc.
    // - Seamless clientX/clientY fallback during async lock transition or Chromium's brief re-lock cooldown.
    // - Mobile/touch keeps multi-touch drag look, 2-finger pinch dolly, and double-tap reset intact.
    const bindCanvasPointer = (cv) => {
      if (!cv) return;
      const ptrs = new Map();
      let pinchD = 0;
      let lastTap = 0;
      let lastRawT = 0;
      let mouseDragging = false;
      let hasMousePos = false;
      let lastMouseX = 0;
      let lastMouseY = 0;
      let wasLocked = false;
      const singleEv = [null];

      const releaseMouseDrag = () => {
        const locked = (document.pointerLockElement === cv);
        if (!mouseDragging && !locked) return;
        mouseDragging = false;
        hasMousePos = false;
        cv.classList.remove('dragging');
        if (locked) {
          try { document.exitPointerLock(); } catch (_) {}
        }
      };

      const onLockChange = () => {
        const locked = (document.pointerLockElement === cv);
        if (locked) {
          wasLocked = true;
          if (!mouseDragging) {
            try { document.exitPointerLock(); } catch (_) {}
            return;
          }
          cv.classList.add('dragging');
        } else if (wasLocked) {
          wasLocked = false;
          mouseDragging = false;
          hasMousePos = false;
          cv.classList.remove('dragging');
        }
      };

      const applyMouseMove = (e, isRaw) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        const locked = (document.pointerLockElement === cv);
        if (!locked && !mouseDragging) return;
        if (e.isTrusted && mouseDragging && typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
          releaseMouseDrag();
          return;
        }
        const now = performance.now();
        if (!isRaw && now - lastRawT < 100) return;
        const samples = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : null;
        let list = samples;
        if (!list || list.length === 0) { singleEv[0] = e; list = singleEv; }
        let totDx = 0, totDy = 0;
        if (locked) {
          for (let i = 0; i < list.length; i++) {
            const ev = list[i];
            const mx = ev.movementX || 0;
            const my = ev.movementY || 0;
            // Guard Chromium/XWayland single-frame synthetic warp spike on Pointer Lock engage
            if (Math.abs(mx) > 350 || Math.abs(my) > 350) continue;
            totDx += mx;
            totDy += my;
          }
        } else {
          for (let i = 0; i < list.length; i++) {
            const ev = list[i];
            if (!hasMousePos) {
              lastMouseX = ev.clientX;
              lastMouseY = ev.clientY;
              hasMousePos = true;
              continue;
            }
            totDx += ev.clientX - lastMouseX;
            totDy += ev.clientY - lastMouseY;
            lastMouseX = ev.clientX;
            lastMouseY = ev.clientY;
          }
        }
        if (isRaw && (totDx !== 0 || totDy !== 0)) lastRawT = now;
        if (totDx !== 0 || totDy !== 0) {
          cam.yaw -= totDx * 0.0056;
          cam.pitch = clamp(cam.pitch - totDy * 0.0050, -1.45, 1.45);
        }
        if (!isRaw) e.preventDefault();
      };

      const onDocRaw = (e) => applyMouseMove(e, true);
      const onDocMove = (e) => applyMouseMove(e, false);
      const onWinMouseUp = (e) => { if (e.button === 0) releaseMouseDrag(); };
      const onWinBlur = () => { releaseMouseDrag(); };

      document.addEventListener('pointerlockchange', onLockChange);
      if ('onpointerrawupdate' in window) {
        document.addEventListener('pointerrawupdate', onDocRaw);
      }
      document.addEventListener('pointermove', onDocMove);
      window.addEventListener('mouseup', onWinMouseUp);
      window.addEventListener('blur', onWinBlur);
      ptrCleanups.push(() => {
        releaseMouseDrag();
        document.removeEventListener('pointerlockchange', onLockChange);
        if ('onpointerrawupdate' in window) {
          document.removeEventListener('pointerrawupdate', onDocRaw);
        }
        document.removeEventListener('pointermove', onDocMove);
        window.removeEventListener('mouseup', onWinMouseUp);
        window.removeEventListener('blur', onWinBlur);
      });

      const blockGesture = (e) => { if (state.demo === '0') e.preventDefault(); };
      cv.addEventListener('gesturestart', blockGesture, { passive: false });
      cv.addEventListener('gesturechange', blockGesture, { passive: false });
      cv.addEventListener('pointerdown', (e) => {
        if (state.demo !== '0') return;
        if (e.pointerType === 'mouse') {
          if (e.button !== 0) return;
          mouseDragging = true;
          lastMouseX = e.clientX;
          lastMouseY = e.clientY;
          hasMousePos = true;
          cv.classList.add('dragging');
          takeControl();
          // Skip Pointer Lock on double-click so dblclick reset stays instant and avoids lock cooldown
          if (e.detail <= 1 && typeof cv.requestPointerLock === 'function' && document.pointerLockElement !== cv) {
            try {
              const p = cv.requestPointerLock({ unadjustedMovement: true });
              if (p && typeof p.catch === 'function') {
                p.catch(() => {
                  if (!mouseDragging || document.pointerLockElement === cv) return;
                  try {
                    const p2 = cv.requestPointerLock();
                    if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
                  } catch (_) {}
                });
              }
            } catch (_) {
              try {
                const p2 = cv.requestPointerLock();
                if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
              } catch (_2) {}
            }
          }
          e.preventDefault();
          return;
        }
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
      const applyTouchMove = (e) => {
        if (e.pointerType === 'mouse') return;
        const p = ptrs.get(e.pointerId);
        if (!p) return;
        const samples = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : null;
        let list = samples;
        if (!list || list.length === 0) { singleEv[0] = e; list = singleEv; }
        let totDx = 0, totDy = 0;
        for (let i = 0; i < list.length; i++) {
          const ev = list[i];
          totDx += ev.clientX - p.x;
          totDy += ev.clientY - p.y;
          p.x = ev.clientX;
          p.y = ev.clientY;
        }
        if (ptrs.size === 1) {
          cam.yaw -= totDx * 0.0056;
          cam.pitch = clamp(cam.pitch - totDy * 0.0050, -1.45, 1.45);
        } else if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchD > 0 && d > 0) dolly((d - pinchD) * 0.025);
          pinchD = d;
        }
        e.preventDefault();
      };
      cv.addEventListener('pointermove', applyTouchMove);
      const endPtr = (e) => {
        if (e.pointerType === 'mouse') {
          if (e.type === 'pointerup' && e.button === 0) releaseMouseDrag();
          return;
        }
        ptrs.delete(e.pointerId);
        pinchD = 0;
        if (ptrs.size === 0 && !mouseDragging) cv.classList.remove('dragging');
      };
      cv.addEventListener('pointerup', endPtr);
      cv.addEventListener('pointercancel', endPtr);
      cv.addEventListener('wheel', (e) => {
        if (state.demo !== '0') return;
        e.preventDefault();
        takeControl();
        dolly(-e.deltaY * 0.0055);
      }, { passive: false });
      cv.addEventListener('dblclick', () => { releaseMouseDrag(); returnAuto(); });
      cv.addEventListener('pointerup', (e) => {
        if (e.pointerType !== 'touch') return;
        const now = performance.now();
        if (now - lastTap < 300) returnAuto();
        lastTap = now;
      });
    };
    bindCanvasPointer(cvGl);
    bindCanvasPointer(cv2d);

    // Off-rAF sampled EXT_disjoint_timer_query_webgl2 helpers:
    // NEVER called inside rAF before draw submission (zero synchronous GPU-IPC stalls before BeginMainFrame!).
    // Scheduled asynchronously via setTimeout(0) once per 750ms HUD report window AFTER swapchain submission.
    const drainGpuTimers = () => {
      stage.timerScheduled = false;
      const g = stage.gl, ext = stage.timerExt, rf = stage.reflex;
      if (!g || !ext || stage.contextLost || activeStage !== stage || stage.timerCount === 0) return;
      let checkedDisjoint = false, disjoint = false;
      while (stage.timerCount > 0) {
        const slot = stage.timerRing[stage.timerHead];
        if (stage.frameSeq - slot.frame < 6) break;
        const q = slot.q;
        if (!q || !g.getQueryParameter(q, g.QUERY_RESULT_AVAILABLE)) break;
        if (!checkedDisjoint) {
          disjoint = g.getParameter(ext.GPU_DISJOINT_EXT);
          checkedDisjoint = true;
        }
        slot.q = null;
        stage.timerHead = (stage.timerHead + 1) & 1;
        stage.timerCount--;
        if (!disjoint) {
          const ns = g.getQueryParameter(q, g.QUERY_RESULT);
          if (ns > 0 && ns < 200e6) {
            const ms = ns * 1e-6;
            rf.realGpuMs = rf.hasRealTimer ? (rf.realGpuMs * 0.55 + ms * 0.45) : ms;
            rf.hasRealTimer = true;
          }
        }
        if (stage.timerPool.length < 4) stage.timerPool.push(q);
        else g.deleteQuery(q);
      }
    };
    const invokeTimed3D = (args) => {
      const g = stage.gl, ext = stage.timerExt;
      const seq = stage.frameSeq++;
      // GPU timer queries can serialize the pipeline / demote zero-copy scanout on Intel+ANGLE: keep them rare.
      const sampleThis = ((seq % 90) === 0);
      if (sampleThis && g && ext && !stage.contextLost && stage.timerCount < 2) {
        const q = stage.timerPool.length > 0 ? stage.timerPool.pop() : g.createQuery();
        g.beginQuery(ext.TIME_ELAPSED_EXT, q);
        app.invokeFrame(args, stage);
        g.endQuery(ext.TIME_ELAPSED_EXT);
        const slot = stage.timerRing[stage.timerTail];
        slot.q = q;
        slot.frame = seq;
        stage.timerTail = (stage.timerTail + 1) & 1;
        stage.timerCount++;
      } else {
        app.invokeFrame(args, stage);
      }
    };

    let lastRafT = 0;

    // Strictly monotonic, BeginMainFrame-aligned rAF loop:
    // - Opaque alpha:false swapchain (zero 4K Viz alpha-blend overhead, zero FBO blur, zero time reversal)
    // - True Zero-Queue Reflex: sub-ms pointerrawupdate/getCoalescedEvents + unadjusted Pointer Lock,
    //   atomic end-of-rAF swapchain commit (zero split gl.flush() or pre-draw GPU-IPC timer stalls!)
    const step = (rafTs) => {
      rafId = 0;
      if ((cvGl && !cvGl.isConnected) && (cv2d && !cv2d.isConnected)) { stopAnim(); return; }
      if (!isActiveVisible()) return;
      const t0 = performance.now();
      const dtSec = lastRafT ? Math.min(0.05, Math.max(0.001, (rafTs - lastRafT) * 0.001)) : (1 / 60);
      lastRafT = rafTs;

      // Continuous 360° Camera Spin Stress Test (tests aggressive yaw/pitch rotation + dolly + live 3D OBB spin!)
      if (state.demo === '0' && cam.spin) {
        cam.mode = 1;
        cam.spinT += dtSec;
        const np = Number(state.parts) || 15;
        const baseR = np <= 15 ? 6.8 : (np <= 256 ? 9.5 : (np <= 1024 ? 13.0 : (np <= 2048 ? 16.0 : (np <= 4000 ? 19.0 : 23.0))));
        const baseY = np <= 15 ? 2.4 : (np <= 256 ? 3.8 : (np <= 1024 ? 4.8  : (np <= 2048 ? 5.8  : (np <= 4000 ? 6.8  : 8.2))));
        const r = baseR * (0.72 + 0.24 * Math.sin(cam.spinT * 0.65));
        const orbA = cam.spinT * 0.55;
        cam.ex = Math.sin(orbA) * r;
        cam.ez = Math.cos(orbA) * r;
        cam.ey = baseY + Math.sin(cam.spinT * 0.85) * (np <= 15 ? 0.8 : 1.5);
        cam.yaw += dtSec * 1.45;
        cam.pitch = -0.22 + Math.sin(cam.spinT * 0.95) * 0.16;
      }

      // Frame-rate-independent WASD + dual-thumb Touch Pad fly motion
      if (state.demo === '0' && cam.mode === 1 && !cam.spin && (keys.size > 0 || touchMove.x || touchMove.y || touchMove.up || touchMove.down)) {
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
            const baseSp = (Number(state.parts) > 15) ? 9.5 : 5.4;
            const sp = (baseSp * Math.min(1.0, ml) * dtSec) / ml;
            cam.ex += mx * sp;
            cam.ey = clamp(cam.ey + my * sp, 0.24, 34.0);
            cam.ez += mz * sp;
          }
        }
      }

      const isPaused3d = (state.demo === '0' && cam.mode === 1 && !cam.animate && !cam.spin);
      if (!isPaused3d) frameTick += dtSec * 60.0;

      const useReflex3D = (state.lowLatency && state.demo === '0' && state.backend === '1' && stage.gl && !stage.contextLost);
      const rf = stage.reflex;

      stage.justCompiled = false;
      if (stage.tileVbos && stage.tileVbos.length > 0) {
        stage.tileSlot = (stage.tileSlot + 1) % stage.tileVbos.length;
        stage.tileOff = 0;
      }
      const activeTick = isPaused3d ? cam.frozenTick : frameTick;
      const tickMm = Math.round(activeTick * 1000);
      const cm = (cam.mode ? 1 : 0) | (cam.animate ? 2 : 0);
      const cfg = ((Number(state.demo) | 0) & 15)
        | (((Number(state.res) | 0) & 7) << 4)
        | (((Number(state.backend) | 0) & 1) << 7)
        | ((cm & 15) << 8)
        | (((Number(state.noise) | 0) & 7) << 12)
        | (((Number(state.parts) | 0) & 32767) << 16);
      let activeArgs;
      if (cam.mode) {
        frameArgsFly[1] = cfg;
        frameArgsFly[2] = tickMm;
        frameArgsFly[3] = Math.round(cam.ex * 10000);
        frameArgsFly[4] = Math.round(cam.ey * 10000);
        frameArgsFly[5] = Math.round(cam.ez * 10000);
        frameArgsFly[6] = Math.round(cam.yaw * 100000);
        frameArgsFly[7] = Math.round(cam.pitch * 100000);
        activeArgs = frameArgsFly;
      } else {
        frameArgsOrbit[1] = cfg;
        frameArgsOrbit[2] = tickMm;
        activeArgs = frameArgsOrbit;
      }
      if (state.demo === '0' && state.backend === '1') {
        invokeTimed3D(activeArgs);
      } else {
        app.invokeFrame(activeArgs, stage);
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
        const drawn = Math.max(1, fpsFrames);
        const fps = Math.round((fpsFrames * 1000) / dt);
        const frameMs = dt / drawn;
        const cpuMs = stage.cpuMsSum / drawn;
        const mpix = ((stage.lastW * stage.lastH * fpsFrames) / (dt * 1000)).toFixed(0);
        const dimTag = (stage.lastW === 3840) ? '3840x2160 (4K UHD)'
                     : (stage.lastW === 1920) ? '1920x1080 (1080p)'
                     : (stage.lastW === 1280) ? '1280x720 (720p)'
                     : `${stage.lastW}x${stage.lastH}`;
        const llTag = (useReflex3D ? ' · Reflex' : '') + (cam.spin ? ' · Spin' : '');
        const np = Number(state.parts) || 15;
        const partsTag = (state.demo === '0')
          ? ((np > 15) ? ` · ${np} parts (5-Bounce VisBuf + Jump-DDA · OBB Rot)` : ' · 15 parts (6-Bounce Mirror PBR)')
          : '';
        const gpuTag = ((rf.hasRealTimer && stage.lastBackend === 'athre-gpu') ? ` · GPU ${rf.realGpuMs.toFixed(1)} ms` : '')
          + (performance.memory ? ` · JS ${(performance.memory.usedJSHeapSize / 1048576).toFixed(0)} MB` : '');
        const modeTag = stage.lastBackend === 'athre-gpu'
          ? `ATHRE GPU (.athbin -> GLSL ES 3.00)${partsTag}${llTag}`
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
            const shortMode = stage.lastBackend === 'cpu' ? 'CPU Wasm' : `ATHRE GPU${llTag}`;
            fpsEl.textContent = `${fps} FPS · ${frameMs.toFixed(1)} ms · ${hitches} hitches · ${shortDim} · ${shortMode}`;
          } else {
            fpsEl.textContent = `${fps} FPS · ${frameMs.toFixed(1)} ms (p99 ${p99.toFixed(1)} · max ${worst.toFixed(1)} · hitches ${hitches}) · CPU ${cpuMs.toFixed(2)} ms${gpuTag} · ${mpix} MPix/s · ${dimTag} · ${modeTag}`;
          }
        }
        fpsFrames = 0;
        stage.cpuMsSum = 0;
        lastFpsT = now;
        // Read back completed GPU timer queries strictly AFTER rAF work on a separate macrotask!
        if (stage.timerCount > 0 && !stage.timerScheduled) {
          stage.timerScheduled = true;
          setTimeout(drainGpuTimers, 0);
        }
      }
      if (activeStage === stage && isActiveVisible()) rafId = requestAnimationFrame(step);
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
    const partsBtn = ev.target.closest('[data-wath-parts]');
    if (partsBtn) {
      state.parts = partsBtn.getAttribute('data-wath-parts');
      if (cam.spin) { cam.spinT = 0; cam.mode = 1; } else { cam.mode = 0; }
      syncCanvasPills();
      resetFpsWindow();
      return;
    }
    const noiseBtn = ev.target.closest('[data-wath-noise]');
    if (noiseBtn) {
      state.noise = noiseBtn.getAttribute('data-wath-noise');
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
      if (a === 'toggle-anim') { cam.animate = !cam.animate; syncCanvasPills(); resetFpsWindow(); return; }
      if (a === 'toggle-spin') {
        cam.spin = !cam.spin;
        if (cam.spin) { cam.mode = 1; cam.spinT = 0; cam.yaw = Math.PI; cam.pitch = -0.22; }
        else { cam.mode = 0; }
        syncCanvasPills();
        resetFpsWindow();
        return;
      }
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
      if (a === 'gcbench') {
        const out = document.getElementById('wath-sieve-out');
        if (out) {
          const t0 = performance.now();
          const r = app.invoke(['gcbench']);
          const ms = (performance.now() - t0).toFixed(2);
          out.textContent = `${r.out.trim()}\n(wall: ${ms} ms in site.wath Wasm JIT)`;
        }
        return;
      }
    }
    const wapi = ev.target.closest('[data-wath-webapi]');
    if (wapi) {
      const kind = wapi.getAttribute('data-wath-webapi');
      const out = document.getElementById('wath-webapi-out');
      const r = app.invoke(['webapi', kind]);
      if (kind === 'fetch') {
        const reqId = r.out.trim();
        let tries = 0;
        const pollFetch = () => {
          const pr = app.invoke(['webapi', 'fetch_poll', reqId]);
          const txt = pr.out.trim();
          if (txt === 'PENDING' && tries++ < 80) { setTimeout(pollFetch, 25); return; }
          if (out) out.textContent = txt || 'HTTP Fetch complete';
        };
        setTimeout(pollFetch, 15);
      } else if (out && r.out.trim()) {
        out.textContent = r.out.trim();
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
