/**
 * 人形骨架的动作。不用动画片段：给它一副骨架（任何按 Mixamo / Meshy 命名的都行）和这个人此刻的状态，
 * 它算出每根骨头该转到哪儿。
 *
 * 脚是钉在地上的：落地那一刻记住世界坐标，直到抬起来都不动，所以不会滑。
 *
 * 坐标：人站在原点，正面朝 +z，左手边是 +x，单位米。世界里他面朝 (−sin yaw, −cos yaw)。
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, clamp01, damp, lerp, smoothstep, wrapAngle } from '../core/math';

export interface JointSpec {
  name: string;
  /** 在列表里的第几个，没有是 -1 */
  parent: number;
  /** 模型原样站着时，在上面说的坐标里的位置 */
  pos: Vector3;
}

const SIDES = ['left', 'right'] as const;
type Side = 0 | 1;

/** 同一根骨头的几种叫法：Mixamo 和 Meshy、VRM 一类、虚幻一类 */
const ALIAS: Record<string, string[]> = { hips: ['hips', 'hip', 'pelvis'], neck: ['neck', 'neck1', 'neck01'], head: ['head'] };
for (const s of SIDES) {
  const c = s[0]!;
  ALIAS[`${s}shoulder`] = [`${s}shoulder`, `clavicle${c}`];
  ALIAS[`${s}arm`] = [`${s}arm`, `${s}upperarm`, `upperarm${c}`];
  ALIAS[`${s}forearm`] = [`${s}forearm`, `${s}lowerarm`, `lowerarm${c}`];
  ALIAS[`${s}hand`] = [`${s}hand`, `hand${c}`];
  ALIAS[`${s}upleg`] = [`${s}upleg`, `${s}upperleg`, `thigh${c}`];
  ALIAS[`${s}leg`] = [`${s}leg`, `${s}lowerleg`, `calf${c}`];
  ALIAS[`${s}foot`] = [`${s}foot`, `foot${c}`];
  ALIAS[`${s}toe`] = [`${s}toebase`, `${s}toe`, `${s}toes`, `ball${c}`];
}
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
const OPTIONAL = new Set(['leftshoulder', 'rightshoulder', 'neck', 'lefttoe', 'righttoe']);

export const cleanName = (n: string): string =>
  n
    .replace(/^.*[:|]/, '')
    .replace(/^mixamorig\d*/i, '')
    .replace(/[\s_.-]/g, '')
    .toLowerCase();

const FWD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);

const m4 = new Matrix4();
const ax = new Vector3();
const ay = new Vector3();
const az = new Vector3();
/** 以 a 为主、b 为辅的一组正交轴 */
function frame(out: Quaternion, a: Vector3, b: Vector3): Quaternion {
  ax.copy(a).normalize();
  az.crossVectors(ax, b).normalize();
  ay.crossVectors(az, ax);
  return out.setFromRotationMatrix(m4.makeBasis(ax, ay, az));
}

interface Limb {
  a: number;
  b: number;
  c: number;
  la: number;
  lb: number;
  /** 原样站着时上节、下节的朝向（连同弯曲的轴），取了逆 */
  ra: Quaternion;
  rb: Quaternion;
}
interface HandRest {
  joint: number;
  /** 手指方向、掌心朝向、拇指那边 */
  h: Vector3;
  p: Vector3;
  t: Vector3;
  /** 握着的东西的中心和朝向 */
  grip: Vector3;
  axis: Vector3;
  gripInv: Quaternion;
  /** 粉笔的尖儿 */
  tip: Vector3;
  palmInv: Quaternion;
  /** 拇指绕着它合到掌心这边 */
  close: Vector3;
  fingers: { joint: number; thumb: boolean; seg: number }[];
}

/** 一副骨架：哪些骨头归我们管，原样站着时在哪儿。同一个模型的四个人共用一份 */
export class Rig {
  /** 归我们管的骨头，父在前 */
  readonly names: string[] = [];
  readonly rest: Vector3[] = [];
  readonly parent: number[] = [];
  /** 模型里的第几根骨头，听我们这边第几根的 */
  readonly follow: number[];
  readonly spine: number[] = [];
  readonly legs: [Limb, Limb];
  readonly arms: [Limb, Limb];
  readonly hands: [HandRest, HandRest];
  readonly toes: [number, number];
  readonly clav: [number, number];
  readonly ankle: number;
  readonly toeY: number;
  readonly toeZ: [number, number];

  constructor(joints: readonly JointSpec[]) {
    const found = new Map<string, number>();
    const clean = joints.map((j) => cleanName(j.name));
    for (const [key, names] of Object.entries(ALIAS)) {
      const i = names.map((n) => clean.indexOf(n)).find((k) => k >= 0);
      if (i !== undefined) found.set(key, i);
    }
    const lost = Object.keys(ALIAS).filter((k) => !found.has(k) && !OPTIONAL.has(k));
    if (lost.length) throw new Error(`骨架里缺这些骨头：${lost.join('、')}`);
    // 从头往下找到胯，中间的都算脊椎
    const hips = found.get('hips')!;
    const chain: number[] = [];
    for (let i = joints[found.get('neck') ?? found.get('head')!]!.parent; i >= 0 && i !== hips; i = joints[i]!.parent) chain.unshift(i);
    chain.forEach((j, i) => found.set(`spine${i}`, j));
    for (const s of SIDES)
      for (const f of FINGERS)
        for (let k = 1; k <= 3; k++) {
          const i = clean.indexOf(`${s}hand${f}${k}`);
          if (i >= 0) found.set(`${s}${f}${k}`, i);
        }

    const ours = new Map<number, number>();
    const order = [...found].sort((a, b) => depth(joints, a[1]) - depth(joints, b[1]));
    for (const [key, j] of order) {
      let up = joints[j]!.parent;
      while (up >= 0 && !ours.has(up)) up = joints[up]!.parent;
      ours.set(j, this.names.length);
      this.names.push(key);
      this.rest.push(joints[j]!.pos.clone());
      this.parent.push(up >= 0 ? ours.get(up)! : -1);
    }
    this.follow = joints.map((_, i) => {
      let k = i;
      while (k >= 0 && !ours.has(k)) k = joints[k]!.parent;
      return k >= 0 ? ours.get(k)! : ours.get(hips)!;
    });

    this.spine = chain.map((_, i) => this.at(`spine${i}`));
    this.legs = [this.limb('leftupleg', 'leftleg', 'leftfoot', -1), this.limb('rightupleg', 'rightleg', 'rightfoot', -1)];
    this.arms = [this.limb('leftarm', 'leftforearm', 'lefthand', 1), this.limb('rightarm', 'rightforearm', 'righthand', 1)];
    this.hands = [this.hand(0), this.hand(1)];
    this.toes = [this.at('lefttoe'), this.at('righttoe')];
    this.clav = [this.at('leftshoulder'), this.at('rightshoulder')];
    const foot = this.rest[this.at('leftfoot')]!;
    this.ankle = foot.y;
    const toe = this.toes[0] >= 0 ? this.rest[this.toes[0]]! : null;
    this.toeY = toe ? Math.min(toe.y, foot.y * 0.6) : foot.y * 0.35;
    this.toeZ = [0, 1].map((s) => (this.toes[s]! >= 0 ? Math.hypot(this.rest[this.toes[s]!]!.x - this.rest[this.legs[s]!.c]!.x, this.rest[this.toes[s]!]!.z - this.rest[this.legs[s]!.c]!.z) : 0.13)) as [number, number];
  }

  at(name: string): number {
    return this.names.indexOf(name);
  }

  /** bend：弯起来时下面那节往前（胳膊）还是往后（腿） */
  private limb(a: string, b: string, c: string, bend: 1 | -1): Limb {
    const [i, j, k] = [this.at(a), this.at(b), this.at(c)];
    const u = this.rest[j]!.clone().sub(this.rest[i]!);
    const f = this.rest[k]!.clone().sub(this.rest[j]!);
    const n = u.clone().normalize().cross(FWD).multiplyScalar(bend);
    const ra = frame(new Quaternion(), u, n).invert();
    const rb = frame(new Quaternion(), f, n).invert();
    return { a: i, b: j, c: k, la: u.length(), lb: f.length(), ra, rb };
  }

  private hand(s: Side): HandRest {
    const joint = this.arms[s].c;
    const at = this.rest[joint]!;
    const mid = this.at(`${SIDES[s]}middle1`);
    const thumb = this.at(`${SIDES[s]}thumb2`);
    const h = (mid >= 0 ? this.rest[mid]!.clone().sub(at) : at.clone().sub(this.rest[this.arms[s].b]!)).normalize();
    const t = thumb >= 0 ? this.rest[thumb]!.clone().sub(at) : FWD.clone();
    t.addScaledVector(h, -t.dot(h)).normalize();
    // 左手 h 朝外、拇指朝前时掌心朝下
    const p = h
      .clone()
      .cross(t)
      .multiplyScalar(s === 0 ? 1 : -1);
    const size = mid >= 0 ? this.rest[mid]!.distanceTo(at) : 0.095;
    const grip = h
      .clone()
      .multiplyScalar(size * 0.8)
      .addScaledVector(p, 0.044)
      .addScaledVector(t, 0.004);
    const axis = t.clone().multiplyScalar(0.76).addScaledVector(h, 0.65).normalize();
    const tip = h
      .clone()
      .multiplyScalar(size + 0.055)
      .addScaledVector(p, 0.045)
      .addScaledVector(t, 0.045);
    const [t1, t3] = [this.at(`${SIDES[s]}thumb1`), this.at(`${SIDES[s]}thumb3`)];
    const close = (t1 >= 0 && t3 >= 0 ? this.rest[t3]!.clone().sub(this.rest[t1]!) : t.clone().add(h)).cross(p).normalize();
    const fingers = FINGERS.flatMap((f) => [1, 2, 3].map((k) => ({ joint: this.at(`${SIDES[s]}${f}${k}`), thumb: f === 'thumb', seg: k - 1 }))).filter((f) => f.joint >= 0);
    return { joint, h, p, t, grip, axis, gripInv: frame(new Quaternion(), axis, p).invert(), tip, palmInv: frame(new Quaternion(), h, p).invert(), close, fingers };
  }
}

function depth(joints: readonly JointSpec[], i: number): number {
  let n = 0;
  for (let k = joints[i]!.parent; k >= 0; k = joints[k]!.parent) n++;
  return n;
}

/** 这个人此刻的状态 */
export interface Pose {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number;
  stride: number;
  speed: number;
  /** 手电举起来多少 */
  lit: number;
  /** 手电的光头在世界里的位置 */
  lens: Vector3;
  /** 正在往墙上画：粉笔尖的世界坐标 */
  wall: Vector3 | null;
  /** 回头看 */
  back: number;
  /** 被抓住多久了，没有是 -1 */
  caught: number;
  /** 从地上爬起来：0 刚醒，1 站好了 */
  rise: number;
}

interface Foot {
  x: number;
  z: number;
  yaw: number;
  fromX: number;
  fromZ: number;
  fromYaw: number;
  /** 迈到哪儿了，-1 是踩着 */
  u: number;
  u0: number;
  lift: number;
  pitch: number;
}

/** 手电的玻璃在握着的地方前面多远 */
export const TORCH_LENS = 0.135;
const v = [...Array(12)].map(() => new Vector3());
const q = [...Array(8)].map(() => new Quaternion());
const euler = (out: Quaternion, x: number, y: number, z: number): Quaternion => out.setFromAxisAngle(UP, y).multiply(q[7]!.setFromAxisAngle(X, x)).multiply(q[7]!.setFromAxisAngle(FWD, z));

/** 一个人的身体：记着脚踩在哪儿 */
export class Body {
  /** 每根骨头相对原样转了多少、关节到了哪儿 */
  readonly turn: Quaternion[];
  readonly pos: Vector3[];
  /** 给着色器的对偶四元数，每根骨头 8 个数 */
  readonly dual: Float32Array;
  /** 手电：握着的位置、朝向（人自己的坐标） */
  readonly torch = { pos: new Vector3(), dir: new Vector3() };
  readonly chalk = { pos: new Vector3(), dir: new Vector3() };
  /** 粉笔拿出来了多少 */
  drawing = 0;
  private readonly feet: [Foot, Foot];
  private lx = NaN;
  private lz = NaN;
  private ls = 0;
  private vx = 0;
  private vz = 0;
  private rate = 0;
  private walk = 0;
  private run = 0;
  private face = 0;
  private hipY = NaN;
  private reach = 0;
  private readonly wall = new Vector3();
  private t = Math.random() * 60;

  constructor(readonly rig: Rig) {
    this.turn = rig.names.map(() => new Quaternion());
    this.pos = rig.rest.map((r) => r.clone());
    this.dual = new Float32Array(rig.names.length * 8);
    const foot = (): Foot => ({ x: 0, z: 0, yaw: 0, fromX: 0, fromZ: 0, fromYaw: 0, u: -1, u0: 0, lift: 0, pitch: 0 });
    this.feet = [foot(), foot()];
  }

  /** 脚此刻在世界里的位置；u 小于 0 是踩着 */
  foot(s: Side): { readonly x: number; readonly z: number; readonly yaw: number; readonly lift: number; readonly u: number; readonly pitch: number } {
    return this.feet[s];
  }

  update(p: Pose, dt: number): void {
    const { rig, turn, pos } = this;
    this.t += dt;
    const jump = !(Math.hypot(p.x - this.lx, p.z - this.lz) < 0.9) || Math.abs(p.stride - this.ls) > 4;
    if (jump) {
      this.vx = this.vz = this.rate = this.walk = this.run = 0;
      this.face = p.yaw;
      this.hipY = NaN;
      this.reach = 0;
    } else if (dt > 0) {
      this.vx = damp(this.vx, (p.x - this.lx) / dt, 14, dt);
      this.vz = damp(this.vz, (p.z - this.lz) / dt, 14, dt);
      this.rate = damp(this.rate, Math.max(0, p.stride - this.ls) / dt, 14, dt);
    }
    this.lx = p.x;
    this.lz = p.z;
    this.ls = p.stride;
    const going = this.rate > 0.45;
    this.walk = damp(this.walk, going ? clamp01(this.rate / 1.4) : 0, going ? 9 : 7, dt);
    this.run = damp(this.run, smoothstep(2.9, 4.6, p.speed) * (going ? 1 : 0), 7, dt);
    const { walk, run } = this;
    const rise = 1 - smoothstep(0, 1, p.rise);
    const c = Math.max(p.crouch, rise);
    const grab = p.caught < 0 ? 0 : p.caught;
    const hang = smoothstep(0.02, 0.34, grab);

    // 左边、前面在世界里各是哪个方向
    const [sy, cy] = [Math.sin(p.yaw), Math.cos(p.yaw)];
    const side = this.vx * -cy + this.vz * sy;
    const ahead = this.vx * -sy + this.vz * -cy;
    const speed = Math.hypot(side, ahead);
    // 身子往走的方向拧一点；倒着走就按反方向算
    let drift = going && speed > 0.3 ? Math.atan2(side, ahead) : 0;
    if (Math.abs(drift) > 1.75) drift = wrapAngle(drift + Math.PI);
    const want = p.yaw + clamp(drift, -0.9, 0.9) * 0.62 * walk + p.back * 0.3;
    // 原地转身时脚先不动，拧到一定程度才挪步
    const twist = wrapAngle(want - this.face);
    this.face = wrapAngle(this.face + twist * (1 - Math.exp(-dt * (2.2 + 8 * walk + (Math.abs(twist) > 0.6 ? 7 : 0)))));
    if (Math.abs(wrapAngle(p.yaw - this.face)) > 1.1) this.face = p.yaw - Math.sign(wrapAngle(p.yaw - this.face)) * 1.1;
    const hipYaw = wrapAngle(this.face - p.yaw);

    // ———— 脚 ————
    const step = clamp(speed / Math.max(this.rate, 0.4), 0.3, 1.8);
    const duty = clamp((0.96 + 0.08 * run) / (2 * step), 0.27, 0.62);
    const ph = p.stride * Math.PI;
    for (const s of [0, 1] as const) this.footwork(p, s, going, step, duty, jump, c, dt);

    // ———— 胯 ————
    const { t } = this;
    const beat = Math.cos(ph);
    const bob = -Math.cos(2 * (ph - 0.3 * run * Math.PI)) * (0.016 + 0.018 * run) * walk;
    const idle = 1 - walk;
    const shift = Math.sin(t * 0.43) * 0.6 + Math.sin(t * 0.23 + 1) * 0.4;
    const hips = v[0]!.copy(rig.rest[0]!);
    const L = rig.legs[0].la + rig.legs[0].lb;
    hips.y += -0.012 - 0.03 * walk - 0.02 * run + bob - 0.43 * c + 0.3 * hang;
    hips.x += Math.sin(ph + 0.35) * 0.018 * walk + shift * 0.012 * idle;
    hips.z += -0.1 * c + 0.03 * run;
    // 踩着的脚够不着时，胯就得低一点
    let low = hips.y;
    if (hang < 0.5)
      for (const s of [0, 1] as const) {
        const f = this.feet[s];
        if (f.u >= 0) continue;
        const a = this.ankleAt(p, s, v[1]!);
        const dx = a.x - (hips.x + rig.rest[rig.legs[s].a]!.x - rig.rest[0]!.x);
        const dz = a.z - hips.z;
        const h2 = dx * dx + dz * dz;
        low = Math.min(low, a.y + Math.sqrt(Math.max(0.05, (L * 0.992) ** 2 - h2)) + (rig.rest[0]!.y - rig.rest[rig.legs[s].a]!.y));
      }
    this.hipY = Number.isNaN(this.hipY) ? low : damp(this.hipY, low, low < this.hipY ? 60 : 24, dt);
    hips.y = Math.min(low + 0.01, this.hipY);

    // ———— 躯干和头 ————
    const breath = Math.sin(t * (1.5 + 1.2 * run)) * (0.008 + 0.012 * run);
    const lean = 0.035 * walk + 0.2 * run + 0.62 * c - 0.03 * idle * (1 - c) + breath + 0.25 * rise + 0.34 * this.reach * clamp01((this.wall.z - 0.6) / 0.5);
    const jerk = Math.exp(-(((grab - 0.12) / 0.16) ** 2)) * (grab > 0 ? 1 : 0);
    const D0 = euler(turn[0]!, 0.28 * c + 0.08 * run - 0.25 * hang, hipYaw - beat * 0.12 * walk, Math.sin(ph + 0.35) * -0.035 * walk + shift * 0.02 * idle);
    pos[0]!.copy(hips);
    const chest = euler(q[0]!, lean - 0.7 * hang - 0.3 * jerk, hipYaw * 0.35 + beat * (0.13 + 0.07 * run) * walk + p.back * 0.75, Math.sin(ph + 0.35) * 0.02 * walk - shift * 0.015 * idle);
    const n = rig.spine.length;
    rig.spine.forEach((j, i) => turn[j]!.copy(D0).slerp(chest, (i + 1) / n));
    const glance = Math.sin(t * 0.31) * Math.sin(t * 0.17 + 2) * 0.14 * idle * (1 - p.lit * 0.6);
    const head = euler(q[1]!, clamp(-p.pitch * 0.85, -0.75, 0.8) * (1 - 0.7 * p.back) + 0.06 * run + 0.5 * rise - 0.85 * hang, p.back * 1.95 + glance + hipYaw * 0.05, p.back * -0.12 + shift * 0.012);
    const neck = rig.at('neck');
    if (neck >= 0) turn[neck]!.copy(chest).slerp(head, 0.45);
    turn[rig.at('head')]!.copy(head);
    // 肩胛：呼吸时起伏，举手时跟着抬
    for (const s of [0, 1] as const) {
      const j = rig.clav[s];
      if (j < 0) continue;
      const k = s === 0 ? 1 : -1;
      const up = s === 1 ? 0.06 * p.lit : 0.16 * this.reach;
      turn[j]!.copy(chest).multiply(q[2]!.setFromAxisAngle(FWD, k * (up + breath * 0.6 + 0.35 * hang)));
    }
    this.chain();

    // ———— 腿 ————
    for (const s of [0, 1] as const) this.leg(p, s, hang, c);

    // ———— 胳膊 ————
    this.reach = damp(this.reach, p.wall ? 1 : 0, p.wall ? 11 : 6, dt);
    this.drawing = this.reach;
    if (p.wall) {
      const w = this.local(p, p.wall, v[1]!);
      if (this.reach < 0.15) this.wall.copy(w);
      this.wall.lerp(w, 1 - Math.exp(-dt * 22));
    }
    this.arm(p, 0, beat, chest, c, hang);
    this.arm(p, 1, beat, chest, c, hang);
    this.pack();
  }

  /** 世界坐标到人自己的坐标 */
  private local(p: Pose, w: Vector3, out: Vector3): Vector3 {
    const dx = w.x - p.x;
    const dz = w.z - p.z;
    const [sy, cy] = [Math.sin(p.yaw), Math.cos(p.yaw)];
    return out.set(dx * -cy + dz * sy, w.y, dx * -sy + dz * -cy);
  }

  private footwork(p: Pose, s: Side, going: boolean, step: number, duty: number, jump: boolean, c: number, dt: number): void {
    const f = this.feet[s];
    const { rig, face, walk, run } = this;
    const k = s === 0 ? 1 : -1;
    // 没在走的时候脚该在哪儿
    const [sy, cy] = [Math.sin(face), Math.cos(face)];
    const wide = lerp(Math.abs(rig.rest[rig.legs[s].c]!.x), 0.075, 0.55 * walk + 0.35 * run) + 0.035 * c;
    const fore = c * (s === 0 ? 0.12 : -0.1) * (1 - walk) + rig.rest[rig.legs[s].c]!.z;
    let hx = p.x + k * wide * -cy + fore * -sy;
    let hz = p.z + k * wide * sy + fore * -cy;
    const toeOut = face + k * (0.14 + 0.16 * c) * (1 - 0.6 * walk);
    if (jump) {
      Object.assign(f, { x: hx, z: hz, yaw: toeOut, u: -1, lift: 0, pitch: 0 });
      return;
    }
    const cyc = (((p.stride + s) / 2) % 1 + 1) % 1;
    let pitch = 0;
    if (going) {
      if (cyc >= duty) {
        const raw = (cyc - duty) / (1 - duty);
        if (f.u < 0) this.liftOff(f, raw < 0.5 ? raw : 0);
        f.u = Math.max(f.u, clamp01((raw - f.u0) / (1 - f.u0)));
        const sp = Math.hypot(this.vx, this.vz) || 1;
        // 落地时身子会到哪儿，再往前伸一点
        const reach = ((1 - cyc) * 2 * step + Math.min(0.4 + 0.08 * run, duty * step * 0.92)) / sp;
        hx += this.vx * reach;
        hz += this.vz * reach;
        this.swing(f, hx, hz, toeOut, 0.055 + 0.13 * run + 0.02 * c);
        const u = f.u;
        const kick = 0.75 + 0.65 * run - 0.25 * c;
        pitch = u < 0.3 ? lerp(-0.72 * (1 - 0.4 * c), -kick, u / 0.3) : u < 0.8 ? lerp(-kick, 0.12, smoothstep(0.3, 0.8, u)) : lerp(0.12, 0.26 * (1 - c) * (1 - 0.6 * run), (u - 0.8) / 0.2);
      } else {
        if (f.u >= 0) {
          f.u = -1;
          f.lift = 0;
        }
        const w = cyc / duty;
        pitch = w < 0.18 ? 0.26 * (1 - c) * (1 - 0.6 * run) * (1 - w / 0.18) : w > 0.5 ? -0.72 * (1 - 0.4 * c) * smoothstep(0.5, 1.05, w) : 0;
      }
    } else if (f.u >= 0) {
      f.u = Math.min(1, f.u + dt / 0.27);
      this.swing(f, hx, hz, toeOut, 0.045);
      pitch = -0.3 * Math.sin(f.u * Math.PI);
      if (f.u >= 1) {
        f.u = -1;
        f.lift = 0;
      }
    } else {
      const o = this.feet[s === 0 ? 1 : 0];
      const off = Math.hypot(f.x - hx, f.z - hz) + Math.abs(wrapAngle(f.yaw - toeOut)) * 0.22;
      if (off > 0.13 && o.u < 0) this.liftOff(f, 0);
    }
    f.pitch = damp(f.pitch, pitch, 38, dt);
  }

  private liftOff(f: Foot, u0: number): void {
    f.fromX = f.x;
    f.fromZ = f.z;
    f.fromYaw = f.yaw;
    f.u = 0;
    f.u0 = u0;
  }

  private swing(f: Foot, x: number, z: number, yaw: number, height: number): void {
    const u = f.u;
    const e = lerp(u, smoothstep(0, 1, u), 0.6);
    f.x = lerp(f.fromX, x, e);
    f.z = lerp(f.fromZ, z, e);
    f.yaw = f.fromYaw + wrapAngle(yaw - f.fromYaw) * e;
    f.lift = Math.sin(Math.PI * Math.min(1, u * 1.08)) * height;
  }

  /** 踝关节在哪儿：脚尖朝下时绕着前掌转，脚尖朝上时绕着脚跟转 */
  private ankleAt(p: Pose, s: Side, out: Vector3): Vector3 {
    const f = this.feet[s];
    const { rig } = this;
    const pivot = f.pitch < 0 ? rig.toeZ[s] : -0.045;
    const y0 = f.pitch < 0 ? rig.toeY : 0;
    const [sp, cp] = [Math.sin(f.pitch), Math.cos(f.pitch)];
    // 从支点指回踝的那一截，跟着脚一起转
    const back = -pivot * cp - (rig.ankle - y0) * sp;
    const up = -pivot * sp + (rig.ankle - y0) * cp;
    const along = pivot + back;
    out.set(f.x + -Math.sin(f.yaw) * along, y0 + up + f.lift, f.z + -Math.cos(f.yaw) * along);
    return this.local(p, out, out);
  }

  private leg(p: Pose, s: Side, hang: number, c: number): void {
    const { rig, turn, pos } = this;
    const f = this.feet[s];
    const l = rig.legs[s];
    const k = s === 0 ? 1 : -1;
    const to = this.ankleAt(p, s, v[1]!);
    if (hang > 0) to.lerp(v[2]!.copy(pos[l.a]!).add(v[3]!.set(k * 0.05, -(l.la + l.lb) * 0.95, s === 0 ? 0.12 : -0.16)), hang);
    const yaw = wrapAngle(f.yaw - p.yaw);
    const knee = yaw * 0.55 + wrapAngle(this.face - p.yaw) * 0.45 + k * 0.28 * c;
    this.solve(l, to, v[4]!.set(Math.sin(knee), 0, Math.cos(knee)));
    const foot = euler(turn[l.c]!, -f.pitch + 0.5 * hang, yaw - k * restYaw(rig, s), 0);
    const toe = rig.toes[s];
    if (toe >= 0) {
      // 脚跟抬起来时脚趾还贴着地
      const flat = f.u < 0 ? 1 : 1 - smoothstep(0, 0.35, f.u);
      turn[toe]!.copy(foot).multiply(q[2]!.setFromAxisAngle(X, Math.min(0, f.pitch) * flat));
      pos[toe]!.copy(rig.rest[toe]!).sub(rig.rest[l.c]!).applyQuaternion(foot).add(pos[l.c]!);
    }
  }

  private arm(p: Pose, s: Side, beat: number, chest: Quaternion, c: number, hang: number): void {
    const { rig, turn, pos, walk, run } = this;
    const l = rig.arms[s];
    const h = rig.hands[s];
    const k = s === 0 ? 1 : -1;
    const from = pos[l.a]!;
    // 垂着、摆着
    const sw = -k * beat * (0.34 + 0.34 * run) * walk + 0.06 - 0.25 * c;
    const bend = 0.28 + 0.42 * walk + 0.75 * run + 0.35 * c;
    const wide = 0.2 + 0.05 * run + 0.9 * hang;
    const u = v[1]!.set(k * Math.sin(wide), -Math.cos(wide) * Math.cos(sw), Math.sin(sw)).applyQuaternion(q[2]!.copy(chest).slerp(IDENT, 0.45));
    const hinge = v[2]!.crossVectors(u, FWD).normalize();
    const fo = v[3]!.copy(u).applyAxisAngle(hinge, bend + 0.16 * Math.max(0, -k * beat) * walk);
    fo.x -= k * (0.1 + 0.18 * run);
    fo.normalize();
    const elbow = v[4]!.copy(from).addScaledVector(u, l.la);
    const wrist = v[5]!.copy(elbow).addScaledVector(fo, l.lb);
    const pole = v[6]!.copy(u).addScaledVector(fo, -1).normalize();
    // 手的朝向：平常跟着小臂，掌心朝里
    const rest = frame(q[3]!, fo, v[7]!.set(-k, -0.15, -0.35)).multiply(h.palmInv);
    let hand = rest;
    if (s === 1) {
      const lit = smoothstep(0, 1, p.lit) * (1 - hang);
      if (lit > 0) {
        // 手电顺着视线，掌心朝身子这边
        const cp = Math.cos(p.pitch);
        const aim = v[8]!.set(0, Math.sin(p.pitch), cp);
        const held = frame(q[4]!, aim, v[7]!.set(1, 0.25, -0.1)).multiply(h.gripInv);
        const lens = this.local(p, p.lens, v[9]!);
        lens.addScaledVector(aim, -TORCH_LENS).sub(v[10]!.copy(h.grip).applyQuaternion(held));
        wrist.lerp(lens, lit);
        pole.lerp(v[7]!.set(-0.62, -1, -0.45).normalize(), lit).normalize();
        hand = rest.slerp(held, lit);
      }
    } else if (this.reach > 0.01) {
      const r = smoothstep(0, 1, this.reach) * (1 - hang);
      const d = v[8]!.copy(this.wall).sub(from);
      d.y *= 0.55;
      d.normalize();
      const held = frame(q[4]!, d, v[7]!.set(-0.45, -1, 0)).multiply(h.palmInv);
      const at = v[9]!.copy(this.wall).sub(v[10]!.copy(h.tip).applyQuaternion(held));
      wrist.lerp(at, r);
      pole.lerp(v[7]!.set(0.8, -1, -0.2).normalize(), r).normalize();
      hand = rest.slerp(held, r);
    }
    this.solve(l, wrist, pole);
    // 前臂跟着手腕拧一半，袖口才不会拧成麻花
    const fore = turn[l.b]!;
    const dir = v[7]!.copy(rig.rest[l.c]!).sub(rig.rest[l.b]!).normalize();
    const rel = q[5]!.copy(fore).invert().multiply(hand);
    const tw = 2 * Math.atan2(rel.x * dir.x + rel.y * dir.y + rel.z * dir.z, rel.w);
    fore.multiply(q[6]!.setFromAxisAngle(dir, clamp(wrapAngle(tw), -2.4, 2.4) * 0.55));
    turn[l.c]!.copy(hand);

    // 手指：攥着、捏着、松着
    const fist = s === 1 ? 1 : 0;
    const pinch = s === 0 ? this.reach : 0;
    const axis = v[8]!.copy(h.h).cross(h.p).normalize();
    for (const g of h.fingers) {
      const j = g.joint;
      const up = rig.parent[j]!;
      pos[j]!.copy(rig.rest[j]!).sub(rig.rest[up]!).applyQuaternion(turn[up]!).add(pos[up]!);
      const open = [0.24, 0.34, 0.24][g.seg]!;
      const shut = [1.02, 1.32, 0.8][g.seg]!;
      const nip = [0.72, 0.8, 0.35][g.seg]!;
      let a = lerp(lerp(open, shut, fist), nip, pinch);
      if (g.thumb) {
        a = lerp(lerp([0.1, 0.12, 0.1][g.seg]!, [0.34, 0.3, 0.26][g.seg]!, fist), [0.42, 0.3, 0.2][g.seg]!, pinch);
        turn[j]!.copy(turn[up]!).multiply(q[6]!.setFromAxisAngle(h.close, a));
      } else turn[j]!.copy(turn[up]!).multiply(q[6]!.setFromAxisAngle(axis, a));
    }

    const grip = v[9]!.copy(h.grip).applyQuaternion(hand).add(pos[l.c]!);
    if (s === 1) {
      this.torch.pos.copy(grip);
      this.torch.dir.copy(h.axis).applyQuaternion(hand);
    } else {
      this.chalk.pos.copy(h.tip).applyQuaternion(hand).add(pos[l.c]!);
      this.chalk.dir.copy(h.h).applyQuaternion(hand);
    }
  }

  /** 两节的肢体够到 to，中间那个关节往 pole 那边撑 */
  private solve(l: Limb, to: Vector3, pole: Vector3): void {
    const { turn, pos } = this;
    const a = pos[l.a]!;
    const d = v[11]!.copy(to).sub(a);
    const len = clamp(d.length(), Math.abs(l.la - l.lb) + 0.02, (l.la + l.lb) * 0.998);
    d.normalize();
    const along = (l.la ** 2 - l.lb ** 2 + len * len) / (2 * len);
    const off = Math.sqrt(Math.max(1e-6, l.la ** 2 - along ** 2));
    const side = SIDE.copy(pole).addScaledVector(d, -pole.dot(d));
    if (side.lengthSq() < 1e-6) side.copy(FWD).addScaledVector(d, -d.z);
    side.normalize();
    const mid = pos[l.b]!.copy(a).addScaledVector(d, along).addScaledVector(side, off);
    const end = pos[l.c]!.copy(a).addScaledVector(d, len);
    const n = NORMAL.crossVectors(U.copy(mid).sub(a), F.copy(end).sub(mid));
    frame(turn[l.a]!, U, n).multiply(l.ra);
    frame(turn[l.b]!, F, n).multiply(l.rb);
  }

  /** 从胯往外，把没有单独算过的关节位置带出来 */
  private chain(): void {
    const { rig, turn, pos } = this;
    for (let i = 1; i < rig.names.length; i++) {
      const up = rig.parent[i]!;
      pos[i]!.copy(rig.rest[i]!).sub(rig.rest[up]!).applyQuaternion(turn[up]!).add(pos[up]!);
    }
  }

  private pack(): void {
    const { rig, turn, pos, dual } = this;
    for (let i = 0; i < rig.names.length; i++) {
      const r = turn[i]!;
      const m = v[0]!.copy(rig.rest[i]!).applyQuaternion(r).negate().add(pos[i]!);
      const o = i * 8;
      dual[o] = r.x;
      dual[o + 1] = r.y;
      dual[o + 2] = r.z;
      dual[o + 3] = r.w;
      dual[o + 4] = 0.5 * (m.x * r.w + m.y * r.z - m.z * r.y);
      dual[o + 5] = 0.5 * (-m.x * r.z + m.y * r.w + m.z * r.x);
      dual[o + 6] = 0.5 * (m.x * r.y - m.y * r.x + m.z * r.w);
      dual[o + 7] = -0.5 * (m.x * r.x + m.y * r.y + m.z * r.z);
    }
  }
}

const IDENT = new Quaternion();
const SIDE = new Vector3();
const NORMAL = new Vector3();
const U = new Vector3();
const F = new Vector3();

/** 模型原样站着时脚尖往外撇多少 */
function restYaw(rig: Rig, s: Side): number {
  const toe = rig.toes[s];
  if (toe < 0) return 0;
  const a = rig.rest[rig.legs[s].c]!;
  const b = rig.rest[toe]!;
  return Math.abs(Math.atan2(b.x - a.x, b.z - a.z));
}
