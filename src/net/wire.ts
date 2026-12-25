/**
 * 房间里来回传的东西。
 * 每秒几十次的（走路输入、位置快照）用二进制，丢了不补；其余是 JSON，保证送到、保证顺序。
 */
import type { ChalkOp } from '../sim/chalk';
import type { StepInput } from '../sim/crew';
import type { EaterState } from '../sim/eater';
import type { FocusId } from '../sim/focus';
import type { LampOp } from '../sim/lamps';
import type { PlayerState } from '../sim/player';
import type { Phase, SimEvent } from '../sim/sim';

/** 两边不一样就不让连，免得各玩各的 */
export const PROTO = 2;

export interface Face {
  slot: number;
  name: string;
  online: boolean;
}

/** 大家共有的、变得不勤的状态。变了才发 */
export interface Shared {
  pr: { power: boolean; fuse: boolean; fuseIn: boolean; metLift: boolean; omen: boolean; introDone: boolean; notes: string[]; items: string[]; caught: number; chases: number };
  phase: Phase;
  /** 这一段是从什么时候开始的 */
  since: number;
  /** 录像带时间减去模拟时间 */
  clock: number;
  pressed: boolean;
  calling: boolean;
  lifts: [display: string, arrow: boolean, lit: '' | '1' | 'down', target: 0 | 1][];
  /** 每个人：几号、名字、在不在、倒没倒、时间快多少 */
  crew: [slot: number, name: string, online: boolean, down: boolean, skew: number][];
}

/** 进来或回来时一次给全 */
export interface Full {
  time: number;
  shared: Shared;
  chalk: string;
  lamps: [number, number][];
  you: PlayerState;
  yaw: number;
  battery: number;
}

export type ToGuest =
  | { k: 'in'; slot: number; code: string; faces: Face[]; playing: boolean; seed: number }
  | { k: 'no'; why: 'full' | 'version' | 'moved' }
  | { k: 'faces'; faces: Face[] }
  | { k: 'start'; seed: number }
  | { k: 'full'; full: Full }
  | { k: 'ev'; at: number; e: SimEvent[]; l: LampOp[] }
  | { k: 'sh'; at: number; s: Shared }
  | { k: 'c'; by: number; o: ChalkOp[] }
  | { k: 'bye' };

export type ToHost =
  | { k: 'hi'; v: number; name: string; token: string }
  | { k: 'ready' }
  | { k: 'use'; id: FocusId }
  | { k: 'knock' }
  | { k: 'c'; o: ChalkOp[] }
  | { k: 'bye' };

export interface Snap {
  time: number;
  ack: number;
  down: boolean;
  you: PlayerState;
  battery: number;
  crew: { slot: number; x: number; z: number; yaw: number; pitch: number; crouch: number; stride: number; speed: number; running: boolean; light: boolean; back: boolean; down: boolean }[];
  eater: { state: EaterState; x: number; z: number; steps: number; prey: number };
  lifts: { door: number; lamp: number; motion: number; travel: number }[];
}

const STATES: readonly EaterState[] = ['absent', 'omen', 'wander', 'search', 'chase', 'loiter'];
const SNAP = 1;
const INPUT = 2;
const TAU = Math.PI * 2;

class Writer {
  private readonly v = new DataView(new ArrayBuffer(512));
  private n = 0;
  u8(x: number): this {
    this.v.setUint8(this.n, x & 255);
    this.n += 1;
    return this;
  }
  i8(x: number): this {
    this.v.setInt8(this.n, Math.max(-127, Math.min(127, Math.round(x))));
    this.n += 1;
    return this;
  }
  u16(x: number): this {
    this.v.setUint16(this.n, Math.max(0, Math.min(65535, Math.round(x))));
    this.n += 2;
    return this;
  }
  u32(x: number): this {
    this.v.setUint32(this.n, x >>> 0);
    this.n += 4;
    return this;
  }
  f32(x: number): this {
    this.v.setFloat32(this.n, x);
    this.n += 4;
    return this;
  }
  f64(x: number): this {
    this.v.setFloat64(this.n, x);
    this.n += 8;
    return this;
  }
  done(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.v.buffer.slice(0, this.n) as ArrayBuffer);
  }
}

class Reader {
  private readonly v: DataView;
  private n = 0;
  constructor(b: Uint8Array) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get left(): number {
    return this.v.byteLength - this.n;
  }
  u8 = () => this.v.getUint8(this.n++);
  i8 = () => this.v.getInt8(this.n++);
  u16 = () => this.v.getUint16((this.n += 2) - 2);
  u32 = () => this.v.getUint32((this.n += 4) - 4);
  f32 = () => this.v.getFloat32((this.n += 4) - 4);
  f64 = () => this.v.getFloat64((this.n += 8) - 8);
}

/** 位置精确到 2 毫米，地图最大 96 米 */
const POS = 600;
const turn = (yaw: number) => (((yaw % TAU) + TAU) % TAU) * (65535 / TAU);

export function encodeSnap(s: Snap): Uint8Array<ArrayBuffer> {
  const w = new Writer().u8(SNAP).f64(s.time).u32(s.ack).u8(s.down ? 1 : 0);
  const [x, z, vx, vz, stamina, out, rest, crouch, stride] = s.you;
  w.f64(x).f64(z).f32(vx).f32(vz).f32(stamina).u8(out).f32(rest).f32(crouch).f64(stride).u16(s.battery * 65535);
  w.u8(STATES.indexOf(s.eater.state)).u16((s.eater.x + 2) * POS).u16((s.eater.z + 2) * POS).u16(s.eater.steps % 65536).u8(s.eater.prey);
  for (const l of s.lifts) w.u8(l.door * 255).u8(l.lamp * 200).u8(l.motion * 100).f32(l.travel);
  w.u8(s.crew.length);
  for (const m of s.crew)
    w.u8(m.slot | (m.running ? 8 : 0) | (m.light ? 16 : 0) | (m.down ? 32 : 0) | (m.back ? 64 : 0))
      .u16((m.x + 2) * POS)
      .u16((m.z + 2) * POS)
      .u16(turn(m.yaw))
      .i8(m.pitch * 80)
      .u8(m.crouch * 255)
      .u16((m.stride * 64) % 65536)
      .u8(m.speed * 40);
  return w.done();
}

export function decodeSnap(b: Uint8Array): Snap | null {
  try {
    const r = new Reader(b);
    if (r.u8() !== SNAP) return null;
    const time = r.f64();
    const ack = r.u32();
    const down = r.u8() === 1;
    const you: PlayerState = [r.f64(), r.f64(), r.f32(), r.f32(), r.f32(), r.u8(), r.f32(), r.f32(), r.f64()];
    const battery = r.u16() / 65535;
    const eater = { state: STATES[r.u8()] ?? 'absent', x: r.u16() / POS - 2, z: r.u16() / POS - 2, steps: r.u16(), prey: r.u8() };
    const lifts = [0, 1].map(() => ({ door: r.u8() / 255, lamp: r.u8() / 200, motion: r.u8() / 100, travel: r.f32() }));
    const crew = Array.from({ length: r.u8() }, () => {
      const f = r.u8();
      return { slot: f & 7, running: !!(f & 8), light: !!(f & 16), down: !!(f & 32), back: !!(f & 64), x: r.u16() / POS - 2, z: r.u16() / POS - 2, yaw: r.u16() * (TAU / 65535), pitch: r.i8() / 80, crouch: r.u8() / 255, stride: r.u16() / 64, speed: r.u8() / 40 };
    });
    return { time, ack, down, you, battery, eater, lifts, crew };
  } catch {
    return null;
  }
}

/** 一步输入先压成线上的精度，自己这边也按压过的走，两边才算得一样 */
export function quantize(i: StepInput): StepInput {
  return { ...i, forward: Math.round(i.forward * 127) / 127, strafe: Math.round(i.strafe * 127) / 127, yaw: Math.fround(i.yaw), pitch: Math.fround(i.pitch) };
}

/** 把还没得到确认的都再发一遍，丢包也不怕。最多 40 步 */
export function encodeInputs(list: readonly StepInput[]): Uint8Array<ArrayBuffer> {
  const l = list.slice(-40);
  const w = new Writer().u8(INPUT).u32(l[0]?.seq ?? 0);
  for (const i of l)
    w.i8(i.forward * 127)
      .i8(i.strafe * 127)
      .f32(i.yaw)
      .i8(i.pitch * 80)
      .u8((i.run ? 1 : 0) | (i.crouch ? 2 : 0) | (i.light ? 4 : 0) | (i.back ? 8 : 0));
  return w.done();
}

export function decodeInputs(b: Uint8Array): StepInput[] {
  const out: StepInput[] = [];
  try {
    const r = new Reader(b);
    if (r.u8() !== INPUT) return out;
    let seq = r.u32();
    while (r.left >= 8) {
      const forward = r.i8() / 127;
      const strafe = r.i8() / 127;
      const yaw = r.f32();
      const pitch = r.i8() / 80;
      const f = r.u8();
      if (!Number.isFinite(yaw)) return [];
      out.push({ seq: seq++, forward, strafe, yaw, pitch, run: !!(f & 1), crouch: !!(f & 2), light: !!(f & 4), back: !!(f & 8) });
    }
  } catch {
    return [];
  }
  return out;
}
