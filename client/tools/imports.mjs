// 贴图的导入参数：显存压缩 + 多级渐远。改完再跑一次 godot --headless --import。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '../assets');
const none = new Set(['cookie.png.import', 'mote.png.import', 'wet_orm.png.import', 'noise.png.import', 'icon.png.import']); // 这几张不压，压了会出色带
let n = 0;
for (const d of ['tex', 'props', 'decals', 'suit']) {
  let fs; try { fs = readdirSync(join(root, d)); } catch { continue; }
  for (const f of fs.filter((x) => /\.(png|jpg|webp)\.import$/.test(x))) {
    const p = join(root, d, f), s = readFileSync(p, 'utf8'), v = !none.has(f);
    const t = s.replace(/compress\/mode=\d/, `compress/mode=${v ? 2 : 0}`).replace(/compress\/high_quality=\w+/, `compress/high_quality=${v}`).replace(/mipmaps\/generate=\w+/, 'mipmaps/generate=true').replace(/compress\/normal_map=\d/, 'compress/normal_map=2').replace(/detect_3d\/compress_to=\d/, 'detect_3d/compress_to=0').replace(/process\/fix_alpha_border=\w+/, 'process/fix_alpha_border=false');
    if (t !== s) { writeFileSync(p, t); n++; }
  }
}
console.log('改了', n, '个');
