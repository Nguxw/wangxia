/**
 * 第一层的全部规则：开场电梯、目标、导演、实体、被抓、离开。
 * 不碰 DOM 也不碰 WebGL，测试和机器人直接跑它。
 */
import { Rng } from '../core/rng';
import { clamp, damp } from '../core/math';
import { ChalkBook, type WallHit } from './chalk';
import { EATER, LampEater, type EaterEvent, type PlayerView } from './eater';
import { CAB_PANEL, CAB_SHEET, CALL_BUTTON, findFocus, type Focus, type FocusId, type FocusWorld } from './focus';
import { distanceField, findPath, passable } from './grid';
import { ChalkHand } from './hand';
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
  | 'lift.wait'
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

export const LIGHT_SECONDS = 170;
const BATTERY_REFILL = 0.6;

/** 进到这一层里的一个人 */
export class Member {
  readonly player = new Player();
  readonly hand: ChalkHand;
  flashlight = false;
  focus: Focus | null = null;
  lastInteract = 1;
  lowWarned = false;
  readonly view: PlayerView = { x: 0, z: 0, cell: 0, flashlight: false, running: false, moving: false, crouching: false };

  constructor(
    /** 几号，房主是 0 */
    readonly slot: number,
    /** 手电的电装在谁身上。单人时就是进度本身 */
    readonly kit: { battery: number },
    plan: LevelPlan,
    wobble: () => number,
    crew = false,
  ) {
    this.hand = new ChalkHand(plan, wobble, crew ? slot : undefined);
  }
}

/** 同伴在画面和声音里的样子 */
export interface Mate {
  slot: number;
  name: string;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  /** 0..1 */
  crouch: number;
  /** 走过的路程，摆腿和脚步声用 */
  stride: number;
  speed: number;
  running: boolean;
  light: boolean;
  /** 被抓了，还没在梯口醒来 */
  down: boolean;
  online: boolean;
}

export class Level1Sim implements FocusWorld {
  readonly plan: LevelPlan;
  readonly lamps: Lamps;
  readonly eater: LampEater;
  /** 坐在这台机器前面的人 */
  readonly me: Member;
  readonly collider: Collider;
  readonly arrival: Lift;
  readonly exit: Lift;
  readonly progress: Progress;
  chalk: ChalkBook;
  phase: Phase = 'intro';
  events: SimEvent[] = [];
  /** 当前阶段已过的时间 */
  t = 0;
  time = 0;
  /** 离配电箱刚才那次合闸过了多久 */
  sincePower = Infinity;

  protected readonly rng: Rng;
  protected readonly distFromStart: Int16Array;
  protected readonly distToLobby: Int16Array;
  protected introStep = 0;
  protected quiet = 0;
  protected pressure = 0;
  protected callTimer = -1;
  protected chaseDelay = -1;
  protected stuck = 0;
  /** 送电之后被抓过几次，越多越放水 */
  private lastRuns = 0;

  constructor(seed: number, progress?: Progress, chalk?: ChalkBook) {
    this.plan = buildLevel1(seed);
    this.progress = progress ? { ...progress, notes: [...progress.notes], items: [...progress.items] } : freshProgress();
    this.chalk = chalk ?? new ChalkBook();
    this.rng = new Rng(seed, `run${this.progress.caught}`);
    this.me = new Member(0, this.progress, this.plan, () => this.rng.next(), this.crewed);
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

  protected putInCab(m = this.me, lx = 0, lz = 1.6): void {
    const p = this.arrival.frame.world(lx, lz);
    m.player.x = p.x;
    m.player.z = p.z;
    m.player.vx = m.player.vz = 0;
    m.player.yaw = this.arrival.frame.theta;
  }

  // ———— 坐在这台机器前面的人看到的 ————

  /** 联机的模拟会改成 true：粉笔要标是谁的 */
  protected get crewed(): boolean {
    return false;
  }
  get player(): Player {
    return this.me.player;
  }
  get flashlight(): boolean {
    return this.me.flashlight;
  }
  set flashlight(v: boolean) {
    this.me.flashlight = v;
  }
  get focus(): Focus | null {
    return this.me.focus;
  }
  get chalkHit(): WallHit | null {
    return this.me.hand.hit;
  }
  /** 我这边在演哪一段：别人被抓不影响我 */
  get scene(): Phase {
    return this.phase;
  }
  get sceneT(): number {
    return this.t;
  }
  get clock(): number {
    return this.progress.clock;
  }
  /** 它是不是冲着我来的 */
  get hunted(): boolean {
    return true;
  }
  readonly mates: readonly Mate[] = [];

  get playerCell(): number {
    return this.cellOf(this.me);
  }

  protected cellOf(m: Member): number {
    return this.plan.grid.cellAt(m.player.x, m.player.z);
  }

  get introPressed(): boolean {
    return this.introStep !== 0;
  }
  get calling(): boolean {
    return this.callTimer >= 0;
  }

  drain(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** 说给谁听的、谁干的；没写就是大家的事 */
  protected emit(e: SimEvent, _m?: Member): void {
    this.events.push(e);
  }

  protected say(id: SayId, m?: Member): void {
    this.emit({ type: 'say', id }, m);
  }

  private readonly said = new Set<SayId>();
  private sayOnce(id: SayId, m?: Member): void {
    if (this.said.has(id)) return;
    this.said.add(id);
    this.say(id, m);
  }

  /** 时间、灯、电梯：不管有几个人都一样 */
  protected stepWorld(dt: number): void {
    this.t += dt;
    this.time += dt;
    this.progress.clock += dt;
    if (this.phase !== 'done') this.progress.played += dt;
    this.sincePower += dt;
    this.lamps.update(dt);
    this.stepLifts(dt);
  }

  step(dt: number, input: SimInput): void {
    this.stepWorld(dt);
    if (this.phase === 'done') return;
    if (this.phase === 'blackout') {
      if (this.t > 4.6) this.wake();
      return;
    }
    this.stepPerson(this.me, dt, input);
    if (this.phase === 'intro') this.stepIntro();
    else if (this.phase === 'leaving') this.stepLeaving(dt);
    else {
      this.stepDirector(dt);
      this.stepEater(dt, input);
    }
  }

  // ———— 一个人的事：走、手电、粉笔、互动 ————

  protected stepPerson(m: Member, dt: number, input: SimInput): void {
    const stepped = m.player.update(dt, input, this.collider);
    if (stepped)
      this.emit(
        {
          type: 'step',
          running: m.player.running,
          crouching: input.crouch,
          surface: this.plan.zone[this.cellOf(m)] === 3 ? 'metal' : 'carpet',
        },
        m,
      );
    this.stepFlashlight(m, dt, input.toggleLight);
    m.focus = findFocus(this, m.player, input.yaw, input.pitch);
    m.lastInteract += dt;
    if (input.interact && m.focus && m.lastInteract > 0.35) {
      m.lastInteract = 0;
      this.use(m.focus.id, m);
    }
    const drew = m.hand.step(dt, this.chalk, m.player, input.yaw, input.pitch, input.chalk && this.phase !== 'leaving');
    if (drew) this.emit({ type: 'chalk', tap: drew === 'tap' }, m);
  }

  protected stepFlashlight(m: Member, dt: number, toggle: boolean): void {
    const { kit } = m;
    if (toggle) {
      if (!m.flashlight && kit.battery <= 0) this.say('battery.dead', m);
      else {
        m.flashlight = !m.flashlight;
        this.emit({ type: 'light', on: m.flashlight }, m);
      }
    }
    if (!m.flashlight) return;
    kit.battery = Math.max(0, kit.battery - dt / LIGHT_SECONDS);
    if (kit.battery < 0.18 && !m.lowWarned) {
      m.lowWarned = true;
      this.say('battery.low', m);
    }
    if (kit.battery === 0) {
      m.flashlight = false;
      this.emit({ type: 'light', on: false }, m);
      this.say('battery.dead', m);
    }
  }

  aimWall(yaw: number, pitch: number): WallHit | null {
    return this.me.hand.aim(this.me.player, yaw, pitch);
  }

  /** 人到齐了没有。单人永远是齐的 */
  protected allAboard(): boolean {
    return true;
  }

  protected use(id: FocusId, m = this.me): void {
    const pr = this.progress;
    const p = m.player;
    if (id === 'sheet') {
      this.emit({ type: 'sheet' }, m);
      return;
    }
    if (id === 'panel') {
      if (this.phase === 'intro') {
        this.emit({ type: 'button', where: 'cab', ok: this.introStep === 0 }, m);
        if (this.introStep === 0) {
          this.introStep = 1;
          this.t = 0;
          this.arrival.lit = '1';
          this.say('intro.pressed', m);
        } else if (this.t > 8.5) this.sayOnce(this.t > 14 ? 'intro.only' : 'intro.dead', m);
        return;
      }
      if (this.exit.inside(p.x, p.z)) {
        if (!this.allAboard()) {
          this.emit({ type: 'button', where: 'cab', ok: false }, m);
          this.say('lift.wait', m);
          return;
        }
        this.emit({ type: 'button', where: 'cab', ok: true }, m);
        this.exit.lit = 'down';
        this.exit.doorTarget = 0;
        this.exit.doorSpeed = 0.62;
        this.emit({ type: 'door', lift: 'exit', open: false });
        this.phase = 'leaving';
        this.t = 0;
        m.focus = null;
      } else {
        this.emit({ type: 'button', where: 'cab', ok: false }, m);
        this.say('lift.back', m);
      }
    } else if (id === 'call') {
      this.emit({ type: 'button', where: 'call', ok: pr.power }, m);
      if (!pr.power) {
        pr.metLift = true;
        this.say('lift.nopower', m);
        this.emit({ type: 'checkpoint' });
      } else {
        this.callTimer = 2.3;
        this.exit.motion = 0.5;
        this.say('lift.called', m);
        this.emit({ type: 'liftStart', lift: 'exit' });
      }
    } else if (id === 'breaker') {
      if (!pr.fuse) this.say('breaker.nofuse', m);
      else if (!pr.fuseIn) {
        pr.fuseIn = true;
        this.emit({ type: 'fuseIn' }, m);
        this.say('breaker.fused', m);
        this.emit({ type: 'checkpoint' });
      } else this.powerOn();
    } else if (id.startsWith('note:')) {
      const n = id.slice(5);
      const first = !pr.notes.includes(n);
      if (first) pr.notes.push(n);
      this.emit({ type: 'note', id: n, first }, m);
      if (first) this.emit({ type: 'checkpoint' });
    } else if (id.startsWith('item:')) {
      const it = this.plan.items.find((q) => q.id === id.slice(5))!;
      pr.items.push(it.id);
      this.emit({ type: 'pickup', kind: it.kind }, m);
      if (it.kind === 'fuse') {
        pr.fuse = true;
        this.say('fuse.got', m);
      } else {
        m.kit.battery = Math.min(1, m.kit.battery + BATTERY_REFILL);
        m.lowWarned = false;
        this.say('battery.got', m);
      }
      this.emit({ type: 'checkpoint' });
    }
  }

  protected powerOn(): void {
    const box = this.plan.props.find((q) => q.kind === 'breaker')!;
    this.progress.power = true;
    this.sincePower = 0;
    const lamps = this.lamps.powerOn(box.x, box.z, 15);
    this.emit({ type: 'power', lamps });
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

  protected stepIntro(): void {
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

  protected stepLeaving(dt: number): void {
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

  protected stepDirector(dt: number): void {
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

  protected omenPath(from: number, p = this.player): number[] {
    const g = this.plan.grid;
    const { yaw } = p;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    let best: number[] = [];
    let score = 0;
    const x0 = g.cx(from);
    const y0 = g.cy(from);
    for (let y = Math.max(0, y0 - 8); y <= Math.min(g.h - 1, y0 + 8); y++)
      for (let x = Math.max(0, x0 - 8); x <= Math.min(g.w - 1, x0 + 8); x++) {
        const c = g.idx(x, y);
        const dx = g.centerX(c) - p.x;
        const dz = g.centerZ(c) - p.z;
        const d = Math.hypot(dx, dz);
        if (d < 12 || d > 25 || !this.lamps.lit(c)) continue;
        const dot = (dx * fx + dz * fz) / d;
        if (dot < 0.82 || !this.plan.occ.clear(p.x, p.z, g.centerX(c), g.centerZ(c))) continue;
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
          if (Math.hypot(g.centerX(last) - p.x, g.centerZ(last) - p.z) < 11) continue;
          let seen = 0;
          for (const k of path) if (this.plan.occ.clear(p.x, p.z, g.centerX(k), g.centerZ(k))) seen++;
          const s = dot + seen * 0.25;
          if (seen >= 2 && s > score) {
            score = s;
            best = path;
          }
        }
      }
    return best;
  }

  /** 有没有人能一眼看到那儿 */
  protected inSight(x: number, z: number): boolean {
    return this.plan.occ.clear(this.player.x, this.player.z, x, z);
  }

  /** 离玩家若干格、看不见的亮格子 */
  protected wanderSpot(from: number, min: number, max: number): number {
    const g = this.plan.grid;
    const f = distanceField(g, from);
    const list: number[] = [];
    for (let i = 0; i < f.length; i++) {
      if (f[i]! < min || f[i]! > max || !this.lamps.lit(i)) continue;
      if (this.distFromStart[i]! < 4) continue; // 来时的梯口附近留给玩家喘口气
      if (!this.eater.present && this.inSight(g.centerX(i), g.centerZ(i))) continue;
      list.push(i);
    }
    return list.length ? this.rng.pick(list) : -1;
  }

  /** 送电后它从哪儿来：永远在你身后，不会堵在去电梯的路上 */
  protected chaseSpawn(from: number): number {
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
      const seen = this.inSight(g.centerX(i), g.centerZ(i)) ? 3 : 0;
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

  /** 它眼里的这个人 */
  protected look(m: Member, crouch: boolean): PlayerView {
    const p = m.player;
    const v = m.view;
    v.x = p.x;
    v.z = p.z;
    v.cell = this.cellOf(m);
    v.flashlight = m.flashlight;
    v.running = p.running;
    v.moving = p.speed > 0.4;
    v.crouching = crouch;
    return v;
  }

  private stepEater(dt: number, input: SimInput): void {
    this.eater.update(dt, this.look(this.me, input.crouch));
    for (const ev of this.eater.events) {
      if (ev.type === 'eaterState' && ev.to === 'chase' && ev.from !== 'loiter') this.progress.chases++;
      this.events.push(ev);
      if (ev.type === 'caught') {
        this.phase = 'blackout';
        this.t = 0;
        this.me.focus = null;
        this.me.hand.drop();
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
    this.me.lowWarned = false;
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

export { CAB_PANEL, CAB_SHEET, CALL_BUTTON, EATER, PLAYER };
export type { Focus, FocusId };
