// 把生成的照片级贴图处理成能用的材质：去接缝，推出高度、法线、粗糙度。
// 用法：node client/tools/textures.mjs <原图目录>
// 依赖：node 和 ffmpeg，不装别的。
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] ?? join(here, '../../.renfang-src/tex');
const out = join(here, '../assets/tex');
mkdirSync(out, { recursive: true });

export function load(path) {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path]);
  const [w, h] = probe.stdout.toString().trim().split(',').map(Number);
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 }).stdout;
  const d = new Float32Array(w * h * 3);
  for (let i = 0; i < d.length; i++) d[i] = raw[i] / 255;
  return { w, h, d };
}
export function save(path, w, h, ch, d) {
  const b = Buffer.alloc(w * h * ch);
  for (let i = 0; i < b.length; i++) b[i] = Math.max(0, Math.min(255, Math.round(d[i] * 255)));
  const fmt = { 1: 'gray', 3: 'rgb24', 4: 'rgba' }[ch];
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', fmt, '-s', `${w}x${h}`, '-i', '-', '-frames:v', '1', path], { input: b });
  if (r.status) throw new Error(r.stderr.toString());
}
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

function crop(im, x0, y0, w, h) {
  const d = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) d.set(im.d.subarray(((y + y0) * im.w + x0) * 3, ((y + y0) * im.w + x0 + w) * 3), y * w * 3);
  return { w, h, d };
}
const turn = (im) => {
  const d = new Float32Array(im.d.length);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) for (let c = 0; c < 3; c++) d[(x * im.h + y) * 3 + c] = im.d[(y * im.w + x) * 3 + c];
  return { w: im.h, h: im.w, d };
};
// 左右接缝：在重叠带里找一条差别最小的路切开，再羽化几个像素
function wrapX(im, ov, closed) {
  const { w, h } = im, T = w - ov, cost = new Float32Array(ov * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < ov; x++) {
    let s = 0;
    for (let c = 0; c < 3; c++) { const e = im.d[(y * w + x) * 3 + c] - im.d[(y * w + x + T) * 3 + c]; s += e * e; }
    cost[y * ov + x] = s + 1e-4;
  }
  const solve = (start) => {
    const acc = new Float32Array(ov * h).fill(1e9), from = new Int16Array(ov * h);
    for (let x = 0; x < ov; x++) if (start < 0 || x === start) acc[x] = cost[x];
    for (let y = 1; y < h; y++) for (let x = 0; x < ov; x++) {
      let b = 1e9, bi = x;
      for (let k = -2; k <= 2; k++) { const q = x + k; if (q < 0 || q >= ov) continue; const v = acc[(y - 1) * ov + q] + Math.abs(k) * 0.002; if (v < b) { b = v; bi = q; } }
      acc[y * ov + x] = b + cost[y * ov + x]; from[y * ov + x] = bi;
    }
    let e = 0;
    if (start >= 0) e = start; else for (let x = 1; x < ov; x++) if (acc[(h - 1) * ov + x] < acc[(h - 1) * ov + e]) e = x;
    const total = acc[(h - 1) * ov + e], path = new Int16Array(h);
    for (let y = h - 1; y >= 0; y--) { path[y] = e; e = from[y * ov + e]; }
    return { total, path };
  };
  let best;
  if (closed) { for (let s = 12; s < ov - 12; s += 8) { const r = solve(s); if (!best || r.total < best.total) best = r; } } else best = solve(-1);
  const d = new Float32Array(T * h * 3), F = 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < T; x++) {
    const t = x < ov ? sm(best.path[y] - F, best.path[y] + F, x) : 1;
    for (let c = 0; c < 3; c++) d[(y * T + x) * 3 + c] = mix(x < ov ? im.d[(y * w + x + T) * 3 + c] : 0, im.d[(y * w + x) * 3 + c], t);
  }
  return { w: T, h, d };
}
const tile = (im, ov = 168) => turn(wrapX(turn(wrapX(im, ov, false)), ov, true));

function resize(im, W, H) { // 双线性，环绕
  const d = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + .5) * im.w / W - .5, v = (y + .5) * im.h / H - .5, x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    for (let c = 0; c < 3; c++) {
      const g = (a, b) => im.d[(((b % im.h) + im.h) % im.h * im.w + ((a % im.w) + im.w) % im.w) * 3 + c];
      d[(y * W + x) * 3 + c] = mix(mix(g(x0, y0), g(x0 + 1, y0), fx), mix(g(x0, y0 + 1), g(x0 + 1, y0 + 1), fx), fy);
    }
  }
  return { w: W, h: H, d };
}
function blur(a, w, h, r) { // 环绕的三次盒式模糊
  let s = a;
  for (let k = 0; k < 3; k++) {
    for (const dir of [0, 1]) {
      const o = new Float32Array(w * h), n = dir ? h : w, m = dir ? w : h, st = dir ? w : 1, sl = dir ? 1 : w;
      for (let j = 0; j < m; j++) {
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += s[j * sl + ((i + n) % n) * st];
        for (let i = 0; i < n; i++) { o[j * sl + i * st] = sum / (2 * r + 1); sum += s[j * sl + ((i + r + 1) % n) * st] - s[j * sl + ((i - r + n) % n) * st]; }
      }
      s = o;
    }
  }
  return s;
}
const lumOf = (im) => { const n = im.w * im.h, l = new Float32Array(n); for (let i = 0; i < n; i++) l[i] = im.d[i * 3] * .3 + im.d[i * 3 + 1] * .59 + im.d[i * 3 + 2] * .11; return l; };

// 照片里自带的大面积明暗要抹平，不然一铺开就看出一块一块；keep 只统计主要的那层（比如只看白灰）
function flatten(im, k, lo, hi) {
  const { w, h } = im, n = w * h, l = lumOf(im), m = new Float32Array(n), v = new Float32Array(n);
  let S = 0, C = 0;
  for (let i = 0; i < n; i++) { m[i] = l[i] > lo && l[i] < hi ? 1 : 1e-3; v[i] = l[i] * m[i]; S += v[i]; C += m[i]; }
  const mean = S / C, bv = blur(v, w, h, 70), bm = blur(m, w, h, 70);
  for (let i = 0; i < n; i++) { const g = 1 + (Math.max(.7, Math.min(1.45, mean / (bv[i] / bm[i]))) - 1) * k; for (let c = 0; c < 3; c++) im.d[i * 3 + c] = Math.min(1, im.d[i * 3 + c] * g); }
  return im;
}
const flat = { white: [1, .68, 2], green: [.8, .2, .5], concrete: [.55, 0, 2], steel: [.6, .3, 2], wood: [.5, .2, 2] };

// 每种材质给出：层高 h（0..1）、粗糙度 r；detail 是亮度细节进高度的量，depth 是高度差（毫米），px 是一个像素多少毫米
const kinds = {
  white(im, l) {
    const n = l.length, h = new Float32Array(n), r = new Float32Array(n), b = blur(l, im.w, im.h, 1);
    for (let i = 0; i < n; i++) { const p = sm(.64, .75, b[i]); h[i] = p; r[i] = mix(.88, .9, p); }
    return { h, r, detail: .9, depth: 3.2 };
  },
  green(im, l) {
    const n = l.length, g0 = new Float32Array(n), h = new Float32Array(n), r = new Float32Array(n);
    for (let i = 0; i < n; i++) g0[i] = im.d[i * 3 + 1] - (im.d[i * 3] + im.d[i * 3 + 2]) / 2;
    const g = blur(g0, im.w, im.h, 2), b = blur(l, im.w, im.h, 1), wide = blur(l, im.w, im.h, 10);
    for (let i = 0; i < n; i++) {
      const paint = sm(.026, .044, g[i] / Math.max(.08, b[i])) * (1 - sm(.6, .72, b[i])), lime = sm(.55, .7, b[i]) * (1 - paint);
      h[i] = Math.max(paint, lime * .55);
      r[i] = mix(mix(.86, .92, lime), .34 + .9 * Math.max(0, .36 - wide[i]) + .5 * Math.abs(l[i] - wide[i]), paint);
    }
    return { h, r, detail: .9, depth: 2.6 };
  },
  concrete(im, l) {
    const n = l.length, b = blur(l, im.w, im.h, 14), h = new Float32Array(n), r = new Float32Array(n);
    for (let i = 0; i < n; i++) { h[i] = .6 + (l[i] - b[i]) * 1.6; r[i] = .84 + (l[i] - .5) * .2; }
    return { h, r, detail: 1.1, depth: 2.4 };
  },
  steel(im, l) {
    const n = l.length, h = new Float32Array(n), r = new Float32Array(n), q = new Float32Array(n);
    for (let i = 0; i < n; i++) q[i] = im.d[i * 3] - im.d[i * 3 + 2];
    const s = blur(q, im.w, im.h, 1), b = blur(l, im.w, im.h, 1);
    for (let i = 0; i < n; i++) { const rust = Math.max(sm(.06, .14, s[i]), 1 - sm(.2, .32, b[i])); h[i] = 1 - rust * .8; r[i] = mix(.46, .9, rust); }
    return { h, r, detail: .6, depth: .8 };
  },
  wood(im, l) {
    const n = l.length, b = blur(l, im.w, im.h, 8), h = new Float32Array(n), r = new Float32Array(n);
    for (let i = 0; i < n; i++) { h[i] = sm(.12, .4, l[i]) * .7 + (l[i] - b[i]) * 1.2 + .1; r[i] = .74; }
    return { h, r, detail: .9, depth: 2 };
  },
};
const list = [
  ['white1', 'white', 2.0], ['white2', 'white', 2.0], ['green1', 'green', 1.9], ['green2', 'green', 1.9],
  ['board', 'concrete', 1.7], ['smooth', 'concrete', 2.2], ['floor', 'concrete', 2.6], ['paint1', 'steel', 1.0], ['paint2', 'steel', 1.0], ['wood', 'wood', .6],
];
const only = process.argv.slice(3);
for (const [name, kind, metres] of list) {
  if (only.length && !only.includes(name)) continue;
  let im = load(join(src, name + '.png'));
  if (name === 'green1') im = crop(im, 0, 64, 1024, 960);
  im = resize(tile(flatten(im, ...flat[kind])), 1024, 1024);
  const { w, h: H } = im, n = w * H, l = lumOf(im), k = kinds[kind](im, l), fine = blur(l, w, H, 3), mm = metres * 1000 / w;
  const hh = new Float32Array(n);
  for (let i = 0; i < n; i++) hh[i] = k.h[i] + (l[i] - fine[i]) * k.detail;
  const hs = blur(hh, w, H, 1), occ = blur(hh, w, H, 6), a = new Float32Array(n * 4), nr = new Float32Array(n * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, at = (X, Y) => { const j = ((Y + H) % H) * w + (X + w) % w; return hh[j] * .55 + hs[j] * .45; };
    const dx = (at(x + 1, y) - at(x - 1, y)) * k.depth / (2 * mm), dy = (at(x, y + 1) - at(x, y - 1)) * k.depth / (2 * mm);
    const len = Math.hypot(dx, dy, 1);
    a[i * 4] = im.d[i * 3]; a[i * 4 + 1] = im.d[i * 3 + 1]; a[i * 4 + 2] = im.d[i * 3 + 2]; a[i * 4 + 3] = Math.max(.02, Math.min(1, k.h[i]));
    nr[i * 4] = -dx / len * .5 + .5; nr[i * 4 + 1] = dy / len * .5 + .5; // Godot 用 Y 朝上的法线
    nr[i * 4 + 2] = k.r[i]; nr[i * 4 + 3] = Math.max(.25, Math.min(1, 1 - Math.max(0, occ[i] - hh[i]) * .9));
  }
  save(join(out, name + '_a.png'), w, H, 4, a);
  save(join(out, name + '_n.png'), w, H, 4, nr);
  console.log(name, 'ok');
}

// 噪声：四个通道是四种尺度的环绕噪声，着色器里用来打散重复、画潮痕
if (!only.length || only.includes('noise')) {
  const N = 512;
  const hash = (x, y, s) => { let q = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041); q = Math.imul(q ^ (q >>> 13), 1274126177); return ((q ^ (q >>> 16)) >>> 0) / 4294967296; };
  const vn = (x, y, p, s) => { const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const g = (a, b) => { const t = hash(((a % p) + p) % p, ((b % p) + p) % p, s) * Math.PI * 2; return Math.cos(t) * (x - a) + Math.sin(t) * (y - b); };
    return mix(mix(g(x0, y0), g(x0 + 1, y0), u), mix(g(x0, y0 + 1), g(x0 + 1, y0 + 1), u), v); };
  const fbm = (x, y, p, s, o) => { let a = 0, k = 1, t = 0; for (let i = 0; i < o; i++) { a += vn(x * p, y * p, p, s + i) * k; t += k; k *= .5; p *= 2; } return a / t * 1.35 + .5; };
  const d = new Float32Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4, u = x / N, v = y / N;
    d[i] = fbm(u, v, 4, 1, 5); d[i + 1] = fbm(u, v, 6, 31, 5); d[i + 2] = fbm(u, v, 24, 71, 4);
    // 竖着拉长的流痕：横向细、纵向慢
    let k = 0, a = 1, t = 0; for (let o = 0; o < 4; o++) { const px = 24 << o, py = 2 << o; const X = u * px, Y = v * py; const x0 = Math.floor(X), y0 = Math.floor(Y), fx = sm(0, 1, X - x0), fy = sm(0, 1, Y - y0); const q = (A, B) => hash(((A % px) + px) % px, ((B % py) + py) % py, 90 + o); k += a * mix(mix(q(x0, y0), q(x0 + 1, y0), fx), mix(q(x0, y0 + 1), q(x0 + 1, y0 + 1), fx), fy); t += a; a *= .6; }
    d[i + 3] = k / t;
  }
  save(join(out, 'noise.png'), N, N, 4, d);
  console.log('noise ok');
}
