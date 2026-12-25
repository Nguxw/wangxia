// 贴花和标识：锈水痕、渗水、返碱、地面水渍、手电光斑、门牌和墙上的字。
// 用法：node client/tools/decals.mjs   （写字那步用本机的 Chrome 无头画布，字体是思源黑体 .font-src/noto/NotoSansSC-Bold.otf）
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '../..'), out = join(here, '../assets/decals');
mkdirSync(out, { recursive: true });
const save = (name, w, h, d) => {
  const b = Buffer.alloc(w * h * 4);
  for (let i = 0; i < b.length; i++) b[i] = Math.max(0, Math.min(255, Math.round(d[i] * 255)));
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', '-frames:v', '1', join(out, name + '.png')], { input: b });
  if (r.status) throw new Error(r.stderr.toString());
};
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const rng = (s) => () => { s |= 0; s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hash = (x, y, s) => { let q = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041); q = Math.imul(q ^ (q >>> 13), 1274126177); return ((q ^ (q >>> 16)) >>> 0) / 4294967296; };
const vn = (x, y, s) => { const a = Math.floor(x), b = Math.floor(y), u = sm(0, 1, x - a), v = sm(0, 1, y - b); return mix(mix(hash(a, b, s), hash(a + 1, b, s), u), mix(hash(a, b + 1, s), hash(a + 1, b + 1, s), u), v); };
const fbm = (x, y, s, o = 5) => { let a = 0, k = 1, t = 0; for (let i = 0; i < o; i++) { a += vn(x, y, s + i) * k; t += k; k *= .5; x *= 2.03; y *= 2.03; } return a / t; };
const box = (a, w, h, r) => { let s = a; for (let k = 0; k < 2; k++) for (const v of [0, 1]) { const o = new Float32Array(w * h), n = v ? h : w, m = v ? w : h, st = v ? w : 1, sl = v ? 1 : w; for (let j = 0; j < m; j++) { let c = 0; for (let i = -r; i <= r; i++) c += i >= 0 && i < n ? s[j * sl + i * st] : 0; for (let i = 0; i < n; i++) { o[j * sl + i * st] = c / (2 * r + 1); const p = i + r + 1, q = i - r; c += (p < n ? s[j * sl + p * st] : 0) - (q >= 0 ? s[j * sl + q * st] : 0); } } s = o; } return s; };

// 水顺着墙往下走：一滴一滴沉积，量随路程变少，偶尔拐一下、并到旁边那道里
function streaks(w, h, seed, o) {
  const { drops, from, len, width, wander } = o;
  const R = rng(seed), a = new Float32Array(w * h);
  for (let k = 0; k < drops; k++) {
    let x = w * (.5 + (R() + R() + R() - 1.5) / 1.5 * from), y = h * (.02 + (o.late ?? .03) * R() ** 1.5), m = .4 + R() * .6; const L = h * len * (.25 + .75 * R() ** 1.4), W = width * (.5 + R()), y0 = y;
    let vx = 0;
    while (y < h - 2 && y - y0 < L) {
      vx = vx * .92 + (R() - .5) * wander; x += vx; const t = (y - y0) / L, q = m * (1 - t * t) * .5 * Math.min(1, (y - y0) / (h * .035)), ww = W * (1 - .5 * t);
      for (let dx = -Math.ceil(ww * 2); dx <= ww * 2; dx++) { const X = Math.round(x + dx); if (X >= 0 && X < w) a[Math.floor(y) * w + X] += q * Math.exp(-dx * dx / (ww * ww)); }
      y += 1;
    }
  }
  return a;
}
function rust(name, seed, o) {
  const w = 384, h = 1024, a = streaks(w, h, seed, o), soft = box(a, w, h, 7), d = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, n = fbm(x / 40, y / 120, seed), f = fbm(x / 9, y / 30, seed + 9), v = a[i] * .55 + soft[i] * .8, e = sm(0, .12, x / w) * sm(0, .12, 1 - x / w) * sm(1, .86, y / h) * sm(0, .02, y / h);
    const k = 1 - Math.exp(-v * (.9 + 1.6 * n)), dark = sm(.45, .95, k + f * .25);
    d[i * 4] = mix(.44, .20, dark) * (.8 + .4 * f); d[i * 4 + 1] = mix(.25, .095, dark) * (.8 + .4 * f); d[i * 4 + 2] = mix(.125, .05, dark); d[i * 4 + 3] = Math.min(.94, k * 1.05) * e;
  }
  save(name, w, h, d);
}
rust('rust1', 11, { drops: 20, from: .34, len: .95, width: 3, wander: .09, late: .16 });
rust('rust2', 57, { drops: 26, from: .5, len: .7, width: 2.6, wander: .08, late: .22 });
rust('rust3', 93, { drops: 9, from: .16, len: 1, width: 4, wander: .09, late: .1 });

// 渗水：深色湿痕，边上一圈白色返碱
function damp(name, seed, crust) {
  const w = 768, h = 1024, a = box(streaks(w, h, seed, { drops: 80, from: .62, len: 1, width: 12, wander: .16 }), w, h, 12), d = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, n = fbm(x / 60, y / 90, seed), f = fbm(x / 10, y / 14, seed + 5), g = fbm(x / 3, y / 3, seed + 8, 3), top = .04 + .2 * fbm(x / 70, 9, seed + 3, 4), e = sm(0, .2, x / w) * sm(0, .2, 1 - x / w) * sm(1, .8, y / h) * sm(top - .04, top + .09, y / h);
    const v = a[i] * (.4 + 1.1 * n) * e, wet = sm(.28, .5, v + (f - .5) * .16), rim = sm(.16, .3, v + (f - .5) * .2) * (1 - sm(.34, .52, v + (f - .5) * .2));
    if (crust) { const c = Math.min(1, rim * sm(.3, .62, f * .6 + g * .5) * 1.25 + wet * sm(.6, .78, f * .5 + g * .5) * .8); d[i * 4] = .84; d[i * 4 + 1] = .83; d[i * 4 + 2] = .78; d[i * 4 + 3] = c * .92; }
    else { d[i * 4] = .14; d[i * 4 + 1] = .135; d[i * 4 + 2] = .115; d[i * 4 + 3] = wet * (.5 + .22 * f) * e; }
  }
  save(name, w, h, d);
}
damp('damp1', 21, false); damp('crust1', 21, true); damp('damp2', 74, false); damp('crust2', 74, true);
{ // 贴花用的粗糙度：湿的地方亮。R=遮蔽 G=粗糙度 B=金属
  const w = 8, d = new Float32Array(w * w * 4); for (let i = 0; i < w * w; i++) { d[i * 4] = 1; d[i * 4 + 1] = .42; d[i * 4 + 2] = 0; d[i * 4 + 3] = 1; } save('wet_orm', w, w, d);
}
{ // 墙根的返碱：一条横带，底下密、上头碎
  const w = 1024, h = 512, d = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, t = 1 - y / h, top = .3 + .5 * fbm(x / 110, 3, 5) , n = fbm(x / 26, y / 26, 40), g = fbm(x / 4, y / 4, 44, 3), e = sm(0, .12, x / w) * sm(0, .12, 1 - x / w);
    const line = Math.exp(-(((t - top) / .05) ** 2)), k = (sm(top + .02, top - .25, t) * .55 + line * .8) * sm(.36, .66, n * .55 + g * .45);
    d[i * 4] = .82; d[i * 4 + 1] = .81; d[i * 4 + 2] = .76; d[i * 4 + 3] = Math.min(.95, k * 1.25) * e;
  }
  save('salt', w, h, d);
}
{ // 地上常年滴水留下的圈
  const w = 512, d = new Float32Array(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, dx = x / w - .5, dy = y / w - .5, a = Math.atan2(dy, dx), r = Math.hypot(dx, dy) * 2 + (fbm(Math.cos(a) * 2 + 5, Math.sin(a) * 2 + 5, 8) - .5) * .35, n = fbm(x / 30, y / 30, 60), g = fbm(x / 5, y / 5, 61, 3);
    const ring = Math.exp(-(((r - .62) / .05) ** 2)) + .7 * Math.exp(-(((r - .42) / .04) ** 2)), core = sm(.35, .1, r);
    const rusty = sm(.3, .7, n); d[i * 4] = mix(.76, .5, rusty); d[i * 4 + 1] = mix(.74, .29, rusty); d[i * 4 + 2] = mix(.68, .14, rusty); d[i * 4 + 3] = Math.min(.9, (ring * .8 + core * .6) * sm(.25, .6, g * .5 + n * .5)) * sm(1, .8, r);
  }
  save('ring', w, w, d);
}
{ // 灯上方熏黑的一块、手常摸的地方的脏
  const w = 512, d = new Float32Array(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const i = y * w + x, r = Math.hypot(x / w - .5, y / w - .5) * 2, n = fbm(x / 50, y / 50, 71), g = fbm(x / 7, y / 7, 72, 3); d[i * 4] = .06; d[i * 4 + 1] = .055; d[i * 4 + 2] = .045; d[i * 4 + 3] = sm(1, .1, r + (n - .5) * .5) * (.35 + .5 * g); }
  save('grime', w, w, d);
}
{ // 手电的光斑：中间亮、一圈反光碗的纹、外圈散光，略偏心
  const w = 512, d = new Float32Array(w * w * 4), R = rng(5), f = [...Array(5)].map(() => [R() * 6.28, .16 + R() * .5, .02 + R() * .05, R() * .1 - .05]);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, dx = (x + .5) / w * 2 - 1, dy = (y + .5) / w * 2 - 1, a = Math.atan2(dy, dx), r = Math.hypot(dx, dy), wob = r + .004 * Math.sin(a * 2 + 1) + .003 * Math.sin(a * 5);
    let v = .6 * Math.exp(-((r / .2) ** 2)) + .22 * Math.exp(-((r / .42) ** 2)) + .13 * sm(.66, .46, wob) + .1 * sm(.98, .66, wob) + .035 * Math.exp(-(((wob - .55) / .045) ** 2)) + .02 * Math.exp(-(((wob - .36) / .03) ** 2));
    for (const [A, q, s, k] of f) v += k * Math.exp(-(((dx - Math.cos(A) * q) ** 2 + (dy - Math.sin(A) * q) ** 2) / (s * s * 4)));
    v = Math.max(0, v) * sm(1, .93, r); const warm = sm(.5, .95, r);
    d[i * 4] = v; d[i * 4 + 1] = v * mix(1, .93, warm); d[i * 4 + 2] = v * mix(1, .8, warm); d[i * 4 + 3] = 1;
  }
  save('cookie', w, w, d);
}
{ // 灰尘的软点
  const w = 32, d = new Float32Array(w * w * 4); for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, r = Math.hypot(x - 15.5, y - 15.5) / 16; d[i] = d[i + 1] = d[i + 2] = 1; d[i + 3] = sm(1, 0, r); } save('mote', w, w, d);
}

// —— 字：先在画布上写，再做旧 ——
const require = createRequire(join(root, 'package.json')), { chromium } = require('playwright-core');
const font = readFileSync(join(root, '.font-src/noto/NotoSansSC-Bold.otf')).toString('base64');
const RED = '#9c2a20', INK = '#22241f', WHITE = '#e4e0d2', GREEN = '#24483a';
// kind: paint 刷在墙上的字；plate 搪瓷牌
const signs = [
  ['s_exit', 1024, 512, 'paint', RED, [['3 号口', 300, .5, .52]]],
  ['s_door', 1024, 384, 'paint', RED, [['防护密闭门', 190, .5, .36], ['03 — 1', 120, .5, .8]]],
  ['s_door2', 1024, 384, 'paint', RED, [['密闭门', 200, .5, .36], ['03 — 2', 120, .5, .8]]],
  ['s_war', 1024, 256, 'paint', RED, [['战时通风', 200, .5, .52]]],
  ['s_nofire', 1024, 256, 'paint', RED, [['禁止烟火', 210, .5, .52]]],
  ['s_water', 1024, 256, 'paint', RED, [['蓄 水 池', 190, .5, .52]]],
  ['s_arrow', 1024, 320, 'paint', RED, 'arrow'],
  ['s_num', 512, 512, 'paint', INK, [['07', 380, .5, .54]]],
  ['p_fan', 1024, 320, 'plate', INK, [['通风机房', 190, .5, .55]]],
  ['p_filter', 1024, 320, 'plate', INK, [['滤毒室', 200, .5, .55]]],
  ['p_diff', 1024, 320, 'plate', INK, [['扩散室', 200, .5, .55]]],
  ['p_lock', 1024, 320, 'plate', INK, [['密闭通道', 190, .5, .55]]],
  ['p_way', 1024, 420, 'plate', INK, [['← 3 号口', 150, .5, .3], ['通风机房 →', 150, .5, .74]]],
  ['p_volt', 512, 512, 'plate', RED, [['有电', 170, .5, .34], ['危险', 170, .5, .74]]],
  ['p_mask', 1024, 256, 'plate', INK, [['防毒面具  01 — 04', 100, .5, .55]]],
  ['t_war', 384, 256, 'plate', RED, [['战时通风', 80, .5, .55]]],
  ['t_filter', 384, 256, 'plate', RED, [['滤毒通风', 80, .5, .55]]],
  ['t_peace', 384, 256, 'plate', GREEN, [['平时通风', 80, .5, .55]]],
];
const b = await chromium.launch({ channel: 'chrome', headless: true });
const page = await b.newPage();
await page.evaluate(async (f) => { const x = new FontFace('N', Uint8Array.from(atob(f), (c) => c.charCodeAt(0))); await x.load(); document.fonts.add(x); }, font);
const shots = await page.evaluate((signs) => signs.map(([, w, h, kind, col, t]) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff';
  if (t === 'arrow') { const y = h / 2; g.beginPath(); g.moveTo(80, y - 44); g.lineTo(w - 330, y - 44); g.lineTo(w - 330, 24); g.lineTo(w - 70, y); g.lineTo(w - 330, h - 24); g.lineTo(w - 330, y + 44); g.lineTo(80, y + 44); g.fill(); }
  else for (const [s, px, x, y] of t) { g.font = `${px}px N`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, w * x, h * y, w * .92); }
  return [...g.getImageData(0, 0, w, h).data.filter((_, i) => i % 4 === 3)];
}), signs);
await b.close();
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
signs.forEach(([name, w, h, kind, col], k) => {
  const m = Float32Array.from(shots[k], (v) => v / 255), d = new Float32Array(w * h * 4), c = hex(col), W = hex(WHITE), s = 300 + k * 17;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, n = fbm(x / 90, y / 90, s), f = fbm(x / 14, y / 14, s + 3), g = fbm(x / 3.5, y / 3.5, s + 6, 3);
    if (kind === 'paint') { // 漏字板刷的漆：边缘飞白，掉了一些，往下淌一点锈
      const wear = sm(.34, .5, n * .5 + f * .38 + g * .2), a = m[i] * wear * (.72 + .28 * g); const t = .8 + .35 * f;
      d[i * 4] = c[0] * t; d[i * 4 + 1] = c[1] * t; d[i * 4 + 2] = c[2] * t; d[i * 4 + 3] = a * .93;
    } else { // 搪瓷牌：白底、黑边、四角螺丝孔周围崩瓷生锈
      const u = Math.min(x, w - 1 - x), v = Math.min(y, h - 1 - y), e = Math.min(u, v), frame = e > 14 && e < 24 ? 1 : 0, ink = Math.max(m[i], frame);
      const holes = Math.min(...[[36, 36], [w - 36, 36], [36, h - 36], [w - 36, h - 36]].map(([X, Y]) => Math.hypot(x - X, y - Y)));
      const q0 = f * .55 + g * .12 + n * .22, near = sm(64, 6, holes) * .3 + sm(12, 0, e) * .16, chip = sm(.7, .73, q0 + near), halo = sm(.6, .74, q0 + near * 1.25);
      const drip = sm(.55, .9, vn(x / 7, 1, s) * sm(h, 40, y) + .2 * n) * .35, dirt = .8 + .24 * n + .06 * g;
      for (let q = 0; q < 3; q++) { let v0 = mix(W[q], c[q], ink) * dirt; v0 = mix(v0, [.5, .28, .13][q], halo * .55 + drip * .5); v0 = mix(v0, [.17, .085, .05][q] * (.7 + g), chip); d[i * 4 + q] = v0; }
      d[i * 4 + 3] = mix(.26, .92, Math.max(chip, halo * .5)); // 牌子的透明通道存粗糙度
    }
  }
  save(name, w, h, d);
});
console.log('贴花完成');
