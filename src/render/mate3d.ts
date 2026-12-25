/**
 * 同伴：穿全身防护服的人。右手拿着手电，胸前别着摄像机，画记号时左手捏着粉笔。
 * 身体怎么动在 rig.ts，衣服和面罩怎么画在 suit.ts，这里把它们接到规则层的状态上。
 *
 * 要让人隔着大半个走廊也不会认错：它顶着天花板、浑身漆黑、没有任何亮的东西；
 * 人矮它一头，衣服是黄的，有自己颜色的带子、胸前的红灯和手电的光。
 */
import { BufferAttribute, BufferGeometry, Color, Group, Matrix3, Matrix4, Mesh, Quaternion, Vector3, Vector4, type Object3D, type RawShaderMaterial, type Texture } from 'three';
import { clamp01, damp, smoothstep } from '../core/math';
import type { Stroke } from '../sim/chalk';
import type { LevelPlan } from '../sim/level';
import type { Mate, Stage } from '../sim/stage';
import { torchOf } from './crewlight';
import { CREW_COLORS } from './looks';
import { glowMaterial, type Uniforms } from './materials';
import { Body, TORCH_LENS, type Pose } from './rig';
import { gearMaterial, suitMaterial, type SuitModel } from './suit';

/** 被抓以后多久看不见了 */
const GONE = 1.15;
/** 醒来后爬起来要多久 */
const RISE = 1.5;

type Paint = [color: string, gloss: number];

/** 小零件：一圈圈转出来的和倒了角的方盒，合成一块网格 */
class Kit {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly look: number[] = [];
  private readonly part: number[] = [];
  private readonly idx: number[] = [];

  private vertex(p: number[], n: number[], [color, gloss]: Paint, part: number): number {
    const c = new Color(color);
    this.pos.push(...p);
    this.nor.push(...n);
    this.look.push(Math.sqrt(c.r), Math.sqrt(c.g), Math.sqrt(c.b), gloss);
    this.part.push(part);
    return this.part.length - 1;
  }

  /** 绕 z 轴转一圈。每段首尾各算各的法线，棱角是硬的 */
  lathe(part: number, rings: [z: number, r: number, paint: Paint][], at: [number, number] = [0, 0], sides = 20): this {
    for (let i = 0; i + 1 < rings.length; i++) {
      const [z0, r0, paint] = rings[i]!;
      const [z1, r1] = rings[i + 1]!;
      const l = Math.hypot(z1 - z0, r1 - r0) || 1;
      const [nr, nz] = [(z1 - z0) / l, -(r1 - r0) / l];
      let base = 0;
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const n = [c * nr, s * nr, nz];
        const v = this.vertex([at[0] + c * r0, at[1] + s * r0, z0], n, paint, part);
        this.vertex([at[0] + c * r1, at[1] + s * r1, z1], n, paint, part);
        if (k === 0) base = v;
      }
      for (let k = 0; k < sides; k++) {
        const a = base + k * 2;
        this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    return this;
  }

  /** 方盒，前面那圈棱倒了角 */
  box(part: number, [x, y, z]: number[], [hx, hy, hz]: number[], bevel: number, paint: Paint): this {
    const ring = (k: number, zz: number) => [
      [x! - hx! + k, y! - hy! + k, zz],
      [x! + hx! - k, y! - hy! + k, zz],
      [x! + hx! - k, y! + hy! - k, zz],
      [x! - hx! + k, y! + hy! - k, zz],
    ];
    const loops = [ring(0, z! - hz!), ring(0, z! + hz! - bevel), ring(bevel, z! + hz!)];
    const quad = (a: number[], b: number[], c: number[], d: number[]) => {
      const n = new Vector3(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!).cross(new Vector3(d[0]! - a[0]!, d[1]! - a[1]!, d[2]! - a[2]!)).normalize().toArray();
      const v = [a, b, c, d].map((p) => this.vertex(p, n, paint, part));
      this.idx.push(v[0]!, v[1]!, v[2]!, v[0]!, v[2]!, v[3]!);
    };
    for (let l = 0; l + 1 < loops.length; l++) for (let k = 0; k < 4; k++) quad(loops[l]![k]!, loops[l]![(k + 1) % 4]!, loops[l + 1]![(k + 1) % 4]!, loops[l + 1]![k]!);
    quad(loops[2]![0]!, loops[2]![1]!, loops[2]![2]!, loops[2]![3]!);
    return this;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aLook', new BufferAttribute(new Float32Array(this.look), 4));
    g.setAttribute('aPart', new BufferAttribute(new Float32Array(this.part), 1));
    g.setIndex(this.idx);
    return g;
  }
}

/** 手电：握把、滚花、灯头、玻璃。粉笔。胸前的小摄像机 */
function gear(): BufferGeometry {
  const metal: Paint = ['#3c3f42', 0.62];
  const dark: Paint = ['#1c1d1f', 0.35];
  const L = TORCH_LENS;
  const rib: [number, number, Paint][] = [];
  for (let i = 0; i < 7; i++) rib.push([-0.052 + i * 0.013, 0.0162, dark], [-0.046 + i * 0.013, 0.0162, dark], [-0.0455 + i * 0.013, 0.0148, dark], [-0.0395 + i * 0.013, 0.0148, dark]);
  return new Kit()
    .lathe(0, [[-0.098, 0, metal], [-0.098, 0.013, metal], [-0.094, 0.0165, metal], [-0.06, 0.0165, metal], [-0.056, 0.0155, dark], ...rib, [0.04, 0.0158, metal], [0.062, 0.0165, metal], [0.084, 0.0255, metal], [0.09, 0.0268, metal], [L - 0.004, 0.0268, metal], [L, 0.0252, metal], [L, 0.0222, metal], [L - 0.006, 0.0215, ['#d8d4c8', -0.9]], [L - 0.007, 0, ['#d8d4c8', -0.9]]])
    .lathe(1, [[-0.068, 0, ['#ffffff', 0]], [-0.068, 0.0052, ['#ffffff', 0]], [-0.002, 0.0055, ['#ffffff', 0]], [0, 0.0032, ['#ffffff', 0]], [0, 0, ['#ffffff', 0]]], [0, 0], 10)
    .box(2, [0, 0, 0.012], [0.021, 0.031, 0.014], 0.004, ['#17181a', 0.45])
    .box(2, [0, -0.041, 0.006], [0.012, 0.012, 0.008], 0.002, ['#17181a', 0.25])
    .lathe(2, [[0.024, 0.0135, metal], [0.033, 0.0135, metal], [0.034, 0.0115, metal], [0.031, 0.0105, ['#08090c', 0.95]], [0.032, 0, ['#08090c', 0.95]]], [0, 0.009], 18)
    .lathe(2, [[0.025, 0.0032, ['#5a0c08', 0.5]], [0.0275, 0.0026, ['#5a0c08', 0.5]], [0.028, 0, ['#5a0c08', 0.5]]], [0.011, -0.017], 8)
    .build();
}

const FWD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);

/** 四个人共用的东西：模型在胸前哪儿凸出来、脸在哪儿 */
class Shape {
  readonly gear = gear();
  readonly chest: number;
  readonly cam = new Vector3();
  readonly face = new Vector3();

  constructor(readonly model: SuitModel) {
    const { rig, geometry } = model;
    this.chest = rig.spine[rig.spine.length - 1] ?? 0;
    const head = rig.rest[rig.at('head')]!;
    const top = geometry.attributes.position!;
    let high = 0;
    for (let i = 0; i < top.count; i++) high = Math.max(high, top.getY(i));
    // 摄像机别在右肩的背带上，贴着衣服的最外面
    const y = high * 0.765;
    const x = -high * 0.083;
    let front = -1;
    let brow = -1;
    for (let i = 0; i < top.count; i++) {
      if (Math.hypot(top.getX(i) - x, top.getY(i) - y) < 0.035) front = Math.max(front, top.getZ(i));
      if (Math.abs(top.getX(i)) < 0.05 && Math.abs(top.getY(i) - high * 0.93) < 0.03) brow = Math.max(brow, top.getZ(i));
    }
    this.cam.set(x, y, front < 0 ? 0.14 : front);
    this.face.set(head.x, high * 0.918, (brow < 0 ? 0.12 : brow) - 0.125);
  }

  dispose(): void {
    this.gear.dispose();
  }
}

/** 一个人 */
class Figure {
  readonly root: Mesh;
  private readonly body: Body;
  private readonly mat: RawShaderMaterial;
  private readonly kit: Mesh;
  private readonly kitMat: RawShaderMaterial;
  private readonly glow = glowMaterial();
  private readonly tally = glowMaterial();
  private readonly flare: Mesh;
  private readonly dot: Mesh;
  private readonly room = new Vector4();
  private readonly lens = new Vector4(3.4, 2.9, 2.1, 0);
  private readonly lamps = [new Vector4(), new Vector4(), new Vector4()];
  private readonly eye = new Vector3();
  private readonly beam = new Vector3();
  private readonly turned = new Matrix3();
  private readonly fade = { value: 1 };
  private readonly parts = [new Matrix4(), new Matrix4(), new Matrix4()];
  private readonly pose: Pose = { x: 0, z: 0, yaw: 0, pitch: 0, crouch: 0, stride: 0, speed: 0, lit: 0, lens: new Vector3(), wall: null, back: 0, caught: -1, rise: 1 };
  private readonly wall = new Vector3();
  private stroke: Stroke | null = null;
  /** 记到第几个点了；-1 是还没看过 */
  private inked = -1;
  private drew = 9;
  private downT = -1;
  private upT = RISE;
  private back = 0;
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly q2 = new Quaternion();

  constructor(
    shared: Uniforms,
    readonly shape: Shape,
    readonly slot: number,
    quad: BufferGeometry,
  ) {
    const { model } = shape;
    this.body = new Body(model.rig);
    const c = new Color(CREW_COLORS[slot]!.suit);
    const tint = { value: new Vector3(c.r, c.g, c.b) };
    const own = { uRoom: { value: this.room }, uFade: this.fade };
    this.mat = suitMaterial(shared, { ...own, uTint: tint, uDq: { value: this.body.dual }, uLamps: { value: this.lamps }, uEye: { value: this.eye }, uBeam: { value: this.beam }, uHead: { value: this.turned }, uFace: { value: new Vector4(shape.face.x, shape.face.y, shape.face.z, slot * 0.37) } }, model);
    this.kitMat = gearMaterial(shared, { ...own, uTint: { value: new Vector3(...CREW_COLORS[slot]!.chalk) }, uLens: { value: this.lens }, uPart: { value: this.parts } });
    this.root = new Mesh(model.geometry, this.mat);
    this.kit = new Mesh(shape.gear, this.kitMat);
    this.kit.frustumCulled = false;
    this.flare = new Mesh(quad, this.glow);
    this.dot = new Mesh(quad, this.tally);
    this.flare.renderOrder = this.dot.renderOrder = 6;
    this.hide();
  }

  get all(): Object3D[] {
    return [this.root, this.kit, this.flare, this.dot];
  }

  hide(): void {
    for (const o of this.all) o.visible = false;
    this.downT = -1;
    this.upT = RISE;
  }

  update(m: Mate, sim: Stage, cam: Vector3, torch: { pos: Vector4; dir: Vector4 } | null, lit: number, dt: number, time: number): void {
    const { body, pose, v, w, q } = this;
    if (m.down) this.downT = this.downT < 0 ? 0 : this.downT + dt;
    else if (this.downT >= 0) {
      this.downT = -1;
      this.upT = 0;
    } else this.upT = Math.min(RISE, this.upT + dt);
    this.fade.value = this.downT < 0 ? 1 : 1 - smoothstep(0.45, GONE, this.downT);
    const on = this.fade.value > 0;
    this.root.visible = this.kit.visible = this.dot.visible = on;
    if (!on) {
      this.flare.visible = false;
      return;
    }

    // ———— 姿势 ————
    this.back = damp(this.back, m.back ? 1 : 0, 11, dt);
    Object.assign(pose, { x: m.x, z: m.z, yaw: m.yaw, pitch: m.pitch, crouch: m.crouch, stride: m.stride, speed: m.speed, lit: lit * smoothstep(0.55, 1, this.upT / RISE), back: this.back, caught: this.downT, rise: this.upT / RISE });
    if (torch) pose.lens.set(torch.pos.x, torch.pos.y, torch.pos.z);
    else torchOf(m, sim.plan.occ, pose.lens, w);
    pose.wall = this.drawing(m, sim, dt);
    body.update(pose, dt);
    const [l, r] = [body.foot(0), body.foot(1)];
    (this.mat.uniforms.uFeet!.value as Vector4[])[this.slot]!.set(l.x - Math.sin(l.yaw) * 0.07, l.z - Math.cos(l.yaw) * 0.07, r.x - Math.sin(r.yaw) * 0.07, r.z - Math.cos(r.yaw) * 0.07);
    this.root.position.set(m.x, 0, m.z);
    this.root.rotation.y = m.yaw + Math.PI;
    this.root.updateMatrixWorld(true);
    const world = this.root.matrixWorld;

    // ———— 手里和身上的东西 ————
    const put = (i: number, at: Vector3, turn: Quaternion, scale = 1) => this.parts[i]!.compose(at, turn, w.setScalar(scale)).premultiply(world);
    put(0, body.torch.pos, q.setFromUnitVectors(FWD, body.torch.dir));
    put(1, body.chalk.pos, q.setFromUnitVectors(FWD, body.chalk.dir), body.drawing > 0.2 ? 1 : 0);
    const { chest, cam: clip } = this.shape;
    const spin = body.turn[chest]!;
    v.copy(clip).sub(body.rig.rest[chest]!).applyQuaternion(spin).add(body.pos[chest]!);
    put(2, v, q.copy(spin).multiply(this.q2.setFromAxisAngle(UP, -0.12)));
    this.lens.w = lit;

    // ———— 面罩：把镜头和手电搬到头的坐标里 ————
    const head = body.rig.at('head');
    this.turned.setFromMatrix4(this.m.makeRotationFromQuaternion(q.setFromAxisAngle(UP, this.root.rotation.y).multiply(body.turn[head]!)));
    q.copy(body.turn[head]!).invert();
    const into = (out: Vector3, from: Vector3) => this.root.worldToLocal(out.copy(from)).sub(body.pos[head]!).applyQuaternion(q).add(body.rig.rest[head]!);
    into(this.eye, cam);
    into(this.beam, this.mat.uniforms.uFlashPos!.value as Vector3);
    nearLamps(sim, m.x, m.z, this.lamps);

    const cab = sim.arrival.inside(m.x, m.z) ? sim.arrival : sim.exit.inside(m.x, m.z) ? sim.exit : null;
    if (cab) {
      const p = cab.frame.world(0, 1.08);
      this.room.set(p.x, 2.3, p.z, Math.max(0.02, cab.lamp));
    } else this.room.w = 0;

    // ———— 胸前摄像机的红灯 ————
    v.set(0.011, -0.017, 0.03).applyMatrix4(this.parts[2]!);
    w.set(0, 0, 1).transformDirection(this.parts[2]!);
    const far = v.distanceTo(cam);
    const facing = smoothstep(-0.1, 0.5, (w.x * (cam.x - v.x) + w.y * (cam.y - v.y) + w.z * (cam.z - v.z)) / (far || 1));
    this.dot.position.copy(v);
    this.dot.lookAt(cam);
    this.dot.scale.setScalar(0.045 + 0.011 * Math.min(16, far));
    this.dot.visible = facing > 0.01;
    (this.tally.uniforms.uColor!.value as Vector3).set(5, 0.35, 0.18).multiplyScalar(facing * this.fade.value * (Math.sin(time * 5) > -0.6 ? 1 : 0.35));

    // ———— 手电的光头：正对着你的时候最亮 ————
    this.flare.visible = lit > 0.02;
    if (this.flare.visible) {
      w.copy(body.torch.dir).transformDirection(world);
      v.set(0, 0, TORCH_LENS + 0.004).applyMatrix4(this.parts[0]!);
      const l = v.distanceTo(cam) || 1;
      const a = clamp01(((cam.x - v.x) * w.x + (cam.y - v.y) * w.y + (cam.z - v.z) * w.z) / l);
      const g = 0.12 + 1.2 * a ** 3 + 13 * a ** 40;
      this.flare.position.copy(v).addScaledVector(w, 0.02);
      this.flare.lookAt(cam);
      this.flare.scale.setScalar(0.12 + 0.55 * a ** 6 + 0.035 * Math.min(18, l) * a ** 12);
      (this.glow.uniforms.uColor!.value as Vector3).set(4.6, 3.9, 2.7).multiplyScalar(lit * g);
    }
  }

  /** 他正在画的那一笔画到哪儿了 */
  private drawing(m: Mate, sim: Stage, dt: number): Vector3 | null {
    const { strokes } = sim.chalk;
    let s: Stroke | null = null;
    for (let i = strokes.length - 1; i >= 0 && i > strokes.length - 40; i--)
      if ((strokes[i]!.by ?? 0) === m.slot) {
        s = strokes[i]!;
        break;
      }
    this.drew += dt;
    if (s !== this.stroke || (s && s.pts.length !== this.inked)) {
      // 刚看见他时墙上早就有的不算
      if (this.inked >= 0 && s && (s !== this.stroke || s.pts.length > this.inked)) this.drew = 0;
      this.stroke = s;
      this.inked = s?.pts.length ?? 0;
    }
    if (!s) this.inked = 0;
    if (!s || this.drew > 0.32) return null;
    const u = s.pts[s.pts.length - 2]! / 100;
    const y = s.pts[s.pts.length - 1]! / 100;
    const flat = s.n === 0 || s.n === 2;
    this.wall.set(flat ? u : s.p / 100, y, flat ? s.p / 100 : u);
    return Math.hypot(this.wall.x - m.x, this.wall.z - m.z) < 2.6 ? this.wall : null;
  }

  dispose(): void {
    for (const m of [this.mat, this.kitMat, this.glow, this.tally]) m.dispose();
  }
}

/** 离他最近的三盏灯，面罩上映得出来 */
function nearLamps(sim: Stage, x: number, z: number, out: Vector4[]): void {
  const plan: LevelPlan = sim.plan;
  const g = plan.grid;
  const c = g.cellAt(x, z);
  const best = [99, 99, 99];
  for (const o of out) o.set(0, 0, 0, 0);
  for (let j = Math.max(0, g.cy(c) - 2); j <= Math.min(g.h - 1, g.cy(c) + 2); j++)
    for (let i = Math.max(0, g.cx(c) - 2); i <= Math.min(g.w - 1, g.cx(c) + 2); i++) {
      const k = plan.lampAt[g.idx(i, j)]!;
      const on = k < 0 ? 0 : sim.lamps.level[k]!;
      if (on < 0.03) continue;
      const l = plan.lamps[k]!;
      const d = Math.hypot(l.x - x, l.z - z);
      const at = best.findIndex((b) => d < b);
      if (at < 0 || !plan.occ.clear(x, z, l.x, l.z)) continue;
      best.splice(at, 0, d);
      out.splice(at, 0, out.pop()!.set(l.x, l.z, l.alongX ? 1 : 0, on));
      best.length = 3;
    }
}

export class Crew3D {
  readonly group = new Group();
  private all: Figure[] = [];
  private shape: Shape | null = null;
  private readonly quad = new BufferGeometry();

  constructor(private readonly shared: Uniforms) {
    this.quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    this.quad.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    this.quad.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    this.quad.setIndex([0, 1, 2, 0, 2, 3]);
  }

  /** 模型下载好了：四个人各做一份 */
  dress(model: SuitModel): void {
    if (this.shape) return;
    this.shape = new Shape(model);
    this.all = CREW_COLORS.map((_, i) => new Figure(this.shared, this.shape!, i, this.quad));
    for (const f of this.all) this.group.add(...f.all);
  }

  get textures(): Texture[] {
    const m = this.shape?.model;
    return m ? [m.color, m.orm, m.normal, m.faces] : [];
  }

  /** 编译着色器时要让它们都露个面 */
  show(on: boolean): void {
    for (const f of this.all) for (const o of f.all) o.visible = on;
  }

  update(sim: Stage, mates: readonly Mate[], cam: Vector3, level: readonly number[], dt: number, time: number): void {
    const n = this.shared.uMateN!.value as number;
    const of = this.shared.uMateOf!.value as number[];
    const pos = this.shared.uMatePos!.value as Vector4[];
    const dir = this.shared.uMateDir!.value as Vector4[];
    for (const [slot, f] of this.all.entries()) {
      const m = mates.find((k) => k.slot === slot);
      if (!m) {
        f.hide();
        continue;
      }
      let row = -1;
      for (let i = 0; i < n; i++) if (of[i] === slot) row = i;
      f.update(m, sim, cam, row >= 0 ? { pos: pos[row]!, dir: dir[row]! } : null, level[slot]!, dt, time);
    }
  }

  /** 模型本身留着，下一局接着用 */
  dispose(): void {
    for (const f of this.all) f.dispose();
    this.shape?.dispose();
    this.quad.dispose();
  }
}
