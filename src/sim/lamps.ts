/** 灯的运行状态：通电、被灭、重新亮起、整片闪。 */
import type { LevelPlan } from './level';

export const BLINK_TIME = 0.34;

/** 联机时房主那边灯上发生的事，照原样在别人那边再来一遍 */
export type LampOp = ['t', number, number] | ['b', number, number, number, number] | ['l', number, number] | ['p', number, number, number] | ['r'];

export class Lamps {
  /** 单人是空的 */
  log: LampOp[] | null = null;
  /** 当前亮度 0..1（已乘每盏灯自己的 power） */
  readonly level: Float32Array;
  /** 被灭的灯恢复的时刻；0 表示没有被灭 */
  private readonly takenUntil: Float32Array;
  private readonly blinkFrom: Float32Array;
  private readonly blinkAmp: Float32Array;
  /** 送电时逐盏亮起的时刻 */
  private readonly igniteAt: Float32Array;
  private readonly glow: Float32Array;
  time = 0;
  /** 减少闪烁：把硬闪改成缓慢变暗，规则不变 */
  soft = false;

  constructor(readonly plan: LevelPlan) {
    const n = plan.lamps.length;
    this.level = new Float32Array(n);
    this.takenUntil = new Float32Array(n);
    this.blinkFrom = new Float32Array(n).fill(-99);
    this.blinkAmp = new Float32Array(n);
    this.igniteAt = new Float32Array(n).fill(-99);
    this.glow = new Float32Array(n);
    for (let i = 0; i < n; i++) this.level[i] = this.glow[i] = plan.lamps[i]!.status === 'on' ? plan.lamps[i]!.power : 0;
  }

  /** 这一格头顶的灯是不是亮着的（规则层面，不看瞬间的闪） */
  lit(cell: number): boolean {
    const l = this.plan.lampAt[cell]!;
    if (l < 0) return false;
    return this.plan.lamps[l]!.status === 'on' && this.time >= this.takenUntil[l]! && this.time >= this.igniteAt[l]!;
  }

  taken(cell: number): boolean {
    const l = this.plan.lampAt[cell]!;
    return l >= 0 && this.time < this.takenUntil[l]!;
  }

  /** 灭掉一盏，直到指定时长之后才重新亮 */
  take(cell: number, seconds: number): void {
    const l = this.plan.lampAt[cell]!;
    if (l < 0) return;
    this.takenUntil[l] = this.time + seconds;
    this.log?.push(['t', cell, seconds]);
  }

  /** 以某点为中心整片闪一下 */
  blink(cx: number, cz: number, radius: number, amp = 1): void {
    this.log?.push(['b', cx, cz, radius, amp]);
    const { lamps } = this.plan;
    for (let i = 0; i < lamps.length; i++) {
      const d = Math.hypot(lamps[i]!.x - cx, lamps[i]!.z - cz);
      if (d > radius) continue;
      this.blinkFrom[i] = this.time;
      this.blinkAmp[i] = amp * (1 - 0.55 * (d / radius));
    }
  }

  blinkLamp(cell: number, amp: number): void {
    const l = this.plan.lampAt[cell]!;
    if (l < 0) return;
    this.blinkFrom[l] = this.time;
    this.blinkAmp[l] = amp;
    this.log?.push(['l', cell, amp]);
  }

  /** 给一片没电的灯送电，从某点开始一圈一圈亮过去。返回每盏灯的点亮时刻 */
  powerOn(cx: number, cz: number, metersPerSecond: number): { cell: number; at: number }[] {
    this.log?.push(['p', cx, cz, metersPerSecond]);
    const out: { cell: number; at: number }[] = [];
    this.plan.lamps.forEach((lamp, i) => {
      if (lamp.status !== 'unpowered') return;
      lamp.status = 'on';
      const d = Math.hypot(lamp.x - cx, lamp.z - cz);
      this.igniteAt[i] = this.time + 0.35 + Math.floor(d / 6) * (6 / metersPerSecond);
      out.push({ cell: lamp.cell, at: this.igniteAt[i]! });
    });
    return out;
  }

  /** 全部恢复（被抓之后重来） */
  restore(): void {
    this.takenUntil.fill(0);
    this.blinkFrom.fill(-99);
    this.log?.push(['r']);
  }

  apply(op: LampOp): void {
    if (op[0] === 't') this.take(op[1], op[2]);
    else if (op[0] === 'b') this.blink(op[1], op[2], op[3], op[4]);
    else if (op[0] === 'l') this.blinkLamp(op[1], op[2]);
    else if (op[0] === 'p') this.powerOn(op[1], op[2], op[3]);
    else this.restore();
  }

  /** 还灭着的灯：灯的下标、还要灭几秒 */
  dump(): [number, number][] {
    const out: [number, number][] = [];
    this.takenUntil.forEach((t, i) => t > this.time && out.push([i, Math.round((t - this.time) * 100) / 100]));
    return out;
  }

  /** 中途进来的人：对上时间，还灭着的接着灭 */
  load(time: number, taken: readonly [number, number][]): void {
    this.time = time;
    this.takenUntil.fill(0);
    this.blinkFrom.fill(-99);
    this.igniteAt.fill(-99);
    for (const [i, s] of taken) if (i >= 0 && i < this.takenUntil.length) this.takenUntil[i] = time + s;
  }

  update(dt: number): void {
    this.time += dt;
    const t = this.time;
    const { lamps } = this.plan;
    for (let i = 0; i < lamps.length; i++) {
      const lamp = lamps[i]!;
      let target = 0;
      if (lamp.status === 'on' && t >= this.takenUntil[i]!) {
        const since = t - this.igniteAt[i]!;
        target = lamp.power;
        if (since < 0) target = 0;
        else if (since < 0.9) target *= startup(since, i);
        const relit = this.takenUntil[i]! > 0 ? t - this.takenUntil[i]! : 99;
        if (relit < 0.9) target *= startup(relit, i);
        if (lamp.faulty) target *= flutter(t, i, this.soft);
        const b = (t - this.blinkFrom[i]!) / BLINK_TIME;
        if (b >= 0 && b < 1) target *= 1 - this.blinkAmp[i]! * dip(b, this.soft);
      }
      // 灯灭之后灯管两头还会红一小会儿
      const g = this.glow[i]!;
      this.glow[i] = target > g ? target : Math.max(target, g - dt * (g > 0.12 ? 14 : 0.12));
      this.level[i] = this.glow[i]!;
    }
  }
}

/** 日光灯启辉：跳两三下才稳 */
function startup(s: number, i: number): number {
  const k = (i * 7919) % 5;
  if (s < 0.08) return 0.7;
  if (s < 0.22 + k * 0.03) return 0.04;
  if (s < 0.3 + k * 0.03) return 0.8;
  if (s < 0.46 + k * 0.04) return 0.1;
  return 0.75 + 0.25 * Math.min(1, (s - 0.46) / 0.4);
}

/** 整片闪的波形 */
function dip(b: number, soft: boolean): number {
  if (soft) return 0.55 * Math.sin(Math.PI * b);
  if (b < 0.16) return 0.92;
  if (b < 0.3) return 0.25;
  if (b < 0.72) return 0.97;
  if (b < 0.84) return 0.3;
  return 0.12;
}

function flutter(t: number, i: number, soft: boolean): number {
  const a = Math.sin(t * 1.7 + i * 12.9) + Math.sin(t * 0.63 + i * 4.1);
  if (a < 0.7) return 1;
  if (soft) return 0.75;
  const h = Math.sin(Math.floor(t * 17 + i) * 127.1) * 43758.5453;
  return h - Math.floor(h) > 0.45 ? 1 : 0.18;
}
