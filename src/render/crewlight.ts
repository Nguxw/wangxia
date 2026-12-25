/** 同伴的手电：把每个人的位置、朝向、被墙挡住的距离整理成材质要的 uniform */
import { DataTexture, HalfFloatType, LinearFilter, RedFormat, Vector3, Vector4, DataUtils } from 'three';
import { clamp01, damp, smoothstep } from '../core/math';
import { ROOM_H } from '../sim/grid';
import type { Occlusion } from '../sim/grid';
import type { Mate, Stage } from '../sim/stage';
import type { LightGrid } from './lightgrid';
import type { Uniforms } from './materials';

const RAYS = 72;
const FAR = 22;

/** 手电从身体的哪儿照出来：右手，胸口偏上。面前就是墙的时候往回收 */
export function torchOf(m: Mate, occ: Occlusion, pos: Vector3, dir: Vector3): void {
  const cp = Math.cos(m.pitch);
  dir.set(-Math.sin(m.yaw) * cp, Math.sin(m.pitch), -Math.cos(m.yaw) * cp);
  const rx = Math.cos(m.yaw);
  const rz = -Math.sin(m.yaw);
  pos.set(m.x + rx * 0.24 + dir.x * 0.45, 1.22 - 0.58 * m.crouch + dir.y * 0.33, m.z + rz * 0.24 + dir.z * 0.45);
  const reach = occ.raycast(m.x, m.z, pos.x - m.x, pos.z - m.z, 0.7);
  const arm = Math.hypot(pos.x - m.x, pos.z - m.z);
  if (reach < arm + 0.06) {
    const k = Math.max(0, reach - 0.08) / arm;
    pos.x = m.x + (pos.x - m.x) * k;
    pos.z = m.z + (pos.z - m.z) * k;
  }
}

export class CrewLight {
  readonly uniforms: Uniforms;
  private readonly pos = [new Vector4(), new Vector4(), new Vector4()];
  private readonly dir = [new Vector4(), new Vector4(), new Vector4()];
  private readonly of = [0, 0, 0];
  private readonly body = [new Vector4(), new Vector4(), new Vector4(), new Vector4()];
  private readonly fan = new Uint16Array(RAYS * 3);
  private readonly tex: DataTexture;
  private readonly p = new Vector3();
  private readonly d = new Vector3();
  /** 每个座位的手电现在多亮：开关有个很短的过程 */
  readonly level = [0, 0, 0, 0];

  constructor(shadows: boolean) {
    this.tex = new DataTexture(this.fan, RAYS, 3, RedFormat, HalfFloatType);
    this.tex.minFilter = this.tex.magFilter = LinearFilter;
    this.uniforms = {
      uMateN: { value: 0 },
      uMatePos: { value: this.pos },
      uMateDir: { value: this.dir },
      uMateOf: { value: this.of },
      uMateFan: { value: this.tex },
      uBody: { value: this.body },
      uFeet: { value: [new Vector4(), new Vector4(), new Vector4(), new Vector4()] },
      ...(shadows ? { uShadows: { value: 1 } } : {}),
    };
  }

  update(sim: Stage, mates: readonly Mate[], grid: LightGrid, dt: number): void {
    for (const b of this.body) b.z = b.w = 0;
    for (const f of this.uniforms.uFeet!.value as Vector4[]) f.set(-99, -99, -99, -99);
    const me = sim.player;
    this.body[sim.slot]!.set(me.x, me.z, sim.scene === 'blackout' ? 0 : 1.74 - 0.66 * me.crouch, 1);
    const { occ } = sim.plan;
    let n = 0;
    for (const m of mates) {
      if (!m.down) this.body[m.slot]!.set(m.x, m.z, 1.76 - 0.66 * m.crouch, 0);
      this.level[m.slot] = damp(this.level[m.slot]!, m.light && !m.down ? 1 : 0, 26, dt);
      const lit = this.level[m.slot]!;
      if (lit < 0.02 || n >= 3) continue;
      const { p, d } = this;
      torchOf(m, occ, p, d);
      const flat = Math.hypot(d.x, d.z);
      const half = flat < 0.62 ? Math.PI : Math.min(Math.PI, Math.asin(Math.min(1, 0.6 / flat)) + 0.06);
      this.pos[n]!.set(p.x, p.y, p.z, lit);
      this.dir[n]!.set(d.x, d.y, d.z, half);
      this.of[n] = m.slot;
      this.cast(occ, n, p, Math.atan2(d.z, d.x), half);
      this.bounce(occ, grid.spots[n]!, p, d, flat, lit);
      n++;
    }
    for (let i = n; i < 3; i++) {
      this.pos[i]!.w = 0;
      grid.spots[i]!.w = 0;
    }
    this.uniforms.uMateN!.value = n;
    if (n) this.tex.needsUpdate = true;
  }

  private cast(occ: Occlusion, row: number, p: Vector3, a0: number, half: number): void {
    for (let i = 0; i < RAYS; i++) {
      const a = a0 + ((i + 0.5) / RAYS - 0.5) * 2 * half;
      this.fan[row * RAYS + i] = DataUtils.toHalfFloat(occ.raycast(p.x, p.z, Math.cos(a), Math.sin(a), FAR));
    }
  }

  private bounce(occ: Occlusion, out: Vector4, p: Vector3, d: Vector3, flat: number, lit: number): void {
    const f = Math.max(flat, 1e-3);
    let r = occ.raycast(p.x, p.z, d.x, d.z, 14);
    const vy = d.y / f;
    if (vy < 0) r = Math.min(r, p.y / -vy);
    else if (vy > 0) r = Math.min(r, (ROOM_H - p.y) / vy);
    const k = Math.max(0.2, r - 0.35);
    out.set(p.x + (d.x / f) * k, p.z + (d.z / f) * k, 0.7 + r * 0.16, (lit * 2.4) / (1 + r * r * 0.05));
  }

  /** 同伴的手电把这一点照得多亮，给自动曝光用 */
  at(x: number, y: number, z: number, occ: Occlusion): number {
    let s = 0;
    for (let i = 0; i < (this.uniforms.uMateN!.value as number); i++) {
      const p = this.pos[i]!;
      const d = this.dir[i]!;
      const dx = x - p.x;
      const dy = y - p.y;
      const dz = z - p.z;
      const l = Math.hypot(dx, dy, dz) || 1;
      const c = (dx * d.x + dy * d.y + dz * d.z) / l;
      if (c < 0.9 || !occ.clear(p.x, p.z, x, z)) continue;
      s += (p.w * smoothstep(0.9, 0.99, c) * 1.05) / (0.75 + l * l * 0.55);
    }
    return clamp01(s) * 1.4;
  }

  dispose(): void {
    this.tex.dispose();
  }
}

