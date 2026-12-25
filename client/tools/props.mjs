// 道具贴图：Meshy 只给了颜色，这里从颜色推出法线、粗糙度、金属度，并把 2K 颜色图压成 jpg。
// 用法：node client/tools/props.mjs <props 目录>
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), src = process.argv[2] ?? join(here, '../../.renfang-src/props'), out = join(here, '../assets/props');
mkdirSync(out, { recursive: true });
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;
const N = 1024;
// 漆面粗糙度、露出来的金属占多少、暗处算不算胶皮
const kinds = { drum: [.5, .0, 0], valve: [.46, .25, 0], phone: [.4, .5, 1], board: [.52, .8, 0], door: [.5, .0, 0], mask: [.62, .15, 1], blower: [.5, .1, 0] };
const only = process.argv.slice(3);
for (const [name, [paint, bare, dark]] of Object.entries(kinds)) {
  if (only.length && !only.includes(name)) continue;
  const f = join(src, name, name + '.png');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', f, '-q:v', '2', '-pix_fmt', 'yuvj444p', join(out, name + '_a.jpg')]);
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', `scale=${N}:${N}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 }).stdout;
  const l = new Float32Array(N * N), at = (a, x, y) => a[Math.min(N - 1, Math.max(0, y)) * N + Math.min(N - 1, Math.max(0, x))];
  for (let i = 0; i < N * N; i++) l[i] = (raw[i * 3] * .3 + raw[i * 3 + 1] * .59 + raw[i * 3 + 2] * .11) / 255;
  const b = new Float32Array(N * N); // 小范围均值
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 0; for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) s += at(l, x + u, y + v); b[y * N + x] = s / 25; }
  const o = Buffer.alloc(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, R = raw[i * 3] / 255, G = raw[i * 3 + 1] / 255, B = raw[i * 3 + 2] / 255, L = l[i], sat = (Math.max(R, G, B) - Math.min(R, G, B)) / Math.max(.02, Math.max(R, G, B));
    const rust = sm(.32, .55, sat) * sm(.02, .10, R - B) * sm(.0, .05, R - G), black = 1 - sm(.12, .24, L), grey = (1 - sm(.06, .16, sat)) * sm(.38, .55, L);
    let r = mix(paint, .93, rust); r = mix(r, dark ? .38 : .7, black * .8); r = mix(r, .36, grey * bare); r += (b[i] - L) * .5;
    const m = (1 - rust) * grey * bare, dx = (at(l, x + 1, y) - at(l, x - 1, y)) * 1.3, dy = (at(l, x, y + 1) - at(l, x, y - 1)) * 1.3, q = Math.hypot(dx, dy, 1);
    o[i * 4] = Math.round((-dx / q * .5 + .5) * 255); o[i * 4 + 1] = Math.round((dy / q * .5 + .5) * 255); o[i * 4 + 2] = Math.round(Math.max(.08, Math.min(1, r)) * 255); o[i * 4 + 3] = Math.round(m * 255);
  }
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${N}x${N}`, '-i', '-', '-frames:v', '1', join(out, name + '_n.png')], { input: o });
  console.log(name, 'ok');
}
