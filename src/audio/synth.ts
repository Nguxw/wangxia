/**
 * 全部声音都在这里算出来，没有音频文件。
 * 纯函数，输出单声道采样，测试里能直接检查有没有爆音、断点和静音。
 */
export const RATE = 32000;

type Buf = Float32Array;

class Noise {
  private s: number;
  constructor(seed: number) {
    this.s = seed | 0 || 1;
  }
  next(): number {
    this.s ^= this.s << 13;
    this.s ^= this.s >>> 17;
    this.s ^= this.s << 5;
    return (this.s >>> 0) / 2147483648 - 1;
  }
}

/** 二阶滤波器 */
class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(
    private readonly type: 'lp' | 'hp' | 'bp',
    f: number,
    q = 0.707,
  ) {
    this.set(f, q);
  }
  set(f: number, q = 0.707): void {
    const w = (2 * Math.PI * Math.min(f, RATE * 0.47)) / RATE;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    if (this.type === 'lp') {
      this.b0 = (1 - c) / 2 / a0;
      this.b1 = (1 - c) / a0;
      this.b2 = this.b0;
    } else if (this.type === 'hp') {
      this.b0 = (1 + c) / 2 / a0;
      this.b1 = -(1 + c) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = al / a0;
      this.b1 = 0;
      this.b2 = -al / a0;
    }
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - al) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const buf = (s: number): Buf => new Float32Array(Math.floor(s * RATE));
const TAU = Math.PI * 2;

/** 收头收尾，并把峰值压到指定值 */
function finish(b: Buf, peak: number, inS = 0.002, outS = 0.01): Buf {
  let m = 1e-6;
  for (const v of b) m = Math.max(m, Math.abs(v));
  const k = peak / m;
  const a = Math.floor(inS * RATE);
  const z = Math.floor(outS * RATE);
  for (let i = 0; i < b.length; i++) {
    let e = 1;
    if (i < a) e = i / a;
    if (i > b.length - z) e = Math.min(e, (b.length - i) / z);
    b[i] = b[i]! * k * e;
  }
  return b;
}

/** 首尾交叉淡化成无缝循环 */
function loop(b: Buf, cross: number, peak: number): Buf {
  const c = Math.floor(cross * RATE);
  const n = b.length - c;
  const out = new Float32Array(n);
  let m = 1e-6;
  for (let i = 0; i < n; i++) {
    let v = b[i]!;
    if (i < c) {
      const t = i / c;
      v = v * Math.sqrt(t) + b[n + i]! * Math.sqrt(1 - t);
    }
    out[i] = v;
    m = Math.max(m, Math.abs(v));
  }
  for (let i = 0; i < n; i++) out[i] = (out[i]! * peak) / m;
  return out;
}

/** 日光灯：100 赫兹和它的倍频，加上镇流器的沙声 */
export function lampHum(seed: number): Buf {
  const b = buf(3.2);
  const n = new Noise(seed);
  const hiss = new Biquad('bp', 3400, 1.2);
  const mid = new Biquad('bp', 900, 1);
  const amps = [1, 0.62, 0.3, 0.36, 0.14, 0.2, 0.08, 0.12, 0.05, 0.07];
  const ph = amps.map((_, i) => (seed * 0.37 * (i + 1)) % TAU);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    let v = 0;
    for (let k = 0; k < amps.length; k++) v += amps[k]! * Math.sin(TAU * 100 * (k + 1) * t + ph[k]!);
    const gate = Math.abs(Math.sin(TAU * 50 * t)) ** 3;
    const w = n.next();
    v = v * 0.5 + hiss.run(w) * gate * 1.3 + mid.run(w) * 0.25;
    b[i] = v * (1 + 0.06 * Math.sin(TAU * 0.625 * t));
  }
  return loop(b, 0.7, 0.5);
}

/** 房间的底噪：远处通风，低低地滚 */
export function roomTone(seed: number): Buf {
  const b = buf(9);
  const n = new Noise(seed);
  const lp = new Biquad('lp', 130);
  const lp2 = new Biquad('lp', 260);
  const bp = new Biquad('bp', 520, 3);
  let brown = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    brown = brown * 0.996 + w * 0.06;
    b[i] = lp2.run(lp.run(brown)) * (1 + 0.3 * Math.sin(TAU * 0.25 * t)) + bp.run(w) * 0.02 * (1 + Math.sin(TAU * 0.125 * t));
  }
  return loop(b, 1, 0.5);
}

/** 踩在湿地毯上 */
export function carpetStep(seed: number, wet: number): Buf {
  const b = buf(0.34);
  const n = new Noise(seed * 77 + 5);
  const lp = new Biquad('lp', 210 + (seed % 5) * 22);
  const cloth = new Biquad('bp', 1500 + (seed % 7) * 130, 0.8);
  const sq = new Biquad('bp', 700, 4);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    const heel = Math.exp(-t * 34);
    const toe = t > 0.075 ? Math.exp(-(t - 0.075) * 30) * 0.6 : 0;
    sq.set(500 + 1500 * Math.min(1, t * 6), 5);
    const drip = t > 0.05 ? Math.exp(-(t - 0.05) * 17) : 0;
    b[i] = lp.run(w) * (heel + toe) * 2.6 + Math.sin(TAU * (74 - t * 60) * t) * Math.exp(-t * 26) * 0.7 + cloth.run(w) * (heel * 0.6 + toe * 0.8) + sq.run(w) * drip * wet * 0.9;
  }
  return finish(b, 0.8);
}

/** 踩在轿厢地板上 */
export function metalStep(seed: number): Buf {
  const b = buf(0.5);
  const n = new Noise(seed * 31 + 9);
  const lp = new Biquad('lp', 420);
  const f = [142, 231, 377, 610].map((x) => x * (1 + (seed % 4) * 0.02));
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    let v = lp.run(n.next()) * Math.exp(-t * 45) * 2;
    f.forEach((x, k) => (v += (Math.sin(TAU * x * t) * Math.exp(-t * (9 + k * 7)) * 0.4) / (k + 1)));
    b[i] = v;
  }
  return finish(b, 0.7);
}

/** 一盏灯灭掉：继电器一响，灯管余音 */
export function lampOff(seed: number): Buf {
  const b = buf(0.9);
  const n = new Noise(seed * 13 + 3);
  const cl = new Biquad('bp', 2100 + (seed % 3) * 300, 2);
  const body = new Biquad('lp', 300);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    const hit = Math.exp(-t * 130) + (t > 0.021 ? Math.exp(-(t - 0.021) * 170) * 0.7 : 0);
    const f = 68 - 24 * Math.min(1, t * 3);
    b[i] =
      cl.run(w) * hit * 4.6 +
      body.run(w) * hit * 1.9 +
      Math.sin(TAU * f * t) * Math.exp(-t * 7.5) * 0.5 +
      // 灯罩铁皮的一声响，小喇叭靠它听见
      (Math.sin(TAU * 431 * t) + 0.7 * Math.sin(TAU * 688 * t) + 0.5 * Math.sin(TAU * 1130 * t)) * Math.exp(-t * 17) * 0.34 +
      (Math.sin(TAU * 3120 * t) + 0.6 * Math.sin(TAU * 4710 * t)) * Math.exp(-t * 9) * 0.075 +
      Math.sin(TAU * 100 * t) * Math.exp(-t * 14) * 0.22;
  }
  return finish(b, 0.9);
}

/** 灯要闪之前启辉器的“嗒、嗒” */
export function starterTick(seed: number): Buf {
  const b = buf(0.26);
  const n = new Noise(seed * 7 + 1);
  const bp = new Biquad('bp', 3800, 3);
  const gap = 0.07 + (seed % 4) * 0.013;
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const e = Math.exp(-t * 210) + (t > gap ? Math.exp(-(t - gap) * 230) * 0.8 : 0) + (t > gap * 2.1 ? Math.exp(-(t - gap * 2.1) * 260) * 0.45 : 0);
    b[i] = bp.run(n.next()) * e * 2 + Math.sin(TAU * 5200 * t) * e * 0.12;
  }
  return finish(b, 0.6);
}

/** 它落脚：很沉、很软的一下，拖着点布 */
export function heavyStep(seed: number): Buf {
  const b = buf(1.1);
  const n = new Noise(seed * 101 + 7);
  const lp = new Biquad('lp', 110);
  const drag = new Biquad('bp', 560, 0.9);
  const knock = new Biquad('bp', 330, 2.2);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    const f = 47 - 13 * Math.min(1, t * 4);
    const d = t > 0.12 ? Math.min(1, (t - 0.12) * 9) * Math.exp(-(t - 0.12) * 5.5) : 0;
    b[i] = Math.sin(TAU * f * t) * Math.exp(-t * 7) * 0.7 + lp.run(w) * Math.exp(-t * 16) * 2 + knock.run(w) * Math.exp(-t * 24) * 5 + drag.run(w) * d * 1.5;
  }
  return finish(b, 0.95);
}

/** 喘气，一呼一吸 */
export function breath(seed: number, hard: boolean): Buf {
  const b = buf(hard ? 1.0 : 1.9);
  const n = new Noise(seed * 11 + 2);
  const f1 = new Biquad('bp', 640, 1.6);
  const f2 = new Biquad('bp', 1750, 2.4);
  const f3 = new Biquad('hp', 2600);
  const L = b.length / RATE;
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE / L;
    const inn = t < 0.4 ? Math.sin((Math.PI * t) / 0.4) ** 1.4 : 0;
    const out = t > 0.47 ? Math.sin((Math.PI * (t - 0.47)) / 0.53) ** 0.8 * (1 - (t - 0.47)) : 0;
    const w = n.next();
    f1.set(520 + 260 * inn, 1.7);
    f2.set(1500 + 800 * inn, 2.4);
    b[i] = f1.run(w) * (out * 1.2 + inn * 0.5) + f2.run(w) * (inn * 1.0 + out * 0.5) + f3.run(w) * inn * 0.12;
  }
  return finish(b, 0.5, 0.01, 0.05);
}

/** 电梯机器：低频嗡鸣和导轨的震 */
export function liftMotor(): Buf {
  const b = buf(4.6);
  const n = new Noise(99);
  const lp = new Biquad('lp', 190);
  const rail = new Biquad('bp', 640, 2);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    let v = 0;
    for (let k = 1; k <= 6; k++) v += (Math.sin(TAU * 46 * k * t + k) / k) * (k % 2 ? 1 : 0.6);
    const rattle = Math.max(0, Math.sin(TAU * 5.25 * t)) ** 8;
    b[i] = v * 0.5 + lp.run(w) * 1.6 + rail.run(w) * (0.2 + rattle * 0.9);
  }
  return loop(b, 0.6, 0.7);
}

/** 过一层：导轨接头“哐” */
export function railClack(seed: number): Buf {
  const b = buf(0.7);
  const n = new Noise(seed + 400);
  const bp = new Biquad('bp', 340, 1.4);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const e = Math.exp(-t * 28) + (t > 0.09 ? Math.exp(-(t - 0.09) * 32) * 0.7 : 0);
    b[i] = bp.run(n.next()) * e * 3 + Math.sin(TAU * 82 * t) * Math.exp(-t * 12) + Math.sin(TAU * 517 * t) * Math.exp(-t * 16) * 0.16;
  }
  return finish(b, 0.7);
}

export function liftDoor(open: boolean): Buf {
  const L = open ? 2.3 : 1.7;
  const b = buf(L);
  const n = new Noise(open ? 51 : 52);
  const lp = new Biquad('lp', 260);
  const bp = new Biquad('bp', 1150, 1.5);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    const roll = Math.min(1, t * 5) * Math.min(1, Math.max(0, (L - 0.45 - t) * 5));
    const wob = 0.7 + 0.3 * Math.sin(TAU * 9 * t) * Math.sin(TAU * 2.3 * t);
    const s = t - (L - 0.42);
    const slam = s > 0 ? Math.exp(-s * 18) : 0;
    const latch = Math.exp(-t * 60);
    b[i] = lp.run(w) * roll * wob * 1.6 + bp.run(w) * roll * wob * 0.2 + (Math.sin(TAU * 63 * s) * slam + bp.run(w) * slam * 0.6) * (s > 0 ? 1.2 : 0) + bp.run(w) * latch * 1.2 + Math.sin(TAU * 780 * t) * roll * 0.018;
  }
  return finish(b, 0.8);
}

/** 到站铃：老式的一声，有点走音 */
export function ding(): Buf {
  const b = buf(2.6);
  const p = [
    [784, 1, 2.2],
    [1571, 0.5, 3.2],
    [2350, 0.32, 4.4],
    [3301, 0.18, 6],
    [779, 0.6, 2.0],
  ] as const;
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    let v = 0;
    for (const [f, a, d] of p) v += Math.sin(TAU * f * t) * a * Math.exp(-t * d);
    b[i] = v;
  }
  return finish(b, 0.5);
}

export function brake(): Buf {
  const b = buf(2.2);
  const n = new Noise(71);
  const bp = new Biquad('bp', 1900, 14);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const e = Math.min(1, t * 4) * Math.exp(-Math.max(0, t - 0.9) * 2.6);
    bp.set(2100 - 700 * t + 40 * Math.sin(TAU * 27 * t), 16);
    b[i] = bp.run(n.next()) * e * 3 + Math.sin(TAU * (58 - 14 * t) * t) * e * 0.7;
  }
  return finish(b, 0.55, 0.02, 0.2);
}

/** 合闸：铁的一声，后面跟着整片镇流器上电 */
export function breakerSlam(): Buf {
  const b = buf(2.4);
  const n = new Noise(88);
  const bp = new Biquad('bp', 900, 1.2);
  const lp = new Biquad('lp', 160);
  const ring = [213, 341, 566, 922, 1480];
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    const e = Math.exp(-t * 42);
    let v = bp.run(w) * e * 7 + lp.run(w) * Math.exp(-t * 14) * 3 + Math.sin(TAU * (62 - 18 * Math.min(1, t * 2)) * t) * Math.exp(-t * 4) * 1.2;
    ring.forEach((f, k) => (v += Math.sin(TAU * f * t) * Math.exp(-t * (6 + k * 3)) * 0.2));
    const surge = Math.min(1, Math.max(0, t - 0.12) * 3) * Math.exp(-Math.max(0, t - 0.5) * 2);
    v += (Math.sin(TAU * 100 * t) + 0.5 * Math.sin(TAU * 200 * t) + 0.3 * Math.sin(TAU * 300 * t)) * surge * 0.35;
    b[i] = v;
  }
  return finish(b, 0.95);
}

/** 远处一排灯亮起来 */
export function lampBank(seed: number): Buf {
  const b = buf(1.1);
  const n = new Noise(seed * 5 + 61);
  const bp = new Biquad('bp', 1300, 1.3);
  const lp = new Biquad('lp', 240);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const w = n.next();
    const e = Math.exp(-t * 48);
    b[i] = bp.run(w) * e * 5 + lp.run(w) * Math.exp(-t * 18) * 2.2 + Math.sin(TAU * 58 * t) * Math.exp(-t * 7) * 0.9 + (Math.sin(TAU * 100 * t) + 0.6 * Math.sin(TAU * 400 * t)) * Math.min(1, t * 8) * Math.exp(-t * 4) * 0.16;
  }
  return finish(b, 0.85);
}

export function chalkStroke(seed: number, seconds: number): Buf {
  const b = buf(seconds);
  const n = new Noise(seed * 17 + 23);
  const bp = new Biquad('bp', 3300 + (seed % 5) * 260, 1.6);
  const bp2 = new Biquad('bp', 1500, 1.2);
  let g = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE / seconds;
    if (i % 90 === 0) g = 0.35 + 0.65 * Math.abs(n.next());
    const w = n.next();
    const e = Math.sin(Math.PI * Math.min(1, t * 1.02)) ** 0.5;
    b[i] = (bp.run(w) * 1.2 + bp2.run(w) * 0.8) * e * g;
  }
  return finish(b, 0.5);
}

export function click(kind: 'light' | 'button' | 'pickup' | 'fuse'): Buf {
  const L = { light: 0.09, button: 0.16, pickup: 0.22, fuse: 0.34 }[kind];
  const f = { light: 2600, button: 1100, pickup: 900, fuse: 1700 }[kind];
  const b = buf(L);
  const n = new Noise(f);
  const bp = new Biquad('bp', f, 2);
  const gap = { light: 0.03, button: 0.07, pickup: 0.06, fuse: 0.14 }[kind];
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const e = Math.exp(-t * 190) + (t > gap ? Math.exp(-(t - gap) * 150) * 0.7 : 0);
    b[i] = bp.run(n.next()) * e * 2.4 + Math.sin(TAU * f * 0.31 * t) * e * 0.4;
  }
  return finish(b, 0.6);
}

/** 指节敲墙，两下。石膏板后面是空的 */
export function wallKnock(seed: number): Buf {
  const b = buf(0.62);
  const n = new Noise(seed * 53 + 610);
  const body = new Biquad('bp', 176 + (seed % 3) * 9, 5);
  const skin = new Biquad('bp', 940, 1.4);
  const at = [0, 0.19 + (seed % 3) * 0.012];
  for (let i = 0; i < b.length; i++) {
    const w = n.next();
    let hit = 0;
    let ring = 0;
    for (const [k, a] of at.entries()) {
      const t = i / RATE - a;
      if (t < 0) continue;
      const v = k ? 0.86 : 1;
      hit += Math.exp(-t * 420) * v;
      ring += (Math.sin(TAU * 118 * t) * Math.exp(-t * 26) + Math.sin(TAU * 187 * t) * Math.exp(-t * 34) * 0.6) * v;
    }
    b[i] = body.run(w * hit) * 9 + skin.run(w * hit) * 1.7 + ring * 0.55;
  }
  return finish(b, 0.85);
}

export function paperRustle(seed: number): Buf {
  const b = buf(0.55);
  const n = new Noise(seed + 900);
  const hp = new Biquad('hp', 1800);
  let g = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / b.length;
    if (i % 300 === 0) g = Math.abs(n.next()) ** 3;
    b[i] = hp.run(n.next()) * (0.12 + g) * Math.sin(Math.PI * t) ** 0.7;
  }
  return finish(b, 0.35);
}

/** 被盯上的那一下：所有灯声被抽走，剩下很低的一口气 */
export function swell(): Buf {
  const b = buf(3.4);
  const n = new Noise(1234);
  const lp = new Biquad('lp', 90);
  const bp = new Biquad('bp', 240, 5);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const e = (Math.min(1, t / 0.5) ** 2) * Math.exp(-Math.max(0, t - 0.6) * 1.15);
    const w = n.next();
    bp.set(180 + 190 * Math.min(1, t), 6);
    b[i] = (Math.sin(TAU * 36 * t) + 0.7 * Math.sin(TAU * 38.4 * t) + 0.35 * Math.sin(TAU * 73 * t)) * e * 0.7 + lp.run(w) * e * 1.8 + bp.run(w) * e * 3.4 + (Math.sin(TAU * (311 + 14 * t) * t) + 0.8 * Math.sin(TAU * (329 + 9 * t) * t)) * e * 0.16;
  }
  return finish(b, 0.95, 0.02, 0.3);
}

/** 追逐时垫在底下的紧张层，循环 */
export function dread(): Buf {
  const b = buf(8.8);
  const n = new Noise(4321);
  const lp = new Biquad('lp', 520);
  const air = new Biquad('bp', 1100, 5);
  const v = [55, 58.4, 82.6, 87.9, 116.9, 233.1, 247.8];
  const ph = v.map(() => 0);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    let s = 0;
    v.forEach((f, k) => {
      ph[k] = (ph[k]! + (f * (1 + 0.004 * Math.sin(TAU * (0.31 + k * 0.17) * t))) / RATE) % 1;
      s += (ph[k]! * 2 - 1) * (0.35 / (1 + k * 0.28)) * (0.6 + 0.4 * Math.sin(TAU * (0.125 * (k + 1)) * t + k));
    });
    lp.set(620 + 760 * (0.5 + 0.5 * Math.sin(TAU * 0.25 * t)), 0.9);
    // 心跳一样的低音
    const beat = (t * 1.875) % 1;
    const thud = Math.sin(TAU * 44 * beat * 0.53) * Math.exp(-beat * 9) + (beat > 0.3 ? Math.sin(TAU * 40 * (beat - 0.3) * 0.53) * Math.exp(-(beat - 0.3) * 11) * 0.7 : 0);
    b[i] = lp.run(s) * 0.9 + thud * 0.85 + air.run(n.next()) * 0.8 * (0.5 + 0.5 * Math.sin(TAU * 0.5 * t));
  }
  return loop(b, 0.8, 0.8);
}

/** 被抓：带子停转 */
export function tapeStop(): Buf {
  const b = buf(2.6);
  const n = new Noise(777);
  const lp = new Biquad('lp', 2000);
  let ph = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    const sp = Math.max(0, 1 - t / 1.5) ** 1.6;
    ph += (30 + 210 * sp) / RATE;
    lp.set(120 + 4200 * sp, 1.4);
    const e = t < 1.6 ? 1 : Math.exp(-(t - 1.6) * 5);
    const saw = (ph % 1) * 2 - 1;
    b[i] = (lp.run(n.next() * 0.9 * (0.2 + sp) + saw * 0.8) + Math.sin(TAU * 41 * t) * Math.exp(-t * 2.2) * 1.4) * e;
  }
  return finish(b, 0.95, 0.001, 0.2);
}

/** 混响用的脉冲：低矮、铺地毯、但很大的空间 */
export function impulse(seconds: number, seed: number): Buf {
  const b = buf(seconds);
  const n = new Noise(seed);
  const lp = new Biquad('lp', 3000);
  for (let i = 0; i < b.length; i++) {
    const t = i / RATE;
    lp.set(Math.max(500, 3400 - 2600 * (t / seconds)), 0.7);
    const early = t < 0.05 ? (Math.floor(t * 900 + seed) % 7 === 0 ? 1.4 : 0.35) : 1;
    b[i] = lp.run(n.next()) * Math.exp((-t * 6.2) / seconds) * early;
  }
  return finish(b, 0.6, 0.0005, 0.05);
}
