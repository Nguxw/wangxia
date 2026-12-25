/** 把规则层的状态画出来。每帧：灯光格 → 场景 → 后期。 */
import { Frustum, LinearSRGBColorSpace, Matrix4, NoToneMapping, PerspectiveCamera, Scene, Vector3, Vector4, WebGLRenderer } from 'three';
import { clamp, clamp01, damp, lerp, smoothstep } from '../core/math';
import { ROOM_H } from '../sim/grid';
import type { Stage } from '../sim/stage';
import { Chalk3D } from './chalk3d';
import { CrewLight } from './crewlight';
import { createEaterLook, type EntityLook } from './eater3d';
import { Lift3D } from './lift3d';
import { LightGrid } from './lightgrid';
import { Crew3D } from './mate3d';
import { sharedUniforms, type Uniforms } from './materials';
import { Osd } from './osd';
import { Post } from './post';
import { Props3D } from './props3d';
import { loadSuit } from './suit';
import { bakeTextures, type TextureSet } from './textures';
import { WorldMesh } from './world';

export interface ViewOptions {
  tape: 0 | 1 | 2;
  quality: 'auto' | 'low' | 'high';
  touch: boolean;
}

export interface Look {
  yaw: number;
  pitch: number;
  /** 回头看，0..1 */
  back: number;
}

/** 每帧可能要换掉的东西 */
export interface Shot {
  /** 被抓的那一下：把它摆在镜头转过去看得见的地方，不动规则层里的它 */
  eater?: { x: number; z: number } | null;
}

const FOV = 63;

export class View {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(FOV, 16 / 9, 0.05, 90);
  readonly osd = new Osd();
  readonly post: Post;
  private scene = new Scene();
  private tex: TextureSet | null = null;
  private grid: LightGrid | null = null;
  private world: WorldMesh | null = null;
  private lifts: Lift3D[] = [];
  private props: Props3D | null = null;
  private chalk: Chalk3D | null = null;
  private eater: EntityLook | null = null;
  /** 只有联机才有 */
  private crewLight: CrewLight | null = null;
  private crew: Crew3D | null = null;
  private u: Uniforms = {};
  private readonly frustum = new Frustum();
  private readonly pv = new Matrix4();
  private readonly flashDir = new Vector3(0, 0, -1);
  private readonly tmp = new Vector3();
  private readonly right = new Vector3();
  private readonly dark = new Vector4();
  private exposure = 1;
  private bob = 0;
  private bobAmp = 0;
  private roll = 0;
  private fovKick = 0;
  private jolt = 0;
  private lastSteps = 0;
  private lightOn = 0;
  private w = 0;
  private h = 0;
  /** 内部渲染比例，掉帧时自动降 */
  scale = 1;
  private slow = 0;
  private frames = 0;
  time = 0;
  /** 给外部用：画面错位 */
  glitch = 0;
  fade = 1;
  drawInfo = { calls: 0, tris: 0, ms: 0 };

  constructor(
    readonly canvas: HTMLCanvasElement,
    private o: ViewOptions,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.post = new Post(this.osd.texture);
  }

  setOptions(o: ViewOptions): void {
    const q = o.quality !== this.o.quality;
    this.o = o;
    if (q) {
      this.scale = 1;
      this.w = 0;
    }
  }

  private get low(): boolean {
    return this.o.quality === 'low' || (this.o.quality === 'auto' && this.o.touch);
  }

  /** 建一层。返回一个函数，反复调用直到返回 1 */
  load(sim: Stage, crew = false): () => number {
    this.unload();
    this.tex ??= bakeTextures(this.renderer, this.low ? 512 : 1024);
    const grid = new LightGrid(sim.plan, this.low ? 4 : 6, crew);
    this.grid = grid;
    this.crewLight = crew ? new CrewLight(!this.low) : null;
    this.u = sharedUniforms(grid, this.tex, this.crewLight?.uniforms);
    this.post.attach(this.u, this.low);
    const scene = new Scene();
    this.scene = scene;
    scene.matrixAutoUpdate = false;
    this.world = new WorldMesh(sim.plan, this.u, this.tex);
    this.props = new Props3D(sim.plan, this.u);
    this.lifts = [new Lift3D(sim.arrival, this.u, { sheet: true }), new Lift3D(sim.exit, this.u, { sheet: false })];
    this.chalk = new Chalk3D(this.u, sim.plan.marks, crew ? 4 : 1);
    this.crew = crew ? new Crew3D(this.u) : null;
    if (this.crew) scene.add(this.crew.group);
    this.eater = createEaterLook(this.u);
    scene.add(this.world.group, this.props.group, this.chalk.group, this.eater.object, ...this.lifts.map((l) => l.group));
    this.exposure = 1;
    const batch = this.low ? 40 : 160;
    if (!this.crew) return () => grid.bake(this.renderer, batch);
    // 联机要等同伴的模型下载好；网不好就先进去，下载好了再出现
    const until = performance.now() + 20000;
    const { crew: team } = this;
    let dressed = false;
    const dress = (): void => {
      loadSuit(this.low).then(
        (m) => {
          if (this.crew !== team) return;
          team.dress(m);
          for (const t of team.textures) this.renderer.initTexture(t);
          dressed = true;
        },
        () => setTimeout(() => this.crew === team && dress(), 3000),
      );
    };
    dress();
    return () => {
      const k = grid.bake(this.renderer, batch);
      return dressed || performance.now() > until ? k : Math.min(0.97, k);
    };
  }

  /** 联机的模型提前下载，进了房间就不用等 */
  expectCrew(): void {
    loadSuit(this.low).catch(() => {});
  }

  /** 加载时就把所有着色器编译好，免得它第一次出现时卡住 */
  warm(): void {
    this.crew?.show(true);
    this.renderer.setRenderTarget(this.post.scene);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.crew?.show(false);
  }

  unload(): void {
    this.grid?.dispose();
    this.world?.dispose();
    this.props?.dispose();
    this.chalk?.dispose();
    this.eater?.dispose();
    this.crew?.dispose();
    this.crewLight?.dispose();
    this.crew = null;
    this.crewLight = null;
    for (const l of this.lifts) l.dispose();
    this.lifts = [];
    this.grid = null;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    const maxH = this.low ? 720 : 1080;
    const k = Math.min(dpr, maxH / Math.min(cssW, cssH));
    const dw = Math.max(16, Math.round(cssW * k));
    const dh = Math.max(16, Math.round(cssH * k));
    const target = (this.low ? 460 : this.o.quality === 'high' ? 1000 : 800) * this.scale;
    const s = Math.min(1, target / Math.min(dw, dh));
    const w = Math.max(16, Math.round(dw * s));
    const h = Math.max(16, Math.round(dh * s));
    if (w === this.w && h === this.h && this.canvas.width === dw && this.canvas.height === dh) return;
    this.w = w;
    this.h = h;
    this.renderer.setSize(dw, dh, false);
    this.post.resize(this.renderer, w, h, dw, dh, this.low ? 2 : 4, this.low);
    this.osd.resize(dw / dh);
    this.camera.aspect = dw / dh;
  }

  /** 连续掉帧就把内部分辨率降一档 */
  watch(frameMs: number): boolean {
    this.frames++;
    if (this.frames < 90 || frameMs > 200) return false;
    this.slow = damp(this.slow, frameMs > 21 ? 1 : 0, 1.2, frameMs / 1000);
    if (this.slow > 0.75 && this.scale > 0.55) {
      this.scale *= 0.85;
      this.slow = 0;
      this.frames = 0;
      return true;
    }
    return false;
  }

  render(sim: Stage, look: Look, alpha: { x: number; z: number; eye: number }, dt: number, shot: Shot = {}): void {
    const { grid } = this;
    if (!grid || !this.w) return;
    const t0 = performance.now();
    this.time += dt;
    const p = sim.player;
    const speed = p.speed;

    // —— 摄像机：跟着脚步晃，手持的抖 ——
    this.bob = p.stride * Math.PI;
    const run = p.running ? 1 : 0;
    this.bobAmp = damp(this.bobAmp, clamp01(speed / 2.2) * (0.026 + 0.038 * run) * (1 - 0.5 * p.crouch), 7, dt);
    this.fovKick = damp(this.fovKick, run * clamp01(speed / 4) * 6, 4, dt);
    const shakeFrom = sim.arrival.inside(p.x, p.z) ? sim.arrival.motion : sim.exit.inside(p.x, p.z) ? sim.exit.motion : 0;
    const t = this.time;
    const hx = Math.sin(t * 0.83) * 0.0035 + Math.sin(t * 1.97 + 1) * 0.0018;
    const hy = Math.sin(t * 0.61 + 2) * 0.003 + Math.sin(t * 2.31) * 0.0014;
    const jx = shakeFrom * (Math.sin(t * 37) * 0.0011 + Math.sin(t * 23.7) * 0.0014);
    const tired = p.exhausted ? 1 : 0;
    const cam = this.camera;
    const down = -Math.abs(Math.cos(this.bob)) * this.bobAmp * 1.25;
    const side = Math.sin(this.bob) * this.bobAmp * 0.55;
    const yaw = look.yaw + look.back * Math.PI + hx + Math.sin(this.bob) * this.bobAmp * 0.12;
    const pitch = look.pitch * (1 - look.back * 0.8) + hy + jx + Math.sin(t * 2.6) * 0.006 * tired + Math.cos(this.bob * 2) * this.bobAmp * 0.12;
    this.roll = damp(this.roll, Math.sin(this.bob) * this.bobAmp * 0.2, 12, dt);
    const caught = sim.scene === 'blackout' ? sim.sceneT : -1;
    if (caught >= 0) this.roll += smoothstep(0.35, 1.2, caught) * 0.09;
    const rx = Math.cos(look.yaw);
    const rz = -Math.sin(look.yaw);
    cam.position.set(alpha.x + rx * side, alpha.eye + down - (caught >= 0 ? smoothstep(0.3, 1.2, caught) * 0.3 : 0) + jx * 1.5, alpha.z + rz * side);
    cam.rotation.set(pitch, yaw, this.roll, 'YXZ');
    // 竖屏时把视角放宽，不然什么都看不见
    const vfov = cam.aspect < 1 ? FOV + 14 : cam.aspect < 1.4 ? FOV + 6 : FOV;
    cam.fov = vfov + this.fovKick;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv);

    const u = this.u;
    (u.uCam!.value as Vector3).copy(cam.position);
    u.uTime!.value = t;

    // —— 手电：比视线慢半拍 ——
    this.lightOn = sim.flashlight ? Math.min(1, this.lightOn + dt * 14) : Math.max(0, this.lightOn - dt * 22);
    cam.getWorldDirection(this.tmp);
    // 手在右下方，光往中间收一点，三四米外正好落在画面中心
    this.tmp.addScaledVector(this.right.setFromMatrixColumn(cam.matrixWorld, 0), -0.045).addScaledVector(this.right.setFromMatrixColumn(cam.matrixWorld, 1), 0.05).normalize();
    this.flashDir.lerp(this.tmp, 1 - Math.exp(-13 * dt)).normalize();
    const fp = u.uFlashPos!.value as Vector3;
    fp.set(0.17, -0.2, 0).applyMatrix4(cam.matrixWorld);
    (u.uFlashDir!.value as Vector3).copy(this.flashDir);
    const near = sim.eater.present ? Math.hypot(sim.eater.x - p.x, sim.eater.z - p.z) : 99;
    let beam = this.lightOn * (0.35 + 0.65 * smoothstep(0, 0.22, sim.progress.battery));
    if (sim.progress.battery < 0.12 && Math.sin(t * 31) + Math.sin(t * 13.3) > 1.1) beam *= 0.35;
    if (near < 9 && Math.sin(t * 47) + Math.sin(t * 19) > 0.9) beam *= 0.4;
    (u.uFlashColor!.value as Vector3).set(4.6, 3.9, 2.7).multiplyScalar(beam);

    // 手电打在哪儿，那儿的反弹光也要亮
    let flashNear = 0;
    if (beam > 0.01) {
      const flat = Math.hypot(this.flashDir.x, this.flashDir.z) || 1e-3;
      let d = sim.plan.occ.raycast(fp.x, fp.z, this.flashDir.x, this.flashDir.z, 14);
      const vy = this.flashDir.y / flat;
      if (vy < 0) d = Math.min(d, fp.y / -vy);
      else if (vy > 0) d = Math.min(d, (ROOM_H - fp.y) / vy);
      flashNear = (beam * 1.05) / (0.75 + d * d * 0.55);
      if (this.crew) flashNear = Math.max(flashNear, beam * this.onMate(sim, fp, d));
      const bx = fp.x + (this.flashDir.x / flat) * Math.max(0.2, d - 0.35);
      const bz = fp.z + (this.flashDir.z / flat) * Math.max(0.2, d - 0.35);
      grid.spot.set(bx, bz, 0.7 + d * 0.16, (beam * 2.6) / (1 + d * d * 0.05));
    } else grid.spot.w = 0;
    // 开着门的轿厢也往外漏光
    const l = sim.exit.door > 0.02 ? sim.exit : sim.arrival;
    const outside = l.frame.world(0, -0.5);
    grid.spot2.set(outside.x, outside.z, 0.8, l.door * l.lamp * 0.35);

    // —— 实体 ——
    const e = shot.eater ? { ...sim.eater, ...shot.eater, present: true } : sim.eater;
    if (e.steps !== this.lastSteps) {
      this.lastSteps = e.steps;
      this.jolt = 1;
    }
    this.jolt = Math.max(0, this.jolt - dt * 5);
    this.dark.set(e.x, e.z, 3.4, damp(this.dark.w, !e.present ? 0 : caught >= 0 ? 0.45 : 0.93, 9, dt));
    if (e.present && this.dark.w < 0.45) this.dark.w = 0.45;
    (u.uEater!.value as Vector4).copy(this.dark);

    // —— 同伴 ——
    if (this.crewLight) {
      this.crewLight.update(sim, sim.mates, grid, dt);
      this.crew!.update(sim, sim.mates, cam.position, this.crewLight.level, dt, t);
    }

    // —— 灯 ——
    this.world!.setLamps(sim.lamps.level);
    grid.update(this.renderer, sim.lamps.level, this.frustum, this.dark, this.low ? 3 : 5);
    u.uBounce!.value = grid.bounce;

    // —— 自动曝光 ——
    const seen = this.meter(sim, cam.position, this.tmp) + flashNear + 0.05 * beam + (this.crewLight ? this.mateGlare(sim, cam.position) : 0);
    const want = clamp(0.92 / (seen + 0.34), 0.55, 3.2);
    this.exposure = damp(this.exposure, want, want > this.exposure ? 1.1 : 4.5, dt);

    this.props!.update(dt, { taken: sim.progress.items, fuseIn: sim.progress.fuseIn, power: sim.progress.power });
    for (const k of this.lifts) k.update(t);
    this.chalk!.sync(sim.chalk);
    this.eater!.update({ visible: e.present, x: e.x, z: e.z, steps: e.steps, jolt: this.jolt, stoop: caught >= 0 ? smoothstep(0.05, 0.6, caught) : 0 }, cam, cam.position, t);

    const r = this.renderer;
    r.setRenderTarget(this.post.scene);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(this.scene, cam);

    const tape = [0, 0.45, 1][this.o.tape]!;
    this.osd.draw(sim.clock, sim.progress.battery, sim.flashlight, t);
    this.post.render(r, cam, { time: t, dt, exposure: this.exposure, tape, glitch: this.glitch, gain: clamp01((this.exposure - 0.5) / 1.6), fade: this.fade });
    this.drawInfo = { calls: r.info.render.calls, tris: r.info.render.triangles, ms: performance.now() - t0 };
    r.info.reset();
  }

  /** 手电正打在同伴身上：衣服比墙亮，曝光得跟着收 */
  private onMate(sim: Stage, from: Vector3, wall: number): number {
    let most = 0;
    const f = this.flashDir;
    for (const m of sim.mates) {
      if (m.down) continue;
      const dx = m.x - from.x;
      const dz = m.z - from.z;
      const l = Math.hypot(dx, dz) || 1;
      if (l > wall + 0.5) continue;
      const off = Math.acos(clamp((dx * f.x + dz * f.z) / (l * (Math.hypot(f.x, f.z) || 1)), -1, 1)) * l;
      most = Math.max(most, (0.95 * smoothstep(0.75, 0.15, off)) / (0.75 + l * l * 0.55));
    }
    return most;
  }

  /** 镜头正对着的地方，同伴的手电照得多亮 */
  private mateGlare(sim: Stage, c: Vector3): number {
    const dir = this.camera.getWorldDirection(this.tmp);
    const d = Math.max(0, sim.plan.occ.raycast(c.x, c.z, dir.x, dir.z, 9) - 0.3);
    const f = Math.hypot(dir.x, dir.z) || 1;
    return this.crewLight!.at(c.x + (dir.x / f) * d, Math.min(2.6, Math.max(0, c.y + (dir.y / f) * d)), c.z + (dir.z / f) * d, sim.plan.occ);
  }

  /** 世界里的一点在画面的哪儿：0..1，左上角是原点；在身后返回 null */
  place(x: number, y: number, z: number): { x: number; y: number } | null {
    const v = this.tmp.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
    if (v.z > -0.2) return null;
    v.applyMatrix4(this.camera.projectionMatrix);
    return { x: v.x * 0.5 + 0.5, y: 0.5 - v.y * 0.5 };
  }

  /** 估一下镜头前有多亮：脚下和前方各取一点 */
  private meter(sim: Stage, c: Vector3, dir: Vector3): number {
    if (sim.plan.zone[sim.playerCell] === 3) {
      const l = sim.arrival.inside(c.x, c.z) ? sim.arrival : sim.exit;
      return lerp(l.lamp * 0.62, this.probe(sim, c.x, c.z) * 0.6 + 0.2, l.door * 0.5);
    }
    const f = Math.hypot(dir.x, dir.z) || 1;
    const d = Math.max(0, sim.plan.occ.raycast(c.x, c.z, dir.x, dir.z, 5) - 0.4);
    return this.probe(sim, c.x, c.z) * 0.4 + this.probe(sim, c.x + (dir.x / f) * d, c.z + (dir.z / f) * d) * 0.6;
  }

  private probe(sim: Stage, x: number, z: number): number {
    const g = sim.plan.grid;
    const cell = g.cellAt(x, z);
    const cx = g.cx(cell);
    const cy = g.cy(cell);
    let e = 0;
    for (let y = Math.max(0, cy - 2); y <= Math.min(g.h - 1, cy + 2); y++)
      for (let k = Math.max(0, cx - 2); k <= Math.min(g.w - 1, cx + 2); k++) {
        const i = sim.plan.lampAt[g.idx(k, y)]!;
        if (i < 0) continue;
        const v = sim.lamps.level[i]!;
        if (v < 0.02) continue;
        const l = sim.plan.lamps[i]!;
        const r2 = (l.x - x) ** 2 + (l.z - z) ** 2;
        const w = (7.29 / (r2 + 7.29)) ** 2;
        if (w * v < 0.02 || !sim.plan.occ.clear(x, z, l.x, l.z)) continue;
        e += w * v;
      }
    return e;
  }

  dispose(): void {
    this.unload();
    this.tex?.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
