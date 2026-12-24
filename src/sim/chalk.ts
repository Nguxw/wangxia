/** 粉笔记号：贴在墙面上的折线。坐标取厘米整数，存档小，读回来分毫不差。 */
import type { Dir, Solid } from './grid';

export interface WallHit {
  x: number;
  y: number;
  z: number;
  normal: Dir;
  dist: number;
}

export interface Stroke {
  /** 墙面朝向 */
  n: Dir;
  /** 墙面所在平面：朝东西的墙是 x，朝南北的墙是 z（厘米） */
  p: number;
  /** 沿墙、离地，交替排列（厘米） */
  pts: number[];
  /** 联机时是几号画的；单人没有这一项 */
  by?: number;
}

/** 联机时一次改动：起一笔、接一段、整笔送来、收回刚起的那一笔 */
export type ChalkOp = ['b', number, number, number, number] | ['x', ...number[]] | ['s', number, number, ...number[]] | ['z'];

export const CHALK = { reach: 2.3, minStep: 2, maxStrokes: 700, maxPoints: 9000 };

/** 视线打到哪面竖直的墙 */
export function raycastWalls(solids: readonly Solid[], ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): WallHit | null {
  let best = max;
  let normal: Dir | -1 = -1;
  for (const s of solids) {
    if (s.x0 > ox + max || s.x1 < ox - max || s.z0 > oz + max || s.z1 < oz - max) continue;
    let t0 = 0;
    let t1 = best;
    let axis = -1;
    let ok = true;
    const o = [ox, oy, oz];
    const d = [dx, dy, dz];
    const lo = [s.x0, s.y0, s.z0];
    const hi = [s.x1, s.y1, s.z1];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]!) < 1e-7) {
        if (o[i]! < lo[i]! || o[i]! > hi[i]!) ok = false;
        continue;
      }
      let a = (lo[i]! - o[i]!) / d[i]!;
      let b = (hi[i]! - o[i]!) / d[i]!;
      if (a > b) [a, b] = [b, a];
      if (a > t0) {
        t0 = a;
        axis = i;
      }
      if (b < t1) t1 = b;
      if (t0 > t1) ok = false;
      if (!ok) break;
    }
    if (!ok || axis < 0 || t0 >= best) continue;
    best = t0;
    normal = s.hollow ? -1 : axis === 0 ? (dx > 0 ? 3 : 1) : axis === 2 ? (dz > 0 ? 0 : 2) : -1;
  }
  if (normal === -1 || best >= max) return null;
  return { x: ox + dx * best, y: oy + dy * best, z: oz + dz * best, normal, dist: best };
}

const cm = (v: number) => Math.round(v * 100);

export class ChalkBook {
  strokes: Stroke[] = [];
  /** 每次变动加一，渲染层据此决定要不要重建 */
  version = 0;
  /** 联机时把自己画的记下来发给别人；单人是空的 */
  log: ChalkOp[] | null = null;
  /** 别人刚画到哪儿，给声音用；读走就清掉 */
  fresh: { by: number; x: number; y: number; z: number } | null = null;
  maxStrokes = CHALK.maxStrokes;
  maxPoints = CHALK.maxPoints;
  private points = 0;
  /** 每个人正在画的那一笔 */
  private readonly open = new Map<number, Stroke>();

  begin(hit: WallHit, by?: number): Stroke {
    const alongX = hit.normal === 0 || hit.normal === 2;
    const s: Stroke = { n: hit.normal, p: cm(alongX ? hit.z : hit.x), pts: [cm(alongX ? hit.x : hit.z), cm(hit.y)] };
    if (by !== undefined) s.by = by;
    this.add(s);
    this.log?.push(['b', s.n, s.p, s.pts[0]!, s.pts[1]!]);
    return s;
  }

  /** 接着画；换了墙面就返回 false，由调用方另起一笔 */
  extend(s: Stroke, hit: WallHit): boolean {
    const alongX = hit.normal === 0 || hit.normal === 2;
    if (hit.normal !== s.n || Math.abs(cm(alongX ? hit.z : hit.x) - s.p) > 1) return false;
    const u = cm(alongX ? hit.x : hit.z);
    const v = cm(hit.y);
    const n = s.pts.length;
    const du = u - s.pts[n - 2]!;
    const dv = v - s.pts[n - 1]!;
    if (du * du + dv * dv < CHALK.minStep * CHALK.minStep) return true;
    if (du * du + dv * dv > 60 * 60) return false; // 中间跨过了一个门洞
    s.pts.push(u, v);
    this.points++;
    this.trim();
    this.version++;
    this.log?.push(['x', u, v]);
    return true;
  }

  /** 一下画好的箭头。toward：从墙的正面看朝左 -1、朝右 1。联机时尾巴上有几道就是几号画的 */
  arrow(hit: WallHit, toward: -1 | 1, wobble: () => number, by?: number): void {
    const alongX = hit.normal === 0 || hit.normal === 2;
    const plane = cm(alongX ? hit.z : hit.x);
    const u = cm(alongX ? hit.x : hit.z);
    const v = cm(Math.min(1.9, Math.max(0.5, hit.y)));
    const right = rightSign(hit.normal) * toward;
    const j = () => Math.round((wobble() - 0.5) * 3);
    const line = (pts: [number, number][]) => {
      const s: Stroke = { n: hit.normal, p: plane, pts: pts.flatMap(([a, b]) => [u + a * right + j(), v + b + j()]) };
      if (by !== undefined) s.by = by;
      this.add(s);
      this.log?.push(['s', s.n, s.p, ...s.pts]);
    };
    line([[-17, 0], [-6, 1], [6, -1], [18, 0]]);
    line([[8, 9], [18, 0], [8, -10]]);
    for (let i = 0; i < (by ?? 0); i++) line([[-15 + i * 6, 7], [-16 + i * 6, -7]]);
  }

  /** 收回刚起的那一笔（轻点一下时换成箭头） */
  undo(s: Stroke): void {
    const i = this.strokes.lastIndexOf(s);
    if (i < 0) return;
    this.strokes.splice(i, 1);
    this.points -= s.pts.length / 2;
    this.version++;
    this.log?.push(['z']);
  }

  /** 别人画的，照着做一遍 */
  apply(by: number, op: ChalkOp): void {
    const dir = (n: unknown): n is Dir => n === 0 || n === 1 || n === 2 || n === 3;
    const cur = this.open.get(by);
    if (op[0] === 'z') {
      if (cur) {
        const { log } = this;
        this.log = null;
        this.undo(cur);
        this.log = log;
      }
      this.open.delete(by);
      return;
    }
    if (op.slice(1).some((v) => !Number.isFinite(v))) return;
    if (op[0] === 'x') {
      if (!cur || op.length % 2 !== 1) return;
      cur.pts.push(...(op.slice(1) as number[]));
      this.points += (op.length - 1) / 2;
      this.trim();
      this.version++;
      this.touch(cur);
      return;
    }
    const [, n, p, ...pts] = op as ['s', number, number, ...number[]];
    if (!dir(n) || pts.length < 2 || pts.length % 2) return;
    const s: Stroke = { n, p, pts, by };
    this.add(s);
    this.touch(s);
    if (op[0] === 'b') this.open.set(by, s);
  }

  private touch(s: Stroke): void {
    const u = s.pts[s.pts.length - 2]! / 100;
    const flat = s.n === 0 || s.n === 2;
    this.fresh = { by: s.by ?? 0, x: flat ? u : s.p / 100, y: s.pts[s.pts.length - 1]! / 100, z: flat ? s.p / 100 : u };
  }

  private add(s: Stroke): void {
    this.strokes.push(s);
    this.points += s.pts.length / 2;
    this.trim();
    this.version++;
  }

  private trim(): void {
    while (this.strokes.length > this.maxStrokes || this.points > this.maxPoints) {
      const s = this.strokes.shift();
      if (!s) break;
      this.points -= s.pts.length / 2;
    }
  }

  clear(): void {
    this.strokes = [];
    this.points = 0;
    this.version++;
  }

  serialize(): string {
    return this.strokes.map((s) => `${s.by ? `${s.by}:` : ''}${s.n},${s.p},${delta(s.pts).join(',')}`).join(';');
  }

  static parse(text: string): ChalkBook {
    const b = new ChalkBook();
    if (!text) return b;
    for (const part of text.split(';')) {
      const [head, tail] = part.split(':');
      const v = (tail ?? head!).split(',').map(Number);
      if (v.length < 4 || v.length % 2 !== 0 || v.some((x) => !Number.isFinite(x))) continue;
      if (![0, 1, 2, 3].includes(v[0]!)) continue;
      const pts = undelta(v.slice(2));
      const s: Stroke = { n: v[0] as Dir, p: v[1]!, pts };
      if (tail !== undefined && Number.isInteger(Number(head))) s.by = Number(head);
      b.strokes.push(s);
      b.points += pts.length / 2;
    }
    b.trim();
    return b;
  }
}

/** 面朝这面墙站着，右手边沿墙坐标是增大还是减小 */
export function rightSign(normal: Dir): 1 | -1 {
  // 墙面朝南（法线 +z）时人面朝北，右手是 +x；朝北则反过来。朝东（+x）时人面朝西，右手是 -z。
  return normal === 2 || normal === 3 ? 1 : -1;
}

function delta(p: number[]): number[] {
  return p.map((v, i) => (i < 2 ? v : v - p[i - 2]!));
}
function undelta(p: number[]): number[] {
  const out: number[] = [];
  p.forEach((v, i) => out.push(i < 2 ? v : v + out[i - 2]!));
  return out;
}
