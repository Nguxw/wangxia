/**
 * 关卡的底层数据：一张方格网，墙在格子的边上。
 * 画面、碰撞、寻路、光照遮挡全部从这里推出来，只有这一份真相。
 */

export const CELL = 3; // 一格 3 米
export const WALL_T = 0.2; // 墙厚
export const ROOM_H = 2.7; // 层高
export const DOOR_H = 2.12;
export const SUB = 15; // 遮挡图：每格 15×15，即 0.2 米一格

export const enum Edge {
  Open = 0,
  Wall = 1,
  /** 1.2 米门洞，有过梁 */
  Door = 2,
  /** 2.2 米宽洞口，有过梁 */
  Wide = 3,
  /** 只有前半段是墙 */
  HalfA = 4,
  /** 只有后半段是墙 */
  HalfB = 5,
  /** 没有墙，只有一道下垂的梁 */
  Beam = 6,
  /** 电梯门洞 */
  Lift = 7,
}

export const passable = (e: Edge) => e !== Edge.Wall;

/** 竖直方块：x/z 平面上的矩形加高度范围。 */
export interface Solid {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0: number;
  y1: number;
  /** 架子、椅子这类镂空的东西：挡手，但粉笔不能画在它的外框上 */
  hollow?: boolean;
}

export interface Pillar {
  /** 顶点坐标（格） */
  vx: number;
  vy: number;
  size: number;
}

export type Dir = 0 | 1 | 2 | 3; // 北(-z) 东(+x) 南(+z) 西(-x)
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;

export class Grid {
  /** 竖墙：格 (x-1,y) 和 (x,y) 之间 */
  readonly ev: Uint8Array;
  /** 横墙：格 (x,y-1) 和 (x,y) 之间 */
  readonly eh: Uint8Array;
  pillars: Pillar[] = [];

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.ev = new Uint8Array((w + 1) * h);
    this.eh = new Uint8Array(w * (h + 1));
    for (let y = 0; y < h; y++) {
      this.setV(0, y, Edge.Wall);
      this.setV(w, y, Edge.Wall);
    }
    for (let x = 0; x < w; x++) {
      this.setH(x, 0, Edge.Wall);
      this.setH(x, h, Edge.Wall);
    }
  }

  idx(x: number, y: number): number {
    return y * this.w + x;
  }
  cx(i: number): number {
    return i % this.w;
  }
  cy(i: number): number {
    return Math.floor(i / this.w);
  }
  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }
  getV(x: number, y: number): Edge {
    return this.ev[y * (this.w + 1) + x]! as Edge;
  }
  setV(x: number, y: number, e: Edge): void {
    this.ev[y * (this.w + 1) + x] = e;
  }
  getH(x: number, y: number): Edge {
    return this.eh[y * this.w + x]! as Edge;
  }
  setH(x: number, y: number, e: Edge): void {
    this.eh[y * this.w + x] = e;
  }
  /** 从 (x,y) 朝 dir 的那条边 */
  edge(x: number, y: number, dir: Dir): Edge {
    if (dir === 0) return this.getH(x, y);
    if (dir === 1) return this.getV(x + 1, y);
    if (dir === 2) return this.getH(x, y + 1);
    return this.getV(x, y);
  }
  setEdge(x: number, y: number, dir: Dir, e: Edge): void {
    if (dir === 0) this.setH(x, y, e);
    else if (dir === 1) this.setV(x + 1, y, e);
    else if (dir === 2) this.setH(x, y + 1, e);
    else this.setV(x, y, e);
  }
  /** 四邻里走得过去的格子 */
  neighbors(i: number, out: number[] = []): number[] {
    out.length = 0;
    const x = this.cx(i);
    const y = this.cy(i);
    for (let d = 0 as Dir; d < 4; d++) {
      const nx = x + DX[d]!;
      const ny = y + DY[d]!;
      if (this.inside(nx, ny) && passable(this.edge(x, y, d as Dir))) out.push(this.idx(nx, ny));
    }
    return out;
  }
  cellAt(wx: number, wz: number): number {
    const x = Math.min(this.w - 1, Math.max(0, Math.floor(wx / CELL)));
    const y = Math.min(this.h - 1, Math.max(0, Math.floor(wz / CELL)));
    return this.idx(x, y);
  }
  centerX(i: number): number {
    return (this.cx(i) + 0.5) * CELL;
  }
  centerZ(i: number): number {
    return (this.cy(i) + 0.5) * CELL;
  }
}

/** 一条边上，墙体占的区段 [起,止,底,顶]，单位米，沿边方向 0..CELL */
export function edgeSpans(e: Edge): [number, number, number, number][] {
  const door = (w: number, top: number): [number, number, number, number][] => {
    const a = (CELL - w) / 2;
    return [
      [0, a, 0, ROOM_H],
      [CELL - a, CELL, 0, ROOM_H],
      [a, CELL - a, top, ROOM_H],
    ];
  };
  switch (e) {
    case Edge.Wall:
      return [[0, CELL, 0, ROOM_H]];
    case Edge.Door:
      return door(1.2, DOOR_H);
    case Edge.Wide:
      return door(2.2, 2.3);
    case Edge.Lift:
      return door(1.1, 2.1);
    case Edge.HalfA:
      return [[0, CELL / 2, 0, ROOM_H]];
    case Edge.HalfB:
      return [[CELL / 2, CELL, 0, ROOM_H]];
    case Edge.Beam:
      return [[0, CELL, 2.32, ROOM_H]];
    default:
      return [];
  }
}

/** 把整张网的墙展开成方块。相邻的整墙会并成一条，减少面数。 */
export function gridSolids(g: Grid): Solid[] {
  const out: Solid[] = [];
  const t = WALL_T / 2;
  const run = (horizontal: boolean, line: number, from: number, to: number) => {
    const a = from * CELL - t;
    const b = to * CELL + t;
    const c = line * CELL;
    out.push(
      horizontal
        ? { x0: a, x1: b, z0: c - t, z1: c + t, y0: 0, y1: ROOM_H }
        : { x0: c - t, x1: c + t, z0: a, z1: b, y0: 0, y1: ROOM_H },
    );
  };
  const partial = (horizontal: boolean, line: number, at: number, e: Edge) => {
    const c = line * CELL;
    for (const [s0, s1, y0, y1] of edgeSpans(e)) {
      // 贴着格点的一端多伸半个墙厚，和拐角的墙咬住
      const a = at * CELL + s0 - (s0 === 0 ? t : 0);
      const b = at * CELL + s1 + (s1 === CELL ? t : 0);
      out.push(
        horizontal
          ? { x0: a, x1: b, z0: c - t, z1: c + t, y0, y1 }
          : { x0: c - t, x1: c + t, z0: a, z1: b, y0, y1 },
      );
    }
  };
  for (let y = 0; y <= g.h; y++) {
    let start = -1;
    for (let x = 0; x <= g.w; x++) {
      const e = x < g.w ? g.getH(x, y) : Edge.Open;
      if (e === Edge.Wall) {
        if (start < 0) start = x;
      } else {
        if (start >= 0) run(true, y, start, x);
        start = -1;
        if (e !== Edge.Open) partial(true, y, x, e);
      }
    }
  }
  for (let x = 0; x <= g.w; x++) {
    let start = -1;
    for (let y = 0; y <= g.h; y++) {
      const e = y < g.h ? g.getV(x, y) : Edge.Open;
      if (e === Edge.Wall) {
        if (start < 0) start = y;
      } else {
        if (start >= 0) run(false, x, start, y);
        start = -1;
        if (e !== Edge.Open) partial(false, x, y, e);
      }
    }
  }
  for (const p of g.pillars) {
    const s = p.size / 2;
    out.push({ x0: p.vx * CELL - s, x1: p.vx * CELL + s, z0: p.vy * CELL - s, z1: p.vy * CELL + s, y0: 0, y1: ROOM_H });
  }
  return out;
}

/** 广度优先距离场。canEnter 用来加额外条件（比如“灯必须亮着”）。 */
export function distanceField(g: Grid, from: number, canEnter?: (cell: number) => boolean, out?: Int16Array): Int16Array {
  const dist = out ?? new Int16Array(g.w * g.h);
  dist.fill(-1);
  dist[from] = 0;
  const queue = [from];
  const nb: number[] = [];
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q]!;
    for (const n of g.neighbors(c, nb)) {
      if (dist[n] !== -1 || (canEnter && !canEnter(n))) continue;
      dist[n] = dist[c]! + 1;
      queue.push(n);
    }
  }
  return dist;
}

/** 最短路（含两端）；走不到返回空数组。方向选择固定，结果是确定的。 */
export function findPath(g: Grid, from: number, to: number, canEnter?: (cell: number) => boolean): number[] {
  if (from === to) return [from];
  const field = distanceField(g, to, (c) => c === from || !canEnter || canEnter(c));
  if (field[from] === -1) return [];
  const path = [from];
  const nb: number[] = [];
  let cur = from;
  while (cur !== to) {
    let best = -1;
    for (const n of g.neighbors(cur, nb)) {
      if (field[n] !== -1 && field[n]! < field[cur]!) {
        best = n;
        break;
      }
    }
    if (best < 0) return [];
    cur = best;
    path.push(cur);
  }
  return path;
}

/** 遮挡图：视线、光照都用它。1 = 实心。取人眼高度的截面。 */
export class Occlusion {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
  readonly step = CELL / SUB;

  constructor(gw: number, gh: number, solids: readonly Solid[], atY = 1.4) {
    this.w = gw * SUB;
    this.h = gh * SUB;
    this.data = new Uint8Array(this.w * this.h);
    const s = this.step;
    for (const r of solids) {
      if (r.y0 > atY || r.y1 < atY) continue;
      const x0 = Math.max(0, Math.ceil((r.x0 - 1e-4) / s - 0.5));
      const x1 = Math.min(this.w - 1, Math.floor((r.x1 + 1e-4) / s - 0.5));
      const z0 = Math.max(0, Math.ceil((r.z0 - 1e-4) / s - 0.5));
      const z1 = Math.min(this.h - 1, Math.floor((r.z1 + 1e-4) / s - 0.5));
      for (let z = z0; z <= z1; z++) this.data.fill(1, z * this.w + x0, z * this.w + x1 + 1);
    }
  }

  solidAt(wx: number, wz: number): boolean {
    const x = Math.floor(wx / this.step);
    const z = Math.floor(wz / this.step);
    if (x < 0 || z < 0 || x >= this.w || z >= this.h) return true;
    return this.data[z * this.w + x] === 1;
  }

  /** 两点之间没有墙 */
  clear(ax: number, az: number, bx: number, bz: number): boolean {
    const s = this.step;
    let x = Math.floor(ax / s);
    let z = Math.floor(az / s);
    const ex = Math.floor(bx / s);
    const ez = Math.floor(bz / s);
    const dx = bx - ax;
    const dz = bz - az;
    const sx = dx > 0 ? 1 : -1;
    const sz = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(s / dx) : Infinity;
    const tdz = dz !== 0 ? Math.abs(s / dz) : Infinity;
    let tx = dx !== 0 ? ((dx > 0 ? (x + 1) * s : x * s) - ax) / dx : Infinity;
    let tz = dz !== 0 ? ((dz > 0 ? (z + 1) * s : z * s) - az) / dz : Infinity;
    for (let n = 0; n < 4096; n++) {
      if (x < 0 || z < 0 || x >= this.w || z >= this.h) return false;
      if (this.data[z * this.w + x] === 1) return false;
      if (x === ex && z === ez) return true;
      if (tx < tz) {
        tx += tdx;
        x += sx;
      } else {
        tz += tdz;
        z += sz;
      }
    }
    return false;
  }

  /** 沿方向走到墙的距离，最多 max */
  raycast(ax: number, az: number, dx: number, dz: number, max: number): number {
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    for (let d = 0; d < max; d += this.step * 0.5) {
      if (this.solidAt(ax + ux * d, az + uz * d)) return d;
    }
    return max;
  }
}
