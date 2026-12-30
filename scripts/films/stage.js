// The stage of the films, in WebGL2: flat pictures in space, one camera, and what moves fast is blurred
// (a picture is the middle of many moments).
const W = 1200, H = 750, F = 1500;
const cv = document.querySelector('canvas'); cv.width = W; cv.height = H;
const gl = cv.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: false });
gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_float_blend');
const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
const prog = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const o = gl.createShader(t); gl.shaderSource(o, '#version 300 es\nprecision highp float;\n' + s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); } gl.linkProgram(p); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
const quad = prog(`in vec2 a; uniform mat4 m; uniform vec2 size, jit; uniform float pad; out vec2 q; void main(){ q = a*(size+pad*2.)-pad; gl_Position = m*vec4(q,0.,1.); gl_Position.xy += jit*gl_Position.w; }`, `
in vec2 q; out vec4 o; uniform sampler2D tex; uniform vec2 size; uniform vec4 uv, col, line, mask, mask2; uniform float rad, soft, alpha, hasTex, lineW, dim, split; uniform vec3 tint; uniform int mk;
float box(vec2 p, vec2 b, float r){ vec2 d = abs(p-b*.5)-b*.5+r; return min(max(d.x,d.y),0.)+length(max(d,0.))-r; }
void main(){
  vec2 s = vec2(gl_FragCoord.x, ${H}.-gl_FragCoord.y);
  if (mk == 1 && distance(s, mask.xy) > mask.z) discard;
  if (mk == 2 && dot(s, mask.xy) > mask.z) discard;
  if (mk == 3) { float n = floor(dot(s, mask2.xy)/mask2.z); float a = dot(s, vec2(-mask2.y, mask2.x)); if (mod(n,2.) < 1. ? a > mask.x + n*mask.y : a < mask.z - n*mask.y) discard; }
  if (mk == 4 && distance(s, mask.xy) < mask.z) discard;
  if (mk == 5 && dot(s, mask.xy) < mask.z) discard;
  float d = box(q, size, rad);
  if (soft > 0.) { float a = 1.-smoothstep(-soft, soft, d); o = vec4(col.rgb, col.a*alpha*a*a); return; }
  float w = max(fwidth(d)*.5, 1e-3); float a = 1.-smoothstep(-w, w, d);
  vec4 c = col;
  if (hasTex > .5) { vec2 t = uv.xy + (q/size)*uv.zw; vec4 x = texture(tex, t, -.6); if (split > 0.) { x.r = texture(tex, t+vec2(split,0.), -.6).r; x.b = texture(tex, t-vec2(split,0.), -.6).b; } c = hasTex > 1.5 ? vec4(col.rgb, col.a*x.a) : vec4(mix(x.rgb, tint, col.a), x.a); }
  c.rgb *= dim;
  if (lineW > 0.) c = mix(c, vec4(line.rgb,1.), line.a*smoothstep(-lineW-w, -lineW+w, d));
  o = vec4(c.rgb, c.a*a*alpha);
}`);
const back = prog(`in vec2 a; uniform vec2 jit; void main(){ gl_Position = vec4(a*2.-1.,0.,1.); }`, `
out vec4 o; uniform vec3 base; uniform vec4 g1, g2; uniform vec3 c1, c2;
void main(){ vec2 s = vec2(gl_FragCoord.x, ${H}.-gl_FragCoord.y); float a = exp(-dot(s-g1.xy,s-g1.xy)/(g1.z*g1.z))*g1.w, b = exp(-dot(s-g2.xy,s-g2.xy)/(g2.z*g2.z))*g2.w; o = vec4(base + c1*a + c2*b, 1.); }`);
const copy = prog(`in vec2 a; out vec2 t; void main(){ t = a; gl_Position = vec4(a*2.-1.,0.,1.); }`, `in vec2 t; out vec4 o; uniform sampler2D tex; uniform float k; uniform int mode; void main(){ vec4 c = texture(tex,t); o = mode == 0 ? vec4(pow(c.rgb, vec3(2.2))*k, k) : vec4(pow(c.rgb, vec3(1./2.2)), 1.); }`);
const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
for (const p of [quad, back, copy]) gl.bindAttribLocation(p.p, 0, 'a'), gl.linkProgram(p.p);
for (const p of [quad, back, copy]) for (const n of Object.keys(p.u)) p.u[n] = gl.getUniformLocation(p.p, n);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
const target = (fmt, type, inner) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, inner, W, H, 0, fmt, type, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f }; };
const one = target(gl.RGBA, gl.UNSIGNED_BYTE, gl.RGBA8), sum = target(gl.RGBA, gl.FLOAT, gl.RGBA32F);

// ---------- numbers ----------
const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const M = (...l) => l.reduce(mul);
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const T = (x, y, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const S = (x, y = x) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const rad = (d) => (d * Math.PI) / 180;
const RX = (d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
const RY = (d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
const RZ = (d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };
const P = [2 * F / W, 0, 0, 0, 0, -2 * F / H, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0];
/** A camera that looks at (x, y, z) so that one unit there is `s` pixels, turned about that place. */
const cam = ({ x = W / 2, y = H / 2, z = 0, s = 1, yaw = 0, pitch = 0, roll = 0 } = {}) => M(P, T(0, 0, -F / s), RZ(roll), RX(pitch), RY(yaw), T(-x, -y, -z));
const flat = cam();
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const E = { lin: (t) => t, in: (t) => t ** 3, out: (t) => 1 - (1 - t) ** 3, out5: (t) => 1 - (1 - t) ** 5, io: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), io5: (t) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2), in5: (t) => t ** 5, sine: (t) => (1 - Math.cos(Math.PI * t)) / 2, back: (t, k = 1.4) => 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2,
  // fast away, long soft landing
  whip: (t) => { const a = 0.32; return t < a ? 0.5 * (t / a) ** 2.4 : 1 - 0.5 * (1 - (t - a) / (1 - a)) ** 3.6; } };
const seg = (t, a, b, e = E.io) => e(clamp((t - a) / (b - a)));
const mixO = (a, b, t) => Object.fromEntries(Object.keys({ ...a, ...b }).map((k) => [k, mix(a[k] ?? b[k], b[k] ?? a[k], t)]));
const hex = (h, a = 1) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255, a];
const mixC = (a, b, t) => { const [x, y] = [hex(a), hex(b)]; return '#' + [0, 1, 2].map((i) => Math.round(mix(x[i], y[i], t) * 255).toString(16).padStart(2, '0')).join(''); };

// ---------- pictures ----------
const pages = {}, words = {};
const texture = (src, mips = true) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); return finish(t); };
const finish = (t) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t; };
async function loadPage(key, as = key) { const meta = await (await fetch(`/a/${key}/meta.json`)).json(); pages[as] = { ...meta, src: key, tex: null, now: -1 }; await want(as, 0); }
async function want(key, i) { const p = pages[key]; if (p.now === i) return; const b = await createImageBitmap(await (await fetch(`/a/${p.src}/${String(i).padStart(3, '0')}.jpg`)).blob()); if (!p.tex) p.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, p.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b); finish(p.tex); b.close(); p.now = i; }
/** Words as a picture (white; the colour comes when it is drawn). */
function word(text, px = 200, font = '800', family = 'Bricolage', spacing = -0.03) {
  const k = `${text}|${px}|${font}|${family}`; if (words[k]) return words[k];
  const c = document.createElement('canvas'), x = c.getContext('2d'), R = 2;
  const set = () => { x.font = `${font} ${px * R}px ${family}`; x.letterSpacing = `${px * R * spacing}px`; x.textBaseline = 'alphabetic'; x.fillStyle = '#fff'; };
  set(); const m = x.measureText(text); c.width = Math.ceil(m.width + px * R * 0.2); c.height = Math.ceil(px * R * 1.3); set(); x.fillText(text, px * R * 0.1, px * R);
  return (words[k] = { tex: texture(c), w: c.width / R, h: c.height / R, base: px, pad: px * 0.1 });
}
const pointer = (() => { const c = document.createElement('canvas'); c.width = c.height = 192; const x = c.getContext('2d'); x.scale(8, 8); const p = new Path2D('M5 2.5v17l4.6-4.3 3 6.6 3-1.4-3-6.4h6.3z'); x.shadowColor = '#0008'; x.shadowBlur = 12; x.shadowOffsetY = 6; x.fillStyle = '#fff'; x.fill(p); x.shadowColor = 'transparent'; x.strokeStyle = '#111'; x.lineWidth = 1.3; x.lineJoin = 'round'; x.stroke(p); return texture(c); })();

// ---------- drawing ----------
let list, mask = null;
const g = {
  bg: (base, c1 = '#000000', g1 = [0, 0, 1, 0], c2 = '#000000', g2 = [0, 0, 1, 0]) => list.push({ k: 'bg', base, c1, g1, c2, g2, mask }),
  q: (o) => list.push({ k: 'q', mask, ...o }),
  mask: (m) => (mask = m),
  /** A page of Bento: w units wide with its left top corner at the origin of `m`. ct: the time in its clip. */
  page(key, m, { ct = 0, w = W, crop = null, h = null, r = 14, alpha = 1, shadow = 1, dim = 1, line = 0.22, cursor = 1, tint = null, split = 0, lineC = '#ffffff' } = {}) {
    if (alpha <= 0.002) return;
    const p = pages[key], i = clamp(Math.floor(ct * 25 + 1e-6), 0, p.frames.length - 1), [f, x, y, down, hide] = p.frames[i];
    const [cx, cy, cw, ch] = crop ?? [0, 0, p.w, p.h], hh = h ?? (w * ch) / cw, k = w / cw;
    if (shadow) g.q({ m: M(m, T(0, 26 * k * (cw / p.w), 0)), w, h: hh, r: r + 10, soft: 46 * shadow, col: [0, 0, 0, 0.5], alpha: alpha * Math.min(1, shadow) });
    g.q({ m, w, h: hh, r, page: key, f, uv: [cx / p.w, cy / p.h, cw / p.w, ch / p.h], alpha, dim, line: hex(lineC, line), lineW: line ? 1.6 : 0, tint, split });
    if (cursor && p.touch) {
      // a finger: it is only there around a press
      let near = 9; for (let j = -8; j <= 8; j++) if (p.frames[i + j]?.[3]) near = Math.min(near, Math.abs(j));
      const a = 1 - near / 9, R = 21 * k * mix(1.5, 1, E.out(a));
      if (a > 0.01 && p.frames.length > 1) g.q({ m: M(m, T((x - cx) * k - R, (y - cy) * k - R)), w: 2 * R, h: 2 * R, r: R, col: [0.55, 0.55, 0.62, 0.5], line: [1, 1, 1, 0.95], lineW: 2 * k, alpha: alpha * a * cursor });
    } else if (cursor && !hide && p.frames.length > 1 && ct > 0) {
      const inside = x > cx && y > cy && x < cx + cw && y < cy + ch;
      // the ring of a press
      let last = -1; for (let j = i; j >= 0 && j > i - 12; j--) if (p.frames[j][3] && !p.frames[j - 1]?.[3]) { last = j; break; }
      if (last >= 0 && inside) { const a = (ct * 25 - last) / 11, R = mix(6, 34, E.out(clamp(a))) * k, [, px, py] = p.frames[last]; if (a < 1) g.q({ m: M(m, T((px - cx) * k - R, (py - cy) * k - R)), w: 2 * R, h: 2 * R, r: R, col: [1, 1, 1, 0.05], line: [1, 1, 1, 0.9], lineW: 2.4 * k, alpha: alpha * (1 - a) * cursor }); }
      const z = 34 * k * (down ? 0.86 : 1);
      if (inside) g.q({ m: M(m, T((x - cx) * k - z * 0.2, (y - cy) * k - z * 0.1)), w: z, h: z, r: 0, tex: pointer, uv: [0, 0, 1, 1], alpha: alpha * cursor });
    }
  },
  /** Words: (x, y) is the left end of the base line, or the middle with `mid`. */
  text(text, m, { px = 200, col = '#ffffff', alpha = 1, mid = false, font = '800', family = 'Bricolage', spacing } = {}) { if (alpha <= 0.002) return; const t = word(text, px, font, family, spacing); g.q({ m: M(m, T(mid ? -t.w / 2 : -t.pad, mid ? -px * 0.98 * 0.66 : -px)), w: t.w, h: t.h, r: 0, tex: t.tex, asMask: true, col: hex(col), uv: [0, 0, 1, 1], alpha }); },
  box: (m, w, h, col, { r = 0, alpha = 1, line = null, lineW = 0, soft = 0 } = {}) => alpha > 0.002 && g.q({ m, w, h, r, col: hex(col), alpha, line: line ? hex(line) : null, lineW, soft }),
};
function draw(ops, jx, jy) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, one.f); gl.viewport(0, 0, W, H); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.activeTexture(gl.TEXTURE0);
  for (const o of ops) {
    if (o.k === 'bg') {
      if (o.mask) { // (a masked ground is a square of its colour)
        o.k2 = 1; quadOp({ m: flat, w: W, h: H, r: 0, col: hex(o.base), alpha: 1, mask: o.mask }, 0, 0); continue;
      }
      gl.useProgram(back.p); const u = back.u; gl.uniform3fv(u.base, hex(o.base).slice(0, 3)); gl.uniform3fv(u.c1, hex(o.c1).slice(0, 3)); gl.uniform3fv(u.c2, hex(o.c2).slice(0, 3)); gl.uniform4fv(u.g1, o.g1); gl.uniform4fv(u.g2, o.g2); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else quadOp(o, jx, jy);
  }
}
function quadOp(o, jx, jy) {
  gl.useProgram(quad.p); const u = quad.u;
  gl.uniformMatrix4fv(u.m, false, o.m); gl.uniform2f(u.size, o.w, o.h); gl.uniform2f(u.jit, (2 * jx) / W, (2 * jy) / H); gl.uniform1f(u.pad, o.soft ? o.soft * 1.1 : 0);
  gl.uniform4fv(u.uv, o.uv ?? [0, 0, 1, 1]); gl.uniform4fv(u.col, o.page ? (o.tint ? hex(o.tint[0], o.tint[1]) : [0, 0, 0, 0]) : o.col ?? [0, 0, 0, 0]); gl.uniform3fv(u.tint, o.tint ? hex(o.tint[0]).slice(0, 3) : [0, 0, 0]);
  gl.uniform4fv(u.line, o.line ?? [0, 0, 0, 0]); gl.uniform1f(u.lineW, o.line ? o.lineW ?? 0 : 0); gl.uniform1f(u.rad, Math.min(o.r ?? 0, o.w / 2, o.h / 2)); gl.uniform1f(u.soft, o.soft ?? 0); gl.uniform1f(u.alpha, clamp(o.alpha ?? 1)); gl.uniform1f(u.dim, o.dim ?? 1); gl.uniform1f(u.split, o.split ?? 0);
  const t = o.page ? pages[o.page].tex : o.tex; gl.uniform1f(u.hasTex, t ? (o.asMask ? 2 : 1) : 0); gl.bindTexture(gl.TEXTURE_2D, t ?? pointer);
  const k = o.mask; gl.uniform1i(u.mk, k ? k.kind : 0); if (k) { gl.uniform4fv(u.mask, k.a); gl.uniform4fv(u.mask2, k.b ?? [0, 0, 0, 0]); }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const FPS = 25, SHUTTER = 0.55 / FPS;
let last = '';
/** One picture of the film. Gives null when it is the same as the one before. */
async function render(scene, t, { still = 6, moving = 36 } = {}) {
  const at = (x) => { list = []; mask = null; scene(x, t); return list; };
  const a = at(t), b = at(t + SHUTTER), key = (l) => JSON.stringify(l, (k, v) => (v instanceof WebGLTexture ? undefined : v));
  const ka = key(a), move = ka !== key(b);
  if (!move && ka === last) return null;
  last = move ? '' : ka;
  for (const o of a.concat(b)) if (o.page) { const f = a.concat(b).find((q) => q.page === o.page).f; o.f = f; await want(o.page, f); }
  const spot = (o) => [[0, 0], [o.w, 0], [0, o.h], [o.w, o.h]].map(([x, y]) => { const m = o.m, w = Math.max(80, m[3] * x + m[7] * y + m[15]); return [clamp((m[0] * x + m[4] * y + m[12]) / w, -1.3, 1.3) * W / 2, clamp((m[1] * x + m[5] * y + m[13]) / w, -1.3, 1.3) * H / 2]; });
  let way = 0; if (move && a.length === b.length) a.forEach((o, i) => { if (o.page && b[i].page === o.page) { const [p, q] = [spot(o), spot(b[i])]; p.forEach((c, j) => (way = Math.max(way, Math.hypot(c[0] - q[j][0], c[1] - q[j][1])))); } }); else way = 80;
  const n = move ? Math.round(clamp(way / 3, 8, moving)) : still;
  gl.bindFramebuffer(gl.FRAMEBUFFER, sum.f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  for (let i = 0; i < n; i++) {
    const [jx, jy] = [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5];
    draw(move ? at(t + (SHUTTER * i) / n) : a, jx, jy);
    gl.bindFramebuffer(gl.FRAMEBUFFER, sum.f); gl.useProgram(copy.p); gl.blendFunc(gl.ONE, gl.ONE); gl.bindTexture(gl.TEXTURE_2D, one.t); gl.uniform1f(copy.u.k, 1 / n); gl.uniform1i(copy.u.mode, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND); gl.useProgram(copy.p); gl.bindTexture(gl.TEXTURE_2D, sum.t); gl.uniform1i(copy.u.mode, 1); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let s = ''; for (let i = 0; i < px.length; i += 32768) s += String.fromCharCode.apply(null, px.subarray(i, i + 32768));
  return (move ? 'm' : 's') + btoa(s);
}
