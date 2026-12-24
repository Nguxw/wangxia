/**
 * 第一层的全部规则：开场电梯、目标、导演、实体、被抓、离开。
 * 不碰 DOM 也不碰 WebGL，测试和机器人直接跑它。
 */
import { Rng } from '../core/rng';
import { clamp, damp } from '../core/math';
import { ChalkBook, raycastWalls, type Stroke, type WallHit, CHALK } from './chalk';
import { EATER, LampEater, type EaterEvent, type PlayerView } from './eater';
import { distanceField, findPath, passable } from './grid';
import { Lamps } from './lamps';
import type { LevelPlan } from './level';
import { buildLevel1 } from './level1';
import { Lift, cabSolids } from './lift';
import { Collider, PLAYER, Player } from './player';

export type Phase = 'intro' | 'play' | 'blackout' | 'leaving' | 'done';

export interface SimInput {
  forward: number;
  strafe: number;
  yaw: number;
  pitch: number;
  run: boolean;
  crouch: boolean;
  /** 本帧按下了互动 */
  interact: boolean;
  /** 本帧切换手电 */
  toggleLight: boolean;
  /** 粉笔：按住为 true */
  chalk: boolean;
}

export const idleInput = (): SimInput => ({
  forward: 0,
  strafe: 0,
  yaw: 0,
  pitch: 0,
  run: false,
  crouch: false,
  interact: false,
  toggleLight: false,
  chalk: false,
});

export type SayId =
  | 'intro.pressed'
  | 'intro.nostop'
  | 'intro.dead'
  | 'intro.only'
  | 'lift.nopower'
  | 'lift.back'
  | 'lift.called'
  | 'breaker.nofuse'
  | 'breaker.fused'
  | 'breaker.on'
  | 'fuse.got'
  | 'battery.got'
  | 'battery.low'
  | 'battery.dead'
  | 'woke';

export type SimEvent =
  | EaterEvent
  | { type: 'step'; running: boolean; crouching: boolean; surface: 'carpet' | 'metal' }
  | { type: 'say'; id: SayId }
  | { type: 'note'; id: string; first: boolean }
  | { type: 'sheet' }
  | { type: 'pickup'; kind: 'battery' | 'fuse' }
  | { type: 'light'; on: boolean }
  | { type: 'button'; where: 'cab' | 'call'; ok: boolean }
  | { type: 'floor'; text: string }
  | { type: 'liftStart'; lift: 'arrival' | 'exit' }
  | { type: 'liftBrake' }
  | { type: 'liftStop' }
  | { type: 'liftFlicker' }
  | { type: 'door'; lift: 'arrival' | 'exit'; open: boolean }
  | { type: 'fuseIn' }
  | { type: 'power'; lamps: { cell: number; at: number }[] }
  | { type: 'chalk'; tap: boolean }
  | { type: 'wake'; count: number }
  | { type: 'checkpoint' }
  | { type: 'levelDone' };

export interface Progress {
  power: boolean;
  fuse: boolean;
  fuseIn: boolean;
  metLift: boolean;
  omen: boolean;
  introDone: boolean;
  notes: string[];
  items: string[];
  battery: number;
  caught: number;
  chases: number;
  /** 录像带上的时间（秒） */
  clock: number;
  played: number;
}

export const freshProgress = (): Progress => ({
  power: false,
  fuse: false,
  fuseIn: false,
  metLift: false,
  omen: false,
  introDone: false,
  notes: [],
  items: [],
  battery: 1,
  caught: 0,
  chases: 0,
  clock: 23 * 3600 + 41 * 60 + 7,
  played: 0,
});

export type FocusId = 'panel' | 'sheet' | 'call' | 'breaker' | `note:${string}` | `item:${string}`;

export interface Focus {
  id: FocusId;
  label: string;
}

export const LIGHT_SECONDS = 170;
const BATTERY_REFILL = 0.6;

export class Level1Sim {
  readonly plan: LevelPlan;
  readonly lamps: Lamps;
  readonly eater: LampEater;
  readonly player = new Player();
  readonly collider: Collider;
  readonly arrival: Lift;
  readonly exit: Lift;
  readonly progress: Progress;
  chalk: ChalkBook;
  phase: Phase = 'intro';
  flashlight = false;
  focus: Focus | null = null;
  events: SimEvent[] = [];
  /** 当前阶段已过的时间 */
  t = 0;
  time = 0;
  /** 粉笔落点，画的时候才有 */
  chalkHit: WallHit | null = null;
  /** 离配电箱刚才那次合闸过了多久 */
  sincePower = Infinity;

  private readonly rng: Rng;
  private readonly distFromStart: Int16Array;
  private readonly distToLobby: Int16Array;
  private stroke: Stroke | null = null;
  private chalkHeld = 0;
  private lastInteract = 1;
  private introStep = 0;
  private quiet = 0;
  private pressure = 0;
  private callTimer = -1;
  private chaseDelay = -1;
  private stuck = 0;
  /** 送电之后被抓过几次，越多越放水 */
  private lastRuns = 0;
  private lowWarned = false;
  private view: PlayerView = { x: 0, z: 0, cell: 0, flashlight: false, running: false, moving: false, crouching: false };

  constructor(seed: number, progress?: Progress, chalk?: ChalkBook) {
    this.plan = buildLevel1(seed);
    this.progress = progress ? { ...progress, notes: [...progress.notes], items: [...progress.items] } : freshProgress();
    this.chalk = chalk ?? new ChalkBook();
    this.rng = new Rng(seed, `run${this.progress.caught}`);
    const g = this.plan.grid;
    this.lamps = new Lamps(this.plan);
    this.eater = new LampEater(this.plan, this.lamps, new Rng(seed, `eater${this.progress.caught}`));
    this.arrival = new Lift(g, this.plan.arrival, false);
    this.exit = new Lift(g, this.plan.exit, false);
    this.exit.lamp = 0;
    this.eater.mercy = Math.min(4, this.progress.caught);
    this.collider = new Collider([...this.plan.solids, ...cabSolids(this.arrival.frame), ...cabSolids(this.exit.frame)]);
    this.collider.dynamic.push(this.arrival.gate, this.exit.gate);
    this.distFromStart = distanceField(g, this.plan.key.arrivalLobby);
    this.distToLobby = distanceField(g, this.plan.key.lobby);
    if (this.progress.power) {
      for (const l of this.plan.lamps) if (l.status === 'unpowered') l.status = 'on';
      this.exit.lamp = 1;
      this.exit.display = '';
      this.exit.arrow = true;
    }
    this.putInCab();
    if (this.progress.introDone) {
      this.phase = 'play';
      this.arrival.display = '';
      this.arrival.arrow = true;
      this.arrival.lit = 'down';
      this.arrival.lamp = 0.8;
      this.arrival.doorTarget = 1;
      this.quiet = 14;
    } else {
      this.arrival.display = '5';
      this.arrival.lit = '';
    }
  }

  private putInCab(): void {
    const p = this.arrival.frame.world(0, 1.6);
    this.player.x = p.x;
    this.player.z = p.z;
    this.player.vx = this.player.vz = 0;
    this.player.yaw = this.arrival.frame.theta;
  }

  get playerCell(): number {
    return this.plan.grid.cellAt(this.player.x, this.player.z);
  }

  drain(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private say(id: SayId): void {
    this.events.push({ type: 'say', id });
  }

  private readonly said = new Set<SayId>();
  private sayOnce(id: SayId): void {
    if (this.said.has(id)) return;
    this.said.add(id);
    this.say(id);
  }

  step(dt: number, input: SimInput): void {
    this.t += dt;
    this.time += dt;
    this.progress.clock += dt;
    if (this.phase !== 'done') this.progress.played += dt;
    this.sincePower += dt;
    this.lamps.update(dt);
    this.stepLifts(dt);

    if (this.phase === 'done') return;
    if (this.phase === 'blackout') {
      if (this.t > 4.6) this.wake();
      return;
    }

    const stepped = this.player.update(dt, input, this.collider);
    if (stepped)
      this.events.push({
        type: 'step',
        running: this.player.running,
        crouching: input.crouch,
        surface: this.plan.zone[this.playerCell] === 3 ? 'metal' : 'carpet',
      });
    this.stepFlashlight(dt, input);
    this.focus = this.findFocus(input);
    this.lastInteract += dt;
    if (input.interact && this.focus && this.lastInteract > 0.35) {
      this.lastInteract = 0;
      this.use(this.focus.id);
    }
    this.stepChalk(dt, input);

    if (this.phase === 'intro') this.stepIntro();
    else if (this.phase === 'leaving') this.stepLeaving(dt);
    else {
      this.stepDirector(dt);
      this.stepEater(dt, input);
    }
  }

  // ———— 手电 ————

  private stepFlashlight(dt: number, input: SimInput): void {
    const pr = this.progress;
    if (input.toggleLight) {
      if (!this.flashlight && pr.battery <= 0) this.say('battery.dead');
      else {
        this.flashlight = !this.flashlight;
        this.events.push({ type: 'light', on: this.flashlight });
      }
    }
    if (!this.flashlight) return;
    pr.battery = Math.max(0, pr.battery - dt / LIGHT_SECONDS);
    if (pr.battery < 0.18 && !this.lowWarned) {
      this.lowWarned = true;
      this.say('battery.low');
    }
    if (pr.battery === 0) {
      this.flashlight = false;
      this.events.push({ type: 'light', on: false });
      this.say('battery.dead');
    }
  }

  // ———— 粉笔 ————

  private stepChalk(dt: number, input: SimInput): void {
    if (!input.chalk || this.phase === 'leaving') {
      // 轻点一下：画个箭头
      if (this.stroke && this.chalkHeld < 0.2 && this.stroke.pts.length <= 6 && this.chalkHit) {
        this.chalk.strokes.pop();
        this.chalk.arrow(this.chalkHit, this.arrowSide(this.chalkHit, input.yaw), () => this.rng.next());
        this.events.push({ type: 'chalk', tap: true });
      }
      this.stroke = null;
      this.chalkHeld = 0;
      this.chalkHit = null;
      return;
    }
    this.chalkHeld += dt;
    const hit = this.aimWall(input.yaw, input.pitch);
    if (!hit) {
      this.stroke = null;
      this.chalkHit = null;
      return;
    }
    this.chalkHit = hit;
    if (!this.stroke) this.stroke = this.chalk.begin(hit);
    else {
      const before = this.chalk.version;
      if (!this.chalk.extend(this.stroke, hit)) this.stroke = this.chalk.begin(hit);
      if (this.chalk.version !== before) this.events.push({ type: 'chalk', tap: false });
    }
  }

  aimWall(yaw: number, pitch: number): WallHit | null {
    const cp = Math.cos(pitch);
    return raycastWalls(this.plan.solids, this.player.x, this.player.eye, this.player.z, -Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp, CHALK.reach);
  }

  /** 箭头朝人正在走的那一侧；正对着墙时朝右 */
  private arrowSide(hit: WallHit, yaw: number): -1 | 1 {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    // 面朝墙时右手边的方向
    const rx = hit.normal === 0 ? -1 : hit.normal === 2 ? 1 : 0;
    const rz = hit.normal === 1 ? -1 : hit.normal === 3 ? 1 : 0;
    const d = fx * rx + fz * rz + (this.player.vx * rx + this.player.vz * rz) * 0.15;
    return d >= -0.08 ? 1 : -1;
  }

  // ———— 互动 ————

  private findFocus(input: SimInput): Focus | null {
    const p = this.player;
    const cp = Math.cos(input.pitch);
    const dx = -Math.sin(input.yaw) * cp;
    const dy = Math.sin(input.pitch);
    const dz = -Math.cos(input.yaw) * cp;
    let best: Focus | null = null;
    let score = 0;
    const consider = (id: FocusId, label: string, x: number, y: number, z: number, reach: number, minDot: number) => {
      const vx = x - p.x;
      const vy = y - p.eye;
      const vz = z - p.z;
      const flat = Math.hypot(vx, vz);
      if (flat > reach) return;
      const d = Math.hypot(vx, vy, vz) || 1;
      const dot = (vx * dx + vy * dy + vz * dz) / d;
      if (dot < minDot) return;
      const s = dot + (1 - flat / reach) * 0.2;
      if (s > score) {
        score = s;
        best = { id, label };
      }
    };
    const pr = this.progress;
    if (this.phase === 'intro') {
      const b = this.arrival.frame.world(CAB_PANEL.x, CAB_PANEL.z);
      consider('panel', this.introStep === 0 ? '按「1」' : '按按钮', b.x, CAB_PANEL.y, b.z, 1.7, 0.72);
      this.considerSheet(consider);
      return best;
    }
    if (this.phase !== 'play') return null;
    if (this.arrival.inside(p.x, p.z)) {
      const b = this.arrival.frame.world(CAB_PANEL.x, CAB_PANEL.z);
      consider('panel', '按「▼」', b.x, CAB_PANEL.y, b.z, 1.6, 0.72);
      this.considerSheet(consider);
    }
    if (this.exit.inside(p.x, p.z)) {
      const b = this.exit.frame.world(CAB_PANEL.x, CAB_PANEL.z);
      consider('panel', '按「▼」', b.x, CAB_PANEL.y, b.z, 1.9, 0.45);
    } else if (this.exit.doorTarget === 0 && this.callTimer < 0) {
      const b = this.exit.frame.world(CALL_BUTTON.x, CALL_BUTTON.z);
      consider('call', '按电梯', b.x, CALL_BUTTON.y, b.z, 1.9, 0.6);
    }
    const box = this.plan.props.find((q) => q.kind === 'breaker')!;
    if (!pr.power) consider('breaker', !pr.fuse ? '打开配电箱' : pr.fuseIn ? '合闸' : '换上保险管', box.x, box.y, box.z, 1.9, 0.6);
    for (const n of this.plan.notes) consider(`note:${n.id}`, pr.notes.includes(n.id) ? '再看一眼' : '看字条', n.x, n.y, n.z, 1.9, pr.notes.includes(n.id) ? 0.86 : 0.7);
    for (const it of this.plan.items)
      if (!pr.items.includes(it.id)) consider(`item:${it.id}`, it.kind === 'fuse' ? '拿保险管' : '捡电池', it.x, it.y, it.z, 1.8, 0.62);
    return best;
  }

  private considerSheet(consider: (id: FocusId, label: string, x: number, y: number, z: number, reach: number, minDot: number) => void): void {
    const b = this.arrival.frame.world(CAB_SHEET.x, CAB_SHEET.z);
    consider('sheet', '看维保单', b.x, CAB_SHEET.y, b.z, 1.7, 0.8);
  }

  private use(id: FocusId): void {
    const pr = this.progress;
    if (id === 'sheet') {
      this.events.push({ type: 'sheet' });
      return;
    }
    if (id === 'panel') {
      if (this.phase === 'intro') {
        this.events.push({ type: 'button', where: 'cab', ok: this.introStep === 0 });
        if (this.introStep === 0) {
          this.introStep = 1;
          this.t = 0;
          this.arrival.lit = '1';
          this.say('intro.pressed');
        } else if (this.t > 8.5) this.sayOnce(this.t > 14 ? 'intro.only' : 'intro.dead');
        return;
      }
      if (this.exit.inside(this.player.x, this.player.z)) {
        this.events.push({ type: 'button', where: 'cab', ok: true });
        this.exit.lit = 'down';
        this.exit.doorTarget = 0;
        this.exit.doorSpeed = 0.62;
        this.events.push({ type: 'door', lift: 'exit', open: false });
        this.phase = 'leaving';
        this.t = 0;
        this.focus = null;
      } else {
        this.events.push({ type: 'button', where: 'cab', ok: false });
        this.say('lift.back');
      }
    } else if (id === 'call') {
      this.events.push({ type: 'button', where: 'call', ok: pr.power });
      if (!pr.power) {
        pr.metLift = true;
        this.say('lift.nopower');
        this.events.push({ type: 'checkpoint' });
      } else {
        this.callTimer = 2.3;
        this.exit.motion = 0.5;
        this.say('lift.called');
        this.events.push({ type: 'liftStart', lift: 'exit' });
      }
    } else if (id === 'breaker') {
      if (!pr.fuse) this.say('breaker.nofuse');
      else if (!pr.fuseIn) {
        pr.fuseIn = true;
        this.events.push({ type: 'fuseIn' });
        this.say('breaker.fused');
        this.events.push({ type: 'checkpoint' });
      } else this.powerOn();
    } else if (id.startsWith('note:')) {
      const n = id.slice(5);
      const first = !pr.notes.includes(n);
      if (first) pr.notes.push(n);
      this.events.push({ type: 'note', id: n, first });
      if (first) this.events.push({ type: 'checkpoint' });
    } else if (id.startsWith('item:')) {
      const it = this.plan.items.find((q) => q.id === id.slice(5))!;
      pr.items.push(it.id);
      this.events.push({ type: 'pickup', kind: it.kind });
      if (it.kind === 'fuse') {
        pr.fuse = true;
        this.say('fuse.got');
      } else {
        pr.battery = Math.min(1, pr.battery + BATTERY_REFILL);
        this.lowWarned = false;
        this.say('battery.got');
      }
      this.events.push({ type: 'checkpoint' });
    }
  }

  private powerOn(): void {
    const box = this.plan.props.find((q) => q.kind === 'breaker')!;
    this.progress.power = true;
    this.sincePower = 0;
    const lamps = this.lamps.powerOn(box.x, box.z, 15);
    this.events.push({ type: 'power', lamps });
    this.say('breaker.on');
    this.exit.lamp = 1;
    this.exit.arrow = true;
    this.eater.remove();
    this.chaseDelay = 3.1;
    this.events.push({ type: 'checkpoint' });
  }

  // ———— 电梯 ————

  private stepLifts(dt: number): void {
    this.arrival.update(dt);
    if (this.callTimer >= 0) {
      this.callTimer -= dt;
      if (this.callTimer < 0) {
        this.callTimer = -1;
        this.exit.motion = 0;
        this.exit.doorTarget = 1;
        this.events.push({ type: 'liftStop' });
        this.events.push({ type: 'door', lift: 'exit', open: true });
      }
    }
    this.exit.update(dt);
    // 它站在门口时轿厢灯会发抖
    if (this.phase === 'play' && this.progress.power) {
      const near = this.eater.present ? Math.hypot(this.eater.x - this.exit.frame.x, this.eater.z - this.exit.frame.z) : 99;
      const target = near < 7 ? 0.45 + 0.4 * this.rng.next() : 1;
      this.exit.lamp = damp(this.exit.lamp, target, 14, dt);
    }
  }

  private stepIntro(): void {
    const l = this.arrival;
    const e = this.events;
    if (this.introStep === 0) return;
    const t = this.t;
    const at = (n: number, time: number, fn: () => void) => {
      if (this.introStep === n && t >= time) {
        this.introStep++;
        fn();
      }
    };
    const floor = (s: string) => {
      l.display = s;
      e.push({ type: 'floor', text: s });
    };
    at(1, 0.7, () => {
      l.arrow = true;
      e.push({ type: 'liftStart', lift: 'arrival' });
    });
    at(2, 2.3, () => floor('4'));
    at(3, 3.8, () => floor('3'));
    at(4, 5.3, () => floor('2'));
    at(5, 6.8, () => floor('1'));
    at(6, 8.0, () => {
      l.lit = '';
      this.say('intro.nostop');
    });
    at(7, 9.0, () => floor('-1'));
    at(8, 12.4, () => {
      l.display = '';
      l.lit = 'down';
      e.push({ type: 'floor', text: '' });
    });
    at(9, 14.2, () => e.push({ type: 'liftFlicker' }));
    at(10, 18.6, () => e.push({ type: 'liftBrake' }));
    at(11, 20.6, () => e.push({ type: 'liftStop' }));
    at(12, 22.4, () => {
      l.doorTarget = 1;
      l.doorSpeed = 0.42;
      e.push({ type: 'door', lift: 'arrival', open: true });
    });
    at(13, 24.0, () => {
      this.progress.introDone = true;
      this.phase = 'play';
      this.t = 0;
      this.quiet = 0;
      l.doorSpeed = 0.75;
      e.push({ type: 'checkpoint' });
    });
    // 速度和灯
    let v = 0;
    if (t > 0.7) v = Math.min(1, (t - 0.7) / 1.4);
    if (t > 7.0 && t < 8.6) v = 0.55; // 像是要停，又没停
    if (t > 9.5) v = 1 + Math.min(0.6, (t - 9.5) * 0.09);
    if (t > 18.6) v = Math.max(0, 1.5 * (1 - (t - 18.6) / 2));
    l.motion = damp(l.motion, v, 5, 1 / 60);
    l.travel += (l.motion / 1.5) * (1 / 60);
    let lamp = 1;
    if (t > 14.2 && t < 17.4) lamp = t < 14.9 ? (Math.floor(t * 14) % 2 ? 0.15 : 0.8) : t < 16.6 ? 0 : Math.floor(t * 11) % 2 ? 0.6 : 0.05;
    else if (t >= 17.4) lamp = 0.72;
    l.lamp = lamp;
  }

  /** 跳过开场 */
  skipIntro(): void {
    if (this.phase !== 'intro') return;
    this.progress.introDone = true;
    this.phase = 'play';
    this.t = 0;
    const l = this.arrival;
    l.display = '';
    l.arrow = true;
    l.lit = 'down';
    l.lamp = 0.72;
    l.motion = 0;
    l.doorTarget = 1;
    this.events.push({ type: 'door', lift: 'arrival', open: true });
    this.events.push({ type: 'checkpoint' });
  }

  private stepLeaving(dt: number): void {
    const l = this.exit;
    // 门关上之前灯一盏一盏灭到门口
    if (this.eater.present) {
      const d = this.distToLobby[this.eater.cell]!;
      if (this.t > 0.2 && d > 0) {
        const near = Math.floor(this.t / 0.42);
        const g = this.plan.grid;
        const lobbyDoor = g.idx(22, 6);
        const f = distanceField(g, lobbyDoor);
        for (let i = 0; i < f.length; i++) if (f[i] === Math.max(0, 5 - near) && this.lamps.lit(i)) this.lamps.take(i, 99);
      }
    }
    if (l.door === 0 && l.motion === 0 && this.t > 1.5) {
      this.events.push({ type: 'liftStart', lift: 'exit' });
      this.eater.remove();
      l.motion = 0.01;
      this.t = 1.5;
    }
    if (l.motion > 0) {
      l.motion = damp(l.motion, 1.2, 0.9, dt);
      l.travel += (l.motion / 1.5) * dt;
      l.lamp = damp(l.lamp, this.t > 6 ? 0.35 : 1, 2, dt);
      if (this.t > 9.5) {
        this.phase = 'done';
        this.events.push({ type: 'levelDone' });
      }
    }
  }

  // ———— 导演 ————

  private stepDirector(dt: number): void {
    const pr = this.progress;
    const e = this.eater;
    const cell = this.playerCell;
    this.quiet = Math.max(0, this.quiet - dt);

    if (this.chaseDelay > 0) {
      this.chaseDelay -= dt;
      if (this.chaseDelay <= 0) {
        this.chaseDelay = -1;
        const from = this.chaseSpawn(cell);
        e.relentless = true;
        e.place(from, 'wander', 0.9);
        e.startChase(cell, 1.7);
      }
      return;
    }

    // 送电后被抓过一次、或者读档回来：最后这段路它还是会追
    if (pr.power && !e.relentless && this.t > 6 && this.distToLobby[cell]! <= Math.max(8, 16 - 3 * this.lastRuns) && this.distToLobby[cell]! >= 6 && this.lamps.lit(cell)) {
      const from = this.chaseSpawn(cell);
      e.relentless = true;
      e.place(from, 'wander', 0.9);
      e.startChase(cell, 1.7);
      return;
    }

    if (e.relentless && this.lamps.lit(cell) && this.plan.zone[cell] !== 3) {
      // 被坏灯隔住了：别让最后这段路白跑，从你身后另一处亮着的地方接着来
      this.stuck = e.state === 'chase' ? 0 : this.stuck + dt;
      if (this.stuck > 5.5) {
        this.stuck = 0;
        e.place(this.chaseSpawn(cell), 'wander', 0.9);
        e.startChase(cell, 1.1);
        return;
      }
    }

    if (!pr.omen) {
      // 走出开场那片大厅之后，远处的灯灭给你看一次
      if (this.t > 6 && this.distFromStart[cell]! >= 7) {
        const path = this.omenPath(cell);
        if (path.length > 0) {
          pr.omen = true;
          e.omen(path);
          this.quiet = 20;
        }
      }
      return;
    }
    if (e.state === 'omen') return;

    // 黑区没电，它进不来；送电之前那边只有黑
    if (!e.present) {
      if (this.quiet > 0 || this.plan.zone[cell] === 3) return;
      const inDark = this.plan.zone[cell] === 1 && !pr.power;
      if (inDark) return;
      const spot = this.wanderSpot(cell, 8, 13);
      if (spot >= 0) {
        e.place(spot, 'wander', 1.5);
        this.pressure = 0;
      }
      return;
    }
    const engaged = e.state === 'chase' || e.state === 'loiter' || e.state === 'search';
    this.pressure = engaged ? -(18 + 12 * Math.min(4, pr.caught)) : this.pressure + dt;
    // 它走得比人慢，落得太远就等于没有它：换到附近看不见的地方重新来
    if (!engaged && this.pressure > (pr.chases === 0 ? 14 : 50 + 25 * pr.caught) && this.plan.zone[cell] === 0 && Math.hypot(e.x - this.player.x, e.z - this.player.z) > 30 && !this.plan.occ.clear(this.player.x, this.player.z, e.x, e.z)) {
      const spot = this.wanderSpot(cell, 7, 11);
      if (spot >= 0) {
        e.place(spot, 'wander', 1.5);
        this.pressure = 0;
        return;
      }
    }
    if (e.wantsGoal) {
      // 越久没碰面，越往你身边凑
      const near = clamp(7 - Math.floor(this.pressure / 14), 2, 11);
      const goal = this.wanderSpot(cell, near, near + 4);
      if (goal >= 0) e.suggest(goal);
    }
  }

  private omenPath(from: number): number[] {
    const g = this.plan.grid;
    const { yaw } = this.player;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    let best: number[] = [];
    let score = 0;
    const x0 = g.cx(from);
    const y0 = g.cy(from);
    for (let y = Math.max(0, y0 - 8); y <= Math.min(g.h - 1, y0 + 8); y++)
      for (let x = Math.max(0, x0 - 8); x <= Math.min(g.w - 1, x0 + 8); x++) {
        const c = g.idx(x, y);
        const dx = g.centerX(c) - this.player.x;
        const dz = g.centerZ(c) - this.player.z;
        const d = Math.hypot(dx, dz);
        if (d < 12 || d > 25 || !this.lamps.lit(c)) continue;
        const dot = (dx * fx + dz * fz) / d;
        if (dot < 0.82 || !this.plan.occ.clear(this.player.x, this.player.z, g.centerX(c), g.centerZ(c))) continue;
        // 从那儿往远处或侧面走四五格，至少前两格看得见
        for (let dir = 0; dir < 4; dir++) {
          const path = [c];
          let cx = x;
          let cy = y;
          for (let n = 0; n < 5; n++) {
            const ok = passable(g.edge(cx, cy, dir as 0));
            cx += [0, 1, 0, -1][dir]!;
            cy += [-1, 0, 1, 0][dir]!;
            if (!ok || !g.inside(cx, cy) || !this.lamps.lit(g.idx(cx, cy))) break;
            path.push(g.idx(cx, cy));
          }
          if (path.length < 4) continue;
          const last = path[path.length - 1]!;
          if (Math.hypot(g.centerX(last) - this.player.x, g.centerZ(last) - this.player.z) < 11) continue;
          let seen = 0;
          for (const k of path) if (this.plan.occ.clear(this.player.x, this.player.z, g.centerX(k), g.centerZ(k))) seen++;
          const s = dot + seen * 0.25;
          if (seen >= 2 && s > score) {
            score = s;
            best = path;
          }
        }
      }
    return best;
  }

  /** 离玩家若干格、看不见的亮格子 */
  private wanderSpot(from: number, min: number, max: number): number {
    const g = this.plan.grid;
    const f = distanceField(g, from);
    const list: number[] = [];
    for (let i = 0; i < f.length; i++) {
      if (f[i]! < min || f[i]! > max || !this.lamps.lit(i)) continue;
      if (this.distFromStart[i]! < 4) continue; // 来时的梯口附近留给玩家喘口气
      if (!this.eater.present && this.plan.occ.clear(this.player.x, this.player.z, g.centerX(i), g.centerZ(i))) continue;
      list.push(i);
    }
    return list.length ? this.rng.pick(list) : -1;
  }

  /** 送电后它从哪儿来：永远在你身后，不会堵在去电梯的路上 */
  private chaseSpawn(from: number): number {
    const g = this.plan.grid;
    const f = distanceField(g, from);
    const mine = this.distToLobby[from]!;
    const onWay = new Set(findPath(g, from, this.plan.key.lobby));
    let best = -1;
    let score = -Infinity;
    for (let i = 0; i < f.length; i++) {
      if (f[i]! < 7 || f[i]! > 11 || onWay.has(i) || !this.lamps.lit(i)) continue;
      const behind = this.distToLobby[i]! - mine;
      if (behind < 1) continue;
      const seen = this.plan.occ.clear(this.player.x, this.player.z, g.centerX(i), g.centerZ(i)) ? 3 : 0;
      const s = behind * 1.2 - Math.abs(f[i]! - 8) - seen + this.rng.next() * 1.5;
      if (s > score) {
        score = s;
        best = i;
      }
    }
    if (best >= 0) return best;
    // 实在没有就取最远的那一格
    for (let i = 0; i < f.length; i++) {
      if (f[i]! < 5 || onWay.has(i) || !this.lamps.lit(i)) continue;
      const s = this.distToLobby[i]! - f[i]! * 0.3;
      if (s > score) {
        score = s;
        best = i;
      }
    }
    return best >= 0 ? best : this.plan.key.arrivalLobby;
  }

  // ———— 实体 ————

  private stepEater(dt: number, input: SimInput): void {
    const p = this.player;
    const v = this.view;
    v.x = p.x;
    v.z = p.z;
    v.cell = this.playerCell;
    v.flashlight = this.flashlight;
    v.running = p.running;
    v.moving = p.speed > 0.4;
    v.crouching = input.crouch;
    this.eater.update(dt, v);
    for (const ev of this.eater.events) {
      if (ev.type === 'eaterState' && ev.to === 'chase' && ev.from !== 'loiter') this.progress.chases++;
      this.events.push(ev);
      if (ev.type === 'caught') {
        this.phase = 'blackout';
        this.t = 0;
        this.focus = null;
        this.stroke = null;
        this.chalkHit = null;
      }
    }
    this.eater.events.length = 0;
  }

  /** 被抓之后：在来时的梯口醒过来，记号和东西都在 */
  private wake(): void {
    const pr = this.progress;
    pr.caught++;
    if (pr.power) this.lastRuns++;
    pr.clock += 17 * 60 + Math.floor(this.rng.next() * 26 * 60);
    pr.battery = Math.max(pr.battery, 0.45);
    this.lowWarned = false;
    this.flashlight = false;
    this.lamps.restore();
    this.eater.remove();
    this.eater.relentless = false;
    this.eater.events.length = 0;
    this.eater.mercy = Math.min(4, pr.caught) + Math.min(3, this.lastRuns);
    this.quiet = 14 + 5 * Math.min(4, pr.caught);
    this.pressure = 0;
    this.callTimer = -1;
    if (this.exit.doorTarget === 1 || this.exit.motion > 0) {
      this.exit.doorTarget = 0;
      this.exit.motion = 0;
    }
    this.putInCab();
    this.player.stamina = 1;
    this.player.exhausted = false;
    this.arrival.door = 1;
    this.arrival.doorTarget = 1;
    this.phase = 'play';
    this.t = 0;
    this.events.push({ type: 'wake', count: pr.caught });
    this.say('woke');
    this.events.push({ type: 'checkpoint' });
  }

  /** 离出口电梯还有几格 */
  distanceToExit(cell = this.playerCell): number {
    return this.distToLobby[cell]!;
  }
}

/** 轿厢按钮面板的局部坐标（和模型一致） */
export const CAB_PANEL = { x: 0.86, y: 1.18, z: 0.62 };
/** 来时那部轿厢里，贴在侧壁上的维保单 */
export const CAB_SHEET = { x: 0.86, y: 1.42, z: 1.32 };
/** 梯厅呼梯按钮的局部坐标 */
export const CALL_BUTTON = { x: -0.9, y: 1.15, z: -0.1 };

export { EATER, PLAYER };
