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

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let c = byte;
  for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ ((c & 1) ? 0xEDB88320 : 0);
  return c;
});

export function wathCrc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ bytes[i]) & 255];
  return (~crc) >>> 0;
}

const _PH_BUF = new ArrayBuffer(8);
const _PH_F64 = new Float64Array(_PH_BUF);
const _PH_U64 = new BigUint64Array(_PH_BUF);
const _PH_M64 = 0xFFFFFFFFFFFFFFFFn;
const _PH_SBIT = 0x8000000000000000n;
const _PH_TAB = [
  0xA2F9836E4E441529n, 0xFC2757D1F534DDC0n, 0xDB6295993C439041n,
  0xFE5163ABDEBBC561n, 0xB7246E3A424DD2E0n, 0x06492EEA09D1921Cn,
  0xFE1DEB1CB129A73En, 0xE88235F52EBB4484n, 0xE99C7026B45F7E41n,
  0x3991D639835339F4n, 0x9C845F8BBDF9283Bn, 0x1FF897FFDE05980Fn,
  0xEF2F118B5A0A6D1Fn, 0x6D367ECF27CB09B7n, 0x4F463F669E5FEA2Dn,
  0x7527BAC7EBE5F17Bn, 0x3D0739F78A5292EAn, 0x6BFB5FB11F8D5D08n,
  0x56033046FC7B6BABn
];
function _phF2U(d) { _PH_F64[0] = d; return _PH_U64[0]; }
function _phU2F(u) { _PH_U64[0] = u; return _PH_F64[0]; }
function _phTrig(x, wantCos) {
  const ux = _phF2U(x);
  const neg = (ux >> 63n) !== 0n;
  const ax = ux & 0x7FFFFFFFFFFFFFFFn;
  if (ax < 0x3E40000000000000n) return wantCos ? 1.0 : x;
  const expBits = Number(ax >> 52n);
  if (expBits === 0x7FF) return _phU2F(0x7FF8000000000000n);
  const mant = (ax & 0x000FFFFFFFFFFFFFn) | 0x0010000000000000n;
  const e = expBits - 1075;
  const start = e > 2 ? e - 2 : 0;
  const wi = start >> 6, bi = start & 63;
  const cw0 = bi === 0 ? (wi < 19 ? _PH_TAB[wi] : 0n) : ((((wi < 19 ? _PH_TAB[wi] : 0n) << BigInt(bi)) & _PH_M64) | ((wi + 1 < 19 ? _PH_TAB[wi + 1] : 0n) >> BigInt(64 - bi)));
  const cw1 = bi === 0 ? (wi + 1 < 19 ? _PH_TAB[wi + 1] : 0n) : ((((wi + 1 < 19 ? _PH_TAB[wi + 1] : 0n) << BigInt(bi)) & _PH_M64) | ((wi + 2 < 19 ? _PH_TAB[wi + 2] : 0n) >> BigInt(64 - bi)));
  const cw2 = bi === 0 ? (wi + 2 < 19 ? _PH_TAB[wi + 2] : 0n) : ((((wi + 2 < 19 ? _PH_TAB[wi + 2] : 0n) << BigInt(bi)) & _PH_M64) | ((wi + 3 < 19 ? _PH_TAB[wi + 3] : 0n) >> BigInt(64 - bi)));
  const m0 = mant * cw0, m1 = mant * cw1, m2 = mant * cw2;
  const h0 = m0 >> 64n, l0 = m0 & _PH_M64;
  const h1 = m1 >> 64n, l1 = m1 & _PH_M64;
  const h2 = m2 >> 64n, l2 = m2 & _PH_M64;
  const p3 = l2;
  const p2 = (l1 + h2) & _PH_M64;
  const carry = p2 < l1 ? 1n : 0n;
  let p1 = (l0 + h1) & _PH_M64;
  const c1a = p1 < l0 ? 1n : 0n;
  p1 = (p1 + carry) & _PH_M64;
  const c1b = p1 < carry ? 1n : 0n;
  const p0 = (h0 + c1a + c1b) & _PH_M64;
  const sh = e - start;
  let qBits, f0, f1;
  if (sh > 0) {
    const s = BigInt(sh), rs = BigInt(64 - sh);
    qBits = ((p0 << s) | (p1 >> rs)) & _PH_M64;
    f0 = ((p1 << s) | (p2 >> rs)) & _PH_M64;
    f1 = ((p2 << s) | (p3 >> rs)) & _PH_M64;
  } else if (sh === 0) {
    qBits = p0; f0 = p1; f1 = p2;
  } else {
    const r = BigInt(-sh), ls = BigInt(64 + sh);
    qBits = p0 >> r;
    f0 = ((p0 << ls) | (p1 >> r)) & _PH_M64;
    f1 = ((p1 << ls) | (p2 >> r)) & _PH_M64;
  }
  let q = Number(qBits & 3n);
  let fneg = false;
  if ((f0 >> 63n) !== 0n) {
    q = (q + 1) & 3;
    fneg = true;
    f1 = (~f1 + 1n) & _PH_M64;
    f0 = (~f0 + (f1 === 0n ? 1n : 0n)) & _PH_M64;
  }
  let r_hi = 0.0, r_lo = 0.0;
  if (f0 !== 0n || f1 !== 0n) {
    let lz = 0;
    if (f0 === 0n) { lz = 64; f0 = f1; f1 = 0n; }
    while ((f0 >> 63n) === 0n) {
      f0 = ((f0 << 1n) | (f1 >> 63n)) & _PH_M64;
      f1 = (f1 << 1n) & _PH_M64;
      lz++;
    }
    const hi53 = Number(f0 >> 11n);
    const lo53 = Number(((f0 & 0x7FFn) << 42n) | (f1 >> 22n));
    const scale_hi = _phU2F(BigInt(1023 - (lz + 53)) << 52n);
    const scale_lo = _phU2F(BigInt(1023 - (lz + 106)) << 52n);
    let y_hi = hi53 * scale_hi;
    let y_lo = lo53 * scale_lo;
    if (fneg) { y_hi = _phU2F(_phF2U(y_hi) ^ _PH_SBIT); y_lo = _phU2F(_phF2U(y_lo) ^ _PH_SBIT); }
    const pio2_hi = _phU2F(0x3FF921FB54442D18n), pio2_lo = _phU2F(0x3C91A62633145C07n);
    const split = _phU2F(0x41A0000002000000n);
    const p_hi = y_hi * pio2_hi;
    const ty = split * y_hi, yh = ty - (ty - y_hi), yl = y_hi - yh;
    const tp = split * pio2_hi, ph = tp - (tp - pio2_hi), pl = pio2_hi - ph;
    const p_err = ((yh * ph - p_hi) + yh * pl + yl * ph) + yl * pl;
    const r_lo_raw = p_err + y_hi * pio2_lo + y_lo * pio2_hi;
    r_hi = p_hi + r_lo_raw;
    r_lo = (p_hi - r_hi) + r_lo_raw;
  }
  const z = r_hi * r_hi, w = z * z;
  const ps = -1.66666666666666657415e-01 + z * (8.33333333333094801980e-03 + z * (-1.98412698367585741510e-04 + z * (2.75573161025524405600e-06 + z * (-2.50511318450036243680e-08 + z * 1.59181292948666078550e-10))));
  const sbase = r_hi + ((z * r_hi) * ps + r_lo * (1.0 - 0.5 * z));
  const pc = 4.16666666666666643537e-02 + z * (-1.38888888888873981560e-03 + z * (2.48015872987656895780e-05 + z * (-2.75573172717297932590e-07 + z * (2.08761462684031995640e-09 + z * -1.13826324255217168880e-11))));
  const hz = 0.5 * z, qx = 1.0 - hz, err = (1.0 - qx) - hz;
  const cbase = qx + ((w * pc - r_hi * r_lo) + err);
  if (wantCos) {
    const qc = (q + 1) & 3;
    let cv = (qc & 1) ? cbase : sbase;
    if (qc & 2) cv = _phU2F(_phF2U(cv) ^ _PH_SBIT);
    return cv;
  }
  let sv = (q & 1) ? cbase : sbase;
  if (q & 2) sv = _phU2F(_phF2U(sv) ^ _PH_SBIT);
  if (neg) sv = _phU2F(_phF2U(sv) ^ _PH_SBIT);
  return sv;
}

export function parseWath(buffer) {
  const u8 = ArrayBuffer.isView(buffer)
    ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new Uint8Array(buffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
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
    if (pos + 8 > u8.length) throw new Error('Corrupt .wath section header');
    const tag = u8[pos], slen = dv.getUint32(pos + 4, true);
    if (slen > u8.length - (pos + 8)) throw new Error('.wath section out of bounds');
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

function linkGpuProgram(gl, rawSrc) {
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
  return linkGpuSources(gl, vsSrc, fsSrc, isTiled);
}

function linkGpuSources(gl, vsSrc, fsSrc, isTiled) {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);

  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return { prog, isTiled };
}

function finishGpuProgram(gl, {prog, isTiled}) {
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('WATH GPU link error:', gl.getProgramInfoLog(prog));
    for (const shader of gl.getAttachedShaders(prog) || []) {
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        console.warn('WATH GPU shader error:', gl.getShaderInfoLog(shader));
    }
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

function compileGpuProgram(gl, rawSrc) {
  return finishGpuProgram(gl, linkGpuProgram(gl, rawSrc));
}

function linkGpuProgramInstanced(gl, rawSrc, isSun) {
  if (!rawSrc.startsWith('//WATH_VS_TILED\n')) return null;
  const idx = rawSrc.indexOf('\n//WATH_FS\n');
  if (idx <= 0) return null;
  let vsSrc = rawSrc.slice(16, idx);
  const fsSrc = rawSrc.slice(idx + 11);
  vsSrc = vsSrc
    .replace('layout(location=0) in vec4 a_rect;\n', '')
    .replace('layout(location=1) in uvec2 a_mask;\n', '');
  const projGlsl = isSun ? `
vec3 _sc = u_io[12].xyz;
vec3 _su = u_io[10].xyz;
vec3 _sv = u_io[11].xyz;
float _i2w = u_io[11].w;
vec3 _rel = vec3(_cx, _cy, _cz) - _sc;
float _hu = abs(dot(_ex, _su)) + abs(dot(_ey, _su)) + abs(dot(_ez, _su));
float _hv = abs(dot(_ex, _sv)) + abs(dot(_ey, _sv)) + abs(dot(_ez, _sv));
float _uc = dot(_rel, _su) * _i2w + 0.5;
float _vc = dot(_rel, _sv) * _i2w + 0.5;
float _pad = 2.0 / float(u_w);
float _uh = _hu * _i2w + _pad;
float _vh = _hv * _i2w + _pad;
float _nx0 = (_uc - _uh) * 2.0 - 1.0, _nx1 = (_uc + _uh) * 2.0 - 1.0;
float _ny0 = (_vc - _vh) * 2.0 - 1.0, _ny1 = (_vc + _vh) * 2.0 - 1.0;
if (_nx1 < -1.0 || _nx0 > 1.0 || _ny1 < -1.0 || _ny0 > 1.0) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
vec4 a_rect = clamp(vec4(_nx0, _ny0, _nx1, _ny1), vec4(-1.0), vec4(1.0));
` : `
vec3 _rel = vec3(_cx, _cy, _cz) - u_io[0].xyz;
vec3 _fwd = u_io[3].xyz;
float _zc0 = dot(_rel, _fwd);
float _hz_fwd = abs(dot(_ex, _fwd)) + abs(dot(_ey, _fwd)) + abs(dot(_ez, _fwd));
if (_zc0 + _hz_fwd <= 0.002 || _zc0 - _hz_fwd >= 180.0) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
vec4 a_rect = vec4(-1.0, -1.0, 1.0, 1.0);
if (_zc0 - _hz_fwd > 0.02) {
  vec3 _ru = u_io[17].xyz; float _irs = u_io[17].w;
  vec3 _uu = u_io[18].xyz; float _ith = u_io[18].w;
  float _mnx = 1e9, _mxx = -1e9, _mny = 1e9, _mxy = -1e9;
  for (int _ci = 0; _ci < 8; _ci++) {
    float _sx = ((_ci & 1) != 0) ? 1.0 : -1.0;
    float _sy = ((_ci & 2) != 0) ? 1.0 : -1.0;
    float _sz = ((_ci & 4) != 0) ? 1.0 : -1.0;
    vec3 _cp = _rel + _ex * _sx + _ey * _sy + _ez * _sz;
    float _czc = dot(_cp, _fwd);
    float _nx = (dot(_cp, _ru) * _irs) / _czc;
    float _ny = (dot(_cp, _uu) * _ith) / _czc;
    _mnx = min(_mnx, _nx); _mxx = max(_mxx, _nx);
    _mny = min(_mny, _ny); _mxy = max(_mxy, _ny);
  }
  // Round projected bounds outwards in pixel space, including odd viewports.
  // Allow an extra 1/8 pixel for projection error.
  vec2 _halfSize = 0.5 * vec2(u_w, u_h);
  vec2 _lo = floor(vec2(_mnx, _mny) * _halfSize + _halfSize - 0.125) - _halfSize;
  vec2 _hi = ceil(vec2(_mxx, _mxy) * _halfSize + _halfSize + 0.125) - _halfSize;
  if (any(lessThan(_hi, -_halfSize)) || any(greaterThan(_lo, _halfSize))) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  a_rect = clamp(vec4(_lo, _hi) / _halfSize.xyxy, vec4(-1.0), vec4(1.0));
}
`;
  const prelude = `void main() {
int _inst_id = u_arg0 + gl_InstanceID;
uvec2 a_mask = uvec2(uint(_inst_id), 0u);
int _po = floatBitsToInt(u_io[30].y);
int _pe = floatBitsToInt(u_io[30].z);
int _pv4 = ((_po != 0 ? _po : 263168) - 1024 + (_inst_id << 4)) >> 4;
int _pev4 = ((_pe != 0 ? _pe : 394240) - 1024 + (_inst_id << 4)) >> 4;
uvec4 _gp = _gb_v(_pv4);
uvec4 _gpe = _gb_v(_pev4);
float _cx = uintBitsToFloat(_gp.x);
float _cy = uintBitsToFloat(_gp.y);
float _cz = uintBitsToFloat(_gp.z);
float _p3 = uintBitsToFloat(_gp.w);
float _p4 = uintBitsToFloat(_gpe.x);
float _p5 = uintBitsToFloat(_gpe.y);
int _afl = floatBitsToInt(u_io[31].w);
if ((_afl & 1) != 0 && _inst_id >= floatBitsToInt(u_io[32].z)) {
  _cy += u_io[32].y * sin(u_io[32].x + (_cx + _cz) * u_io[32].w);
}
float _hx = _p3, _hy = _p3, _hz = _p3;
float _ca = 1.0, _sa = 0.0;
if (_p3 < 0.0) {
  _hx = -_p3; _hy = _p4; _hz = _p5;
  int _rid = int((_gpe.z >> 24u) & 3u);
  if (_rid == 1) { _ca = u_io[21].x; _sa = u_io[21].y; }
  else if (_rid == 2) { _ca = u_io[21].z; _sa = u_io[21].w; }
  else if (_rid == 3) { _ca = u_io[22].x; _sa = u_io[22].y; }
}
vec3 _ex = vec3(_ca * _hx, 0.0, _sa * _hx);
vec3 _ey = vec3(0.0, _hy, 0.0);
vec3 _ez = vec3(-_sa * _hz, 0.0, _ca * _hz);
${projGlsl}
`;
  let declInject = '';
  if (!vsSrc.includes('uniform highp usampler2D u_gbuf;')) {
    declInject += 'uniform highp usampler2D u_gbuf;\nuvec4 _gb_v(int v4){return texelFetch(u_gbuf,ivec2(v4&1023,v4>>10),0);}\n';
  }
  if (!vsSrc.includes('uniform vec4 u_io[64];')) {
    declInject += 'uniform vec4 u_io[64];\n';
  }
  vsSrc = vsSrc.replace('void main() {\n', declInject + prelude);
  return linkGpuSources(gl, vsSrc, fsSrc, true);
}

export async function loadWath(urlOrBytes, opts = {}) {
  const tStart = performance.now();
  let buf;
  if (typeof urlOrBytes === 'string') {
    const resp = await fetch(urlOrBytes, { cache: 'no-cache', credentials: 'omit' });
    if (!resp.ok) throw new Error(`Failed to fetch ${urlOrBytes} (HTTP ${resp.status})`);
    buf = await resp.arrayBuffer();
  } else if (urlOrBytes instanceof ArrayBuffer || ArrayBuffer.isView(urlOrBytes)) {
    buf = urlOrBytes;
  } else {
    throw new TypeError('loadWath expected URL string or ArrayBuffer/TypedArray');
  }
  const mod = parseWath(buf);
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  const onPrint = opts.onPrint || null;
  const onErr = opts.onErr || ((s) => console.error(s));
  const BI = Array.from({ length: 65 }, (_, i) => BigInt(i));

  let mem = null;
  let memBuf = null;
  let memU8 = null;
  let memDv = null;
  let instanceRef = null;
  let curArgs = [];
  let outChunks = [];
  let curStage = null; // { ctx2d, cv2d, gl, cvGl, glPrograms, lastBackend, lastW, lastH, timerExt, timerRing, ... }
  let curImageData = null;
  const t0 = BigInt(Math.floor(performance.now() * 1e6));

  // Host state tables for WebAtherium browser & engine syscalls (0x99..0xB4):
  const domNodes = new Map();
  const domIds = new WeakMap();
  let nextDomId = 1;
  const fetchReqs = new Map();
  let nextFetchId = 1;
  const MAX_FETCH_BYTES = 16 * 1024 * 1024;
  const wsConns = new Map();
  let nextWsId = 1;
  const MAX_WS_BYTES = 4 * 1024 * 1024;
  const fbs = new Map();
  let nextFbId = 1;
  const listeners = new Map();
  let nextListenerId = 1;
  const timers = new Map();
  let nextTimerId = 1;
  const assets = new Map();
  let nextAssetId = 1;
  const frameCb = { pc: 0, ud: 0n, rafId: 0, lastTs: 0 };
  const inputState = {
    keysDown: new Set(), keysPressed: new Set(),
    mouseX: 0, mouseY: 0, mouseDx: 0, mouseDy: 0, buttons: 0, wheelX: 0, wheelY: 0, locked: 0,
    touches: [], evQueue: [], installed: false, cleanups: []
  };
  const audioState = { ctx: null, master: null, buffers: new Map(), nextBufId: 1, voices: new Map(), nextVoiceId: 1, nextStreamT: 0 };
  const glUser = { shaders: new Map(), progs: new Map(), bufs: new Map(), texs: new Map(), nextId: 1, vao: null };
  const BLOCKED_TAGS = new Set([
    'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
    'link', 'meta', 'base', 'style', 'svg', 'math', 'template', 'noscript', 'portal'
  ]);
  const BLOCKED_ATTRS = new Set([
    'srcdoc', 'style', 'xmlns', 'xlink:href', 'formaction', 'poster', 'background', 'ping', 'srcset'
  ]);
  const cleanCtrl = (s) => String(s).replace(/[\x00-\x1F\x7F]/g, '');

  function syncMemViews() {
    if (memBuf !== mem.buffer) {
      memBuf = mem.buffer;
      memU8 = new Uint8Array(memBuf);
      memDv = new DataView(memBuf);
    }
  }
  function safeRange(ptrRaw, lenRaw = 0n) {
    syncMemViews();
    const pB = (typeof ptrRaw === 'bigint') ? ptrRaw : BigInt(Math.trunc(Number(ptrRaw)));
    const lB = (typeof lenRaw === 'bigint') ? lenRaw : BigInt(Math.trunc(Number(lenRaw)));
    if (pB < 0n || lB < 0n || pB + lB > BigInt(memU8.byteLength)) {
      throw new RangeError('WATH memory access out of bounds');
    }
    return [Number(pB), Number(lB)];
  }
  function readAthStrStrict(ptrRaw) {
    const [p] = safeRange(ptrRaw, 0n);
    if (p < 2) throw new RangeError('WATH bad string ptr');
    let len = memDv.getUint16(p - 2, true);
    if (len === 0xFFFF) {
      if (p < 6) throw new RangeError('WATH bad extended string ptr');
      len = memDv.getUint32(p - 6, true);
    }
    safeRange(p, len);
    return [p, len];
  }
  function readAthStr(ptrRaw) {
    const pB = (typeof ptrRaw === 'bigint') ? ptrRaw : BigInt(Math.trunc(Number(ptrRaw)));
    if (pB === 0n) return '';
    const [p, len] = readAthStrStrict(pB);
    return dec.decode(memU8.subarray(p, p + len));
  }
  function writeBytesBuf(bytes, dstRaw, capRaw) {
    const capN = Number(capRaw);
    if (!Number.isFinite(capN) || capN <= 0) return 0n;
    const [dst, avail] = safeRange(dstRaw, BigInt(Math.floor(capN)));
    const n = Math.min(bytes.length, avail);
    memU8.set(bytes.subarray(0, n), dst);
    if (n < avail) memU8[dst + n] = 0;
    return n < 65 ? BI[n] : BigInt(n);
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
  function installEngineInput() {
    if (inputState.installed || typeof window === 'undefined') return;
    inputState.installed = true;
    const kd = (e) => {
      const k = e.keyCode | 0;
      if (!inputState.keysDown.has(k)) inputState.keysPressed.add(k);
      inputState.keysDown.add(k);
    };
    const ku = (e) => { inputState.keysDown.delete(e.keyCode | 0); };
    const bl = () => { inputState.keysDown.clear(); inputState.keysPressed.clear(); inputState.buttons = 0; };
    const mm = (e) => {
      inputState.mouseX = Math.round(e.clientX || 0);
      inputState.mouseY = Math.round(e.clientY || 0);
      inputState.mouseDx += Math.round(e.movementX || 0);
      inputState.mouseDy += Math.round(e.movementY || 0);
      inputState.buttons = e.buttons | 0;
    };
    const md = (e) => { inputState.buttons = e.buttons | 0; };
    const mu = (e) => { inputState.buttons = e.buttons | 0; };
    const wh = (e) => { inputState.wheelX += Math.round(e.deltaX || 0); inputState.wheelY += Math.round(e.deltaY || 0); };
    const pl = () => { inputState.locked = (typeof document !== 'undefined' && document.pointerLockElement) ? 1 : 0; };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', bl);
    window.addEventListener('mousemove', mm);
    window.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    window.addEventListener('wheel', wh, { passive: true });
    if (typeof document !== 'undefined') document.addEventListener('pointerlockchange', pl);
    inputState.cleanups.push(() => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('blur', bl);
      window.removeEventListener('mousemove', mm);
      window.removeEventListener('mousedown', md);
      window.removeEventListener('mouseup', mu);
      window.removeEventListener('wheel', wh);
      if (typeof document !== 'undefined') document.removeEventListener('pointerlockchange', pl);
    });
  }
  function cleanupHost() {
    if (frameCb.rafId) {
      try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameCb.rafId); else clearTimeout(frameCb.rafId); } catch (_) {}
      frameCb.rafId = 0;
    }
    frameCb.pc = 0;
    for (const [, t] of timers) {
      if (t.repeat) clearInterval(t.id); else clearTimeout(t.id);
    }
    timers.clear();
    for (const [, l] of listeners) {
      try { l.el.removeEventListener(l.ev, l.fn); } catch (_) {}
    }
    listeners.clear();
    for (const [, rec] of fetchReqs) {
      try { if (rec.abortCtrl) rec.abortCtrl.abort(); } catch (_) {}
    }
    fetchReqs.clear();
    for (const [, rec] of assets) {
      try { if (rec.abortCtrl) rec.abortCtrl.abort(); } catch (_) {}
    }
    assets.clear();
    for (const [, entry] of wsConns) {
      try { entry.ws.close(1000); } catch (_) {}
    }
    wsConns.clear();
    domNodes.clear();
    fbs.clear();
    for (const fn of inputState.cleanups) { try { fn(); } catch (_) {} }
    inputState.cleanups.length = 0;
    inputState.installed = false;
    if (audioState.ctx) { try { audioState.ctx.close(); } catch (_) {} audioState.ctx = null; }
  }

  const numDigits = new Uint8Array(24);

  const env = {
    wath: {
      print_str: (ptr, len) => {
        const [p, l] = safeRange(ptr >>> 0, len >>> 0);
        const s = dec.decode(memU8.subarray(p, p + l));
        if (onPrint) onPrint(s); else outChunks.push(s);
      },
      print_int: (v) => { const s = v.toString(); if (onPrint) onPrint(s); else outChunks.push(s); },
      print_float: (v) => { const s = String(v); if (onPrint) onPrint(s); else outChunks.push(s); },
      print_char: (c) => { const s = String.fromCharCode(c & 0xFF); if (onPrint) onPrint(s); else outChunks.push(s); },
      newline: () => { if (onPrint) onPrint('\n'); else outChunks.push('\n'); },
      time_ns: () => BigInt(Math.floor(performance.now() * 1e6)) - t0,
      sin: (x) => _phTrig(x, 0),
      cos: (x) => _phTrig(x, 1),
      sys: (id, r0 = 0n, r1 = 0n, r2 = 0n, r3 = 0n, r4 = 0n, r5 = 0n) => {
        syncMemViews();
        const u8 = memU8;
        const dv = memDv;
        // SYS_ARG_COUNT (0x2D)
        if (id === 0x2D) return curArgs.length < 65 ? BI[curArgs.length] : BigInt(curArgs.length);
        // SYS_ARG_GET (0x2E) — zero-allocation integer & ASCII fast path for per-frame calls
        if (id === 0x2E) {
          const idx = Number(r0), capN = Number(r2);
          if (idx < 0 || idx >= curArgs.length || !Number.isFinite(capN) || capN <= 0) return 0n;
          const [dst, cap] = safeRange(r1, BigInt(Math.floor(capN)));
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
            if (r3 < 0n) return -1n;
            const ioPtr = Number(r3) >>> 0;
            if (ioPtr + 1024 > memBuf.byteLength || (ioPtr & 3) !== 0) return -1n;
            if (entry.uIo) {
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
        // SYS_GPU_SET_BUF (0xA8): Generic RGBA32UI GPU buffer texture upload (TEXTURE0 -> u_gbuf)
        //   R0=ptr, R1=n_vec4 | (dst_row << 32) | (flags << 48) (width=1024 texels)
        //   flags=0: rotate triple-buffered texture ring & upload at dst_row (backwards-compatible default)
        //   flags=1: upload dirty slice at dst_row into the CURRENT active ring slot
        //   flags=2: broadcast static slice at dst_row into ALL 3 ring slots (one-time scene load!)
        if (id === 0xA8) {
          if (!curStage || !curStage.gl || curStage.contextLost) return -1n;
          const nVec4 = Number(r1 & 0xFFFFFFFFn) | 0;
          const dstRow = Number((r1 >> 32n) & 0xFFFFn) | 0;
          const bufFlags = Number((r1 >> 48n) & 0xFFFFn) | 0;
          if (nVec4 <= 0) return 0n;
          const [ptr] = safeRange(r0, BigInt(nVec4) * 16n);
          if ((ptr & 3) !== 0) return -1n;
          const gl = curStage.gl;
          const rows = (nVec4 + 1023) >> 10;
          const needRows = dstRow + rows;
          if (!curStage.memU32 || curStage.memU32Buf !== memBuf) {
            curStage.memU32Buf = memBuf;
            curStage.memU32 = new Uint32Array(memBuf);
          }
          const srcU32 = curStage.memU32;
          const baseU = ptr >>> 2;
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
              gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, 1024, allocRows);
              curStage.gbufRing[s] = tex;
              curStage.gbufRows[s] = allocRows;
              curStage.retainedReady = false;
            } else {
              gl.bindTexture(gl.TEXTURE_2D, tex);
            }
          };
          const uploadSub = () => {
            if (fullRows > 0) {
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, dstRow, 1024, fullRows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, srcU32, baseU);
            }
            if (rem > 0) {
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, dstRow + fullRows, rem, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, srcU32, baseU + fullRows * 4096);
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
          const count = Number((r3 >> 32n) & 0xFFFFFFFFn) | 0;
          if (w <= 0 || h <= 0) return -1n;
          if (count <= 0) return 0n;
          if (curStage.maxDim && (w > curStage.maxDim || h > curStage.maxDim)) {
            const sc = curStage.maxDim / Math.max(w, h);
            w = Math.max(16, (Math.floor(w * sc) & ~1));
            h = Math.max(16, (Math.floor(h * sc) & ~1));
          }
          const tileBytes = count * 24;
          const isGpuInst = (flags & 8) !== 0;
          const tilesPtr = isGpuInst ? 0 : safeRange(r3 & 0xFFFFFFFFn, BigInt(tileBytes))[0];
          const arg0Val = isGpuInst ? (Number(r3 & 0xFFFFFFFFn) >>> 0) : 0;
          if (ioPtr + 1024 > memBuf.byteLength || (ioPtr & 3) !== 0) return -1n;
          const fragSrc = mod.gpuShaders.get(fnPc);
          if (!fragSrc) return -1n;
          const gl = curStage.gl;
          let entry;
          if (isGpuInst) {
            if (!curStage.glProgramsGpuInst) curStage.glProgramsGpuInst = new Map();
            const gkey = fnPc * 2 + (id === 0xAB ? 1 : 0);
            entry = curStage.glProgramsGpuInst.get(gkey);
            if (entry === undefined) {
              const pending = linkGpuProgramInstanced(gl, fragSrc, id === 0xAB);
              entry = pending && finishGpuProgram(gl, pending);
              curStage.glProgramsGpuInst.set(gkey, entry);
              curStage.justCompiled = true;
            }
          } else {
            entry = curStage.glPrograms.get(fnPc);
            if (entry === undefined) {
              entry = compileGpuProgram(gl, fragSrc);
              curStage.glPrograms.set(fnPc, entry);
              curStage.justCompiled = true;
            }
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
          if (isGpuInst) {
            if (!curStage.emptyVao) curStage.emptyVao = gl.createVertexArray();
            if (curStage.curVao !== curStage.emptyVao) {
              gl.bindVertexArray(curStage.emptyVao);
              curStage.curVao = curStage.emptyVao;
            }
          } else if ((flags & 2) !== 0) {
            // Allocate on the first retained draw, including after leaving a large scene.
            if (!curStage.retainedVbo) {
              curStage.retainedVao = gl.createVertexArray();
              curStage.retainedVbo = gl.createBuffer();
              curStage.retainedCap = 0;
              gl.bindVertexArray(curStage.retainedVao);
              gl.bindBuffer(gl.ARRAY_BUFFER, curStage.retainedVbo);
              curStage.curVao = curStage.retainedVao;
              curStage.curArrayBuf = curStage.retainedVbo;
              gl.enableVertexAttribArray(0);
              gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
              gl.vertexAttribDivisor(0, 1);
              gl.enableVertexAttribArray(1);
              gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_INT, 24, 16);
              gl.vertexAttribDivisor(1, 1);
            }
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
          if (entry.uArg0 && entry.lastArg0 !== arg0Val) { gl.uniform1i(entry.uArg0, arg0Val); entry.lastArg0 = arg0Val; }
          if (entry.uIo && entry.lastIoGen !== curStage.ioGen && ioPtr + 1024 <= memBuf.byteLength) {
            if (!curStage.ioView || curStage.ioBuf !== memBuf || curStage.ioPtr !== ioPtr) {
              curStage.ioBuf = memBuf;
              curStage.ioPtr = ioPtr;
              curStage.ioView = new Float32Array(memBuf, ioPtr, 256);
            }
            gl.uniform4fv(entry.uIo, curStage.ioView);
            entry.lastIoGen = curStage.ioGen;
          }
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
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
            const scope = (curStage && curStage.rootEl && typeof curStage.rootEl.querySelector === 'function')
              ? curStage.rootEl : document;
            const el = scope.querySelector(readAthStr(r0));
            if (!el) return 0n;
            const prev = domIds.get(el);
            if (prev && domNodes.get(prev) === el) return BigInt(prev);
            const hid = nextDomId++;
            domNodes.set(hid, el);
            domIds.set(el, hid);
            return BigInt(hid);
          } catch (_) { return -1n; }
        }
        if (id === 0x9D) {
          if (typeof document === 'undefined') return -1n;
          try {
            const tag = cleanCtrl(readAthStr(r0)).toLowerCase().trim();
            if (!tag || !/^[a-z][a-z0-9-]*$/.test(tag) || BLOCKED_TAGS.has(tag)) return -1n;
            const el = document.createElement(tag);
            const ph = Number(r1) | 0;
            if (ph > 0) {
              const parent = domNodes.get(ph);
              if (parent) parent.appendChild(el);
            }
            const hid = nextDomId++;
            domNodes.set(hid, el);
            domIds.set(el, hid);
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
              const lk = cleanCtrl(key).toLowerCase().trim();
              if (!lk || lk.startsWith('on') || BLOCKED_ATTRS.has(lk)) return -1n;
              const cv = cleanCtrl(val);
              if (lk === 'href' || lk === 'src' || lk === 'action' || lk === 'data' || lk === 'cite') {
                if (/^(javascript|data|vbscript|blob):/i.test(cv.replace(/\s+/g, ''))) return -1n;
              }
              el.setAttribute(lk, val);
            }
            else if (op === 2) {
              const ck = cleanCtrl(key).trim();
              const cv = cleanCtrl(val);
              if (!ck || /url\s*\(|expression\s*\(|-moz-binding|@import/i.test(cv)) return -1n;
              el.style.setProperty(ck, cv);
            }
            else if (op === 3) { if (val) el.classList.add(val); }
            else if (op === 4) { if (val) el.classList.remove(val); }
            else if (op === 5) { if (val) el.classList.toggle(val); }
            else if (op === 6) { el.value = val; }
            else if (op === 7) { el.remove(); domIds.delete(el); domNodes.delete(Number(r0) | 0); }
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
          const abortCtrl = (typeof AbortController === 'function') ? new AbortController() : null;
          const rec = { status: 0, bytes: null, done: false, err: false, abortCtrl };
          fetchReqs.set(reqId, rec);
          const init = { method, credentials: 'omit' };
          if (abortCtrl) init.signal = abortCtrl.signal;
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
            const cl = Number(resp.headers?.get?.('content-length') || 0);
            if (cl > MAX_FETCH_BYTES) {
              try { abortCtrl?.abort(); } catch (_) {}
              rec.err = true; rec.done = true; return;
            }
            const ab = await resp.arrayBuffer();
            if (ab.byteLength > MAX_FETCH_BYTES) { rec.err = true; rec.done = true; return; }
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
            const entry = { ws, queue: [], closed: false, err: false };
            ws.onmessage = (ev) => {
              let payload = null;
              if (typeof ev.data === 'string') payload = enc.encode(ev.data);
              else if (ev.data instanceof ArrayBuffer) payload = new Uint8Array(ev.data);
              if (!payload || payload.byteLength > MAX_WS_BYTES) return;
              if (entry.queue.length >= 64) entry.queue.shift();
              entry.queue.push(payload);
            };
            ws.onerror = () => { entry.err = true; };
            ws.onclose = () => { entry.closed = true; };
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
            const binLen = Number(r3) | 0;
            if (binLen > 0) {
              const [bp, bl] = safeRange(r2, BigInt(binLen));
              if (bl > MAX_WS_BYTES) return -1n;
              entry.ws.send(u8.slice(bp, bp + bl));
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
          const w = Number(r2) | 0, h = Number(r3) | 0;
          if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return -1n;
          const [ptr, nbytes] = safeRange(r1, BigInt(w) * BigInt(h) * 4n);
          if (curStage.cvGl && curStage.cvGl.style.display !== 'none') curStage.cvGl.style.display = 'none';
          if (curStage.cv2d.style.display !== 'block') curStage.cv2d.style.display = 'block';
          if (curStage.cv2d.width !== w || curStage.cv2d.height !== h) {
            curStage.cv2d.width = w;
            curStage.cv2d.height = h;
          }
          if (!curImageData || curImageData.width !== w || curImageData.height !== h) {
            curImageData = curStage.ctx2d.createImageData(w, h);
          }
          curImageData.data.set(u8.subarray(ptr, ptr + nbytes));
          curStage.ctx2d.putImageData(curImageData, 0, 0);
          curStage.lastBackend = 'cpu';
          curStage.lastW = w;
          curStage.lastH = h;
          return 0n;
        }
        // --- Web Engine Input [0xAE] ---
        if (id === 0xAE) {
          installEngineInput();
          const op = Number(r0) | 0;
          if (op === 0) return inputState.keysDown.has(Number(r1) | 0) ? 1n : 0n;
          if (op === 1) return inputState.keysPressed.has(Number(r1) | 0) ? 1n : 0n;
          if (op === 2) {
            const [p] = safeRange(r1, 32n);
            dv.setInt32(p + 0, inputState.mouseX, true);
            dv.setInt32(p + 4, inputState.mouseY, true);
            dv.setInt32(p + 8, inputState.mouseDx, true);
            dv.setInt32(p + 12, inputState.mouseDy, true);
            dv.setInt32(p + 16, inputState.buttons, true);
            dv.setInt32(p + 20, inputState.wheelX, true);
            dv.setInt32(p + 24, inputState.wheelY, true);
            dv.setInt32(p + 28, inputState.locked, true);
            return 0n;
          }
          if (op === 3) {
            const f = Number(r1) | 0;
            if (f === 0) return BigInt(inputState.mouseX);
            if (f === 1) return BigInt(inputState.mouseY);
            if (f === 2) return BigInt(inputState.buttons);
            if (f === 3) return BigInt(inputState.wheelY);
            if (f === 4) return BigInt(inputState.mouseDx);
            if (f === 5) return BigInt(inputState.mouseDy);
            if (f === 6) return BigInt(inputState.locked);
            return -1n;
          }
          if (op === 4) {
            const on = Number(r1) !== 0;
            try {
              if (on && curStage && (curStage.cvGl || curStage.cv2d)) {
                const lockTarget = curStage.cvGl || curStage.cv2d;
                try {
                  const p = lockTarget.requestPointerLock({ unadjustedMovement: true });
                  if (p && typeof p.catch === 'function') p.catch(() => { try { lockTarget.requestPointerLock(); } catch {} });
                } catch {
                  try { lockTarget.requestPointerLock(); } catch {}
                }
              } else if (!on && typeof document !== 'undefined' && document.exitPointerLock) {
                document.exitPointerLock();
              }
              return 0n;
            } catch (_) { return -1n; }
          }
          if (op === 5) return BigInt(inputState.touches.length);
          if (op === 6) {
            const idx = Number(r1) | 0;
            if (idx < 0 || idx >= inputState.touches.length) return -1n;
            const [p] = safeRange(r2, 12n);
            const t = inputState.touches[idx];
            dv.setInt32(p, t.id | 0, true); dv.setInt32(p + 4, t.x | 0, true); dv.setInt32(p + 8, t.y | 0, true);
            return 0n;
          }
          if (op === 7) {
            if (typeof navigator === 'undefined' || !navigator.getGamepads) return 0n;
            const pads = navigator.getGamepads();
            const gp = pads && pads[Number(r1) | 0];
            if (!gp || !gp.connected) return 0n;
            const [p] = safeRange(r2, 32n);
            for (let a = 0; a < 4; a++) dv.setInt32(p + a * 4, Math.round((gp.axes[a] || 0) * 1000), true);
            let bmask = 0;
            for (let b = 0; b < Math.min(30, gp.buttons.length); b++) if (gp.buttons[b]?.pressed) bmask |= (1 << b);
            dv.setInt32(p + 16, bmask, true);
            return 1n;
          }
          if (op === 8) { inputState.keysPressed.clear(); inputState.mouseDx = 0; inputState.mouseDy = 0; inputState.wheelX = 0; inputState.wheelY = 0; return 0n; }
          return -1n;
        }
        // --- WebAudio Engine [0xAF] ---
        if (id === 0xAF) {
          const AC = (typeof AudioContext !== 'undefined') ? AudioContext : ((typeof webkitAudioContext !== 'undefined') ? webkitAudioContext : null);
          const op = Number(r0) | 0;
          if (op === 0) {
            if (!AC) return -1n;
            if (!audioState.ctx) {
              const sr = Number(r1) | 0;
              audioState.ctx = sr > 8000 ? new AC({ sampleRate: sr }) : new AC();
              audioState.master = audioState.ctx.createGain();
              audioState.master.connect(audioState.ctx.destination);
            }
            return BigInt(audioState.ctx.sampleRate | 0);
          }
          if (op === 1) {
            if (!audioState.ctx) return -1n;
            if (audioState.ctx.state === 'suspended') audioState.ctx.resume().catch(() => {});
            return audioState.ctx.state === 'running' ? 1n : 0n;
          }
          if (op === 2) {
            if (!audioState.ctx) return -1n;
            const frames = Number(r1) | 0, sr = Math.max(8000, Number(r2) | 0), ch = Math.max(1, Math.min(2, Number(r4) | 0));
            if (frames <= 0) return -1n;
            const [p] = safeRange(r3, BigInt(frames) * BigInt(ch) * 4n);
            const f32 = new Float32Array(memBuf, p, frames * ch);
            const abuf = audioState.ctx.createBuffer(ch, frames, sr);
            for (let c = 0; c < ch; c++) {
              const cd = abuf.getChannelData(c);
              for (let i = 0; i < frames; i++) cd[i] = f32[i * ch + c];
            }
            const bid = audioState.nextBufId++;
            audioState.buffers.set(bid, abuf);
            return BigInt(bid);
          }
          if (op === 3) {
            if (!audioState.ctx) return -1n;
            const abuf = audioState.buffers.get(Number(r1) | 0);
            if (!abuf) return -1n;
            const src = audioState.ctx.createBufferSource();
            src.buffer = abuf;
            src.loop = Number(r5) !== 0;
            src.playbackRate.value = Math.max(0.05, Number(r4 || 1000n) / 1000);
            const g = audioState.ctx.createGain();
            g.gain.value = Math.max(0, Number(r2 || 1000n) / 1000);
            src.connect(g);
            g.connect(audioState.master || audioState.ctx.destination);
            const vid = audioState.nextVoiceId++;
            audioState.voices.set(vid, { src, gain: g });
            src.onended = () => audioState.voices.delete(vid);
            src.start();
            return BigInt(vid);
          }
          if (op === 4) { const v = audioState.voices.get(Number(r1) | 0); if (v) { try { v.src.stop(); } catch (_) {} audioState.voices.delete(Number(r1) | 0); } return 0n; }
          if (op === 5) {
            const vid = Number(r1) | 0, val = Math.max(0, Number(r2) / 1000);
            if (vid === 0 && audioState.master) audioState.master.gain.value = val;
            else { const v = audioState.voices.get(vid); if (v) v.gain.gain.value = val; else return -1n; }
            return 0n;
          }
          if (op === 6) { audioState.buffers.delete(Number(r1) | 0); return 0n; }
          if (op === 7) {
            if (!audioState.ctx) return -1n;
            const osc = audioState.ctx.createOscillator(), g = audioState.ctx.createGain();
            const waves = ['sine', 'square', 'sawtooth', 'triangle'];
            osc.type = waves[Number(r3) & 3];
            osc.frequency.value = Math.max(20, Number(r1) | 0);
            g.gain.value = Math.max(0, Math.min(1, Number(r4 || 250n) / 1000));
            osc.connect(g); g.connect(audioState.master || audioState.ctx.destination);
            const tNow = audioState.ctx.currentTime, dur = Math.max(0.01, (Number(r2) | 0) / 1000);
            osc.start(tNow); osc.stop(tNow + dur);
            return 0n;
          }
          if (op === 8) {
            if (!audioState.ctx) return -1n;
            const frames = Number(r2) | 0, ch = Math.max(1, Math.min(2, Number(r3) | 0));
            if (frames <= 0) return -1n;
            const [p] = safeRange(r1, BigInt(frames) * BigInt(ch) * 4n);
            const f32 = new Float32Array(memBuf, p, frames * ch);
            const sr = audioState.ctx.sampleRate;
            const abuf = audioState.ctx.createBuffer(ch, frames, sr);
            for (let c = 0; c < ch; c++) {
              const cd = abuf.getChannelData(c);
              for (let i = 0; i < frames; i++) cd[i] = f32[i * ch + c];
            }
            const src = audioState.ctx.createBufferSource();
            src.buffer = abuf; src.connect(audioState.master || audioState.ctx.destination);
            const startAt = Math.max(audioState.ctx.currentTime, audioState.nextStreamT);
            src.start(startAt);
            audioState.nextStreamT = startAt + frames / sr;
            return BigInt(frames);
          }
          return -1n;
        }
        // --- Canvas 2D Context Bridge [0xB0] ---
        if (id === 0xB0) {
          if (!curStage || !curStage.ctx2d) return -1n;
          const ctx = curStage.ctx2d;
          const op = Number(r0) | 0;
          const rgbaCss = (colB) => {
            const u = Number(BigInt(colB) & 0xFFFFFFFFn) >>> 0;
            return `rgba(${u & 255},${(u >>> 8) & 255},${(u >>> 16) & 255},${((u >>> 24) & 255) / 255})`;
          };
          if (op === 0) {
            const w = Number(r1) | 0, h = Number(r2) | 0;
            if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return -1n;
            if (curStage.cvGl) curStage.cvGl.style.display = 'none';
            if (curStage.cv2d) { curStage.cv2d.style.display = 'block'; curStage.cv2d.width = w; curStage.cv2d.height = h; }
            return 0n;
          }
          if (op === 1) { ctx.fillStyle = rgbaCss(r1); ctx.fillRect(0, 0, curStage.cv2d.width, curStage.cv2d.height); return 0n; }
          if (op === 2) { ctx.fillStyle = rgbaCss(r5); ctx.fillRect(Number(r1), Number(r2), Number(r3), Number(r4)); return 0n; }
          if (op === 3) { ctx.strokeStyle = rgbaCss(r5); ctx.lineWidth = Math.max(1, Number((BigInt(r5) >> 32n) & 255n)); ctx.strokeRect(Number(r1), Number(r2), Number(r3), Number(r4)); return 0n; }
          if (op === 4) { ctx.fillStyle = rgbaCss(r4); ctx.beginPath(); ctx.arc(Number(r1), Number(r2), Math.max(0, Number(r3)), 0, Math.PI * 2); ctx.fill(); return 0n; }
          if (op === 5) { ctx.strokeStyle = rgbaCss(r5); ctx.lineWidth = Math.max(1, Number((BigInt(r5) >> 32n) & 255n)); ctx.beginPath(); ctx.moveTo(Number(r1), Number(r2)); ctx.lineTo(Number(r3), Number(r4)); ctx.stroke(); return 0n; }
          if (op === 6) {
            const txt = readAthStr(r3), sz = Math.max(6, Number(r4) | 0);
            ctx.fillStyle = rgbaCss(r5); ctx.font = `${sz}px monospace`; ctx.fillText(txt, Number(r1), Number(r2));
            return 0n;
          }
          if (op === 7) {
            const x = Number(r2) | 0, y = Number(r3) | 0, w = Number(r4) | 0, h = Number(r5) | 0;
            if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return -1n;
            const [p, nb] = safeRange(r1, BigInt(w) * BigInt(h) * 4n);
            const img = ctx.createImageData(w, h);
            img.data.set(u8.subarray(p, p + nb));
            ctx.putImageData(img, x, y);
            return 0n;
          }
          if (op === 9) {
            const sub = Number(r1) | 0;
            if (sub === 0) ctx.save();
            else if (sub === 1) ctx.restore();
            else if (sub === 2) ctx.translate(Number(r2), Number(r3));
            else if (sub === 3) ctx.globalAlpha = Math.max(0, Math.min(1, Number(r2) / 1000));
            return 0n;
          }
          return -1n;
        }
        // --- Generic WebGL2 API & Context-Loss Bridge [0xB1] ---
        if (id === 0xB1) {
          const op = Number(r0) | 0;
          if (op === 11) {
            if (!curStage || !curStage.gl) return -1n;
            if (curStage.contextLost) return -2n;
            return BigInt(curStage.ctxGen || 1);
          }
          if (!curStage || !curStage.gl || curStage.contextLost) return -1n;
          const gl = curStage.gl;
          if (op === 0) { gl.viewport(Number(r1) | 0, Number(r2) | 0, Number(r3) | 0, Number(r4) | 0); return 0n; }
          if (op === 1) { gl.clearColor(Number(r1) / 1000, Number(r2) / 1000, Number(r3) / 1000, Number(r4) / 1000); return 0n; }
          if (op === 2) {
            const m = Number(r1) | 0;
            let mask = 0;
            if (m & 1) mask |= gl.COLOR_BUFFER_BIT;
            if (m & 2) mask |= gl.DEPTH_BUFFER_BIT;
            if (mask) gl.clear(mask);
            return 0n;
          }
          if (op === 3) {
            const st = Number(r1) === 0 ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER;
            const lenN = Number(r3) | 0;
            const src = lenN > 0 ? dec.decode(u8.subarray(...(() => { const [p, n] = safeRange(r2, BigInt(lenN)); return [p, p + n]; })())) : readAthStr(r2);
            const sh = gl.createShader(st);
            gl.shaderSource(sh, src); gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return -1n; }
            const sid = glUser.nextId++; glUser.shaders.set(sid, sh); return BigInt(sid);
          }
          if (op === 4) {
            const vs = glUser.shaders.get(Number(r1) | 0), fs = glUser.shaders.get(Number(r2) | 0);
            if (!vs || !fs) return -1n;
            const pr = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
            if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { gl.deleteProgram(pr); return -1n; }
            const pid = glUser.nextId++; glUser.progs.set(pid, pr); return BigInt(pid);
          }
          if (op === 5) {
            const pid = Number(r1) | 0;
            const pr = pid === 0 ? null : glUser.progs.get(pid);
            if (pid !== 0 && !pr) return -1n;
            gl.useProgram(pr); curStage.curProg = pr; return 0n;
          }
          if (op === 6) {
            const tgt = Number(r1) === 1 ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
            const blen = Number(r3) | 0;
            const [p, n] = safeRange(r2, BigInt(Math.max(0, blen)));
            const bufObj = gl.createBuffer();
            if (tgt === gl.ELEMENT_ARRAY_BUFFER) {
              if (!glUser.vao) glUser.vao = gl.createVertexArray();
              gl.bindVertexArray(glUser.vao); curStage.curVao = glUser.vao;
            } else {
              curStage.curArrayBuf = bufObj;
            }
            gl.bindBuffer(tgt, bufObj);
            gl.bufferData(tgt, u8.subarray(p, p + n), Number(r4) !== 0 ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
            const bid = glUser.nextId++; glUser.bufs.set(bid, { tgt, obj: bufObj }); return BigInt(bid);
          }
          if (op === 7) {
            const b = glUser.bufs.get(Number(r1) | 0);
            if (!b) return -1n;
            const [p, n] = safeRange(r3, BigInt(Math.max(0, Number(r4) | 0)));
            if (b.tgt === gl.ARRAY_BUFFER) curStage.curArrayBuf = b.obj;
            gl.bindBuffer(b.tgt, b.obj); gl.bufferSubData(b.tgt, Number(r2) | 0, u8.subarray(p, p + n));
            return 0n;
          }
          if (op === 8) {
            const w = Number(r1) | 0, h = Number(r2) | 0, fmt = Number(r3) | 0;
            if (w <= 0 || h <= 0) return -1n;
            const tex = gl.createTexture();
            gl.activeTexture(gl.TEXTURE3);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            if (r4 !== 0n && Number(r5) > 0) {
              const [p, n] = safeRange(r4, r5);
              if (fmt === 2) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, w, h, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(memBuf, p, n >>> 2));
              else if (fmt === 1) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, new Float32Array(memBuf, p, n >>> 2));
              else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, u8.subarray(p, p + n));
            } else {
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            }
            const tid = glUser.nextId++; glUser.texs.set(tid, tex); return BigInt(tid);
          }
          if (op === 9) {
            const slot = Number(r1) & 15, tex = glUser.texs.get(Number(r2) | 0) || null;
            gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, tex); return 0n;
          }
          if (op === 10) {
            const modes = [gl.TRIANGLES, gl.LINES, gl.POINTS];
            const mode = modes[Number(r1) & 3] || gl.TRIANGLES, cnt = Number(r2) | 0, eb = Number(r3) | 0, vb = Number(r4) | 0, ic = Number(r5) | 0;
            if (!glUser.vao) glUser.vao = gl.createVertexArray();
            gl.bindVertexArray(glUser.vao); curStage.curVao = glUser.vao;
            if (vb > 0) {
              const vbo = glUser.bufs.get(vb); if (!vbo) return -1n;
              gl.bindBuffer(gl.ARRAY_BUFFER, vbo.obj);
              curStage.curArrayBuf = vbo.obj;
            }
            if (eb > 0) {
              const ebo = glUser.bufs.get(eb); if (!ebo) return -1n;
              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo.obj);
              if (ic > 1) gl.drawElementsInstanced(mode, cnt, gl.UNSIGNED_INT, 0, ic);
              else gl.drawElements(mode, cnt, gl.UNSIGNED_INT, 0);
            } else {
              if (ic > 1) gl.drawArraysInstanced(mode, 0, cnt, ic);
              else gl.drawArrays(mode, 0, cnt);
            }
            return 0n;
          }
          if (op === 12) {
            const pk = Number(r1) | 0;
            const idx = pk & 255, sz = (pk >> 8) & 255, tyK = (pk >> 16) & 255, norm = ((pk >> 24) & 255) !== 0;
            const stride = Number(r2) | 0, offset = Number(r3) | 0, vb = Number(r4) | 0, divisor = Number(r5) | 0;
            if (!glUser.vao) glUser.vao = gl.createVertexArray();
            gl.bindVertexArray(glUser.vao); curStage.curVao = glUser.vao;
            if (vb > 0) {
              const vbo = glUser.bufs.get(vb); if (!vbo) return -1n;
              gl.bindBuffer(gl.ARRAY_BUFFER, vbo.obj);
              curStage.curArrayBuf = vbo.obj;
            }
            const glTy = (tyK === 1) ? gl.UNSIGNED_BYTE : (tyK === 2) ? gl.INT : gl.FLOAT;
            gl.enableVertexAttribArray(idx);
            if (tyK === 2) gl.vertexAttribIPointer(idx, sz, glTy, stride, offset);
            else gl.vertexAttribPointer(idx, sz, glTy, norm, stride, offset);
            gl.vertexAttribDivisor(idx, Math.max(0, divisor));
            return 0n;
          }
          if (op === 13) {
            const k = Number(r1) | 0, rid = Number(r2) | 0;
            if (k === 0) { const p = glUser.progs.get(rid); if (p) gl.deleteProgram(p); glUser.progs.delete(rid); if (curStage.curProg === p) curStage.curProg = null; }
            else if (k === 1) { const b = glUser.bufs.get(rid); if (b) gl.deleteBuffer(b.obj); glUser.bufs.delete(rid); if (b && curStage.curArrayBuf === b.obj) curStage.curArrayBuf = null; }
            else if (k === 2) { const t = glUser.texs.get(rid); if (t) gl.deleteTexture(t); glUser.texs.delete(rid); }
            else if (k === 3) { const s = glUser.shaders.get(rid); if (s) gl.deleteShader(s); glUser.shaders.delete(rid); }
            else if (k === 4 && glUser.locs) { glUser.locs.delete(rid); }
            return 0n;
          }
          if (op === 14) {
            const pr = glUser.progs.get(Number(r1) | 0);
            if (!pr) return -1n;
            const loc = gl.getUniformLocation(pr, readAthStr(r2));
            if (!loc) return -1n;
            if (!glUser.locs) glUser.locs = new Map();
            const lid = glUser.nextId++;
            glUser.locs.set(lid, loc);
            return BigInt(lid);
          }
          if (op === 15) {
            const loc = glUser.locs && glUser.locs.get(Number(r1) | 0);
            const cnt = Number(r2) | 0;
            if (!loc || (cnt !== 1 && cnt !== 2 && cnt !== 3 && cnt !== 4 && cnt !== 16)) return -1n;
            const [p, n] = safeRange(r3, BigInt(cnt * 4));
            const fv = new Float32Array(memBuf, p, cnt);
            if (cnt === 1) gl.uniform1fv(loc, fv);
            else if (cnt === 2) gl.uniform2fv(loc, fv);
            else if (cnt === 3) gl.uniform3fv(loc, fv);
            else if (cnt === 4) gl.uniform4fv(loc, fv);
            else gl.uniformMatrix4fv(loc, false, fv);
            return 0n;
          }
          return -1n;
        }
        // --- DOM Events, URL/History, Fetch Abort [0xB2] ---
        if (id === 0xB2) {
          const op = Number(r0) | 0;
          if (op === 0) {
            const el = domNodes.get(Number(r1) | 0);
            const evName = cleanCtrl(readAthStr(r2)).trim();
            const cbPc = Number(r3) | 0;
            if (!el || !evName || !cbPc || !instanceRef || typeof instanceRef.exports.ath_call !== 'function') return -1n;
            const fn = () => {
              syncMemViews();
              instanceRef.exports.ath_call(cbPc, BigInt(Number(r1) | 0), r4);
            };
            el.addEventListener(evName, fn);
            const lid = nextListenerId++;
            listeners.set(lid, { el, ev: evName, fn });
            return BigInt(lid);
          }
          if (op === 1) {
            const l = listeners.get(Number(r1) | 0);
            if (!l) return -1n;
            l.el.removeEventListener(l.ev, l.fn);
            listeners.delete(Number(r1) | 0);
            return 0n;
          }
          if (op === 2) {
            const hid = Number(r1) | 0;
            const el = domNodes.get(hid);
            if (el) domIds.delete(el);
            domNodes.delete(hid);
            return 0n;
          }
          if (op === 3) {
            if (typeof location === 'undefined') return -1n;
            return writeUtf8Buf(location.href || '', r1, r2);
          }
          if (op === 4) {
            if (typeof history === 'undefined') return -1n;
            const url = cleanCtrl(readAthStr(r1));
            if (!url || /^(javascript|data|vbscript):/i.test(url)) return -1n;
            try {
              if (Number(r2) !== 0) history.replaceState(null, '', url);
              else history.pushState(null, '', url);
              return 0n;
            } catch (_) { return -1n; }
          }
          if (op === 5) {
            const rid = Number(r1) | 0;
            const rec = fetchReqs.get(rid);
            if (!rec) return -1n;
            try { if (rec.abortCtrl) rec.abortCtrl.abort(); } catch (_) {}
            fetchReqs.delete(rid);
            return 0n;
          }
          if (op === 6) {
            if (inputState.evQueue.length === 0) return 0n;
            const [p] = safeRange(r1, 20n);
            const ev = inputState.evQueue.shift();
            for (let k = 0; k < 5; k++) dv.setInt32(p + k * 4, ev[k] | 0, true);
            return 1n;
          }
          return -1n;
        }
        // --- Frame Loop, Timers, Clipboard, Visibility [0xB3] ---
        if (id === 0xB3) {
          const op = Number(r0) | 0;
          if (op === 0) {
            const cbPc = Number(r1) | 0;
            if (frameCb.rafId) {
              try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameCb.rafId); else clearTimeout(frameCb.rafId); } catch (_) {}
              frameCb.rafId = 0;
            }
            if (cbPc === 0) { frameCb.pc = 0; return 0n; }
            if (!instanceRef || typeof instanceRef.exports.ath_call !== 'function') return -1n;
            frameCb.pc = cbPc;
            frameCb.ud = r2;
            frameCb.lastTs = performance.now();
            const sched = (fn) => (typeof requestAnimationFrame === 'function') ? requestAnimationFrame(fn) : setTimeout(() => fn(performance.now()), 16);
            const tick = (ts) => {
              if (frameCb.pc !== cbPc) return;
              const dtUs = Math.max(0, Math.round((ts - frameCb.lastTs) * 1000));
              frameCb.lastTs = ts;
              syncMemViews();
              const cont = Number(instanceRef.exports.ath_call(frameCb.pc, BigInt(dtUs), frameCb.ud));
              if (cont >= 0 && frameCb.pc === cbPc) frameCb.rafId = sched(tick);
              else frameCb.rafId = 0;
            };
            frameCb.rafId = sched(tick);
            return 1n;
          }
          if (op === 1) {
            const ms = Math.max(0, Number(r1) | 0), repeat = Number(r2) !== 0, cbPc = Number(r3) | 0;
            if (!cbPc || !instanceRef || typeof instanceRef.exports.ath_call !== 'function') return -1n;
            const tid = nextTimerId++;
            const fn = () => {
              if (!timers.has(tid)) return;
              if (!repeat) timers.delete(tid);
              syncMemViews();
              instanceRef.exports.ath_call(cbPc, BigInt(tid), r4);
            };
            const h = repeat ? setInterval(fn, ms) : setTimeout(fn, ms);
            timers.set(tid, { id: h, repeat });
            return BigInt(tid);
          }
          if (op === 2) {
            const tid = Number(r1) | 0;
            const t = timers.get(tid);
            if (!t) return -1n;
            if (t.repeat) clearInterval(t.id); else clearTimeout(t.id);
            timers.delete(tid);
            return 0n;
          }
          if (op === 3) {
            if (typeof navigator === 'undefined' || !navigator.clipboard) return -1n;
            navigator.clipboard.writeText(readAthStr(r1)).catch(() => {});
            return 0n;
          }
          if (op === 4) {
            if (typeof document === 'undefined') return -1n;
            document.title = cleanCtrl(readAthStr(r1));
            return 0n;
          }
          if (op === 5) return (typeof document !== 'undefined' && document.hidden) ? 0n : 1n;
          return -1n;
        }
        // --- Async Binary Assets & Downloads [0xB4] ---
        if (id === 0xB4) {
          const op = Number(r0) | 0;
          if (op === 0) {
            if (typeof fetch !== 'function') return -1n;
            const url = readAthStr(r1);
            if (!isSafeFetchUrl(url)) return -1n;
            const aid = nextAssetId++;
            const abortCtrl = (typeof AbortController === 'function') ? new AbortController() : null;
            const rec = { state: 0, bytes: null, abortCtrl };
            assets.set(aid, rec);
            fetch(url, { credentials: 'omit', signal: abortCtrl ? abortCtrl.signal : undefined }).then(async (resp) => {
              if (!resp.ok) { rec.state = -1; return; }
              const ab = await resp.arrayBuffer();
              if (ab.byteLength > MAX_FETCH_BYTES) { rec.state = -1; return; }
              rec.bytes = new Uint8Array(ab);
              rec.state = 1;
            }).catch(() => { rec.state = -1; });
            return BigInt(aid);
          }
          if (op === 1) { const r = assets.get(Number(r1) | 0); return r ? BigInt(r.state) : -1n; }
          if (op === 2) { const r = assets.get(Number(r1) | 0); return (r && r.state === 1 && r.bytes) ? BigInt(r.bytes.length) : -1n; }
          if (op === 3) {
            const r = assets.get(Number(r1) | 0);
            if (!r || r.state !== 1 || !r.bytes) return -1n;
            const off = Math.max(0, Number(r2) | 0);
            if (off >= r.bytes.length) return 0n;
            return writeBytesBuf(r.bytes.subarray(off), r3, r4);
          }
          if (op === 4) {
            const aid = Number(r1) | 0, r = assets.get(aid);
            if (r && r.abortCtrl) { try { r.abortCtrl.abort(); } catch (_) {} }
            assets.delete(aid);
            return 0n;
          }
          if (op === 5) {
            if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return -1n;
            const fname = cleanCtrl(readAthStr(r1)).replace(/[\/\\]/g, '_') || 'download.bin';
            const mime = cleanCtrl(readAthStr(r2)) || 'application/octet-stream';
            const [p, n] = safeRange(r3, r4);
            const blob = new Blob([u8.slice(p, p + n)], { type: mime });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = fname; a.style.display = 'none';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            return 0n;
          }
          return -1n;
        }
        // --- OS-Parity Syscalls (software FB 0x10..0x16/0x1C/0x39, stderr/time/random/cpus/panic/clock) ---
        if (id === 0x10) {
          const w = Number(r0) | 0, h = Number(r1) | 0;
          if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return 0n;
          const fid = nextFbId++;
          fbs.set(fid, { w, h, px: new Uint32Array(w * h) });
          return BigInt(fid);
        }
        if (id === 0x11) { const fb = fbs.get(Number(r0) | 0); if (!fb) return -1n; fb.px.fill(Number(r1 & 0xFFFFFFFFn) >>> 0); return 0n; }
        if (id === 0x12) {
          const fb = fbs.get(Number(r0) | 0), x = Number(r1) | 0, y = Number(r2) | 0;
          if (fb && x >= 0 && y >= 0 && x < fb.w && y < fb.h) fb.px[y * fb.w + x] = Number(r3 & 0xFFFFFFFFn) >>> 0;
          return 0n;
        }
        if (id === 0x13) {
          const fb = fbs.get(Number(r0) | 0); if (!fb) return -1n;
          let x0 = Number(r1) | 0, y0 = Number(r2) | 0; const x1 = Number(r3) | 0, y1 = Number(r4) | 0, col = Number(r5 & 0xFFFFFFFFn) >>> 0;
          const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
          let err = dx + dy;
          for (;;) {
            if (x0 >= 0 && y0 >= 0 && x0 < fb.w && y0 < fb.h) fb.px[y0 * fb.w + x0] = col;
            if (x0 === x1 && y0 === y1) break;
            const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; }
          }
          return 0n;
        }
        if (id === 0x14) return fbs.has(Number(r0) | 0) ? 0n : -1n;
        if (id === 0x15) { const fb = fbs.get(Number(r0) | 0); return fb ? BigInt(fb.w) : -1n; }
        if (id === 0x16) { const fb = fbs.get(Number(r0) | 0); return fb ? BigInt(fb.h) : -1n; }
        if (id === 0x1C) {
          const fb = fbs.get(Number(r0) | 0); if (!fb) return -1n;
          const x0 = Math.max(0, Number(r1) | 0), y0 = Math.max(0, Number(r2) | 0);
          const x1 = Math.min(fb.w, (Number(r1) | 0) + (Number(r3) | 0)), y1 = Math.min(fb.h, (Number(r2) | 0) + (Number(r4) | 0));
          const col = Number(r5 & 0xFFFFFFFFn) >>> 0;
          for (let yy = y0; yy < y1; yy++) fb.px.fill(col, yy * fb.w + x0, yy * fb.w + x1);
          return 0n;
        }
        if (id === 0x39) { fbs.delete(Number(r0) | 0); return 0n; }
        if (id === 0x35) { const [a, n] = safeRange(r0, r1); onErr(dec.decode(u8.subarray(a, a + n))); return 0n; }
        if (id === 0x37) return BigInt(Date.now()) * 1000000n;
        if (id === 0x38) {
          const [a, n] = safeRange(r0, r1);
          if (n > 0 && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
            for (let off = 0; off < n; off += 65536) globalThis.crypto.getRandomValues(u8.subarray(a + off, a + Math.min(n, off + 65536)));
            return BigInt(n);
          }
          return -1n;
        }
        if (id === 0x4D) return BigInt((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 1);
        if (id === 0x75) { const [a, l] = readAthStrStrict(r0); throw new Error('WATH panic: ' + dec.decode(u8.subarray(a, a + l))); }
        if (id === 0x87) return (Number(r0) === 0) ? BigInt(Date.now()) * 1000000n : BigInt(Math.floor(performance.now() * 1e6));
        // Memory & string builtins (strict safeRange + 0xFFFF extended strings)
        if (id === 0x1D) { const [a, n] = safeRange(r0, r1); u8.fill(Number(r2) & 0xFF, a, a + n); return 0n; }
        if (id === 0x1E) { const [d, n] = safeRange(r0, r2); const [s] = safeRange(r1, r2); u8.copyWithin(d, s, s + n); return 0n; }
        if (id === 0x1A) {
          const [a] = safeRange(r0, r1 * 8n); const cnt = Number(r1);
          for (let i = 0; i < cnt; i++) dv.setBigInt64(a + i * 8, r2, true);
          return 0n;
        }
        if (id === 0x1B) { const [d] = safeRange(r0, r2 * 8n); const [s, n] = safeRange(r1, r2 * 8n); u8.copyWithin(d, s, s + n); return 0n; }
        if (id === 0x18) {
          const [a, la] = readAthStrStrict(r0); const [b, lb] = readAthStrStrict(r1);
          const n = Math.min(la, lb);
          for (let i = 0; i < n; i++) if (u8[a + i] !== u8[b + i]) return u8[a + i] < u8[b + i] ? -1n : 1n;
          return la === lb ? 0n : (la < lb ? -1n : 1n);
        }
        if (id === 0x19) {
          const [s, l] = readAthStrStrict(r1); const [d] = safeRange(r0, BigInt(l));
          if (l < 0xFFFF) { if (d < 2) throw new RangeError('WATH bad str dst'); dv.setUint16(d - 2, l, true); }
          else { if (d < 6) throw new RangeError('WATH bad ext str dst'); dv.setUint16(d - 2, 0xFFFF, true); dv.setUint32(d - 6, l, true); }
          u8.copyWithin(d, s, s + l); return r0;
        }
        if (id === 0x2B) { const [a, n] = safeRange(r0, r1); const s = dec.decode(u8.subarray(a, a + n)); if (onPrint) onPrint(s); else outChunks.push(s); return 0n; }
        if (id === 0x2C) return 0n;
        if (id === 0x30) {
          const [a, n] = safeRange(r0, r2); const [b] = safeRange(r1, r2);
          for (let i = 0; i < n; i++) if (u8[a + i] !== u8[b + i]) return u8[a + i] < u8[b + i] ? -1n : 1n;
          return 0n;
        }
        if (id === 0x31) {
          const [a, n] = safeRange(r0, r2); const c = Number(r1) & 0xFF;
          for (let i = 0; i < n; i++) if (u8[a + i] === c) return BigInt(i);
          return -1n;
        }
        return -1n;
      }
    }
  };

  const { instance } = await WebAssembly.instantiate(mod.wasm, env);
  instanceRef = instance;
  mem = instance.exports.memory;
  syncMemViews();
  mod.meta.boot_ms = Math.max(1, Math.round(performance.now() - tStart));

  return {
    meta: mod.meta,
    instance,
    invoke(args = [], stage = null) {
      curArgs = args.map(String);
      outChunks = [];
      curStage = stage;
      const rc = Number(instance.exports.main());
      return { rc, out: outChunks.join('') };
    },
    prepareGpuPrograms(pcs, stage, instanced = []) {
      const gl = stage.gl;
      if (!stage.parallelCompile) return true;
      const queue = (pc, isSun) => {
        const gpuInst = isSun !== undefined;
        const cache = gpuInst ? stage.glProgramsGpuInst : stage.glPrograms;
        const key = gpuInst ? pc * 2 + Number(isSun) : pc;
        const pendingKey = gpuInst ? 'inst:' + key : key;
        if (cache.has(key) || stage.linking.has(pendingKey)) return;
        const source = mod.gpuShaders.get(pc);
        if (!source) return;
        const link = gpuInst ? linkGpuProgramInstanced(gl, source, isSun) : linkGpuProgram(gl, source);
        if (link) stage.linking.set(pendingKey, { ...link, cache, key });
      };
      for (const pc of pcs) queue(pc);
      for (const {pc, isSun} of instanced) queue(pc, isSun);
      for (const [pendingKey, entry] of stage.linking) {
        if (!gl.getProgramParameter(entry.prog, stage.parallelCompile.COMPLETION_STATUS_KHR)) continue;
        if (entry.cache.has(entry.key)) gl.deleteProgram(entry.prog);
        else entry.cache.set(entry.key, finishGpuProgram(gl, entry));
        stage.linking.delete(pendingKey);
        stage.curProg = null;
      }
      return stage.linking.size === 0;
    },
    invokeFrame(args, stage) {
      curArgs = args;
      curStage = stage;
      instance.exports.main();
    },
    call(pc, a0 = 0n, a1 = 0n, stage = null) {
      if (typeof instance.exports.ath_call !== 'function') return -1n;
      curStage = stage;
      return instance.exports.ath_call(pc | 0, BigInt(a0), BigInt(a1));
    },
    cleanup: cleanupHost,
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
    hashInput: 'Atherium v0.35.0',
  };
  applyTheme(state.theme);

  const metaLine = `${app.meta.crc32_hex}|${app.meta.total_bytes}|${app.meta.wasm_bytes}|${app.meta.athbin_bytes}|${app.meta.mem_pages}|${app.meta.boot_ms}|${app.meta.gpu_shader_count}`;
  // User free-fly camera (ATHRE 3D). mode 0 = auto orbit, 1 = WASD + look free-fly / spin stress.
  const cam = { mode: 0, ex: 0, ey: 2.65, ez: 7.8, yaw: Math.PI, pitch: -0.20, animate: false, spin: false, spinT: 0, frozenTick: 0 };
  let rafId = 0;
  let activeStage = null;
  // Wasm keeps scene data across route changes and large-scene teardown.
  let gpuGeneration = 0;
  let frameTick = 0;
  let lastFpsT = performance.now();
  let fpsFrames = 0;

  function releaseBigGpuResources(gl, st, includeFences) {
    if (!gl || !st) return;
    if (st.gbufRing) {
      for (const t of st.gbufRing) if (t) gl.deleteTexture(t);
      st.gbufRing = [null, null, null];
    }
    st.gbufRows = [0, 0, 0];
    st.gbufIdx = 2;
    if (st.visTex) { gl.deleteTexture(st.visTex); st.visTex = null; }
    if (st.visDrb) { gl.deleteRenderbuffer(st.visDrb); st.visDrb = null; }
    if (st.visFbo) { gl.deleteFramebuffer(st.visFbo); st.visFbo = null; }
    st.visW = 0; st.visH = 0;
    if (st.smapTex) { gl.deleteTexture(st.smapTex); st.smapTex = null; }
    if (st.sunFbo) { gl.deleteFramebuffer(st.sunFbo); st.sunFbo = null; }
    st.sunW = 0; st.sunH = 0;
    if (st.retainedVbo) { gl.deleteBuffer(st.retainedVbo); st.retainedVbo = null; }
    if (st.retainedVao) { gl.deleteVertexArray(st.retainedVao); st.retainedVao = null; }
    st.retainedReady = false;
    st.retainedCount = 0;
    // The programs survive scene changes, but Wasm must repopulate the new textures.
    st.ctxGen = ++gpuGeneration;
    if (includeFences && st.bigFences && st.bigFences.length) {
      while (st.bigFences.length) gl.deleteSync(st.bigFences.shift());
    }
  }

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
        releaseBigGpuResources(gl, activeStage, true);
        if (activeStage.tileVbos) {
          for (const b of activeStage.tileVbos) if (b) gl.deleteBuffer(b);
          activeStage.tileVbos = [];
        }
        if (activeStage.tileVaos) {
          for (const va of activeStage.tileVaos) if (va) gl.deleteVertexArray(va);
          activeStage.tileVaos = [];
        }
        if (activeStage.vao) gl.deleteVertexArray(activeStage.vao);
        if (activeStage.emptyVao) { gl.deleteVertexArray(activeStage.emptyVao); activeStage.emptyVao = null; }
        for (const entry of activeStage.linking.values()) gl.deleteProgram(entry.prog);
        for (const e of activeStage.glPrograms.values()) {
          if (e && e.prog) gl.deleteProgram(e.prog);
        }
        activeStage.glPrograms.clear();
        if (activeStage.glProgramsGpuInst) {
          for (const e of activeStage.glProgramsGpuInst.values()) {
            if (e && e.prog) gl.deleteProgram(e.prog);
          }
          activeStage.glProgramsGpuInst.clear();
        }
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      }
      activeStage = null;
    }
  }

  function resetFpsWindow(keepFrameInterval = false) {
    // Include the transition in the next hitch report, even if linking takes several rAFs.
    const previous = keepFrameInterval && activeStage ? activeStage.prevT : 0;
    lastFpsT = previous || performance.now();
    fpsFrames = 0;
    if (activeStage) {
      activeStage.cpuMsSum = 0;
      activeStage.dtCount = 0;
      activeStage.prevT = previous;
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
      g.bindVertexArray(v);
      return { vao: v, tileVaos: tvas, tileVbos: tbs, tileCap: tcap };
    };
    let vao = null, tileVaos = [], tileVbos = [], tileCap = 32768;
    let maxDim = 4096;
    let timerExt = null;
    if (gl) {
      const gs = initGlState(gl);
      vao = gs.vao; tileVaos = gs.tileVaos; tileVbos = gs.tileVbos; tileCap = gs.tileCap;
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
      retainedVao: null, retainedVbo: null, retainedCap: 0, retainedReady: false, retainedCount: 0, retainedPtr: -1,
      curVao: vao, curArrayBuf: null, ioGen: 0, maxDim, contextLost: false, ctxGen: ++gpuGeneration, rootEl: root,
      curTarget: 0, gbufRing: [null, null, null], gbufRows: [0, 0, 0], gbufIdx: 2, memU32Buf: null, memU32: null,
      visFbo: null, visTex: null, visDrb: null, visW: 0, visH: 0, zeroU4: new Uint32Array(4),
      sunFbo: null, smapTex: null, sunW: 0, sunH: 0,
      timerExt, timerPool: [], timerRing: [{ q: null, frame: 0 }, { q: null, frame: 0 }], timerHead: 0, timerTail: 0, timerCount: 0, timerScheduled: false, frameSeq: 0,
      invColor: (isMobileTbdr && gl && typeof gl.invalidateFramebuffer === 'function') ? [gl.COLOR] : null,
      reflex: { syncs: [], realGpuMs: 0, hasRealTimer: false },
      glPrograms: new Map(), glProgramsGpuInst: new Map(), emptyVao: null, curProg: null, linking: new Map(), bigProgramsReady: false,
      parallelCompile: gl && gl.getExtension('KHR_parallel_shader_compile'), bigFences: [],
      ioBuf: null, ioPtr: -1, ioView: null,
      cpuMsSum: 0, dtBuf: new Float64Array(256), dtSort: new Float64Array(256), dtCount: 0, prevT: 0,
      justCompiled: false,
      lastBackend: gl ? 'athre-gpu' : 'cpu', lastW: 0, lastH: 0
    };
    activeStage = stage;

    let bigShaderIds, instancedShaders;
    let warmupId = null;
    const prepareBigPrograms = () => {
      if (stage.parallelCompile) {
        if (!bigShaderIds) {
          const ids = app.invoke(['big-shaders']).out.trim();
          bigShaderIds = /^\d+(?:\s+\d+)*$/.test(ids) ? ids.split(/\s+/).map(Number) : [];
          // The big-shaders command returns sun, visibility, sky and deferred PCs.
          // Only the first two also have GPU-driven instanced variants.
          instancedShaders = bigShaderIds.slice(0, 2).map((pc, i) => ({ pc, isSun: i === 0 }));
        }
        stage.bigProgramsReady = app.prepareGpuPrograms(bigShaderIds, stage, instancedShaders);
      } else {
        // Without the extension, leave synchronous compilation to the first draw.
        stage.bigProgramsReady = true;
      }
      return stage.bigProgramsReady;
    };
    const warmBigPrograms = () => {
      warmupId = null;
      if (activeStage !== stage || stage.contextLost || !isActiveVisible() || stage.bigProgramsReady ||
          state.demo !== '0' || state.backend !== '1' || Number(state.parts) > 15) return;
      prepareBigPrograms();
    };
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
          const orbR = np <= 256 ? 13.0 : (np <= 1024 ? 18.0 : (np <= 2048 ? 22.0 : (np <= 4000 ? 26.0 : (np <= 8192 ? 31.0 : (np <= 16384 ? 42.0 : 66.0)))));
          const orbY = np <= 256 ? 4.4  : (np <= 1024 ? 5.8  : (np <= 2048 ? 7.0  : (np <= 4000 ? 8.4  : (np <= 8192 ? 10.2 : (np <= 16384 ? 13.5 : 20.0)))));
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
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        for (let i = 0; i < stage.timerRing.length; i++) stage.timerRing[i].q = null;
        stage.timerHead = 0;
        stage.timerTail = 0;
        stage.timerCount = 0;
        stage.timerPool.length = 0;
        stage.glPrograms.clear();
        if (stage.glProgramsGpuInst) stage.glProgramsGpuInst.clear();
        stage.linking.clear();
        stage.bigProgramsReady = false;
        stage.bigFences = [];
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
        stage.emptyVao = null;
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
        stage.retainedReady = false;
        stage.retainedCount = 0;
        stage.curVao = gs.vao;
        stage.curArrayBuf = null;
        stage.tileOff = 0;
        stage.glPrograms.clear();
        if (stage.glProgramsGpuInst) stage.glProgramsGpuInst.clear();
        stage.curProg = null;
        stage.lastW = -1;
        stage.lastH = -1;
        stage.ioGen = 0;
        stage.ioPtr = -1;
        stage.ioBuf = null;
        stage.memU32 = null;
        stage.memU32Buf = null;
        stage.ctxGen = ++gpuGeneration;
        try { stage.timerExt = stage.gl.getExtension('EXT_disjoint_timer_query_webgl2'); } catch (_) { stage.timerExt = null; }
        stage.parallelCompile = stage.gl.getExtension('KHR_parallel_shader_compile');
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
      if (warmupId !== null) window.cancelIdleCallback(warmupId);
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
      // Keep timer queries out of the first frame after a scene or noise change.
      const sampleThis = ((seq % 90) === 6);
      if (sampleThis && g && ext && !stage.contextLost && stage.timerCount < 2) {
        const q = stage.timerPool.length > 0 ? stage.timerPool.pop() : g.createQuery();
        g.beginQuery(ext.TIME_ELAPSED_EXT, q);
        app.invokeFrame(args, stage);
        g.endQuery(ext.TIME_ELAPSED_EXT);
        if (stage.justCompiled) {
          stage.timerPool.push(q);
        } else {
          const slot = stage.timerRing[stage.timerTail];
          slot.q = q;
          slot.frame = seq;
          stage.timerTail = (stage.timerTail + 1) & 1;
          stage.timerCount++;
        }
      } else {
        app.invokeFrame(args, stage);
      }
    };

    let lastRafT = 0;

    // Strictly monotonic, BeginMainFrame-aligned rAF loop:
    // - alpha:true swapchain preserved for Intel/Mesa 4K DMA-BUF zero-copy scanout (shaders write a=1.0 opaque output)
    // - True Zero-Queue Reflex: sub-ms pointerrawupdate/getCoalescedEvents + unadjusted Pointer Lock,
    //   1-deep fence ring + gl.flush() when lowLatency is enabled, avoiding pre-draw GPU-IPC timer stalls.
    const step = (rafTs) => {
      rafId = 0;
      if ((cvGl && !cvGl.isConnected) && (cv2d && !cv2d.isConnected)) { stopAnim(); return; }
      if (!isActiveVisible()) return;
      const bigGpu = state.demo === '0' && Number(state.parts) > 15 && state.backend === '1' && stage.gl;
      const useReflex3D = Boolean(state.lowLatency && state.demo === '0' && state.backend === '1' && stage.gl && !stage.contextLost);
      const maxInFlight = useReflex3D ? 1 : 2;
      if (bigGpu) {
        while (stage.bigFences && stage.bigFences.length >= maxInFlight) {
          const oldest = stage.bigFences[0];
          const status = stage.gl.clientWaitSync(oldest, 0, 0);
          if (status === stage.gl.TIMEOUT_EXPIRED) {
            rafId = requestAnimationFrame(step);
            return;
          }
          stage.gl.deleteSync(oldest);
          stage.bigFences.shift();
        }
      } else if (stage.gl && (stage.visFbo || stage.sunFbo || stage.retainedVbo || (stage.gbufRing && stage.gbufRing.some(Boolean)) || (stage.bigFences && stage.bigFences.length))) {
        releaseBigGpuResources(stage.gl, stage, true);
      }
      if (bigGpu && !stage.bigProgramsReady && !prepareBigPrograms()) {
        if (fpsEl) fpsEl.textContent = 'Preparing scene shaders…';
        rafId = requestAnimationFrame(step);
        return;
      }

      const t0 = performance.now();
      const dtSec = lastRafT ? Math.min(0.05, Math.max(0.001, (rafTs - lastRafT) * 0.001)) : (1 / 60);
      lastRafT = rafTs;

      // Continuous 360° Camera Spin Stress Test (tests aggressive yaw/pitch rotation + dolly + live 3D OBB spin!)
      if (state.demo === '0' && cam.spin) {
        cam.mode = 1;
        cam.spinT += dtSec;
        const np = Number(state.parts) || 15;
        const baseR = np <= 15 ? 6.8 : (np <= 256 ? 9.5 : (np <= 1024 ? 13.0 : (np <= 2048 ? 16.0 : (np <= 4000 ? 19.0 : (np <= 8192 ? 23.0 : (np <= 16384 ? 32.0 : 50.0))))));
        const baseY = np <= 15 ? 2.4 : (np <= 256 ? 3.8 : (np <= 1024 ? 4.8  : (np <= 2048 ? 5.8  : (np <= 4000 ? 6.8  : (np <= 8192 ? 8.2  : (np <= 16384 ? 11.2 : 16.5))))));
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

      const rf = stage.reflex;

      stage.justCompiled = false;
      if (stage.tileVbos && stage.tileVbos.length > 0) {
        stage.tileSlot = (stage.tileSlot + 1) % stage.tileVbos.length;
        stage.tileOff = 0;
      }
      const activeTick = isPaused3d ? cam.frozenTick : frameTick;
      const tickMm = Math.round(activeTick * 1000);
      const cm = (cam.mode ? 1 : 0) | (cam.animate ? 2 : 0);
      const cfg = (((Number(state.demo) | 0) & 15)
        | (((Number(state.res) | 0) & 7) << 4)
        | (((Number(state.backend) | 0) & 1) << 7)
        | ((cm & 15) << 8)
        | (((Number(state.noise) | 0) & 7) << 12)
        | (((Number(state.parts) | 0) & 65535) << 16)) >>> 0;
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

      // Start linking after the small scene has drawn. Poll at most once per
      // frame in idle time. An early switch continues the same pending links.
      if (!bigGpu && !stage.bigProgramsReady && stage.parallelCompile && warmupId === null &&
          state.demo === '0' && state.backend === '1' && typeof window.requestIdleCallback === 'function') {
        warmupId = window.requestIdleCallback(warmBigPrograms);
      }

      // 2-deep fence ring across 3-slot gbufRing keeps CPU and GPU overlapped (1-deep + flush under Reflex).
      if (bigGpu && stage.lastBackend === 'athre-gpu') {
        stage.bigFences.push(stage.gl.fenceSync(stage.gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
        if (useReflex3D) stage.gl.flush();
      }
      const now = performance.now();
      if (stage.justCompiled && !stage.prevT) {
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
  const onRootClick = (ev) => {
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
      resetFpsWindow(true);
      return;
    }
    const noiseBtn = ev.target.closest('[data-wath-noise]');
    if (noiseBtn) {
      state.noise = noiseBtn.getAttribute('data-wath-noise');
      syncCanvasPills();
      resetFpsWindow(true);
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
  };
  root.addEventListener('click', onRootClick);

  const onRootInput = (ev) => {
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
  };
  root.addEventListener('input', onRootInput);

  const onHashChange = () => {
    const r = hashRoute();
    if (r !== state.route) { state.route = r; render(false); }
  };
  window.addEventListener('hashchange', onHashChange);

  const unmount = () => {
    stopAnim();
    root.removeEventListener('click', onRootClick);
    root.removeEventListener('input', onRootInput);
    window.removeEventListener('hashchange', onHashChange);
    app.cleanup();
    root.textContent = '';
  };

  render(false);
  return Object.assign(app, { unmount });
}
