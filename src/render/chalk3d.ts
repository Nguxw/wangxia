/** 粉笔记号的网格：玩家画的、老周留下的，以及正在画时手里的粉笔头。 */
import { Group, Mesh, type BufferGeometry, type RawShaderMaterial } from 'three';
import { rightSign, type ChalkBook, type Stroke } from '../sim/chalk';
import type { MasterMark } from '../sim/level';
import { CREW_COLORS } from './looks';
import { chalkMaterial, type Uniforms } from './materials';
import { Mesher } from './mesher';

const LIFT = 0.004;

export class Chalk3D {
  readonly group = new Group();
  /** 每个座位一种颜色的粉笔；单人只有第一种 */
  private readonly sets: { mat: RawShaderMaterial; geo: BufferGeometry | null; mesh: Mesh | null; key: string }[];
  private readonly his: RawShaderMaterial;
  private version = -1;
  private readonly masterGeo: BufferGeometry;

  constructor(shared: Uniforms, marks: readonly MasterMark[], hands = 1) {
    this.sets = CREW_COLORS.slice(0, hands).map((c) => ({ mat: chalkMaterial(shared, c.chalk, 1), geo: null, mesh: null, key: '' }));
    // 十一年前的记号，蹭淡了，粉笔是黄的
    this.his = chalkMaterial(shared, [0.74, 0.76, 0.86], 0.72);
    const m = new Mesher();
    for (const k of marks) for (const s of masterStrokes(k)) ribbon(m, s, 0.015);
    this.masterGeo = m.build();
    const mesh = new Mesh(this.masterGeo, this.his);
    mesh.renderOrder = 2;
    this.group.add(mesh);
  }

  sync(book: ChalkBook): void {
    if (book.version === this.version) return;
    this.version = book.version;
    for (const [i, k] of this.sets.entries()) {
      const mine = this.sets.length === 1 ? book.strokes : book.strokes.filter((s) => (s.by ?? 0) === i);
      // 别人在画，我那一份没变就不用重做
      const a = mine[0];
      const z = mine[mine.length - 1];
      const key = z ? `${mine.length},${mine.reduce((n, s) => n + s.pts.length, 0)},${a!.pts[0]},${a!.pts[1]},${z.pts[z.pts.length - 2]},${z.pts[z.pts.length - 1]}` : '';
      if (key === k.key) continue;
      k.key = key;
      k.geo?.dispose();
      const m = new Mesher();
      for (const s of mine) ribbon(m, s, 0.013);
      if (m.empty) {
        if (k.mesh) k.mesh.visible = false;
        k.geo = null;
        continue;
      }
      k.geo = m.build();
      if (!k.mesh) {
        k.mesh = new Mesh(k.geo, k.mat);
        k.mesh.renderOrder = 3;
        this.group.add(k.mesh);
      }
      k.mesh.geometry = k.geo;
      k.mesh.visible = true;
    }
  }

  dispose(): void {
    for (const k of this.sets) {
      k.geo?.dispose();
      k.mat.dispose();
    }
    this.masterGeo.dispose();
    this.his.dispose();
  }
}

function ribbon(m: Mesher, s: Stroke, half: number): void {
  const n = s.pts.length / 2;
  const out = s.n === 1 || s.n === 2 ? LIFT : -LIFT;
  const alongX = s.n === 0 || s.n === 2;
  const plane = s.p / 100 + out;
  const nor = [s.n === 1 ? 1 : s.n === 3 ? -1 : 0, 0, s.n === 2 ? 1 : s.n === 0 ? -1 : 0];
  const P = (u: number, v: number) => (alongX ? [u, v, plane] : [plane, v, u]);
  const flip = rightSign(s.n) < 0;
  if (n === 1) {
    // 只点了一下：一个小点
    const u = s.pts[0]! / 100;
    const v = s.pts[1]! / 100;
    m.quad(P(u - half, v - half), P(u + half, v - half), P(u + half, v + half), P(u - half, v + half), nor, [0, 0, 1, 0, 1, 1, 0, 1]);
    return;
  }
  for (let i = 0; i + 1 < n; i++) {
    const u0 = s.pts[i * 2]! / 100;
    const v0 = s.pts[i * 2 + 1]! / 100;
    const u1 = s.pts[i * 2 + 2]! / 100;
    const v1 = s.pts[i * 2 + 3]! / 100;
    const len = Math.hypot(u1 - u0, v1 - v0) || 1;
    const du = (u1 - u0) / len;
    const dv = (v1 - v0) / len;
    const e = half * 0.6; // 两头多伸一点，折角处不断开
    const a = P(u0 - du * e + dv * half, v0 - dv * e - du * half);
    const b = P(u1 + du * e + dv * half, v1 + dv * e - du * half);
    const c = P(u1 + du * e - dv * half, v1 + dv * e + du * half);
    const d = P(u0 - du * e - dv * half, v0 - dv * e + du * half);
    if (flip) m.quad(b, a, d, c, nor, [1, 0, 0, 0, 0, 1, 1, 1]);
    else m.quad(a, b, c, d, nor, [0, 0, 1, 0, 1, 1, 0, 1]);
  }
}

/** 老周的记号：箭头、方框、叉。字写得硬，一笔是一笔 */
function masterStrokes(k: MasterMark): Stroke[] {
  const alongX = k.normal === 0 || k.normal === 2;
  const u = Math.round((alongX ? k.x : k.z) * 100);
  const v = Math.round(k.y * 100);
  const p = Math.round((alongX ? k.z : k.x) * 100);
  const r = rightSign(k.normal);
  const t = k.toward * r;
  let s = Math.abs(u * 31 + v * 17 + p * 7) % 233280;
  const j = () => ((s = (s * 9301 + 49297) % 233280), (s / 233280 - 0.5) * 2.4);
  const line = (pts: [number, number][], sign = t): Stroke => ({ n: k.normal, p, pts: pts.flatMap(([a, b]) => [u + a * sign + j(), v + b + j()]) });
  const arrow = (o: number): Stroke[] => [line([[o - 20, 0], [o - 4, 0.6], [o + 20, 0]]), line([[o + 9, 10], [o + 20, 0], [o + 8, -11]])];
  const box = (o: number, h: number): Stroke[] => [line([[o - h, -h], [o - h, h], [o + h, h], [o + h, -h], [o - h - 1, -h]], r)];
  switch (k.kind) {
    case 'arrow':
      return arrow(0);
    case 'boxArrow':
      return [...box(-t * r * 24, 9), ...arrow(14)];
    case 'box':
      return box(0, 14);
    case 'cross':
      return [line([[-13, 13], [13, -13]]), line([[13, 13], [-13, -13]])];
  }
}
