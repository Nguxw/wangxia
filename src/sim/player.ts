/** 玩家的移动、体力和碰撞。 */
import { clamp, clamp01, damp } from '../core/math';
import type { Solid } from './grid';
import { CELL } from './grid';

export const PLAYER = {
  radius: 0.27,
  walk: 2.7,
  run: 5.05,
  crouch: 1.35,
  tired: 2.35,
  staminaSeconds: 7.5,
  eye: 1.62,
  eyeCrouch: 0.92,
};

export interface MoveInput {
  /** 相对视角：前后、左右，-1..1 */
  forward: number;
  strafe: number;
  yaw: number;
  run: boolean;
  crouch: boolean;
}

export class Collider {
  private readonly buckets = new Map<number, Solid[]>();
  readonly dynamic: Solid[] = [];

  constructor(solids: readonly Solid[]) {
    for (const s of solids) {
      if (s.y0 > 1.75) continue; // 头顶上的梁不挡人
      const m = PLAYER.radius + 0.05;
      for (let y = Math.floor((s.z0 - m) / CELL); y <= Math.floor((s.z1 + m) / CELL); y++)
        for (let x = Math.floor((s.x0 - m) / CELL); x <= Math.floor((s.x1 + m) / CELL); x++) {
          const k = (y + 4) * 4096 + x + 4;
          let b = this.buckets.get(k);
          if (!b) this.buckets.set(k, (b = []));
          b.push(s);
        }
    }
  }

  /** 把圆推出所有方块；贴墙时自然滑动 */
  resolve(p: { x: number; z: number }, r: number): void {
    for (let pass = 0; pass < 3; pass++) {
      const k = (Math.floor(p.z / CELL) + 4) * 4096 + Math.floor(p.x / CELL) + 4;
      let hit = false;
      const list = this.buckets.get(k);
      if (list) for (const s of list) hit = push(p, r, s) || hit;
      for (const s of this.dynamic) if (s.y0 < 2) hit = push(p, r, s) || hit;
      if (!hit) return;
    }
  }
}

function push(p: { x: number; z: number }, r: number, s: Solid): boolean {
  const nx = clamp(p.x, s.x0, s.x1);
  const nz = clamp(p.z, s.z0, s.z1);
  let dx = p.x - nx;
  let dz = p.z - nz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return false;
  if (d2 > 1e-9) {
    const d = Math.sqrt(d2);
    p.x = nx + (dx / d) * r;
    p.z = nz + (dz / d) * r;
    return true;
  }
  // 圆心在方块里：从最近的一面出去
  dx = Math.min(p.x - s.x0, s.x1 - p.x);
  dz = Math.min(p.z - s.z0, s.z1 - p.z);
  if (dx < dz) p.x = p.x - s.x0 < s.x1 - p.x ? s.x0 - r : s.x1 + r;
  else p.z = p.z - s.z0 < s.z1 - p.z ? s.z0 - r : s.z1 + r;
  return true;
}

/** 走路用到的全部状态。联机时房主按这个纠正对方的预测 */
export type PlayerState = [x: number, z: number, vx: number, vz: number, stamina: number, exhausted: number, rest: number, crouch: number, stride: number];

export class Player {
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  /** 0..1 */
  stamina = 1;
  exhausted = false;
  running = false;
  crouch = 0;
  eye = PLAYER.eye;
  /** 走过的路程，用来摆头和踩脚步 */
  stride = 0;
  private rest = 0;

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  save(): PlayerState {
    return [this.x, this.z, this.vx, this.vz, this.stamina, this.exhausted ? 1 : 0, this.rest, this.crouch, this.stride];
  }

  load(s: PlayerState): void {
    [this.x, this.z, this.vx, this.vz, this.stamina] = s;
    this.exhausted = s[5] > 0;
    this.rest = s[6];
    this.crouch = s[7];
    this.stride = s[8];
    this.eye = PLAYER.eye + (PLAYER.eyeCrouch - PLAYER.eye) * this.crouch;
  }

  /** 返回这一步有没有踩出脚步声 */
  update(dt: number, input: MoveInput, col: Collider): boolean {
    this.yaw = input.yaw;
    let f = input.forward;
    let s = input.strafe;
    const len = Math.hypot(f, s);
    if (len > 1) {
      f /= len;
      s /= len;
    }
    const wants = len > 0.08;
    this.running = input.run && wants && !input.crouch && !this.exhausted && f > -0.3 && this.stamina > 0;
    if (this.running) {
      this.stamina = Math.max(0, this.stamina - dt / PLAYER.staminaSeconds);
      this.rest = 0;
      if (this.stamina === 0) this.exhausted = true;
    } else {
      this.rest += dt;
      if (this.rest > 0.45) this.stamina = Math.min(1, this.stamina + dt / (wants ? 9.5 : 6));
      if (this.exhausted && this.stamina > 0.3) this.exhausted = false;
    }
    this.crouch = damp(this.crouch, input.crouch ? 1 : 0, 11, dt);
    const base = this.running ? PLAYER.run : input.crouch ? PLAYER.crouch : this.exhausted ? PLAYER.tired : PLAYER.walk;
    const sin = Math.sin(input.yaw);
    const cos = Math.cos(input.yaw);
    // yaw=0 朝北（-z），顺时针为负，和 three 的相机一致
    const wx = (-sin * f + cos * s) * base;
    const wz = (-cos * f - sin * s) * base;
    const rate = wants ? (this.running ? 8 : 11) : 13;
    this.vx = damp(this.vx, wx, rate, dt);
    this.vz = damp(this.vz, wz, rate, dt);
    const ox = this.x;
    const oz = this.z;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    col.resolve(this, PLAYER.radius);
    const moved = Math.hypot(this.x - ox, this.z - oz);
    // 顶着墙走时速度要跟着掉下来，不然脚步声会空响
    if (dt > 0 && moved < this.speed * dt * 0.5) {
      this.vx = (this.x - ox) / dt;
      this.vz = (this.z - oz) / dt;
    }
    this.eye = PLAYER.eye + (PLAYER.eyeCrouch - PLAYER.eye) * this.crouch;
    const step = this.running ? 1.62 : input.crouch ? 0.8 : 1.18;
    const before = Math.floor(this.stride);
    this.stride += moved / step;
    return Math.floor(this.stride) !== before && clamp01(moved / dt) > 0.3;
  }
}
