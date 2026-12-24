/**
 * “灭灯的”。规则只有三条，全是玩家能看出来的：
 *   1. 只在灯闪的那一下移动，一次走一格，走到哪一格，那一格的灯就灭。
 *   2. 只能走灯亮着的格子。灯坏了的地方、它自己刚灭过的地方，都进不去。
 *   3. 手电也是灯：开着手电，你脚下那一格就算亮的。
 *
 * 人多的时候再加两条，同样是看得出来、用得上的：
 *   4. 它一次只追一个人。被盯上的人，头顶的灯跟着它的步子一起抖。
 *   5. 谁近、谁亮就追谁：开着手电的人，在它眼里近一半；刚敲过墙的也近。
 *      换人的那一下它要停一拍。躲进黑处，它就去找还亮着的人。
 */
import { clamp01 } from '../core/math';
import type { Rng } from '../core/rng';
import { distanceField, findPath } from './grid';
import type { Lamps } from './lamps';
import type { LevelPlan } from './level';

export type EaterState = 'absent' | 'omen' | 'wander' | 'search' | 'chase' | 'loiter';

export interface PlayerView {
  x: number;
  z: number;
  cell: number;
  flashlight: boolean;
  running: boolean;
  moving: boolean;
  crouching: boolean;
  /** 联机时是几号；单人没有 */
  id?: number;
  /** 刚敲过墙 */
  loud?: boolean;
}

export type EaterEvent =
  | { type: 'eaterStep'; from: number; to: number; state: EaterState }
  | { type: 'eaterStall'; cell: number; state: EaterState }
  | { type: 'eaterTell'; cell: number }
  | { type: 'eaterState'; from: EaterState; to: EaterState; prey?: number }
  /** 换人了：停一拍，转向另一个 */
  | { type: 'eaterTurn'; cell: number; prey: number }
  | { type: 'caught' };

export const EATER = {
  relight: 13, // 被灭的灯多久恢复
  blinkRadius: 15,
  catchDistance: 1.15,
  lungeDistance: 3.4,
  sightLit: 19,
  hearRunCells: 7,
  tell: 0.34, // 落脚前多久，下一盏灯先闪
  lightPull: 0.5, // 开着手电的人，在它眼里近多少
  loudPull: 0.6,
  turnMargin: 0.62, // 别人要近到这个比例，它才换人
  knockCells: 15, // 敲墙传多远
  hasteBeat: 0.06, // 每多一个人，步子快多少
  hasteAlert: 0.35, // 每多一个人，警觉快多少
};

export class LampEater {
  state: EaterState = 'absent';
  cell = -1;
  x = 0;
  z = 0;
  steps = 0;
  /** 0..1，满了就追 */
  alert = 0;
  /** 知道你在哪，不会跟丢（送电之后） */
  relentless = false;
  /** 被抓过几次就放慢一点，0..4。不告诉玩家 */
  mercy = 0;
  /** 人多就快一点，0..3 */
  haste = 0;
  /** 盯着几号 */
  prey = 0;
  /** 这一刻还站着的所有人。单人时就一个 */
  crew: readonly PlayerView[] = [];
  events: EaterEvent[] = [];
  /** 刚抓到的是几号 */
  got = 0;

  private timer = 0;
  private planned = -1;
  private told = false;
  private goal = -1;
  private lastSeen = -1;
  private unseen = 0;
  private patience = 0;
  private calm = 0;
  private searching = 0;
  private omenPath: number[] = [];
  private turning = false;

  constructor(
    private readonly plan: LevelPlan,
    private readonly lamps: Lamps,
    private readonly rng: Rng,
  ) {}

  get present(): boolean {
    return this.state !== 'absent';
  }

  place(cell: number, state: EaterState, delay = 1.2): void {
    this.cell = cell;
    this.moveTo(cell);
    this.setState(state);
    this.timer = delay;
    this.planned = -1;
    this.told = false;
    this.goal = -1;
    this.lamps.take(cell, EATER.relight);
  }

  remove(): void {
    this.setState('absent');
    this.cell = -1;
    this.alert = 0;
    this.goal = -1;
  }

  /** 只露一面：沿给定的路走完就消失，不理人 */
  omen(path: number[]): void {
    this.omenPath = path.slice(1);
    this.place(path[0]!, 'omen', 0.9);
  }

  startChase(playerCell: number, delay: number, prey = this.prey): void {
    this.prey = prey;
    this.turning = false;
    this.lastSeen = playerCell;
    this.unseen = 0;
    this.alert = 1;
    this.setState('chase');
    this.timer = delay;
    this.planned = -1;
    this.told = false;
  }

  /** 导演给的游荡目标 */
  suggest(cell: number): void {
    if (this.state === 'wander') this.goal = cell;
  }

  get wantsGoal(): boolean {
    return this.state === 'wander' && (this.goal === -1 || this.goal === this.cell);
  }

  private moveTo(cell: number): void {
    this.cell = cell;
    this.x = this.plan.grid.centerX(cell);
    this.z = this.plan.grid.centerZ(cell);
  }

  private setState(s: EaterState): void {
    if (s === this.state) return;
    this.events.push({ type: 'eaterState', from: this.state, to: s, ...(this.crew.length > 1 || this.prey ? { prey: this.prey } : {}) });
    this.state = s;
    this.searching = 0;
  }

  canEnter(cell: number, p: PlayerView): boolean {
    if (this.plan.zone[cell] === 3) return false;
    // 已经放弃了，走的时候绕开你，不会顺路撞上
    if (this.leaving && this.near(cell, p)) return false;
    if (this.lamps.lit(cell) || (p.flashlight && cell === p.cell)) return true;
    for (const q of this.crew) if (q !== p && q.flashlight && cell === q.cell) return true;
    return false;
  }

  private near(cell: number, p: PlayerView): boolean {
    const x = this.plan.grid.centerX(cell);
    const z = this.plan.grid.centerZ(cell);
    if (Math.hypot(x - p.x, z - p.z) < 3.4) return true;
    for (const q of this.crew) if (q !== p && Math.hypot(x - q.x, z - q.z) < 3.4) return true;
    return false;
  }

  private get leaving(): boolean {
    return this.state === 'wander' && this.calm > 0;
  }

  /** 玩家此刻是不是“亮着的” */
  exposed(p: PlayerView): boolean {
    return p.flashlight || this.lamps.lit(p.cell);
  }

  sees(p: PlayerView): boolean {
    if (!this.exposed(p)) return false;
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    const range = EATER.sightLit * (p.crouching ? 0.55 : 1) * (p.flashlight ? 1.15 : 1);
    return d < range && this.plan.occ.clear(this.x, this.z, p.x, p.z);
  }

  private hears(p: PlayerView): boolean {
    if (p.loud && distanceField(this.plan.grid, this.cell)[p.cell]! <= EATER.knockCells) return true;
    if (!p.moving) return false;
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    if (p.running) return d < EATER.hearRunCells * 3 && distanceField(this.plan.grid, this.cell)[p.cell]! <= EATER.hearRunCells + 2;
    return !p.crouching && d < 4.2;
  }

  update(dt: number, who: PlayerView | readonly PlayerView[]): void {
    this.crew = Array.isArray(who) ? (who as readonly PlayerView[]) : [who as PlayerView];
    if (this.state === 'absent') return;
    let p = this.target();
    if (!p) {
      // 一个能追的人都没有：原地站着
      this.timer = Math.max(0.5, this.timer - dt);
      return;
    }
    if (this.state !== 'omen') {
      this.perceive(dt, p);
      p = this.target()!;
      for (const q of this.crew) {
        if (Math.hypot(q.x - this.x, q.z - this.z) >= (this.leaving ? 0.6 : EATER.catchDistance)) continue;
        this.grab(q);
        return;
      }
    }

    this.timer -= dt;
    if (!this.told && this.timer <= EATER.tell) {
      if (this.crew.length > 1) {
        p = this.retarget(p);
        // 被盯上的人，头顶的灯跟着抖
        if (this.state === 'chase') this.lamps.blinkLamp(p.cell, 0.62);
      }
      this.planned = this.turning ? -1 : this.choose(p);
      this.told = true;
      if (this.planned >= 0) {
        this.lamps.blinkLamp(this.planned, 0.8);
        this.events.push({ type: 'eaterTell', cell: this.planned });
      }
    }
    if (this.timer > 0) return;
    this.tick(p);
    this.told = false;
    this.timer = this.interval(p);
  }

  private target(): PlayerView | undefined {
    return this.crew.length === 1 ? this.crew[0] : (this.crew.find((q) => q.id === this.prey) ?? this.closest());
  }

  private closest(): PlayerView | undefined {
    let best: PlayerView | undefined;
    let bd = Infinity;
    for (const q of this.crew) {
      const d = Math.hypot(q.x - this.x, q.z - this.z);
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    if (best) this.prey = best.id ?? 0;
    return best;
  }

  private grab(q: PlayerView): void {
    this.got = q.id ?? 0;
    this.events.push({ type: 'caught' });
  }

  /** 这个人在它眼里有多远：路程，开手电和敲过墙的打折。够不着是无穷远 */
  private pull(q: PlayerView): number {
    if (!this.exposed(q)) return Infinity;
    const n = q.cell === this.cell ? 1 : this.path(q.cell, q).length;
    if (n === 0) return Infinity;
    return n * (q.flashlight ? EATER.lightPull : 1) * (q.loud ? EATER.loudPull : 1);
  }

  /** 每走一步之前想一下：还追他，还是换一个 */
  private retarget(p: PlayerView): PlayerView {
    if (this.state !== 'chase' && this.state !== 'loiter') return p;
    const cur = this.pull(p);
    let best = p;
    let bs = cur;
    for (const q of this.crew) {
      if (q === p || !(this.relentless || this.sees(q) || this.hears(q))) continue;
      const s = this.pull(q);
      if (s < bs) {
        bs = s;
        best = q;
      }
    }
    if (best === p || (cur !== Infinity && bs > cur * EATER.turnMargin)) return p;
    // 只是一时看不见，不算躲掉
    if (cur === Infinity && this.state === 'chase' && this.unseen < 1) return p;
    this.prey = best.id ?? 0;
    this.lastSeen = best.cell;
    this.unseen = 0;
    if (this.state === 'loiter') this.setState('chase');
    this.turning = true;
    this.events.push({ type: 'eaterTurn', cell: this.cell, prey: this.prey });
    return best;
  }

  /** 听见敲墙：没在追人就过来看看 */
  noise(cell: number, id: number): void {
    if (this.state !== 'wander' && this.state !== 'search') return;
    if (distanceField(this.plan.grid, this.cell)[cell]! > EATER.knockCells) return;
    this.prey = id;
    this.calm = 0;
    this.alert = Math.max(this.alert, 0.5);
    this.lastSeen = cell;
    this.setState('search');
    this.searching = 0;
    this.patience = 5;
    this.goal = cell;
  }

  private perceive(dt: number, p: PlayerView): void {
    this.calm = Math.max(0, this.calm - dt);
    const sees = this.sees(p);
    const hears = this.hears(p);
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    if (this.state === 'chase' || this.state === 'loiter') {
      if (sees || hears || (this.relentless && this.exposed(p))) {
        this.lastSeen = p.cell;
        this.unseen = 0;
        if (this.state === 'loiter' && this.path(p.cell, p).length > 0) this.setState('chase');
      } else {
        this.unseen += dt;
      }
      if (this.state === 'chase' && this.unseen > (this.relentless ? 8 : 4.5)) {
        this.setState('search');
        this.patience = 4;
        this.goal = this.lastSeen;
      }
      return;
    }
    if (this.state === 'search') {
      this.searching += dt;
      if (this.searching > 16) return this.giveUp(p, this.cell, 9);
    }
    // 送电之后：退开只是给你一个空当，缓过来就接着追
    if (this.relentless && this.calm === 0)
      for (const q of this.crew) if (this.exposed(q) && this.path(q.cell, q).length > 0) return this.startChase(q.cell, 0.9, q.id ?? 0);
    // 还没盯上谁：看得最清楚的那个最显眼
    let most: PlayerView | null = null;
    let rate = 0;
    for (const q of this.crew) {
      const s = q === p ? sees : this.sees(q);
      if (!s && !(q === p ? hears : this.hears(q))) continue;
      const far = q === p ? d : Math.hypot(q.x - this.x, q.z - this.z);
      const r = s ? 0.35 + 1.9 * clamp01(1 - far / EATER.sightLit) ** 1.3 : 0.45;
      if (r > rate) {
        rate = r;
        most = q;
      }
    }
    if (most) {
      this.lastSeen = most.cell;
      this.prey = most.id ?? 0;
      rate *= (1 - 0.1 * this.mercy) * (1 + EATER.hasteAlert * this.haste);
      if (this.calm > 0) rate *= 0.35;
      if (this.state === 'search') rate *= 1.8;
      this.alert += rate * dt;
      if (this.alert >= 1) this.startChase(most.cell, 0.9);
      else if (this.alert > 0.45 && this.state === 'wander') {
        this.setState('search');
        this.patience = 5;
        this.goal = most.cell;
      }
    } else {
      this.alert = Math.max(0, this.alert - dt * 0.12);
    }
  }

  private path(to: number, p: PlayerView): number[] {
    return findPath(this.plan.grid, this.cell, to, (c) => this.canEnter(c, p));
  }

  /** 够不着目标时，站到离它最近的亮格子上 */
  private nearestReachable(to: number, p: PlayerView): number {
    const g = this.plan.grid;
    const reach = distanceField(g, this.cell, (c) => this.canEnter(c, p));
    const field = distanceField(g, to);
    let best = this.cell;
    let bd = field[this.cell]! < 0 ? 999 : field[this.cell]!;
    for (let i = 0; i < reach.length; i++) {
      if (reach[i]! < 0 || field[i]! < 0) continue;
      const d = field[i]! + reach[i]! * 0.01;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** 决定下一格；-1 表示原地不动 */
  private choose(p: PlayerView): number {
    switch (this.state) {
      case 'omen':
        return this.omenPath[0] ?? -1;
      case 'chase': {
        const direct = this.path(this.lastSeen, p);
        if (direct.length > 1) return direct[1]!;
        if (this.cell === this.lastSeen) return -1;
        const alt = this.path(this.nearestReachable(this.lastSeen, p), p);
        return alt.length > 1 ? alt[1]! : -1;
      }
      case 'loiter':
        return -1;
      case 'search':
      case 'wander': {
        if (this.goal < 0 || this.goal === this.cell) return -1;
        const path = this.path(this.goal, p);
        if (path.length > 1) return path[1]!;
        const alt = this.path(this.nearestReachable(this.goal, p), p);
        if (alt.length > 1) return alt[1]!;
        this.goal = -1;
        return -1;
      }
      default:
        return -1;
    }
  }

  private tick(p: PlayerView): void {
    this.lamps.blink(this.x, this.z, EATER.blinkRadius, this.state === 'wander' ? 0.75 : 1);

    // 换人的这一拍：转过去，不走
    if (this.turning) {
      this.turning = false;
      this.lamps.take(this.cell, EATER.relight);
      return;
    }

    // 扑：你在亮处，又离它只有一格。先扑它盯着的那个，挨得太近的别人也一样
    if (this.state === 'chase' || this.state === 'search') {
      if (this.inReach(p)) return this.grab(p);
      for (const q of this.crew) if (q !== p && this.inReach(q)) return this.grab(q);
    }

    const next = this.planned;
    if (next >= 0 && this.canEnter(next, p)) {
      const from = this.cell;
      this.lamps.take(from, EATER.relight);
      this.moveTo(next);
      this.lamps.take(next, EATER.relight);
      this.steps++;
      this.events.push({ type: 'eaterStep', from, to: next, state: this.state });
      if (this.state === 'omen') this.omenPath.shift();
    } else {
      // 站着不动时脚下那盏继续灭着
      this.lamps.take(this.cell, EATER.relight);
      this.events.push({ type: 'eaterStall', cell: this.cell, state: this.state });
      this.stalled(p);
    }
    if (this.state === 'omen' && this.omenPath.length === 0) this.remove();
  }

  private inReach(p: PlayerView): boolean {
    if (!this.exposed(p) || Math.hypot(p.x - this.x, p.z - this.z) >= EATER.lungeDistance) return false;
    const n = this.path(p.cell, p).length;
    return n > 0 && n <= 2 && this.plan.occ.clear(this.x, this.z, p.x, p.z);
  }

  private stalled(p: PlayerView): void {
    if (this.state === 'chase') {
      // 够不着：在边上站一会儿
      this.setState('loiter');
      this.patience = this.relentless ? 4 : 5;
    } else if (this.state === 'loiter') {
      if (--this.patience <= 0) this.giveUp(p, p.cell, this.relentless ? 5 : 14);
    } else if (this.state === 'search') {
      if (--this.patience <= 0) this.giveUp(p, this.cell, 9);
      else {
        const near = this.around(this.lastSeen >= 0 ? this.lastSeen : this.cell, 1, 3, p);
        if (near >= 0) this.goal = near;
      }
    } else if (this.state === 'wander') {
      this.goal = -1;
    }
  }

  /** 不找了，走远一点 */
  private giveUp(p: PlayerView, from: number, calm: number): void {
    this.calm = calm / (1 + 0.6 * this.haste);
    this.alert = 0;
    this.setState('wander');
    const near = this.relentless ? this.around(from, 4, 6, p) : -1;
    this.goal = near >= 0 ? near : this.awayFrom(from, p);
  }

  private around(center: number, min: number, max: number, p: PlayerView): number {
    const field = distanceField(this.plan.grid, center);
    const reach = distanceField(this.plan.grid, this.cell, (c) => this.canEnter(c, p));
    const list: number[] = [];
    for (let i = 0; i < field.length; i++) if (field[i]! >= min && field[i]! <= max && reach[i]! > 0) list.push(i);
    return list.length ? this.rng.pick(list) : -1;
  }

  private awayFrom(center: number, p: PlayerView): number {
    const far = this.around(center, 7, 12, p);
    return far >= 0 ? far : this.around(center, 4, 20, p);
  }

  interval(p: PlayerView): number {
    return this.beat(p) * (1 - EATER.hasteBeat * this.haste);
  }

  private beat(p: PlayerView): number {
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    switch (this.state) {
      case 'omen':
        return 0.62;
      case 'chase':
        return (d > 21 ? 0.6 : d > 12 ? 0.74 : 0.88) * (1 + 0.07 * this.mercy);
      case 'loiter':
        return 1.25;
      case 'search':
        return 1.25;
      default:
        // 放弃之后走得利索，人从黑处出来不会迎面又撞上
        return this.relentless ? 1 : this.calm > 0 ? 1.15 : 2.3;
    }
  }
}
