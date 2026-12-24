/** 电梯轿厢：位置换算、门、显示屏。 */
import { CELL, DX, DY, type Grid, type Solid } from './grid';
import type { LiftSpec } from './level';

/** 局部坐标：原点在门洞中央的地面，+z 指向轿厢里面，+x 是面朝轿厢时的左手边 */
export class LiftFrame {
  readonly x: number;
  readonly z: number;
  /** 绕 y 轴的转角，把局部 +z 转到“朝轿厢里” */
  readonly theta: number;
  private readonly s: number;
  private readonly c: number;

  constructor(g: Grid, spec: LiftSpec) {
    this.x = g.centerX(spec.cell) + (DX[spec.dir]! * CELL) / 2;
    this.z = g.centerZ(spec.cell) + (DY[spec.dir]! * CELL) / 2;
    this.theta = [0, -Math.PI / 2, Math.PI, Math.PI / 2][spec.dir]!;
    this.s = Math.round(Math.sin(this.theta));
    this.c = Math.round(Math.cos(this.theta));
  }

  world(lx: number, lz: number): { x: number; z: number } {
    return { x: this.x + lx * this.c + lz * this.s, z: this.z - lx * this.s + lz * this.c };
  }

  local(x: number, z: number): { x: number; z: number } {
    const dx = x - this.x;
    const dz = z - this.z;
    return { x: dx * this.c - dz * this.s, z: dx * this.s + dz * this.c };
  }

  /** 站在轿厢里这个位置，脸朝哪边正好走得出门 */
  outward(x: number, z: number): number {
    return Math.atan2(x - this.x, z - this.z);
  }

  solid(x0: number, z0: number, x1: number, z1: number, y0 = 0, y1 = 2.4): Solid {
    const a = this.world(x0, z0);
    const b = this.world(x1, z1);
    return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z), y0, y1 };
  }
}

export const CAB = { halfW: 0.88, front: 0.2, back: 1.95, h: 2.35, doorHalf: 0.55, doorH: 2.1 };

export function cabSolids(f: LiftFrame): Solid[] {
  const { halfW, front, back, doorHalf } = CAB;
  return [
    f.solid(-halfW - 0.3, front - 0.1, -halfW, back + 0.3),
    f.solid(halfW, front - 0.1, halfW + 0.3, back + 0.3),
    f.solid(-halfW - 0.3, back, halfW + 0.3, back + 0.3),
    f.solid(-halfW - 0.3, 0.05, -doorHalf, front),
    f.solid(doorHalf, 0.05, halfW + 0.3, front),
  ];
}

export class Lift {
  readonly frame: LiftFrame;
  /** 0 关 1 开 */
  door: number;
  doorTarget: 0 | 1;
  doorSpeed = 0.75;
  /** 门洞里的活动挡板，开到一半以上就能过人 */
  readonly gate: Solid;
  /** 显示屏上的字；空串是黑屏 */
  display = '';
  /** 向下的箭头亮不亮 */
  arrow = false;
  /** 按钮：哪个亮着 */
  lit: '' | '1' | 'down' = '';
  /** 轿厢灯 0..1 */
  lamp = 1;
  /** 运行速度 0..1.6，声音和晃动用 */
  motion = 0;
  /** 已经下降的距离（层），门缝里的光用 */
  travel = 0;

  constructor(g: Grid, spec: LiftSpec, open: boolean) {
    this.frame = new LiftFrame(g, spec);
    this.door = open ? 1 : 0;
    this.doorTarget = open ? 1 : 0;
    this.gate = this.frame.solid(-0.62, -0.06, 0.62, 0.2);
    this.applyGate();
  }

  applyGate(): void {
    const open = this.door > 0.62;
    this.gate.y0 = open ? 50 : 0;
    this.gate.y1 = open ? 52 : 2.4;
  }

  /** 返回门刚好走到头的那一刻 */
  update(dt: number): 'opened' | 'closed' | null {
    const was = this.door;
    const dir = this.doorTarget > this.door ? 1 : -1;
    if (this.door !== this.doorTarget) {
      this.door += dir * this.doorSpeed * dt;
      if ((dir > 0 && this.door >= 1) || (dir < 0 && this.door <= 0)) this.door = this.doorTarget;
    }
    this.applyGate();
    if (was !== this.door && this.door === this.doorTarget) return this.door === 1 ? 'opened' : 'closed';
    return null;
  }

  /** 人在轿厢里面（过了门槛） */
  inside(x: number, z: number): boolean {
    const l = this.frame.local(x, z);
    return l.z > 0.32 && l.z < CAB.back && Math.abs(l.x) < CAB.halfW;
  }
}
