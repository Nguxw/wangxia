/**
 * 加入的人手里的那一份。
 * 自己走路、开手电、画粉笔当场就算，不等房主；房主算出来不一样再悄悄改过来。
 * 其他一切（它、同伴、灯、电梯）照房主发来的演，比实际晚大约一百毫秒，换来不卡不跳。
 */
import { ChalkBook, type ChalkOp, type WallHit } from '../sim/chalk';
import type { StepInput } from '../sim/crew';
import type { EaterState } from '../sim/eater';
import { findFocus, type Focus, type FocusId } from '../sim/focus';
import { ChalkHand } from '../sim/hand';
import { Lamps, type LampOp } from '../sim/lamps';
import type { LevelPlan } from '../sim/level';
import { buildLevel1 } from '../sim/level1';
import { Lift, cabSolids } from '../sim/lift';
import { stepLight } from '../sim/light';
import { Collider, Player } from '../sim/player';
import { freshProgress, type Phase, type Progress, type SimEvent, type SimInput } from '../sim/sim';
import type { Mate, Stage } from '../sim/stage';
import { lerp, wrapAngle } from '../core/math';
import { quantize, type Full, type Shared, type Snap } from './wire';

const TICK = 1 / 60;

/** 镜像要发给房主的东西，由外面拿去发 */
export interface Outbox {
  /** 房主还没确认的每一步 */
  walk: StepInput[];
  use: FocusId[];
  chalk: ChalkOp[];
}

interface Due {
  at: number;
  e?: SimEvent;
  l?: LampOp;
  s?: Shared;
}

export class MirrorSim implements Stage {
  readonly plan: LevelPlan;
  readonly lamps: Lamps;
  readonly player = new Player();
  readonly collider: Collider;
  readonly arrival: Lift;
  readonly exit: Lift;
  readonly progress: Progress = freshProgress();
  chalk = new ChalkBook();
  readonly eater = { present: false, state: 'absent' as EaterState, x: 0, z: 0, steps: 0, relentless: false, prey: 0 };
  readonly out: Outbox = { walk: [], use: [], chalk: [] };
  readonly nudge = { x: 0, z: 0 };
  mates: Mate[] = [];
  phase: Phase = 'intro';
  introPressed = false;
  calling = false;
  focus: Focus | null = null;
  flashlight = false;
  lowWarned = false;
  /** 已经和房主对上了 */
  live = false;
  /** 演到房主的哪一刻 */
  time = 0;
  private hand: ChalkHand;
  private events: SimEvent[] = [];
  private since = 0;
  private clock0 = 0;
  private skew = 0;
  private down = false;
  private downT = 0;
  private lastUse = 1;
  private seq = 1;
  /** 预测过的每一步走到了哪儿，等房主确认 */
  private trail: { seq: number; x: number; z: number; stamina: number }[] = [];
  private snaps: Snap[] = [];
  private due: Due[] = [];
  /** 本机时间（只在走步时前进）和房主时间差多少 */
  private local = 0;
  private offset = 0;
  private delay = 0.09;
  private names = new Map<number, { name: string; online: boolean }>();

  constructor(
    seed: number,
    readonly slot: number,
  ) {
    this.plan = buildLevel1(seed);
    const g = this.plan.grid;
    this.lamps = new Lamps(this.plan);
    this.arrival = new Lift(g, this.plan.arrival, false);
    this.exit = new Lift(g, this.plan.exit, false);
    this.exit.lamp = 0;
    this.arrival.display = '5';
    this.collider = new Collider([...this.plan.solids, ...cabSolids(this.arrival.frame), ...cabSolids(this.exit.frame)]);
    this.collider.dynamic.push(this.arrival.gate, this.exit.gate);
    this.hand = new ChalkHand(this.plan, () => Math.random(), slot);
    const p = this.arrival.frame.world(0, 1.6);
    this.player.x = p.x;
    this.player.z = p.z;
    this.player.yaw = this.arrival.frame.theta;
  }

  // ———— 从房主那儿来 ————

  /** 刚进来或者重新连上：全部换成房主的 */
  sync(f: Full): void {
    this.due = [];
    this.snaps = [];
    this.trail = [];
    this.out.walk = [];
    this.time = f.time;
    this.local = 0;
    this.offset = f.time;
    this.applyShared(f.shared);
    if (f.shared.pr.power) for (const l of this.plan.lamps) if (l.status === 'unpowered') l.status = 'on';
    this.lamps.load(f.time, f.lamps);
    this.chalk = ChalkBook.parse(f.chalk);
    this.chalk.maxStrokes *= 2;
    this.chalk.maxPoints *= 2;
    this.chalk.version = Math.floor(f.time * 1000) + 1;
    this.chalk.log = [];
    this.player.load(f.you);
    this.player.yaw = f.yaw;
    this.progress.battery = f.battery;
    this.down = f.shared.crew.some(([slot, , , down]) => slot === this.slot && down);
    this.downT = 0;
    this.nudge.x = this.nudge.z = 0;
    this.live = true;
  }

  onSnap(s: Snap): void {
    const last = this.snaps[this.snaps.length - 1];
    if (last && s.time <= last.time) return;
    this.snaps.push(s);
    if (this.snaps.length > 60) this.snaps.shift();
    // 走得最快的那个包最接近真实的时间差；慢慢往下放，跟得上时钟漂移
    const sample = s.time - this.local;
    this.offset = sample > this.offset || Math.abs(sample - this.offset) > 0.6 ? sample : this.offset - 0.0006;
    this.reconcile(s);
  }

  onEvents(at: number, events: readonly SimEvent[], lamps: readonly LampOp[]): void {
    for (const l of lamps) this.due.push({ at, l });
    for (const e of events) {
      // 自己被抓不等：房主那边已经不收你的脚步了
      if (e.type === 'caught' && e.who === this.slot) this.fall(e);
      else this.due.push({ at, e });
    }
  }

  onShared(at: number, s: Shared): void {
    this.due.push({ at, s });
  }

  private applyShared(s: Shared): void {
    const pr = this.progress;
    const { battery } = pr;
    Object.assign(pr, s.pr);
    pr.battery = battery;
    this.phase = s.phase;
    this.since = s.since;
    this.clock0 = s.clock;
    this.introPressed = s.pressed;
    this.calling = s.calling;
    for (const [i, l] of [this.arrival, this.exit].entries()) [l.display, l.arrow, l.lit, l.doorTarget] = s.lifts[i]!;
    for (const [slot, name, online, , skew] of s.crew) {
      if (slot === this.slot) this.skew = skew;
      else this.names.set(slot, { name, online });
    }
  }

  private fall(e: SimEvent): void {
    if (this.down) return;
    this.down = true;
    this.downT = 0;
    this.focus = null;
    this.hand.drop();
    this.out.walk = [];
    this.trail = [];
    this.events.push(e);
  }

  /** 房主算的和我预测的不一样：按他的来，再把后面没确认的几步重走一遍 */
  private reconcile(s: Snap): void {
    const w = this.out.walk;
    while (w.length && w[0]!.seq <= s.ack) w.shift();
    let mine: { x: number; z: number; stamina: number } | undefined;
    while (this.trail.length && this.trail[0]!.seq <= s.ack) mine = this.trail.shift();
    if (Math.abs(s.battery - this.progress.battery) > 0.04) this.progress.battery = s.battery;
    if (this.down || s.down || !mine) return;
    const [x, z, , , stamina] = s.you;
    if (Math.hypot(mine.x - x, mine.z - z) < 0.02 && Math.abs(mine.stamina - stamina) < 0.05) return;
    const p = this.player;
    const ox = p.x;
    const oz = p.z;
    const { yaw } = p;
    p.load(s.you);
    this.trail.length = 0;
    for (const i of w) {
      p.update(TICK, i, this.collider);
      this.trail.push({ seq: i.seq, x: p.x, z: p.z, stamina: p.stamina });
    }
    p.yaw = yaw;
    this.nudge.x += ox - p.x;
    this.nudge.z += oz - p.z;
    if (Math.hypot(this.nudge.x, this.nudge.z) > 1.4) this.nudge.x = this.nudge.z = 0;
  }

  // ———— 我这边 ————

  get scene(): Phase {
    return this.down ? 'blackout' : this.phase;
  }
  get sceneT(): number {
    return this.down ? this.downT : this.time - this.since;
  }
  get clock(): number {
    return this.time + this.clock0 + this.skew;
  }
  get hunted(): boolean {
    return this.eater.prey === this.slot;
  }
  get chalkHit(): WallHit | null {
    return this.hand.hit;
  }
  get playerCell(): number {
    return this.plan.grid.cellAt(this.player.x, this.player.z);
  }
  /** 手电的电装在自己身上 */
  get kit(): Progress {
    return this.progress;
  }

  aimWall(yaw: number, pitch: number): WallHit | null {
    return this.hand.aim(this.player, yaw, pitch);
  }

  drain(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  step(dt: number, input: SimInput): void {
    if (!this.live) return;
    this.local += dt;
    this.playout(dt);
    const k = Math.exp(-9 * dt);
    this.nudge.x *= k;
    this.nudge.z *= k;
    if (this.down) {
      this.downT += dt;
      return;
    }
    if (this.phase === 'done') return;

    // 走：先自己算，同时记下来发给房主
    stepLight(this, dt, input.toggleLight, (e) => this.events.push(e));
    const i = quantize({ seq: this.seq++, forward: input.forward, strafe: input.strafe, yaw: input.yaw, pitch: input.pitch, run: input.run, crouch: input.crouch, light: this.flashlight, back: !!input.back });
    const p = this.player;
    if (p.update(TICK, i, this.collider)) this.events.push({ type: 'step', running: p.running, crouching: i.crouch, surface: this.plan.zone[this.playerCell] === 3 ? 'metal' : 'carpet' });
    this.out.walk.push(i);
    if (this.out.walk.length > 120) this.out.walk.shift();
    this.trail.push({ seq: i.seq, x: p.x, z: p.z, stamina: p.stamina });
    if (this.trail.length > 240) this.trail.shift();

    this.focus = findFocus(this, p, input.yaw, input.pitch);
    this.lastUse += dt;
    if (input.interact && this.focus && this.lastUse > 0.35) {
      this.lastUse = 0;
      const { id } = this.focus;
      // 看纸不用问房主，除非是第一次捡
      if (id === 'sheet') this.events.push({ type: 'sheet' });
      else if (id.startsWith('note:') && this.progress.notes.includes(id.slice(5))) this.events.push({ type: 'note', id: id.slice(5), first: false });
      else this.out.use.push(id);
    }
    const drew = this.hand.step(dt, this.chalk, p, input.yaw, input.pitch, input.chalk && this.phase !== 'leaving');
    if (drew) this.events.push({ type: 'chalk', tap: drew === 'tap' });
    if (this.chalk.log!.length) {
      this.out.chalk.push(...this.chalk.log!);
      this.chalk.log!.length = 0;
    }
  }

  // ———— 照房主的演 ————

  private playout(dt: number): void {
    const newest = this.snaps[this.snaps.length - 1];
    const want = this.local + this.offset - this.delay;
    const gap = want - this.time;
    let jumped = false;
    if (Math.abs(gap) > 0.7) {
      jumped = gap > 0;
      this.time = Math.max(this.time, want);
    } else this.time += dt * (1 + Math.max(-0.5, Math.min(0.5, gap * 4)));
    // 快演到头了说明网络在抖，多留一点余量；稳的时候慢慢收回来
    if (newest && this.time > newest.time) this.delay = Math.min(0.35, this.delay + dt * 0.5);
    else this.delay = Math.max(0.07, this.delay - dt * 0.002);

    // 到点的事按顺序发生
    let n = 0;
    for (; n < this.due.length && this.due[n]!.at <= this.time; n++) {
      const d = this.due[n]!;
      this.lamps.time = d.at;
      if (d.l) this.lamps.apply(d.l);
      if (d.s) this.applyShared(d.s);
      if (d.e) this.happen(d.e, jumped && this.time - d.at > 1);
    }
    if (n) this.due.splice(0, n);
    this.lamps.time = this.time - dt;
    this.lamps.update(dt);
    if (newest) this.pose(newest);
    for (const l of [this.arrival, this.exit]) l.applyGate();
  }

  /** stale：切到别的页面很久才回来，攒下的声音和画面就不补演了 */
  private happen(e: SimEvent, stale: boolean): void {
    if (e.type === 'say' && e.who !== this.slot) return;
    if (e.type === 'wake' && e.who === this.slot) this.rise();
    if (stale && e.type !== 'wake' && e.type !== 'note' && e.type !== 'levelDone' && e.type !== 'checkpoint') return;
    this.events.push(e);
  }

  private rise(): void {
    const s = this.snaps[this.snaps.length - 1];
    this.down = false;
    this.flashlight = false;
    this.lowWarned = false;
    this.out.walk = [];
    this.trail = [];
    this.nudge.x = this.nudge.z = 0;
    if (!s) return;
    this.player.load(s.you);
    this.player.yaw = this.arrival.frame.outward(this.player.x, this.player.z);
    this.progress.battery = s.battery;
  }

  private pose(newest: Snap): void {
    let i = this.snaps.length - 1;
    while (i > 0 && this.snaps[i]!.time > this.time) i--;
    const a = this.snaps[i]!;
    const b = this.snaps[i + 1] ?? a;
    const k = b === a ? 0 : Math.max(0, Math.min(1, (this.time - a.time) / (b.time - a.time)));
    if (i > 0) this.snaps.splice(0, i);

    const e = this.eater;
    e.state = a.eater.state;
    e.present = e.state !== 'absent';
    e.x = a.eater.x;
    e.z = a.eater.z;
    e.steps = a.eater.steps;
    e.prey = a.eater.prey;
    e.relentless = this.progress.power && e.present;

    for (const [n, l] of [this.arrival, this.exit].entries()) {
      const p = a.lifts[n]!;
      const q = b.lifts[n]!;
      l.door = lerp(p.door, q.door, k);
      l.lamp = lerp(p.lamp, q.lamp, k);
      l.motion = lerp(p.motion, q.motion, k);
      l.travel = lerp(p.travel, q.travel, k);
    }
    // 有没有人在，看最新的；站在哪儿，看演到的那一刻
    this.mates = newest.crew.map((now) => {
      const p = a.crew.find((m) => m.slot === now.slot) ?? now;
      const q = b.crew.find((m) => m.slot === now.slot) ?? p;
      const jump = Math.hypot(q.x - p.x, q.z - p.z) > 1.5;
      const t = jump ? 1 : k;
      let step = q.stride - p.stride;
      if (step < -512) step += 1024;
      return {
        slot: now.slot,
        name: this.names.get(now.slot)?.name ?? '',
        online: true,
        x: lerp(p.x, q.x, t),
        z: lerp(p.z, q.z, t),
        yaw: p.yaw + wrapAngle(q.yaw - p.yaw) * t,
        pitch: lerp(p.pitch, q.pitch, t),
        crouch: lerp(p.crouch, q.crouch, t),
        stride: p.stride + step * t,
        speed: lerp(p.speed, q.speed, t),
        running: p.running,
        light: p.light,
        back: p.back,
        down: p.down,
      };
    });
  }
}
