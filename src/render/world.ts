/** 把关卡数据变成网格：墙、地、顶、灯盘、柱子。按块切开，方便剔除。 */
import { BufferAttribute, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type BufferGeometry, type RawShaderMaterial } from 'three';
import { CELL, DOOR_H, Edge, ROOM_H, WALL_T, type Solid } from '../sim/grid';
import type { LevelPlan } from '../sim/level';
import { ceilingMaterial, floorMaterial, lampMaterial, propMaterial, wallMaterial, type Uniforms } from './materials';
import { Mesher, PropMesher, type Look } from './mesher';
import type { TextureSet } from './textures';

const CHUNK = 6 * CELL;

class Chunks {
  readonly map = new Map<string, Mesher>();
  at(x: number, z: number): Mesher {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let m = this.map.get(k);
    if (!m) this.map.set(k, (m = new Mesher()));
    return m;
  }
  meshes(mat: RawShaderMaterial): Mesh[] {
    return [...this.map.values()].filter((m) => !m.empty).map((m) => new Mesh(m.build(), mat));
  }
}

class TrimChunks {
  readonly map = new Map<string, PropMesher>();
  at(x: number, z: number): PropMesher {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let m = this.map.get(k);
    if (!m) this.map.set(k, (m = new PropMesher()));
    return m;
  }
  meshes(mat: RawShaderMaterial): Mesh[] {
    return [...this.map.values()].filter((m) => !m.empty).map((m) => new Mesh(m.build(), mat));
  }
}

const WOOD: Look = { color: '#8f7d4c', gloss: 0.4 };
const WOOD_DARK: Look = { color: '#7a693d', gloss: 0.4 };
const ANGLE: Look = { color: '#b3a67c', gloss: 0.3 };

function trims(plan: LevelPlan, out: TrimChunks): void {
  const g = plan.grid;
  const t = WALL_T / 2;
  // 一段墙的两侧各贴一条：下面是踢脚线，上面是收边条
  const run = (along: boolean, line: number, a: number, b: number, low: boolean) => {
    const n = Math.max(1, Math.ceil((b - a) / 6));
    for (let i = 0; i < n; i++) {
      const p = a + ((b - a) * i) / n;
      const q = a + ((b - a) * (i + 1)) / n;
      const mid = (p + q) / 2;
      for (const s of [-1, 1]) {
        const x = along ? mid : line + s * (t + 0.007);
        const z = along ? line + s * (t + 0.007) : mid;
        const m = out.at(x, z);
        const w = along ? q - p : 0.014;
        const d = along ? 0.014 : q - p;
        const f = along ? (s > 0 ? 'Z' : 'z') : s > 0 ? 'X' : 'x';
        if (low) {
          m.at(x, 0.05, z).box(w, 0.1, d, WOOD, `${f}`);
          m.at(x, 0.1, z).box(w, 0.012, d, WOOD_DARK, `${f}Y`);
        }
        m.at(x, ROOM_H - 0.012, z).box(w, 0.024, d, ANGLE, `${f}y`);
      }
    }
  };
  // 门洞两侧和上沿包一圈木套
  const casing = (along: boolean, line: number, a: number, b: number, h: number) => {
    const w = 0.075;
    const put = (u: number, y: number, len: number, high: number, deep: number, look: Look) => {
      const x = along ? u : line;
      const z = along ? line : u;
      out.at(x, z).at(x, y, z).box(along ? len : deep, high, along ? deep : len, look);
    };
    for (const s of [-1, 1]) put((s < 0 ? a : b) - s * 0.008 + (s * w) / 2 - s * 0.02, h / 2, w, h, WALL_T + 0.036, WOOD);
    put((a + b) / 2, h + w / 2 - 0.012, b - a + w * 2 - 0.04, w, WALL_T + 0.036, WOOD);
  };
  const edge = (along: boolean, x: number, y: number, e: Edge) => {
    const base = (along ? x : y) * CELL;
    const line = (along ? y : x) * CELL;
    if (e === Edge.Door || e === Edge.Wide) {
      const w = e === Edge.Door ? 1.2 : 2.2;
      const a = base + (CELL - w) / 2;
      casing(along, line, a, a + w, e === Edge.Door ? DOOR_H : 2.3);
      run(along, line, base, a - 0.05, true);
      run(along, line, a + w + 0.05, base + CELL, true);
    } else if (e === Edge.HalfA) run(along, line, base, base + CELL / 2, true);
    else if (e === Edge.HalfB) run(along, line, base + CELL / 2, base + CELL, true);
    else if (e === Edge.Lift) {
      run(along, line, base, base + 0.8, true);
      run(along, line, base + CELL - 0.8, base + CELL, true);
    } else if (e === Edge.Beam) run(along, line, base, base + CELL, false);
  };
  for (let y = 0; y <= g.h; y++) {
    let s = -1;
    for (let x = 0; x <= g.w; x++) {
      const e = x < g.w ? g.getH(x, y) : Edge.Open;
      if (e === Edge.Wall) s = s < 0 ? x : s;
      else {
        if (s >= 0) run(true, y * CELL, s * CELL, x * CELL, true);
        s = -1;
        if (e !== Edge.Open) edge(true, x, y, e);
      }
    }
  }
  for (let x = 0; x <= g.w; x++) {
    let s = -1;
    for (let y = 0; y <= g.h; y++) {
      const e = y < g.h ? g.getV(x, y) : Edge.Open;
      if (e === Edge.Wall) s = s < 0 ? y : s;
      else {
        if (s >= 0) run(false, x * CELL, s * CELL, y * CELL, true);
        s = -1;
        if (e !== Edge.Open) edge(false, x, y, e);
      }
    }
  }
  for (const p of g.pillars) {
    const x = p.vx * CELL;
    const z = p.vy * CELL;
    const m = out.at(x, z);
    m.at(x, 0.05, z).box(p.size + 0.028, 0.1, p.size + 0.028, WOOD, 'xXzZ');
    m.at(x, 0.1, z).box(p.size + 0.028, 0.012, p.size + 0.028, WOOD_DARK, 'xXzZY');
    m.at(x, ROOM_H - 0.012, z).box(p.size + 0.028, 0.024, p.size + 0.028, ANGLE, 'xXzZy');
  }
}

export class WorldMesh {
  readonly group = new Group();
  private readonly lampInt: InstancedBufferAttribute;
  private readonly geos: BufferGeometry[] = [];

  constructor(
    private readonly plan: LevelPlan,
    shared: Uniforms,
    tex: TextureSet,
  ) {
    const wall = wallMaterial(shared, tex.wall.color, tex.wall.normal);
    const floor = floorMaterial(shared, tex.floor.color, tex.floor.normal, {});
    const ceil = ceilingMaterial(shared, tex.ceiling.color, tex.ceiling.normal);

    // 只画墙和柱子；摆件的碰撞盒不画
    const walls = new Chunks();
    const under = new Chunks();
    for (const s of plan.solids) if (s.y1 > ROOM_H - 0.01) this.solid(walls, under, s);
    const add = (list: Mesh[]) => {
      for (const m of list) {
        this.geos.push(m.geometry);
        m.matrixAutoUpdate = false;
        this.group.add(m);
      }
    };
    // 木作：踢脚线、门套、墙顶的收边条
    const trim = new TrimChunks();
    trims(plan, trim);
    add(walls.meshes(wall));
    add(trim.meshes(propMaterial(shared)));
    add(under.meshes(ceil));

    const floors = new Chunks();
    const ceils = new Chunks();
    const g = plan.grid;
    for (let y = 0; y < g.h; y += 2)
      for (let x = 0; x < g.w; x += 2) {
        const x0 = x * CELL;
        const z0 = y * CELL;
        const x1 = Math.min(g.w, x + 2) * CELL;
        const z1 = Math.min(g.h, y + 2) * CELL;
        floors.at(x0, z0).quad([x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0], [0, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1]);
        ceils.at(x0, z0).quad([x0, ROOM_H, z0], [x1, ROOM_H, z0], [x1, ROOM_H, z1], [x0, ROOM_H, z1], [0, -1, 0], [0, 0, 1, 0, 1, 1, 0, 1]);
      }
    add(floors.meshes(floor));
    add(ceils.meshes(ceil));

    // 灯盘
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const n = plan.lamps.length;
    const pos = new Float32Array(n * 4);
    const seed = new Float32Array(n);
    plan.lamps.forEach((l, i) => {
      pos.set([l.x, ROOM_H - 0.006, l.z, l.alongX ? 1 : 0], i * 4);
      seed[i] = ((i * 2654435761) >>> 0) / 4294967296;
    });
    this.lampInt = new InstancedBufferAttribute(new Float32Array(n), 1);
    this.lampInt.setUsage(DynamicDrawUsage);
    geo.setAttribute('aPos', new InstancedBufferAttribute(pos, 4));
    geo.setAttribute('aSeed', new InstancedBufferAttribute(seed, 1));
    geo.setAttribute('aInt', this.lampInt);
    geo.instanceCount = n;
    const lampMat = lampMaterial(shared);
    lampMat.side = 2;
    const lamps = new Mesh(geo, lampMat);
    lamps.frustumCulled = false;
    lamps.renderOrder = -1;
    this.geos.push(geo);
    this.group.add(lamps);
  }

  private solid(walls: Chunks, under: Chunks, s: Solid): void {
    const { x0, x1, z0, z1, y0, y1 } = s;
    const max = 6;
    const split = (a: number, b: number, fn: (p: number, q: number) => void) => {
      const n = Math.max(1, Math.ceil((b - a) / max));
      for (let i = 0; i < n; i++) fn(a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n);
    };
    split(x0, x1, (a, b) => {
      const m = walls.at((a + b) / 2, (z0 + z1) / 2);
      m.quad([a, y0, z1], [b, y0, z1], [b, y1, z1], [a, y1, z1], [0, 0, 1], [a, y0, b, y0, b, y1, a, y1]);
      m.quad([b, y0, z0], [a, y0, z0], [a, y1, z0], [b, y1, z0], [0, 0, -1], [-b, y0, -a, y0, -a, y1, -b, y1]);
    });
    split(z0, z1, (a, b) => {
      const m = walls.at((x0 + x1) / 2, (a + b) / 2);
      m.quad([x1, y0, b], [x1, y0, a], [x1, y1, a], [x1, y1, b], [1, 0, 0], [-b, y0, -a, y0, -a, y1, -b, y1]);
      m.quad([x0, y0, a], [x0, y0, b], [x0, y1, b], [x0, y1, a], [-1, 0, 0], [a, y0, b, y0, b, y1, a, y1]);
    });
    if (y0 > 0.1) under.at((x0 + x1) / 2, (z0 + z1) / 2).quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [0, 0, 1, 0, 1, 1, 0, 1]);
  }

  setLamps(levels: Float32Array): void {
    (this.lampInt.array as Float32Array).set(levels);
    this.lampInt.needsUpdate = true;
  }

  get lampCount(): number {
    return this.plan.lamps.length;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
  }
}
