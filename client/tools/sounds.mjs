// 声音全部现算，不用外来素材。node client/tools/sounds.mjs → assets/sound/*.wav（48kHz 单声道 16 位）
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const out = join(dirname(fileURLToPath(import.meta.url)), '../assets/sound'); mkdirSync(out, { recursive: true });
const R = 48000, TAU = Math.PI * 2;
const rng = (s) => () => { s |= 0; s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const buf = (sec) => new Float32Array(Math.round(sec * R));
const noise = (sec, seed) => { const q = rng(seed), b = buf(sec); for (let i = 0; i < b.length; i++) b[i] = q() * 2 - 1; return b; };
function bq(x, type, f, q = .707) { // 二阶滤波，f 可以是函数
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0, b1, b2, a1, a2, last = -1;
  for (let i = 0; i < x.length; i++) {
    const F = typeof f === 'function' ? f(i / R) : f;
    if (F !== last) { last = F; const w = TAU * Math.min(F, R * .47) / R, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al; if (type === 'lp') { b0 = b2 = (1 - c) / 2 / a0; b1 = (1 - c) / a0; } else if (type === 'hp') { b0 = b2 = (1 + c) / 2 / a0; b1 = -(1 + c) / a0; } else { b0 = al / a0; b1 = 0; b2 = -al / a0; } a1 = -2 * c / a0; a2 = (1 - al) / a0; }
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
const env = (b, f) => { for (let i = 0; i < b.length; i++) b[i] *= f(i / R); return b; };
const add = (a, b, k = 1, at = 0) => { const o = Math.round(at * R); for (let i = 0; i < b.length && i + o < a.length; i++) a[i + o] += b[i] * k; return a; };
const pad = (b, sec) => { const o = buf(sec); o.set(b.subarray(0, o.length)); return o; };
function fft(re, im, inv) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } } for (let l = 2; l <= n; l <<= 1) { const a = TAU / l * (inv ? -1 : 1), h = l >> 1; for (let k = 0; k < h; k++) { const c = Math.cos(a * k), s = Math.sin(a * k); for (let i = k; i < n; i += l) { const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; } } } if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; } }
function conv(a, b) { let n = 1; while (n < a.length + b.length) n <<= 1; const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n); ar.set(a); br.set(b); fft(ar, ai); fft(br, bi); for (let i = 0; i < n; i++) { const x = ar[i] * br[i] - ai[i] * bi[i], y = ar[i] * bi[i] + ai[i] * br[i]; ar[i] = x; ai[i] = y; } fft(ar, ai, true); return Float32Array.from(ar.subarray(0, a.length + b.length)); }
// 坑道的脉冲响应：两壁来回的颤动回声加长尾巴，高频先没
function tunnel(sec, seed, bright = 3200) {
  const h = noise(sec, seed); env(h, (t) => Math.exp(-t * 6.9 / sec) * (1 - Math.exp(-t * 60)));
  const o = bq(h, 'lp', (t) => Math.max(260, bright * Math.exp(-t * 2.6))); const q = rng(seed + 5);
  for (const [d, k] of [[.0079, .5], [.0153, .42], [.024, .3], [.039, .34], [.058, .22], [.083, .2], [.121, .15], [.17, .1]]) o[Math.round((d + q() * .002) * R)] += k * (q() > .5 ? 1 : -1);
  return o;
}
function save(name, b, peak = .85, loop = 0) {
  if (loop) { const n = Math.round(loop * R), o = b.slice(0, b.length - n); for (let i = 0; i < n; i++) { const t = i / n; o[i] = o[i] * Math.sqrt(t) + b[b.length - n + i] * Math.sqrt(1 - t); } b = o; }
  let m = 0; for (const v of b) m = Math.max(m, Math.abs(v)); const k = peak / m, n = b.length, w = Buffer.alloc(44 + n * 2);
  w.write('RIFF', 0); w.writeUInt32LE(36 + n * 2, 4); w.write('WAVEfmt ', 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22); w.writeUInt32LE(R, 24); w.writeUInt32LE(R * 2, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write('data', 36); w.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) w.writeInt16LE(Math.round(Math.max(-1, Math.min(1, b[i] * k * (loop ? 1 : Math.min(1, i / 60, (n - i) / 900)))) * 32767), 44 + i * 2);
  writeFileSync(join(out, name + '.wav'), w); console.log(name, (n / R).toFixed(2) + 's');
}
// 水滴：落水的“咚”是气泡，音高往上跑
for (let k = 1; k <= 5; k++) {
  const q = rng(k * 77), b = buf(1.6), f0 = 620 + q() * 900, up = 1.25 + q() * .7, t0 = .012 + q() * .02; let ph = 0;
  for (let i = 0; i < b.length; i++) { const t = i / R - t0; if (t < 0) continue; ph += TAU * f0 * (1 + (up - 1) * (1 - Math.exp(-t * 26))) / R; b[i] = Math.sin(ph) * Math.exp(-t * (24 + q() * .01)) * (1 - Math.exp(-t * 900)); }
  let p2 = 0; const f1 = f0 * (1.7 + q()); for (let i = 0; i < b.length; i++) { const t = i / R - t0 - .05 - q() * .00001; if (t < 0) continue; p2 += TAU * f1 * (1 + .5 * (1 - Math.exp(-t * 40))) / R; b[i] += .28 * Math.sin(p2) * Math.exp(-t * 46); }
  add(b, env(bq(noise(.05, k), 'hp', 2600), (t) => Math.exp(-t * 160)), .35); save('drip' + k, add(pad(b, 1.6), conv(b, tunnel(1.5, k + 40, 5200)).subarray(0, 1.6 * R), .16), .7);
}
// 脚步：靴子踩水泥，后跟、前掌、砂粒；湿的带水声
for (let k = 1; k <= 5; k++) for (const wet of [0, 1]) {
  const q = rng(k * 31 + wet), b = buf(.55), heel = env(bq(noise(.12, k * 3 + wet), 'lp', 190 + q() * 60, .9), (t) => Math.exp(-t * 46) * (1 - Math.exp(-t * 700)));
  add(b, heel, 5.5); add(b, env(bq(noise(.05, k * 5), 'bp', 900 + q() * 500, .8), (t) => Math.exp(-t * 95)), .9); add(b, env(bq(noise(.1, k * 7), 'lp', 260, .8), (t) => Math.exp(-t * 40)), 2.4, .085 + q() * .02);
  const grit = noise(.3, k * 11), g2 = rng(k * 13); let lv = 0; for (let i = 0; i < grit.length; i++) { if (g2() > .9965) lv = g2(); lv *= .9965; grit[i] *= lv; } add(b, env(bq(grit, 'hp', 2100), (t) => Math.exp(-t * 11)), wet ? .25 : .62, .012);
  if (wet) { add(b, env(bq(noise(.4, k * 17), 'bp', (t) => 700 + 2600 * Math.exp(-t * 14), 1.1), (t) => (1 - Math.exp(-t * 90)) * Math.exp(-t * 13)), 2.1, .008); for (let j = 0; j < 7; j++) { const s = buf(.08), f = 900 + q() * 2200; let ph = 0; for (let i = 0; i < s.length; i++) { const t = i / R; ph += TAU * f * (1 + t * 7) / R; s[i] = Math.sin(ph) * Math.exp(-t * 75); } add(b, s, .16 * q(), .05 + q() * .24); } }
  save((wet ? 'wet' : 'step') + k, b, .8);
}
{ // 坑道的底噪：很低的风和远处的嗡
  const s = 14, a = bq(bq(noise(s, 3), 'lp', 95), 'hp', 24), b = bq(noise(s, 4), 'bp', 210, .6), c = bq(noise(s, 5), 'lp', 900), o = buf(s);
  for (let i = 0; i < o.length; i++) { const t = i / R; o[i] = a[i] * 3.4 * (1 + .35 * Math.sin(TAU * t / 9.3)) + b[i] * .32 * (1 + .6 * Math.sin(TAU * t / 5.7 + 1)) + c[i] * .035; } save('tone', o, .6, 2);
}
{ // 风机：电机嗡、叶片拍风、轴承一点涩
  const s = 10, o = buf(s), air = bq(noise(s, 21), 'bp', 340, .5), hi = bq(noise(s, 22), 'bp', 1500, .7), q = rng(9); let p = 0, w = 0;
  for (let i = 0; i < o.length; i++) { const t = i / R; if (i % 480 === 0) w = w * .97 + (q() - .5) * .02; const f = 24.4 * (1 + w * .25); p += TAU * f / R; const blade = .5 + .5 * Math.sin(p * 9); o[i] = .5 * Math.sin(p * 2) + .3 * Math.sin(p * 4 + .4) + .12 * Math.sin(p * 6) + .07 * Math.sin(p * 12 + 1) + .35 * Math.sin(p) + air[i] * (.7 + .6 * blade) + hi[i] * .1 * (.4 + .6 * Math.sin(p) ** 2) + .03 * Math.sin(p * 41 + 3 * Math.sin(p)); }
  save('blower', o, .6, 1);
}
{ // 灯：50 赫兹的倍频加一点哧啦
  const s = 5, o = buf(s), h = bq(noise(s, 31), 'hp', 3000); for (let i = 0; i < o.length; i++) { const t = i / R; let v = 0; for (const [k, g] of [[2, .5], [4, .3], [6, .22], [10, .12], [14, .08], [22, .05]]) v += g * Math.sin(TAU * 50 * k * t + k); o[i] = v + h[i] * .08 * Math.abs(Math.sin(TAU * 50 * t)) ** 6; } save('buzz', o, .5, .4);
  for (let k = 1; k <= 2; k++) { const b = buf(.25); add(b, env(bq(noise(.02, k + 60), 'bp', 2600, 1.4), (t) => Math.exp(-t * 400)), 2); add(b, env(bq(noise(.18, k + 63), 'hp', 1800), (t) => Math.exp(-t * 30) * (Math.sin(TAU * 100 * t) > .6 ? 1 : .1)), .7); save('spark' + k, b, .6); }
}
// 远处的铁门：一堆不成倍数的共振，先进坑道再听
function iron(seed, sec, base, damp) { const q = rng(seed), o = buf(sec); for (let k = 0; k < 34; k++) { const f = base * (1 + k * .62 + q() * .5) * (1 + .01 * k * k * .2), d = damp * (1 + k * .16) * (.7 + q() * .7), g = Math.exp(-k * .085) * (.4 + q()), p = q() * TAU; for (let i = 0; i < o.length; i++) { const t = i / R; if (t * d > 9) break; o[i] += g * Math.sin(TAU * f * t + p) * Math.exp(-t * d); } } return o; }
for (let k = 1; k <= 3; k++) {
  const b = pad(iron(k * 19, 2.4, 47 + k * 9, 2.6), 3); add(b, env(bq(noise(.25, k + 80), 'lp', 420), (t) => Math.exp(-t * 26)), 9); add(b, iron(k * 23, 1, 160, 9), .5, .11 + k * .03); add(b, env(bq(noise(.1, k + 85), 'bp', 700, .8), (t) => Math.exp(-t * 60)), 4, .11 + k * .03);
  const o = conv(b, tunnel(4.2, k + 90, 1700)).subarray(0, 6.4 * R); save('door' + k, bq(Float32Array.from(o), 'lp', 1500 - k * 180), .85);
}
{ // 铁门轴的呻吟，慢
  const b = buf(3.2), q = rng(5); let ph = 0, f = 190; for (let i = 0; i < b.length; i++) { const t = i / R; if (i % 900 === 0) f = 150 + 130 * Math.sin(t * 1.9) ** 2 + q() * 26; ph += TAU * f / R; const s = ((ph / TAU) % 1) * 2 - 1; b[i] = s * Math.sin(Math.PI * t / 3.2) ** 1.5 * (.6 + .4 * Math.sin(TAU * 23 * t)); }
  let o = new Float32Array(b.length); for (const [F, Q, g] of [[310, 14, 1], [560, 18, .8], [890, 20, .5], [1370, 22, .3]]) add(o, bq(b, 'bp', F, Q), g); save('groan', bq(conv(o, tunnel(3.6, 97, 1500)).subarray(0, 6 * R), 'lp', 1300), .7);
}
for (let k = 1; k <= 3; k++) { const b = pad(iron(k * 41 + 7, .8, 240 + k * 60, 11), .9); add(b, iron(k * 43, .5, 300, 16), .5, .23 + .1 * k); save('pipe' + k, bq(conv(b, tunnel(2.6, k + 120, 2400)).subarray(0, 3 * R), 'lp', 2200), .7); }
{ const b = buf(.12); add(b, env(bq(noise(.01, 71), 'bp', 3200, 1.2), (t) => Math.exp(-t * 700)), 3); add(b, env(bq(noise(.02, 72), 'bp', 1500, 1.5), (t) => Math.exp(-t * 330)), 2.4, .028); save('click', b, .7); }
{ // 龙头滴进水池，细碎的水声
  const s = 8, o = buf(s), q = rng(33); let t = .1; while (t < s - .3) { const d = buf(.16), f = 1000 + q() * 1500; let ph = 0; for (let i = 0; i < d.length; i++) { const x = i / R; ph += TAU * f * (1 + x * 5) / R; d[i] = Math.sin(ph) * Math.exp(-x * 45) * (1 - Math.exp(-x * 700)); } add(o, d, .4 + q() * .6, t); t += .16 + q() * .5; } save('trickle', o, .6, .3);
}
