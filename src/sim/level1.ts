/**
 * 第一层的地图：手工摆的关键房间，加上按种子生成的黄色房间。
 * 同一个种子每次生成的结果完全一样。
 *
 *   ┌───────────────┬─────────────────┐
 *   │ 黑区（没送电）│                 │
 *   │  配电间       ═══ 直走廊 ══ 梯厅│
 *   │               │                 │
 *   ├───────────────┤   隔间多的一片  │
 *   │ 大开间        │                 │
 *   │               │            库房 │
 *   │     来时的梯  │                 │
 *   └───────────────┴─────────────────┘
 */
import { Rng } from '../core/rng';
import { CELL, DX, DY, Edge, Grid, Occlusion, WALL_T, distanceField, findPath, gridSolids, passable, type Dir, type Solid } from './grid';
import type { ItemSpot, LampSpec, LevelPlan, MarkKind, MasterMark, NoteSpot, Prop } from './level';

const W = 32;
const H = 30;

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Style {
  minRoom: number;
  maxRoom: number;
  /** 每隔几格开一个口 */
  openEvery: number;
  kinds: readonly (readonly [Edge, number])[];
  pillarRooms: number;
  stubs: number;
}

const HALLS: Style = {
  minRoom: 3,
  maxRoom: 6,
  openEvery: 2.1,
  kinds: [
    [Edge.Open, 4],
    [Edge.Wide, 2],
    [Edge.Beam, 2.5],
    [Edge.HalfA, 1.5],
    [Edge.HalfB, 1.5],
    [Edge.Door, 0.8],
  ],
  pillarRooms: 0.6,
  stubs: 0.1,
};

const CUBICLES: Style = {
  minRoom: 1,
  maxRoom: 4,
  openEvery: 2.6,
  kinds: [
    [Edge.Open, 3],
    [Edge.Wide, 1.6],
    [Edge.Door, 2.4],
    [Edge.HalfA, 1],
    [Edge.HalfB, 1],
    [Edge.Beam, 1],
  ],
  pillarRooms: 0.35,
  stubs: 0.07,
};

const DARK: Style = {
  minRoom: 1,
  maxRoom: 3,
  openEvery: 3.2,
  kinds: [
    [Edge.Open, 3],
    [Edge.Door, 3],
    [Edge.Wide, 1],
    [Edge.HalfA, 0.8],
    [Edge.HalfB, 0.8],
  ],
  pillarRooms: 0.2,
  stubs: 0.05,
};

// 手工位置
const ARRIVAL_CELL = { x: 6, y: 29 };
const EXIT_CELL = { x: 23, y: 6 };
const REGION_DARK: Rect = { x0: 0, y0: 0, x1: 15, y1: 12 };
const REGION_HALLS: Rect = { x0: 0, y0: 12, x1: 15, y1: 30 };
const REGION_NORTH: Rect = { x0: 15, y0: 0, x1: 32, y1: 12 };
const REGION_EAST: Rect = { x0: 15, y0: 12, x1: 32, y1: 30 };
const VISTA: Rect = { x0: 3, y0: 19, x1: 10, y1: 29 };
const LOBBY: Rect = { x0: 20, y0: 5, x1: 23, y1: 8 };
const CORRIDOR: Rect = { x0: 15, y0: 6, x1: 20, y1: 7 };
const FUSE_ROOM: Rect = { x0: 28, y0: 24, x1: 30, y1: 26 };
const BREAKER_ROOM: Rect = { x0: 2, y0: 3, x1: 4, y1: 5 };

/** 开门第一眼的布光：近处一池亮的，中间暗下去，远处又亮起来（自北向南，每行七盏） */
const VISTA_LIGHT = [
  [0.3, 0.25, 0.5, 0.55, 0.4, 0.2, 0.7],
  [0.2, 0.3, 0.9, 1.2, 0.8, 0.25, 0.9],
  [0.16, 0.2, 0.3, 0.35, 0.3, 0.2, 0.3],
  [0.9, 0.4, 0.2, 0.18, 0.2, 0.16, 0.16],
  [1.0, 0.5, 0.2, 0.16, 0.18, 0.9, 0.5],
  [0.3, 0.2, 0.3, 0.5, 0.95, 1.1, 0.6],
  [0.2, 0.18, 0.35, 0.3, 0.3, 0.35, 0.9],
  [0.16, 0.3, 0.25, 0.2, 0.18, 0.2, 0.8],
  [0.7, 0.3, 0.35, 0.95, 0.3, 0.2, 0.3],
  [0.9, 0.35, 0.3, 0.6, 0.25, 0.16, 0.2],
];

export function buildLevel1(seed: number): LevelPlan {
  const rng = new Rng(seed, 'L1');
  const g = new Grid(W, H);
  const zone = new Uint8Array(W * H);
  const locked = new Uint8Array(W * H); // 手工格子，生成器不许动
  const c = (x: number, y: number) => g.idx(x, y);

  // —— 1. 四个大区，中间用墙隔开、留口子 ——
  for (let y = 0; y < H; y++) g.setV(15, y, Edge.Wall);
  for (let x = 0; x < W; x++) g.setH(x, 12, Edge.Wall);

  partition(g, rng, REGION_HALLS, HALLS);
  partition(g, rng, REGION_NORTH, CUBICLES);
  partition(g, rng, REGION_EAST, CUBICLES);
  partition(g, rng, REGION_DARK, DARK);

  // 大开间和东边之间的口子
  g.setV(15, 14, Edge.Wide);
  g.setV(15, rng.int(17, 19), Edge.Open);
  g.setV(15, rng.int(22, 26), Edge.Door);
  // 北边隔间和南边之间的口子
  for (const x of [17, rng.int(20, 23), rng.int(26, 30)]) g.setH(x, 12, rng.pick([Edge.Open, Edge.Wide, Edge.Beam]));

  // —— 2. 手工房间 ——
  stampVista(g);
  stampLobby(g);
  stampFuseRoom(g);
  stampBreakerRoom(g);
  // 黑区的三个出口：东边正对梯厅的走廊、南边两个
  g.setV(15, 6, Edge.Open);
  g.setH(11, 12, Edge.Door);
  g.setH(2, 12, Edge.Door);

  for (const r of [VISTA, LOBBY, CORRIDOR, FUSE_ROOM, BREAKER_ROOM]) each(r, (x, y) => (locked[c(x, y)] = 1));
  locked[c(12, 6)] = locked[c(13, 6)] = locked[c(14, 6)] = 1;
  locked[c(ARRIVAL_CELL.x, ARRIVAL_CELL.y)] = 1;
  locked[c(EXIT_CELL.x, EXIT_CELL.y)] = 1;

  // —— 3. 柱子和半截墙 ——
  decorate(g, rng, locked, REGION_HALLS, HALLS);
  decorate(g, rng, locked, REGION_NORTH, CUBICLES);
  decorate(g, rng, locked, REGION_EAST, CUBICLES);
  decorate(g, rng, locked, REGION_DARK, DARK);
  g.pillars = g.pillars.filter((p) => pillarFits(g, p.vx, p.vy));

  // —— 4. 连通 ——
  const lobby = c(21, 6);
  const arrivalLobby = c(ARRIVAL_CELL.x, ARRIVAL_CELL.y - 1);
  connectAll(g, rng, locked, arrivalLobby);
  openDeadEnds(g, rng, locked, REGION_HALLS, 0.9);
  openDeadEnds(g, rng, locked, REGION_NORTH, 0.8);
  openDeadEnds(g, rng, locked, REGION_EAST, 0.8);
  openDeadEnds(g, rng, locked, REGION_DARK, 0.35);

  each(REGION_DARK, (x, y) => (zone[c(x, y)] = 1));
  for (const r of [LOBBY, FUSE_ROOM]) each(r, (x, y) => (zone[c(x, y)] = 2));
  zone[c(ARRIVAL_CELL.x, ARRIVAL_CELL.y)] = 3;
  zone[c(EXIT_CELL.x, EXIT_CELL.y)] = 3;

  const key = {
    lobby,
    arrivalLobby,
    fuse: c(FUSE_ROOM.x0 + 1, FUSE_ROOM.y0),
    breaker: c(BREAKER_ROOM.x0, BREAKER_ROOM.y0),
    breakerDoor: c(BREAKER_ROOM.x1, BREAKER_ROOM.y0 + 1),
  };

  // —— 5. 灯 ——
  const { lamps, lampAt } = placeLamps(g, rng, zone, key);

  // —— 6. 故事物件 ——
  const solids = gridSolids(g);
  const marks: MasterMark[] = [];
  marksAlong(g, findPath(g, arrivalLobby, lobby), 'arrow', marks, 3, zone);
  marksAlong(g, findPath(g, c(21, 7), key.fuse), 'boxArrow', marks, 2, zone);
  // 库房门口的方框
  marks.push({ kind: 'box', x: FUSE_ROOM.x0 * CELL - WALL_T / 2, y: 1.5, z: (FUSE_ROOM.y0 + 1) * CELL + 0.45, normal: 3, toward: 1 });

  const notes: NoteSpot[] = [
    { id: 'L1-1', x: 6.5 * CELL + 1.12, y: 0.34, z: 28 * CELL + 0.62, yaw: 0.5, onWall: false },
    { id: 'L1-2', x: LOBBY.x1 * CELL - WALL_T / 2 - 0.012, y: 1.42, z: 7 * CELL + 0.75, yaw: -Math.PI / 2, onWall: true },
    { id: 'L1-3', x: 29.5 * CELL + 0.1, y: 0.955, z: 24 * CELL + 0.42, yaw: 0.1, onWall: false },
    { id: 'L1-4', x: 2 * CELL + 1.02, y: 1.4, z: 3 * CELL + WALL_T / 2 + 0.012, yaw: 0, onWall: true },
  ];

  const items = placeItems(g, rng, zone, key, locked);
  const props = placeProps(g, rng, zone, locked);
  // 光和视线只认墙，摆件只挡人
  const occ = new Occlusion(W, H, solids);

  for (const p of props) {
    const s = propSolid(p);
    if (s) solids.push(s);
  }

  return {
    id: 1,
    seed,
    grid: g,
    zone,
    lamps,
    lampAt,
    solids,
    occ,
    arrival: { cell: c(ARRIVAL_CELL.x, ARRIVAL_CELL.y), dir: 0 },
    exit: { cell: c(EXIT_CELL.x, EXIT_CELL.y), dir: 3 },
    marks,
    notes,
    items,
    props,
    key,
  };
}

function each(r: Rect, fn: (x: number, y: number) => void): void {
  for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) fn(x, y);
}

/** 递归二分：切一刀就是一道墙，墙上按间隔开口。 */
function partition(g: Grid, rng: Rng, r: Rect, s: Style): void {
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  const limit = rng.int(Math.max(2, s.maxRoom - 2), s.maxRoom);
  if (w <= limit && h <= limit) return;
  const vertical = w === h ? rng.chance(0.5) : w > h;
  const len = vertical ? w : h;
  if (len < s.minRoom * 2) return;
  const lo = s.minRoom;
  const hi = len - s.minRoom;
  // 偏向靠边切，切出走廊和开间混在一起的样子
  let at = rng.int(lo, hi);
  if (s.minRoom === 1 && rng.chance(0.4)) at = rng.chance(0.5) ? lo + rng.int(0, 1) : hi - rng.int(0, 1);
  at = Math.min(hi, Math.max(lo, at));
  const span = vertical ? h : w;
  const edges: Edge[] = new Array(span).fill(Edge.Wall);
  const count = Math.max(1, Math.round(span / s.openEvery));
  for (const i of rng.shuffle([...edges.keys()]).slice(0, count)) edges[i] = rng.weighted(s.kinds);
  for (let i = 0; i < span; i++) {
    if (vertical) g.setV(r.x0 + at, r.y0 + i, edges[i]!);
    else g.setH(r.x0 + i, r.y0 + at, edges[i]!);
  }
  if (vertical) {
    partition(g, rng, { ...r, x1: r.x0 + at }, s);
    partition(g, rng, { ...r, x0: r.x0 + at }, s);
  } else {
    partition(g, rng, { ...r, y1: r.y0 + at }, s);
    partition(g, rng, { ...r, y0: r.y0 + at }, s);
  }
}

/** 开门第一眼：一条三十米的视线，两侧的墙一层一层收进来。 */
function stampVista(g: Grid): void {
  const r = VISTA;
  each(r, (x, y) => {
    if (x > r.x0) g.setV(x, y, Edge.Open);
    if (y > r.y0) g.setH(x, y, Edge.Open);
  });
  // 南侧和电梯井
  for (let x = r.x0; x < r.x1; x++) g.setH(x, 29, Edge.Wall);
  g.setH(ARRIVAL_CELL.x, 29, Edge.Lift);
  g.setV(ARRIVAL_CELL.x, 29, Edge.Wall);
  g.setV(ARRIVAL_CELL.x + 1, 29, Edge.Wall);
  // 两侧
  for (let y = r.y0; y < r.y1; y++) {
    g.setV(r.x0, y, Edge.Wall);
    g.setV(r.x1, y, Edge.Wall);
  }
  g.setV(r.x0, 27, Edge.Wide);
  g.setV(r.x0, 22, Edge.Open);
  g.setV(r.x1, 25, Edge.Open);
  g.setV(r.x1, 20, Edge.Wide);
  // 一道一道的门脸，中线始终留空
  g.setH(3, 27, Edge.Wall);
  g.setH(4, 27, Edge.HalfA);
  g.setH(8, 27, Edge.Wall);
  g.setH(9, 27, Edge.Wall);
  for (const x of [5, 6, 7]) g.setH(x, 27, Edge.Beam);
  g.setV(5, 25, Edge.Wall);
  g.setV(5, 24, Edge.HalfB);
  g.setH(3, 24, Edge.Door);
  g.setH(4, 24, Edge.Wall);
  g.setH(7, 24, Edge.HalfB);
  g.setH(8, 24, Edge.Wall);
  g.setH(9, 24, Edge.Open);
  g.setV(8, 23, Edge.Wall);
  g.setV(8, 22, Edge.Wall);
  g.setH(5, 22, Edge.HalfA);
  g.setH(4, 22, Edge.Wall);
  g.setH(3, 22, Edge.Open);
  for (const x of [5, 6, 7]) g.setH(x, 21, Edge.Beam);
  g.setV(5, 20, Edge.Wall);
  g.setV(7, 20, Edge.HalfA);
  // 尽头
  for (let x = r.x0; x < r.x1; x++) g.setH(x, 19, Edge.Wall);
  g.setH(4, 19, Edge.Open);
  g.setH(8, 19, Edge.Wide);
  g.pillars = [
    { vx: 5, vy: 28, size: 0.5 },
    { vx: 8, vy: 28, size: 0.5 },
    { vx: 7, vy: 26, size: 0.5 },
  ];
}

/** 梯厅和正对着它的直走廊 */
function stampLobby(g: Grid): void {
  each(LOBBY, (x, y) => {
    for (const d of [0, 1, 2, 3] as Dir[]) g.setEdge(x, y, d, Edge.Wall);
  });
  each(LOBBY, (x, y) => {
    if (x + 1 < LOBBY.x1) g.setV(x + 1, y, Edge.Open);
    if (y + 1 < LOBBY.y1) g.setH(x, y + 1, Edge.Open);
  });
  g.setV(20, 6, Edge.Wide);
  g.setH(21, 8, Edge.Door);
  g.setH(20, 5, Edge.Door);
  // 电梯
  for (const d of [0, 1, 2] as Dir[]) g.setEdge(EXIT_CELL.x, EXIT_CELL.y, d, Edge.Wall);
  g.setV(EXIT_CELL.x, EXIT_CELL.y, Edge.Lift);
  // 直走廊
  for (let x = 12; x < 20; x++) {
    g.setH(x, 6, Edge.Wall);
    g.setH(x, 7, Edge.Wall);
    if (x > 12) g.setV(x, 6, Edge.Open);
  }
  g.setH(17, 7, Edge.Door);
  g.setH(13, 7, Edge.Door);
  g.setV(12, 6, Edge.Open);
}

function stampFuseRoom(g: Grid): void {
  each(FUSE_ROOM, (x, y) => {
    for (const d of [0, 1, 2, 3] as Dir[]) g.setEdge(x, y, d, Edge.Wall);
  });
  each(FUSE_ROOM, (x, y) => {
    if (x + 1 < FUSE_ROOM.x1) g.setV(x + 1, y, Edge.Open);
    if (y + 1 < FUSE_ROOM.y1) g.setH(x, y + 1, Edge.Open);
  });
  g.setV(FUSE_ROOM.x0, FUSE_ROOM.y0 + 1, Edge.Door);
  // 第二个口：不能做成死胡同，被堵在里面是没有办法的
  g.setH(FUSE_ROOM.x1 - 1, FUSE_ROOM.y1, Edge.Door);
}

function stampBreakerRoom(g: Grid): void {
  each(BREAKER_ROOM, (x, y) => {
    for (const d of [0, 1, 2, 3] as Dir[]) g.setEdge(x, y, d, Edge.Wall);
  });
  each(BREAKER_ROOM, (x, y) => {
    if (x + 1 < BREAKER_ROOM.x1) g.setV(x + 1, y, Edge.Open);
    if (y + 1 < BREAKER_ROOM.y1) g.setH(x, y + 1, Edge.Open);
  });
  g.setV(BREAKER_ROOM.x1, BREAKER_ROOM.y0 + 1, Edge.Door);
}

function pillarFits(g: Grid, vx: number, vy: number): boolean {
  if (vx <= 0 || vy <= 0 || vx >= g.w || vy >= g.h) return false;
  const clear = (e: Edge) => e === Edge.Open || e === Edge.Beam;
  return clear(g.getV(vx, vy - 1)) && clear(g.getV(vx, vy)) && clear(g.getH(vx - 1, vy)) && clear(g.getH(vx, vy));
}

function decorate(g: Grid, rng: Rng, locked: Uint8Array, r: Rect, s: Style): void {
  // 柱网按 5×5 一块决定有没有，成片出现才像真的结构
  for (let by = r.y0; by < r.y1; by += 5) {
    for (let bx = r.x0; bx < r.x1; bx += 5) {
      if (!rng.chance(s.pillarRooms)) continue;
      const size = rng.pick([0.4, 0.5, 0.5, 0.7]);
      for (let y = by; y < Math.min(by + 5, r.y1); y++)
        for (let x = bx; x < Math.min(bx + 5, r.x1); x++) {
          if (x <= r.x0 || y <= r.y0) continue;
          if (locked[g.idx(x, y)] || locked[g.idx(x - 1, y - 1)]) continue;
          if (pillarFits(g, x, y)) g.pillars.push({ vx: x, vy: y, size });
        }
    }
  }
  // 莫名其妙伸出来的一截墙
  for (let y = r.y0 + 1; y < r.y1; y++)
    for (let x = r.x0 + 1; x < r.x1; x++) {
      if (!rng.chance(s.stubs)) continue;
      const a = g.idx(x, y);
      const b = g.idx(x - 1, y);
      const d = g.idx(x, y - 1);
      if (locked[a] || locked[b] || locked[d]) continue;
      if (rng.chance(0.5)) {
        if (g.getV(x, y) === Edge.Open) g.setV(x, y, rng.pick([Edge.Wall, Edge.HalfA]));
      } else if (g.getH(x, y) === Edge.Open) g.setH(x, y, rng.pick([Edge.Wall, Edge.HalfA]));
    }
}

/** 两个电梯格不算在内 */
function isShaft(x: number, y: number): boolean {
  return (x === ARRIVAL_CELL.x && y === ARRIVAL_CELL.y) || (x === EXIT_CELL.x && y === EXIT_CELL.y);
}

function connectAll(g: Grid, rng: Rng, locked: Uint8Array, from: number): void {
  for (let guard = 0; guard < W * H; guard++) {
    const field = distanceField(g, from);
    const options: [number, number, Dir][] = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = g.idx(x, y);
        if (field[i] !== -1 || locked[i] || isShaft(x, y)) continue;
        for (let d = 0 as Dir; d < 4; d++) {
          const nx = x + DX[d]!;
          const ny = y + DY[d]!;
          if (!g.inside(nx, ny)) continue;
          const n = g.idx(nx, ny);
          if (field[n] !== -1 && !locked[n] && !crossesDarkBorder(x, y, nx, ny)) options.push([x, y, d as Dir]);
        }
      }
    if (options.length === 0) return;
    const [x, y, d] = rng.pick(options);
    g.setEdge(x, y, d, rng.pick([Edge.Open, Edge.Door, Edge.Wide]));
  }
}

/** 黑区只有手工留的三个口，不许随机打通 */
function crossesDarkBorder(ax: number, ay: number, bx: number, by: number): boolean {
  const dark = (x: number, y: number) => x < REGION_DARK.x1 && y < REGION_DARK.y1;
  return dark(ax, ay) !== dark(bx, by);
}

function openDeadEnds(g: Grid, rng: Rng, locked: Uint8Array, r: Rect, p: number): void {
  each(r, (x, y) => {
    const i = g.idx(x, y);
    if (locked[i] || isShaft(x, y)) return;
    const walls: Dir[] = [];
    for (let d = 0 as Dir; d < 4; d++) if (!passable(g.edge(x, y, d as Dir))) walls.push(d as Dir);
    if (walls.length < 3 || !rng.chance(p)) return;
    for (const d of rng.shuffle(walls)) {
      const nx = x + DX[d]!;
      const ny = y + DY[d]!;
      if (!g.inside(nx, ny) || locked[g.idx(nx, ny)] || isShaft(nx, ny) || crossesDarkBorder(x, y, nx, ny)) continue;
      g.setEdge(x, y, d, rng.pick([Edge.Door, Edge.Open, Edge.Wide]));
      return;
    }
  });
}

function placeLamps(g: Grid, rng: Rng, zone: Uint8Array, key: LevelPlan['key']): { lamps: LampSpec[]; lampAt: Int16Array } {
  const lamps: LampSpec[] = [];
  const lampAt = new Int16Array(W * H).fill(-1);
  // 新旧灯管成片分布：有的地方亮得发白，有的地方昏着。明暗要有大块的起伏，才有纵深
  const knots = Array.from({ length: 13 * 12 }, () => rng.next());
  const field = (x: number, y: number): number => {
    const fx = x / 2.7;
    const fy = y / 2.7;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const u = fx - ix;
    const v = fy - iy;
    const k = (a: number, b: number) => knots[b * 13 + a]!;
    return (k(ix, iy) * (1 - u) + k(ix + 1, iy) * u) * (1 - v) + (k(ix, iy + 1) * (1 - u) + k(ix + 1, iy + 1) * u) * v;
  };
  for (let i = 0; i < W * H; i++) {
    const x = g.cx(i);
    const y = g.cy(i);
    if (zone[i] === 3) continue;
    const alongX = x >= 15;
    lampAt[i] = lamps.length;
    lamps.push({
      cell: i,
      // 吊顶板 0.6 米一块，灯占两块，要对齐板缝
      x: x * CELL + (alongX ? 1.8 : 1.5),
      z: y * CELL + (alongX ? 1.5 : 1.8),
      alongX,
      power: Math.min(1.25, Math.max(0.16, 0.1 + 1.55 * field(x, y) ** 1.7 + rng.range(-0.12, 0.2))),
      status: zone[i] === 1 ? 'unpowered' : 'on',
      faulty: false,
    });
  }

  const critical = [key.lobby, key.fuse, key.arrivalLobby];
  const litConnected = (dark: boolean): boolean => {
    const lit = (cell: number) => {
      const l = lampAt[cell]!;
      return l >= 0 && lamps[l]!.status !== 'dead' && (dark || zone[cell] !== 1);
    };
    const f = distanceField(g, key.lobby, lit);
    if (critical.some((k) => f[k] === -1)) return false;
    // 亮着的灯至少九成连成一片，不然“灭灯的”会被困在小块里
    let all = 0;
    let ok = 0;
    for (let i = 0; i < W * H; i++) if (lit(i)) (all++, f[i] !== -1 && ok++);
    return ok >= all * 0.9;
  };

  // 坏掉的灯成片出现，是玩家可以躲的地方
  const patch = (r: Rect, tries: number, want: number, dark: boolean) => {
    let made = 0;
    const centers: number[] = [];
    for (let n = 0; n < tries && made < want; n++) {
      const x = rng.int(r.x0 + 1, r.x1 - 2);
      const y = rng.int(r.y0 + 1, r.y1 - 2);
      const start = g.idx(x, y);
      if (zone[start] === 2 || zone[start] === 3) continue;
      if (critical.some((k) => Math.abs(g.cx(k) - x) + Math.abs(g.cy(k) - y) < 5)) continue;
      if (centers.some((k) => Math.abs(g.cx(k) - x) + Math.abs(g.cy(k) - y) < 6)) continue;
      const blob = [start];
      const size = rng.int(4, 7);
      const nb: number[] = [];
      for (let q = 0; q < blob.length && blob.length < size; q++)
        for (const k of rng.shuffle(g.neighbors(blob[q]!, nb)))
          if (blob.length < size && !blob.includes(k) && zone[k]! < 2 && (zone[k] === 1) === dark) blob.push(k);
      if (blob.length < 4) continue;
      const undo = blob.map((k) => lamps[lampAt[k]!]!.status);
      for (const k of blob) lamps[lampAt[k]!]!.status = 'dead';
      if (!litConnected(dark)) {
        blob.forEach((k, j) => (lamps[lampAt[k]!]!.status = undo[j]!));
        continue;
      }
      centers.push(start);
      made++;
    }
  };
  patch(REGION_HALLS, 60, 4, false);
  patch(REGION_NORTH, 60, 2, false);
  patch(REGION_EAST, 80, 5, false);
  patch(REGION_DARK, 60, 3, true);

  for (const l of lamps) if (l.status === 'on' && zone[l.cell] === 0 && rng.chance(0.03)) l.faulty = true;
  // 开门第一眼的那一列灯要整齐，只留尽头一盏有毛病
  for (const l of lamps) {
    const x = g.cx(l.cell);
    const y = g.cy(l.cell);
    if (x >= VISTA.x0 && x < VISTA.x1 && y >= VISTA.y0 && y < VISTA.y1) {
      l.status = 'on';
      l.faulty = false;
      l.power = VISTA_LIGHT[y - VISTA.y0]![x - VISTA.x0]!;
    }
  }
  lamps[lampAt[g.idx(6, 20)]!]!.faulty = true;
  return { lamps, lampAt };
}

/** 沿路在拐弯处和每隔几格的墙上画记号 */
function marksAlong(g: Grid, path: number[], kind: MarkKind, out: MasterMark[], gap: number, zone: Uint8Array): void {
  let since = gap;
  for (let i = 0; i + 1 < path.length; i++) {
    const cell = path[i]!;
    const x = g.cx(cell);
    const y = g.cy(cell);
    since++;
    if (zone[cell] === 3) continue;
    const next = path[i + 1]!;
    const dir = dirOf(g.cx(next) - x, g.cy(next) - y);
    const prev = i > 0 ? path[i - 1]! : cell;
    const came = i > 0 ? dirOf(x - g.cx(prev), y - g.cy(prev)) : dir;
    const turning = came !== dir;
    if (!turning && since <= gap) continue;
    // 优先画在迎面的墙上（拐弯时），其次画在和去向平行的侧墙上
    const faces: Dir[] = turning ? [came, ((dir + 1) % 4) as Dir, ((dir + 3) % 4) as Dir] : [((dir + 1) % 4) as Dir, ((dir + 3) % 4) as Dir];
    for (const f of faces) {
      if (f === dir || (f + 2) % 4 === dir) continue;
      const e = g.edge(x, y, f);
      if (e !== Edge.Wall && e !== Edge.HalfA && e !== Edge.HalfB) continue;
      // 半截墙就画在有墙的那半边
      const shift = e === Edge.HalfA ? -CELL / 4 : e === Edge.HalfB ? CELL / 4 : 0;
      const normal = ((f + 2) % 4) as Dir;
      // 面朝墙站着时，右手边是哪个方向
      const right = ((f + 1) % 4) as Dir;
      const toward = right === dir ? 1 : -1;
      const cx = (x + 0.5) * CELL + DX[f]! * (CELL / 2 - WALL_T / 2) + (DX[f] === 0 ? shift : 0);
      const cz = (y + 0.5) * CELL + DY[f]! * (CELL / 2 - WALL_T / 2) + (DY[f] === 0 ? shift : 0);
      out.push({ kind, x: cx, y: 1.45, z: cz, normal, toward });
      since = 0;
      break;
    }
  }
}

function dirOf(dx: number, dy: number): Dir {
  if (dy < 0) return 0;
  if (dx > 0) return 1;
  if (dy > 0) return 2;
  return 3;
}

function placeItems(g: Grid, rng: Rng, zone: Uint8Array, key: LevelPlan['key'], locked: Uint8Array): ItemSpot[] {
  const items: ItemSpot[] = [{ id: 'fuse', kind: 'fuse', x: 29.5 * CELL - 0.35, y: 0.95, z: 24 * CELL + 0.36 }];
  const put = (id: string, cell: number, ox: number, oz: number) =>
    items.push({ id, kind: 'battery', x: g.centerX(cell) + ox, y: 0.02, z: g.centerZ(cell) + oz });
  put('bat-lobby', g.idx(20, 7), -1.05, 1.1);
  const corner = (cell: number): [number, number] => {
    // 靠着某面墙放
    for (const d of rng.shuffle([0, 1, 2, 3] as Dir[]))
      if (g.edge(g.cx(cell), g.cy(cell), d) === Edge.Wall) return [DX[d]! * 1.1 + rng.range(-0.3, 0.3) * Math.abs(DY[d]!), DY[d]! * 1.1 + rng.range(-0.3, 0.3) * Math.abs(DX[d]!)];
    return [rng.range(-0.8, 0.8), rng.range(-0.8, 0.8)];
  };
  // 去库房的路边一节
  const toFuse = findPath(g, key.lobby, key.fuse);
  const mid = toFuse[Math.floor(toFuse.length * 0.55)]!;
  put('bat-way', mid, ...corner(mid));
  // 黑区里三节：岔路深处优先
  const field = distanceField(g, g.idx(14, 6));
  const dark: number[] = [];
  for (let i = 0; i < zone.length; i++) if (zone[i] === 1 && !locked[i] && field[i]! > 5) dark.push(i);
  const picked: number[] = [];
  for (const i of rng.shuffle(dark)) {
    const walls = ([0, 1, 2, 3] as Dir[]).filter((d) => !passable(g.edge(g.cx(i), g.cy(i), d))).length;
    if (walls < 2) continue;
    if (picked.some((p) => Math.abs(g.cx(p) - g.cx(i)) + Math.abs(g.cy(p) - g.cy(i)) < 6)) continue;
    picked.push(i);
    put(`bat-dark-${picked.length}`, i, ...corner(i));
    if (picked.length === 3) break;
  }
  return items;
}

function placeProps(g: Grid, rng: Rng, zone: Uint8Array, locked: Uint8Array): Prop[] {
  const props: Prop[] = [];
  const ax = ARRIVAL_CELL.x * CELL;
  const az = ARRIVAL_CELL.y * CELL;
  // 来时的梯口：老周的工具包和马扎
  props.push({ kind: 'toolbag', x: ax + CELL / 2 + 1.75, y: 0, z: az - 2.05, yaw: 0.35 });
  props.push({ kind: 'stool', x: ax + CELL / 2 + 1.12, y: 0, z: az - 2.38, yaw: 0.5 });
  // 梯厅
  props.push({ kind: 'callbox', x: LOBBY.x1 * CELL - WALL_T / 2, y: 1.15, z: 6 * CELL + 2.4, yaw: -Math.PI / 2 });
  props.push({ kind: 'notice', x: LOBBY.x1 * CELL - WALL_T / 2, y: 1.55, z: 5 * CELL + 1.5, yaw: -Math.PI / 2 });
  for (let i = 0; i < 3; i++) props.push({ kind: 'chair', x: 21 * CELL + 1.1 + i * 0.56, y: 0, z: 5 * CELL + 0.45, yaw: 0, variant: i });
  // 库房
  props.push({ kind: 'shelf', x: 29.5 * CELL - 0.1, y: 0, z: 24 * CELL + 0.38, yaw: 0, size: [1.7, 1.9, 0.44] });
  props.push({ kind: 'shelf', x: 28 * CELL + 0.95, y: 0, z: 24 * CELL + 0.38, yaw: 0, size: [1.3, 1.9, 0.44], variant: 1 });
  props.push({ kind: 'carton', x: 28 * CELL + 0.5, y: 0, z: 25 * CELL - 0.35, yaw: 0.1, size: [0.55, 0.4, 0.4] });
  props.push({ kind: 'carton', x: 28 * CELL + 0.48, y: 0.4, z: 25 * CELL - 0.37, yaw: -0.12, size: [0.5, 0.35, 0.38] });
  props.push({ kind: 'pipe', x: 30 * CELL - 0.24, y: 0, z: 25 * CELL + 0.6, yaw: 0, size: [0.09, 2.7, 0.09] });
  props.push({ kind: 'pipe', x: 30 * CELL - 0.24, y: 0, z: 25 * CELL + 0.85, yaw: 0, size: [0.06, 2.7, 0.06] });
  // 配电间
  props.push({ kind: 'breaker', x: BREAKER_ROOM.x0 * CELL + WALL_T / 2, y: 1.35, z: BREAKER_ROOM.y0 * CELL + 1.7, yaw: Math.PI / 2 });
  props.push({ kind: 'cable', x: BREAKER_ROOM.x0 * CELL + WALL_T / 2 + 0.05, y: 1.8, z: BREAKER_ROOM.y0 * CELL + 1.7, yaw: Math.PI / 2, size: [0.3, 0.9, 0.06] });
  // 线管：从梯厅沿走廊进黑区，走一段就钻进吊顶
  props.push({ kind: 'conduit', x: 12 * CELL + 1.2, y: 2.42, z: 6 * CELL + WALL_T / 2 + 0.03, yaw: 0, size: [(23 - 12) * CELL - 1.3, 0.05, 0.05] });

  // 零散的东西：很少，才显得空
  const spots: number[] = [];
  for (let i = 0; i < zone.length; i++) if (zone[i] !== 2 && zone[i] !== 3 && !locked[i]) spots.push(i);
  rng.shuffle(spots);
  let n = 0;
  for (const i of spots) {
    if (n >= 9) break;
    const x = g.cx(i);
    const y = g.cy(i);
    const walls = ([0, 1, 2, 3] as Dir[]).filter((d) => g.edge(x, y, d) === Edge.Wall);
    if (walls.length !== 1) continue;
    const d = walls[0]!;
    const px = g.centerX(i) + DX[d]! * 1.08;
    const pz = g.centerZ(i) + DY[d]! * 1.08;
    const kind = rng.weighted([
      ['chair', 3],
      ['carton', 3],
      ['roll', 2],
    ] as const);
    const face = Math.atan2(-DX[d]!, -DY[d]!);
    if (kind === 'chair') props.push({ kind, x: px, y: 0, z: pz, yaw: face + rng.range(-0.5, 0.5), variant: 3 });
    else if (kind === 'carton') props.push({ kind, x: px, y: 0, z: pz, yaw: face + rng.range(-0.3, 0.3), size: [rng.range(0.4, 0.6), rng.range(0.3, 0.45), rng.range(0.35, 0.45)] });
    else props.push({ kind, x: px, y: 0, z: pz, yaw: face, size: [rng.range(1.2, 2), 0.32, 0.32] });
    n++;
  }
  return props;
}

function propSolid(p: Prop): Solid | null {
  const box = (hx: number, hz: number, h: number): Solid => {
    const cs = Math.abs(Math.cos(p.yaw));
    const sn = Math.abs(Math.sin(p.yaw));
    const ex = hx * cs + hz * sn;
    const ez = hx * sn + hz * cs;
    return { x0: p.x - ex, x1: p.x + ex, z0: p.z - ez, z1: p.z + ez, y0: p.y, y1: p.y + h, hollow: p.kind !== 'carton' };
  };
  switch (p.kind) {
    case 'toolbag':
      return box(0.26, 0.16, 0.34);
    case 'stool':
      return box(0.16, 0.16, 0.34);
    case 'chair':
      return box(0.22, 0.22, 0.8);
    case 'shelf':
      return box(p.size![0] / 2, p.size![2] / 2, 1.9);
    case 'carton':
      return box(p.size![0] / 2, p.size![2] / 2, p.size![1]);
    case 'roll':
      return box(p.size![0] / 2, 0.17, 0.32);
    case 'pipe':
      return box(0.06, 0.06, 2.6);
    default:
      return null;
  }
}

/** 调试用：把地图画成字符 */
export function dumpLevel(l: LevelPlan): string {
  const g = l.grid;
  const rows: string[] = [];
  const hv = (e: Edge) => ({ 0: '   ', 1: '───', 2: '╴ ╶', 3: '╴~╶', 4: '─  ', 5: '  ─', 6: '···', 7: '╴L╶' })[e as number]!;
  const vv = (e: Edge) => ({ 0: ' ', 1: '│', 2: 'D', 3: 'W', 4: '\'', 5: '.', 6: ':', 7: 'L' })[e as number]!;
  for (let y = 0; y <= g.h; y++) {
    let a = '';
    for (let x = 0; x < g.w; x++) a += (g.pillars.some((p) => p.vx === x && p.vy === y) ? '■' : '+') + hv(g.getH(x, y));
    rows.push(`${a}+`);
    if (y === g.h) break;
    let b = '';
    for (let x = 0; x <= g.w; x++) {
      b += vv(g.getV(x, y));
      if (x === g.w) break;
      const i = g.idx(x, y);
      const lamp = l.lampAt[i]!;
      let m = lamp < 0 ? '×' : { on: ' ', dead: '#', unpowered: 'o' }[l.lamps[lamp]!.status];
      if (l.items.some((t) => g.cellAt(t.x, t.z) === i)) m = 'B';
      if (i === l.key.breaker) m = 'K';
      if (i === l.key.fuse) m = 'F';
      if (i === l.key.lobby) m = 'E';
      if (i === l.key.arrivalLobby) m = 'S';
      b += ` ${m} `;
    }
    rows.push(b);
  }
  return rows.join('\n');
}
