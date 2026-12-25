/**
 * 把 Meshy 导出的、绑好骨骼的 GLB 收拾成游戏里用的样子：
 *   npm run suit -- <导出的.glb> [输出.glb]
 *
 * 做四件事：烘焙环境光遮蔽（背带底下、腋下、褶子里该暗的地方）、把贴图缩小转成 WebP、
 * 去掉动画片段（动作是代码算的）、把顶点数据压小。骨骼名字、朝向、比例都不动。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const AO = 1024;
const RAYS = 48;
const FAR = 0.42;

async function main() {
  const [src, out = 'src/render/models/suit.glb'] = process.argv.slice(2);
  if (!src) throw new Error('用法：npm run suit -- <导出的.glb> [输出.glb]');
  const { json, bin } = read(readFileSync(src));
  const prim = json.meshes[0].primitives[0];
  if (json.meshes.length > 1 || json.meshes[0].primitives.length > 1) console.warn('不止一块网格，只处理第一块；其余原样丢掉');
  const get = (i) => accessor(json, bin, i);
  const pos = get(prim.attributes.POSITION);
  const nor = get(prim.attributes.NORMAL);
  const uv = get(prim.attributes.TEXCOORD_0);
  const joints = get(prim.attributes.JOINTS_0);
  const weights = get(prim.attributes.WEIGHTS_0);
  const idx = get(prim.indices);
  const n = pos.length / 3;
  console.log(`${n} 个顶点，${idx.length / 3} 个三角形，${json.skins[0].joints.length} 根骨头`);

  const t0 = performance.now();
  const ao = await occlusion(pos, nor, uv, idx);
  console.log(`遮蔽 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`);

  const mat = json.materials[prim.material ?? 0];
  const pbr = mat.pbrMetallicRoughness;
  const image = (t) => {
    if (!t) return null;
    const im = json.images[json.textures[t.index].source];
    const v = json.bufferViews[im.bufferView];
    return `data:${im.mimeType};base64,${bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength).toString('base64')}`;
  };
  const tex = await textures({ color: image(pbr.baseColorTexture), orm: image(pbr.metallicRoughnessTexture), normal: image(mat.normalTexture), ao: [...ao].map((v) => String.fromCharCode(v)).join('') });

  // —— 重新写一个 GLB ——
  const chunks = [];
  let at = 0;
  const views = [];
  const accessors = [];
  const push = (data, target) => {
    const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const pad = (4 - (b.length % 4)) % 4;
    views.push({ buffer: 0, byteOffset: at, byteLength: b.length, ...(target ? { target } : {}) });
    chunks.push(b, Buffer.alloc(pad));
    at += b.length + pad;
    return views.length - 1;
  };
  const add = (data, type, componentType, count, extra = {}, target = 34962, stride) => {
    const bufferView = push(data, target);
    if (stride) views[bufferView].byteStride = stride;
    accessors.push({ bufferView, componentType, count, type, ...extra });
    return accessors.length - 1;
  };
  const lo = [0, 1, 2].map((k) => Math.min(...pick(pos, k)));
  const hi = [0, 1, 2].map((k) => Math.max(...pick(pos, k)));
  const n8 = new Int8Array(n * 4);
  const uv16 = new Uint16Array(n * 2);
  const w8 = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) n8[i * 4 + k] = Math.round(nor[i * 3 + k] * 127);
    for (let k = 0; k < 2; k++) uv16[i * 2 + k] = Math.round(Math.min(1, Math.max(0, uv[i * 2 + k])) * 65535);
    // 四个权重凑满 255
    const w = [0, 1, 2, 3].map((k) => weights[i * 4 + k]);
    const s = w.reduce((a, b) => a + b, 0) || 1;
    const r = w.map((x) => Math.round((x / s) * 255));
    r[r.indexOf(Math.max(...r))] += 255 - r.reduce((a, b) => a + b, 0);
    w8.set(r, i * 4);
  }
  const primitive = {
    attributes: {
      POSITION: add(new Float32Array(pos), 'VEC3', 5126, n, { min: lo, max: hi }),
      NORMAL: add(n8, 'VEC3', 5120, n, { normalized: true }, 34962, 4),
      TEXCOORD_0: add(uv16, 'VEC2', 5123, n, { normalized: true }),
      JOINTS_0: add(new Uint8Array(joints), 'VEC4', 5121, n),
      WEIGHTS_0: add(w8, 'VEC4', 5121, n, { normalized: true }),
    },
    indices: add(n < 65536 ? new Uint16Array(idx) : new Uint32Array(idx), 'SCALAR', n < 65536 ? 5123 : 5125, idx.length, {}, 34963),
    material: 0,
  };
  const skin = json.skins[0];
  const inverse = add(new Float32Array(get(skin.inverseBindMatrices)), 'MAT4', 5126, skin.joints.length, {}, 0);
  const images = ['color', 'orm', 'normal'].map((k) => ({ name: k, mimeType: 'image/webp', bufferView: push(tex[k]) }));
  const g = {
    asset: { version: '2.0', generator: 'wangxia scripts/suit.mjs' },
    extensionsUsed: ['KHR_mesh_quantization', 'EXT_texture_webp'],
    extensionsRequired: ['KHR_mesh_quantization', 'EXT_texture_webp'],
    scene: 0,
    scenes: json.scenes.slice(0, 1),
    nodes: json.nodes,
    meshes: [{ name: 'suit', primitives: [primitive] }],
    skins: [{ joints: skin.joints, inverseBindMatrices: inverse, ...(skin.skeleton !== undefined ? { skeleton: skin.skeleton } : {}) }],
    materials: [{ name: 'suit', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } }, occlusionTexture: { index: 1 }, normalTexture: { index: 2 } }],
    textures: images.map((_, i) => ({ sampler: 0, extensions: { EXT_texture_webp: { source: i } } })),
    samplers: [{ magFilter: 9729, minFilter: 9987 }],
    images,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: at }],
  };
  const file = write(g, Buffer.concat(chunks));
  writeFileSync(out, file);
  console.log(`${out}：${(file.length / 1e6).toFixed(2)} MB（贴图 ${images.map((im) => `${im.name} ${(views[im.bufferView].byteLength / 1e3).toFixed(0)}k`).join('、')}）`);
}

const pick = (a, k) => {
  const out = [];
  for (let i = k; i < a.length; i += 3) out.push(a[i]);
  return out;
};

function read(b) {
  const n = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + n).toString('utf8')), bin: b.subarray(20 + n + 8) };
}
function write(json, bin) {
  let j = Buffer.from(JSON.stringify(json));
  j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + j.length + bin.length, 8);
  head.writeUInt32LE(j.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(bin.length, 0);
  mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, j, mid, bin]);
}
function accessor(json, bin, i) {
  const a = json.accessors[i];
  const v = json.bufferViews[a.bufferView];
  const w = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  const [size, get] = { 5120: [1, 'readInt8'], 5121: [1, 'readUInt8'], 5122: [2, 'readInt16LE'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] }[a.componentType];
  const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType];
  const step = v.byteStride ?? size * w;
  const out = new Float64Array(a.count * w);
  const base = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < w; c++) out[k * w + c] = bin[get](base + k * step + c * size) / (a.normalized ? max : 1);
  return out;
}

// ———— 遮蔽 ————

/** 展开图上每个点是身上的哪儿，再朝四周放光线看挡了多少 */
async function occlusion(pos, nor, uv, idx) {
  const tri = new Int32Array(AO * AO).fill(-1);
  const bary = new Float32Array(AO * AO * 2);
  for (let t = 0; t < idx.length; t += 3) {
    const p = [0, 1, 2].map((k) => [uv[idx[t + k] * 2] * AO, uv[idx[t + k] * 2 + 1] * AO]);
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(d) < 1e-9) continue;
    const [x0, x1] = [Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0]))];
    const [y0, y1] = [Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))];
    for (let y = Math.max(0, Math.floor(y0 - 1)); y <= Math.min(AO - 1, y1 + 1); y++)
      for (let x = Math.max(0, Math.floor(x0 - 1)); x <= Math.min(AO - 1, x1 + 1); x++) {
        const [px, py] = [x + 0.5 - p[0][0], y + 0.5 - p[0][1]];
        const b = (px * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * py) / d;
        const c = ((p[1][0] - p[0][0]) * py - px * (p[1][1] - p[0][1])) / d;
        const e = -0.02;
        const inside = b >= e && c >= e && b + c <= 1 - e;
        const i = y * AO + x;
        if (!inside || (tri[i] >= 0 && !(b >= 0 && c >= 0 && b + c <= 1))) continue;
        tri[i] = t;
        bary[i * 2] = b;
        bary[i * 2 + 1] = c;
      }
  }
  const share = (a) => {
    const s = new a.constructor(new SharedArrayBuffer(a.byteLength));
    s.set(a);
    return s;
  };
  const out = new Uint8Array(new SharedArrayBuffer(AO * AO));
  const next = new Int32Array(new SharedArrayBuffer(4));
  const data = { pos: share(pos), nor: share(nor), idx: share(Int32Array.from(idx)), tri: share(tri), bary: share(bary), out, next };
  const crew = Math.max(1, Math.min(8, cpus().length - 2));
  await Promise.all(
    Array.from({ length: crew }, () => new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: data }).on('error', no).on('exit', ok))),
  );
  // 抹掉光线数量不够带来的颗粒，再把边缘往外铺开几格，缩小时不漏黑
  let a = Uint8Array.from(out);
  let has = Uint8Array.from(tri, (t) => (t >= 0 ? 1 : 0));
  for (let pass = 0; pass < 10; pass++) {
    const b = Uint8Array.from(a);
    const h = Uint8Array.from(has);
    for (let y = 0; y < AO; y++)
      for (let x = 0; x < AO; x++) {
        const i = y * AO + x;
        if (pass >= 2 && has[i]) continue;
        let s = 0;
        let w = 0;
        for (let v = -1; v <= 1; v++)
          for (let u = -1; u <= 1; u++) {
            const k = Math.min(AO - 1, Math.max(0, y + v)) * AO + Math.min(AO - 1, Math.max(0, x + u));
            if (!has[k]) continue;
            s += a[k];
            w++;
          }
        if (w) {
          b[i] = s / w;
          if (pass >= 2) h[i] = 1;
        }
      }
    a = b;
    has = h;
  }
  return a.map((v, i) => (has[i] ? v : 255));
}

function bake({ pos, nor, idx, tri, bary, out, next }) {
  const tree = bvh(pos, idx);
  const P = [0, 0, 0];
  const N = [0, 0, 0];
  for (;;) {
    const y = Atomics.add(next, 0, 1);
    if (y >= AO) break;
    for (let x = 0; x < AO; x++) {
      const i = y * AO + x;
      const t = tri[i];
      if (t < 0) continue;
      const b = bary[i * 2];
      const c = bary[i * 2 + 1];
      for (let k = 0; k < 3; k++) {
        P[k] = pos[idx[t] * 3 + k] * (1 - b - c) + pos[idx[t + 1] * 3 + k] * b + pos[idx[t + 2] * 3 + k] * c;
        N[k] = nor[idx[t] * 3 + k] * (1 - b - c) + nor[idx[t + 1] * 3 + k] * b + nor[idx[t + 2] * 3 + k] * c;
      }
      const l = Math.hypot(...N) || 1;
      const n = N.map((v) => v / l);
      const s = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const u = [n[1] * s[2] - n[2] * s[1], n[2] * s[0] - n[0] * s[2], n[0] * s[1] - n[1] * s[0]];
      const ul = Math.hypot(...u);
      for (let k = 0; k < 3; k++) u[k] /= ul;
      const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const o = [0, 1, 2].map((k) => P[k] + n[k] * 0.004);
      let open = 0;
      const spin = ((Math.imul(i, 2654435761) >>> 0) / 4294967296) * Math.PI * 2;
      for (let r = 0; r < RAYS; r++) {
        const q = (r + 0.5) / RAYS;
        const a = r * 2.399963 + spin;
        const f = Math.sqrt(q);
        const h = Math.sqrt(1 - q);
        const d = [0, 1, 2].map((k) => u[k] * Math.cos(a) * f + v[k] * Math.sin(a) * f + n[k] * h);
        const hit = tree(o, d, FAR);
        open += hit < 0 ? 1 : (hit / FAR) ** 0.6;
      }
      out[i] = Math.round((open / RAYS) * 255);
    }
  }
  parentPort.close();
}

/** 三角形的包围盒树；返回“从 o 朝 d 最近碰到多远”，没碰到是 -1 */
function bvh(pos, idx) {
  const n = idx.length / 3;
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const mid = new Float64Array(n * 3);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) mid[t * 3 + k] = (pos[idx[t * 3] * 3 + k] + pos[idx[t * 3 + 1] * 3 + k] + pos[idx[t * 3 + 2] * 3 + k]) / 3;
  const box = [];
  const link = [];
  const build = (a, b) => {
    const id = link.length / 2;
    link.push(0, 0);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = a; i < b; i++)
      for (let v = 0; v < 3; v++)
        for (let k = 0; k < 3; k++) {
          const x = pos[idx[order[i] * 3 + v] * 3 + k];
          if (x < lo[k]) lo[k] = x;
          if (x > hi[k]) hi[k] = x;
        }
    for (let k = 0; k < 3; k++) box[id * 6 + k] = lo[k];
    for (let k = 0; k < 3; k++) box[id * 6 + 3 + k] = hi[k];
    if (b - a <= 4) {
      link[id * 2] = -a - 1;
      link[id * 2 + 1] = b;
      return id;
    }
    const s = [0, 1, 2].map((k) => hi[k] - lo[k]);
    const k = s.indexOf(Math.max(...s));
    order.subarray(a, b).sort((p, q) => mid[p * 3 + k] - mid[q * 3 + k]);
    const m = (a + b) >> 1;
    link[id * 2] = build(a, m);
    link[id * 2 + 1] = build(m, b);
    return id;
  };
  build(0, n);
  const B = Float64Array.from(box);
  const L = Int32Array.from(link);
  const stack = new Int32Array(64);
  return (o, d, far) => {
    const inv = [1 / (d[0] || 1e-12), 1 / (d[1] || 1e-12), 1 / (d[2] || 1e-12)];
    let best = far;
    let hit = false;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const id = stack[--top];
      let t0 = 0;
      let t1 = best;
      for (let k = 0; k < 3 && t0 <= t1; k++) {
        const a = (B[id * 6 + k] - o[k]) * inv[k];
        const b = (B[id * 6 + 3 + k] - o[k]) * inv[k];
        t0 = Math.max(t0, Math.min(a, b));
        t1 = Math.min(t1, Math.max(a, b));
      }
      if (t0 > t1) continue;
      if (L[id * 2] >= 0) {
        stack[top++] = L[id * 2];
        stack[top++] = L[id * 2 + 1];
        continue;
      }
      for (let i = -L[id * 2] - 1; i < L[id * 2 + 1]; i++) {
        const t = order[i] * 3;
        const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
        const e1x = pos[b] - pos[a];
        const e1y = pos[b + 1] - pos[a + 1];
        const e1z = pos[b + 2] - pos[a + 2];
        const e2x = pos[c] - pos[a];
        const e2y = pos[c + 1] - pos[a + 1];
        const e2z = pos[c + 2] - pos[a + 2];
        const px = d[1] * e2z - d[2] * e2y;
        const py = d[2] * e2x - d[0] * e2z;
        const pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-14) continue;
        const sx = o[0] - pos[a];
        const sy = o[1] - pos[a + 1];
        const sz = o[2] - pos[a + 2];
        const u = (sx * px + sy * py + sz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const r = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (r > 1e-5 && r < best) {
          best = r;
          hit = true;
        }
      }
    }
    return hit ? best : -1;
  };
}

// ———— 贴图 ————

/** 用无头浏览器缩放、合并、转 WebP */
async function textures(src) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const made = await page.evaluate(
      async ({ src, AO }) => {
        const load = async (url) => {
          const im = new Image();
          im.src = url;
          await im.decode();
          return im;
        };
        const canvas = (w) => {
          const c = document.createElement('canvas');
          c.width = c.height = w;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.imageSmoothingQuality = 'high';
          return [c, g];
        };
        const pack = async (c, q) => {
          const b = await new Promise((ok) => c.toBlob(ok, 'image/webp', q));
          return btoa(Array.from(new Uint8Array(await b.arrayBuffer()), (v) => String.fromCharCode(v)).join(''));
        };
        const [c0, g0] = canvas(2048);
        g0.drawImage(await load(src.color), 0, 0, 2048, 2048);
        const [c1, g1] = canvas(AO);
        g1.drawImage(await load(src.orm), 0, 0, AO, AO);
        const d = g1.getImageData(0, 0, AO, AO);
        for (let i = 0; i < AO * AO; i++) d.data[i * 4] = src.ao.charCodeAt(i);
        g1.putImageData(d, 0, 0);
        const [c2, g2] = canvas(2048);
        g2.drawImage(await load(src.normal), 0, 0, 2048, 2048);
        return { color: await pack(c0, 0.86), orm: await pack(c1, 0.86), normal: await pack(c2, 0.9) };
      },
      { src, AO },
    );
    return Object.fromEntries(Object.entries(made).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
  } finally {
    await browser.close();
  }
}

if (isMainThread) await main();
else bake(workerData);
