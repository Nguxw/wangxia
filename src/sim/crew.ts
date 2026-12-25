/**
 * 几个人一起走第一层。地图、灯、电梯、互动都沿用单人那一套，这里只换四样：
 * 它追谁（导演）、被抓的人单独醒来、人齐了电梯才走、敲墙。
 *
 * 只在房主的机器上跑；别人发来走路的输入和“用一下”，由这里结算。
 */
import { ChalkBook } from './chalk';
import type { PlayerView } from './eater';
import { focusSpot, type FocusId } from './focus';
import { stepLight } from './light';
import { Level1Sim, Member, type Mate, type Phase, type Progress, type SimEvent, type SimInput } from './sim';

export const CREW_MAX = 4;
/** 轿厢里四个人各站哪儿 */
const SPOTS = [
  [-0.4, 0.95],
  [0.36, 0.95],
  [-0.4, 1.58],
  [0.36, 1.58],
] as const;
const DOWN_SECONDS = 4.6;
const KNOCK = { every: 0.8, loud: 2.6 };
export const TICK = 1 / 60;

/** 别人发来的一步输入。全是“此刻是什么”，丢几个包也不会漏掉动作 */
export interface StepInput {
  seq: number;
  forward: number;
  strafe: number;
  yaw: number;
  pitch: number;
  run: boolean;
  crouch: boolean;
  light: boolean;
  /** 正回头看：只影响别人眼里的样子 */
  back: boolean;
}

export class CrewMember extends Member {
  name = '';
  online = false;
  /** 被抓了，还没醒 */
  down = false;
  /** 倒下或醒来之后过了多久 */
  t = 0;
  caught = 0;
  /** 送电之后被抓过几次 */
  finalRuns = 0;
  /** 摄像机上的时间比别人的快多少：醒来的人，时间对不上 */
  skew = 0;
  pitch = 0;
  crouching = false;
  back = false;
  queue: StepInput[] = [];
  /** 结算到对方的第几步 */
  ack = 0;
  loudUntil = -1;
  lastKnock = -9;
  /** 上一次在他那边按“用”是什么时候 */
  lastAct = -9;
  /** 上一次被它盯着是什么时候 */
  threat = 0;
  private idle = 0;
  readonly pose: Mate;

  constructor(slot: number, kit: { battery: number }, plan: Level1Sim['plan'], wobble: () => number) {
    super(slot, kit, plan, wobble, true);
    this.pose = { slot, name: '', x: 0, z: 0, yaw: 0, pitch: 0, crouch: 0, stride: 0, speed: 0, running: false, light: false, back: false, down: false, online: false };
  }

  /** 把排队的输入走完。正常一步对一步，攒多了就赶一赶 */
  walk(sim: CrewSim): void {
    const q = this.queue;
    if (!q.length) {
      this.idle += TICK;
      if (this.idle > 0.4) {
        this.player.vx = this.player.vz = 0;
        this.player.running = false;
      }
      return;
    }
    this.idle = 0;
    for (let k = q.length > 24 ? 6 : q.length > 10 ? 3 : q.length > 4 ? 2 : 1; k > 0 && q.length; k--) {
      const i = q.shift()!;
      this.ack = i.seq;
      this.pitch = i.pitch;
      this.crouching = i.crouch;
      this.back = i.back;
      this.player.update(TICK, i, sim.collider);
      // 他那边自己算着电量，这里只当裁判，不出声
      this.flashlight = i.light && this.kit.battery > 0;
      stepLight(this, TICK, false, () => {});
    }
  }

  show(): Mate {
    const p = this.player;
    const o = this.pose;
    o.name = this.name;
    o.x = p.x;
    o.z = p.z;
    o.yaw = p.yaw;
    o.pitch = this.pitch;
    o.crouch = p.crouch;
    o.stride = p.stride;
    o.speed = p.speed;
    o.running = p.running;
    o.light = this.flashlight && !this.down;
    o.back = this.back && !this.down;
    o.down = this.down;
    o.online = this.online;
    return o;
  }
}

export class CrewSim extends Level1Sim {
  readonly crew: CrewMember[] = [];
  /** 抓到人之后，它在原地站一会儿 */
  private sated = 0;
  /** 合闸的人 */
  private thrower = 0;
  private readonly views: PlayerView[] = [];
  private others: Mate[] = [];

  constructor(seed: number, progress?: Progress, chalk?: ChalkBook) {
    super(seed, progress, chalk);
    for (let slot = 0; slot < CREW_MAX; slot++) this.crew.push(new CrewMember(slot, slot === 0 ? this.progress : { battery: 1 }, this.plan, () => this.rng.next()));
    // 基类里先建好的那个“我”换成 0 号
    this.me = this.crew[0]!;
    this.chalk.maxStrokes *= 2;
    this.chalk.maxPoints *= 2;
    this.chalk.log = [];
    this.lamps.log = [];
    this.join(0, '');
  }

  protected override get crewed(): boolean {
    return true;
  }

  private get mine(): CrewMember {
    return this.crew[0]!;
  }

  // ———— 谁在 ————

  /** 进来，或者掉线之后回来 */
  join(slot: number, name: string): void {
    const m = this.crew[slot]!;
    const back = m.t > 0;
    m.name = name;
    m.online = true;
    m.queue = [];
    m.threat = this.time;
    if (m.down) m.t = DOWN_SECONDS;
    // 回来的人还站在掉线的地方；它就在旁边，或者第一次进来，就从梯口开始
    const e = this.eater;
    const risky = e.present && Math.hypot(e.x - m.player.x, e.z - m.player.z) < 12;
    if (!back || risky || this.phase === 'intro') this.stand(m);
    m.t = Math.max(m.t, 1e-6);
  }

  leave(slot: number): void {
    const m = this.crew[slot]!;
    m.online = false;
    m.flashlight = false;
    m.queue = [];
    m.focus = null;
    m.player.vx = m.player.vz = 0;
  }

  private stand(m: CrewMember): void {
    const [x, z] = SPOTS[m.slot]!;
    this.putInCab(m, x, z);
    // 站得偏的人直走会顶在门框上，让他一睁眼就冲着门口
    m.player.yaw = this.arrival.frame.outward(m.player.x, m.player.z);
  }

  /** 房间里现在有几个人 */
  get size(): number {
    let n = 0;
    for (const m of this.crew) if (m.online) n++;
    return n;
  }

  /** 站着、不在轿厢里的人：它只能追这些 */
  private outside(): CrewMember[] {
    return this.crew.filter((m) => m.online && !m.down && this.plan.zone[this.cellOf(m)] !== 3);
  }

  // ———— 我这边看到的 ————

  override get scene(): Phase {
    return this.mine.down ? 'blackout' : this.phase;
  }
  override get sceneT(): number {
    return this.mine.down ? this.mine.t : this.t;
  }
  override get clock(): number {
    return this.progress.clock + this.mine.skew;
  }
  override get hunted(): boolean {
    return this.eater.prey === 0;
  }
  /** 离出口电梯最近的路还有几格，按人算 */
  exitCells(slot: number): number {
    return this.distToLobby[this.cellOf(this.crew[slot]!)]!;
  }
  override get mates(): readonly Mate[] {
    return this.others;
  }

  protected override emit(e: SimEvent, m?: Member): void {
    if (m) e.who = m.slot;
    this.events.push(e);
  }

  // ———— 一步 ————

  override step(dt: number, input: SimInput): void {
    this.stepWorld(dt);
    if (this.phase === 'done') return;
    for (const m of this.crew) {
      if (!m.online) continue;
      m.t += dt;
      if (m.down) {
        if (m.t > DOWN_SECONDS) this.rouse(m);
      } else if (m.slot === 0) {
        m.pitch = input.pitch;
        m.crouching = input.crouch;
        m.back = !!input.back;
        this.stepPerson(m, dt, input);
      } else m.walk(this);
    }
    this.others = this.crew.filter((m) => m.slot !== 0 && m.online).map((m) => m.show());
    if (this.phase === 'intro') this.stepIntro();
    else if (this.phase === 'leaving') this.stepLeaving(dt);
    else {
      this.stepDirector(dt);
      this.stepHunt(dt);
    }
  }

  /** 别人发来的走路 */
  feed(slot: number, inputs: readonly StepInput[]): void {
    const m = this.crew[slot]!;
    if (!m.online) return;
    let last = m.queue.length ? m.queue[m.queue.length - 1]!.seq : m.ack;
    for (const i of inputs) {
      if (i.seq <= last) continue;
      last = i.seq;
      // 倒下的时候发来的都不算，但要记下收到了
      if (m.down || this.phase === 'done') m.ack = i.seq;
      else m.queue.push(i);
    }
    if (m.queue.length > 90) m.queue.splice(0, m.queue.length - 90);
  }

  /** 别人按了“用”：他那边准星对着什么就是什么，这边只核对够不够得着 */
  act(slot: number, id: FocusId): void {
    const m = this.crew[slot]!;
    if (!m.online || m.down || (this.phase !== 'intro' && this.phase !== 'play') || this.time - m.lastAct < 0.25) return;
    const at = focusSpot(this, id, m.player);
    if (!at || Math.hypot(at.x - m.player.x, at.z - m.player.z) > 3.2) return;
    if (id === 'breaker' && this.progress.power) return;
    if (id === 'call' && (this.calling || this.exit.doorTarget === 1)) return;
    if (id.startsWith('item:') && this.progress.items.includes(id.slice(5))) return;
    m.lastAct = this.time;
    this.use(id, m);
  }

  /** 敲两下墙：同伴听得见，它也听得见 */
  knock(slot: number): boolean {
    const m = this.crew[slot]!;
    if (!m.online || m.down || this.phase !== 'play' || this.time - m.lastKnock < KNOCK.every) return false;
    m.lastKnock = this.time;
    m.loudUntil = this.time + KNOCK.loud;
    this.emit({ type: 'knock', x: m.player.x, z: m.player.z }, m);
    const cell = this.cellOf(m);
    if (this.plan.zone[cell] !== 3) this.eater.noise(cell, slot);
    if (!this.eater.present && this.progress.omen) this.quiet = Math.max(0, this.quiet - 3);
    return true;
  }

  // ———— 过关：人齐了才走 ————

  protected override allAboard(): boolean {
    return this.crew.every((m) => !m.online || (!m.down && this.exit.inside(m.player.x, m.player.z)));
  }

  protected override stepLeaving(dt: number): void {
    // 门还没关上，有人又出去了：门再开
    if (this.exit.door > 0 && this.exit.motion === 0 && !this.allAboard()) {
      this.phase = 'play';
      this.t = 10;
      this.exit.doorTarget = 1;
      this.exit.doorSpeed = 0.75;
      this.exit.lit = '';
      this.emit({ type: 'door', lift: 'exit', open: true });
      return;
    }
    super.stepLeaving(dt);
  }

  // ———— 导演 ————

  protected override powerOn(m?: Member): void {
    super.powerOn(m);
    this.thrower = m?.slot ?? 0;
    this.sated = 0;
  }

  protected override inSight(x: number, z: number): boolean {
    return this.crew.some((m) => m.online && !m.down && this.plan.occ.clear(m.player.x, m.player.z, x, z));
  }

  protected override crowded(cell: number): boolean {
    const g = this.plan.grid;
    return this.crew.some((m) => m.online && !m.down && Math.hypot(g.centerX(cell) - m.player.x, g.centerZ(cell) - m.player.z) < 10);
  }

  /** 轮到谁了：最久没被盯过的；刚敲过墙的往前排 */
  private next(list: readonly CrewMember[]): CrewMember | null {
    let best: CrewMember | null = null;
    let score = -Infinity;
    for (const m of list) {
      const s = this.time - m.threat + (this.time < m.loudUntil + 6 ? 60 : 0) + this.rng.next() * 6;
      if (s > score) {
        score = s;
        best = m;
      }
    }
    return best;
  }

  private hunt(m: CrewMember, delay: number): void {
    const cell = this.cellOf(m);
    this.eater.relentless = true;
    this.eater.place(this.chaseSpawn(cell), 'wander', 0.9);
    this.eater.startChase(cell, delay, m.slot);
    this.stuck = 0;
  }

  protected override stepDirector(dt: number): void {
    const pr = this.progress;
    const e = this.eater;
    const n = this.size;
    this.quiet = Math.max(0, this.quiet - dt);
    e.haste = n - 1;
    const worn = pr.caught / Math.max(1, n);
    e.mercy = Math.min(4, worn) + (pr.power ? Math.min(3, this.crew[e.prey]?.finalRuns ?? 0) : 0);
    if (this.sated > 0) {
      this.sated -= dt;
      if (this.sated <= 0) {
        e.remove();
        e.relentless = false;
      }
      return;
    }
    const out = this.outside();
    if (this.chaseDelay > 0) {
      this.chaseDelay -= dt;
      if (this.chaseDelay > 0) return;
      this.chaseDelay = -1;
      const m = out.find((k) => k.slot === this.thrower) ?? this.next(out);
      if (m) this.hunt(m, 1.7);
      return;
    }
    if (pr.power) return this.stepFinal(dt, out, n);

    if (!pr.omen) {
      for (const m of out) {
        const cell = this.cellOf(m);
        if (this.t <= 6 || this.distFromStart[cell]! < 7) continue;
        const path = this.omenPath(cell, m.player);
        if (!path.length) continue;
        pr.omen = true;
        e.omen(path);
        this.quiet = 20 / n;
        return;
      }
      return;
    }
    if (e.state === 'omen') return;

    // 黑区没电，它进不来
    const near = out.filter((m) => this.plan.zone[this.cellOf(m)] === 0);
    if (!e.present) {
      const m = this.quiet > 0 ? null : this.next(near);
      if (!m) return;
      const spot = this.wanderSpot(this.cellOf(m), 7, 12);
      if (spot >= 0) {
        e.place(spot, 'wander', 1.5);
        this.pressure = 0;
      }
      return;
    }
    const engaged = e.state === 'chase' || e.state === 'loiter' || e.state === 'search';
    this.pressure = engaged ? -(18 + 12 * Math.min(4, worn)) / n : this.pressure + dt;
    if (engaged || !near.length) return;
    // 落得离谁都远，就换到最久没碰见它的人附近。人越多换得越勤
    const wait = pr.chases === 0 ? 14 / n : (40 + 25 * worn) / (n * n * 0.6 + 0.4);
    const far = near.every((m) => Math.hypot(e.x - m.player.x, e.z - m.player.z) > 24);
    if (this.pressure > wait && far && !this.inSight(e.x, e.z)) {
      const spot = this.wanderSpot(this.cellOf(this.next(near)!), 7, 11);
      if (spot >= 0) {
        e.place(spot, 'wander', 1.5);
        this.pressure = 0;
        return;
      }
    }
    if (e.wantsGoal) {
      const reach = Math.max(2, Math.min(11, 7 - Math.floor((this.pressure * n) / 14)));
      const goal = this.wanderSpot(this.cellOf(this.next(near)!), reach, reach + 4, true);
      if (goal >= 0) e.suggest(goal);
    }
  }

  /** 送电之后：一直追，一个接一个 */
  private stepFinal(dt: number, out: CrewMember[], n: number): void {
    const e = this.eater;
    if (!out.length) {
      // 都在轿厢里，或者都倒下了
      if (e.present) e.remove();
      e.relentless = false;
      this.quiet = Math.max(this.quiet, 3);
      return;
    }
    const lit = out.filter((m) => this.lamps.lit(this.cellOf(m)));
    // 从梯口重新跑过来的人，前半段路让他喘口气
    const fair = lit.filter((m) => {
      const d = this.distToLobby[this.cellOf(m)]!;
      return m.finalRuns === 0 || (d <= Math.max(8, 16 - 3 * m.finalRuns) && d >= 6);
    });
    if (!e.present || !e.relentless) {
      const m = this.quiet > 0 ? null : this.next(fair);
      if (m) this.hunt(m, 1.7);
      return;
    }
    this.stuck = e.state === 'chase' ? 0 : this.stuck + dt;
    if (this.stuck > 5.5 - 0.7 * (n - 1) && fair.length) this.hunt(this.next(fair)!, 1.1);
  }

  // ———— 它 ————

  private stepHunt(dt: number): void {
    const e = this.eater;
    if (this.sated > 0) return;
    this.views.length = 0;
    for (const m of this.outside()) {
      const v = this.look(m, m.crouching);
      v.id = m.slot;
      v.loud = this.time < m.loudUntil;
      this.views.push(v);
    }
    e.update(dt, this.views);
    if (e.present && (e.state === 'chase' || e.state === 'loiter')) this.crew[e.prey]!.threat = this.time;
    for (const ev of e.events) {
      // 每台机器都要知道说的是谁，只剩一个人在外面时也一样
      if (ev.type === 'eaterState') ev.prey = e.prey;
      if (ev.type === 'eaterState' && ev.to === 'chase' && ev.from !== 'loiter') this.progress.chases++;
      if (ev.type === 'caught') this.fell(this.crew[e.got]!);
      else this.emit(ev);
    }
    e.events.length = 0;
  }

  private fell(m: CrewMember): void {
    m.down = true;
    m.t = 0;
    m.focus = null;
    m.hand.drop();
    m.queue = [];
    this.emit({ type: 'caught' }, m);
    const n = this.size;
    this.sated = 1.5;
    this.quiet = this.progress.power ? Math.max(2.5, 7 - 1.4 * (n - 1)) : Math.max(4, 16 - 4.5 * (n - 1));
    this.pressure = 0;
  }

  /** 在来时的梯口醒过来，别人接着走 */
  private rouse(m: CrewMember): void {
    const pr = this.progress;
    pr.caught++;
    m.caught++;
    if (pr.power) m.finalRuns++;
    m.skew += 17 * 60 + Math.floor(this.rng.next() * 26 * 60);
    m.kit.battery = Math.max(m.kit.battery, 0.45);
    m.lowWarned = false;
    m.flashlight = false;
    m.down = false;
    m.t = 1e-6;
    m.threat = this.time;
    this.stand(m);
    m.player.stamina = 1;
    m.player.exhausted = false;
    this.arrival.door = 1;
    this.arrival.doorTarget = 1;
    this.emit({ type: 'wake', count: m.caught }, m);
    this.say('woke', m);
    this.emit({ type: 'checkpoint' });
  }
}
