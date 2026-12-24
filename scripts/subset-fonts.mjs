// 从完整字体里只取游戏用到的字，生成 src/ui/fonts/*.woff2。
// 完整字体不进仓库，先放到 .font-src/：
//   LongCang.ttf        https://github.com/google/fonts/tree/main/ofl/longcang          （OFL）
//   FusionPixel.woff2   https://github.com/TakWolf/fusion-pixel-font  12px 比例 简体版   （OFL）
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import subsetFont from 'subset-font';

const root = new URL('..', import.meta.url).pathname;
const src = decodeURIComponent(join(root, '.font-src'));
const out = decodeURIComponent(join(root, 'src/ui/fonts'));
mkdirSync(out, { recursive: true });

const text = readFileSync(decodeURIComponent(join(root, 'src/story/text.ts')), 'utf8');
const ui = readdirSync(decodeURIComponent(join(root, 'src/ui')))
  .filter((f) => f.endsWith('.ts'))
  .map((f) => readFileSync(decodeURIComponent(join(root, 'src/ui', f)), 'utf8'))
  .join('');
const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
const uniq = (s) => [...new Set([...s])].filter((c) => c >= ' ').join('');

const notes = text.slice(text.indexOf('export const NOTES'), text.indexOf('export const SHEET'));
const jobs = [
  ['LongCang.ttf', 'hand.woff2', uniq(notes + '0123456789.- ')],
  ['FusionPixel.woff2', 'pixel.woff2', uniq(text + ui + ascii + '●▶▼▲◀■□…—「」↺')],
];
for (const [from, to, chars] of jobs) {
  const buf = await subsetFont(readFileSync(join(src, from)), chars, { targetFormat: 'woff2' });
  writeFileSync(join(out, to), buf);
  console.log(to, `${chars.length} 字`, `${(buf.length / 1024).toFixed(1)} KB`);
}
