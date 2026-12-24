/**
 * “灭灯的”。规则只有三条，全是玩家能看出来的：
 *   1. 只在灯闪的那一下移动，一次走一格，走到哪一格，那一格的灯就灭。
 *   2. 只能走灯亮着的格子。灯坏了的地方、它自己刚灭过的地方，都进不去。
 *   3. 手电也是灯：开着手电，你脚下那一格就算亮的。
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
}

export type EaterEvent =
  | { type: 'eaterStep'; from: number; to: number; state: EaterState }
  | { type: 'eaterStall'; cell: number; state: EaterState }
  | { type: 'eaterTell'; cell: number }
  | { type: 'eaterState'; from: EaterState; to: EaterState }
  | { type: 'caught' };

export const EATER = {
  relight: 13, // 被灭的灯多久恢复
  blinkRadius: 15,
  catchDistance: 1.15,
  lungeDistance: 3.4,
  sightLit: 19,
  hearRunCells: 7,
  tell: 0.34, // 落脚前多久，下一盏灯先闪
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
  events: EaterEvent[] = [];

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

  startChase(playerCell: number, delay: number): void {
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
    this.events.push({ type: 'eaterState', from: this.state, to: s });
    this.state = s;
    this.searching = 0;
  }

  canEnter(cell: number, p: PlayerView): boolean {
    if (this.plan.zone[cell] === 3) return false;
    // 已经放弃了，走的时候绕开你，不会顺路撞上
    if (this.leaving && Math.hypot(this.plan.grid.centerX(cell) - p.x, this.plan.grid.centerZ(cell) - p.z) < 3.4) return false;
    return this.lamps.lit(cell) || (p.flashlight && cell === p.cell);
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
    if (!p.moving) return false;
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    if (p.running) return d < EATER.hearRunCells * 3 && distanceField(this.plan.grid, this.cell)[p.cell]! <= EATER.hearRunCells + 2;
    return !p.crouching && d < 4.2;
  }

  update(dt: number, p: PlayerView): void {
    if (this.state === 'absent') return;
    if (this.state !== 'omen') {
      this.perceive(dt, p);
      const d = Math.hypot(p.x - this.x, p.z - this.z);
      if (d < (this.leaving ? 0.6 : EATER.catchDistance)) {
        this.events.push({ type: 'caught' });
        return;
      }
    }

    this.timer -= dt;
    if (!this.told && this.timer <= EATER.tell) {
      this.planned = this.choose(p);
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
    if (this.relentless && this.calm === 0 && this.exposed(p) && this.path(p.cell, p).length > 0) return this.startChase(p.cell, 0.9);
    if (sees || hears) {
      this.lastSeen = p.cell;
      let rate = sees ? 0.35 + 1.9 * clamp01(1 - d / EATER.sightLit) ** 1.3 : 0.45;
      rate *= 1 - 0.1 * this.mercy;
      if (this.calm > 0) rate *= 0.35;
      if (this.state === 'search') rate *= 1.8;
      this.alert += rate * dt;
      if (this.alert >= 1) this.startChase(p.cell, 0.9);
      else if (this.alert > 0.45 && this.state === 'wander') {
        this.setState('search');
        this.patience = 5;
        this.goal = p.cell;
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

    // 扑：你在亮处，又离它只有一格
    if ((this.state === 'chase' || this.state === 'search') && this.exposed(p)) {
      const d = Math.hypot(p.x - this.x, p.z - this.z);
      if (d < EATER.lungeDistance && this.path(p.cell, p).length > 0 && this.path(p.cell, p).length <= 2 && this.plan.occ.clear(this.x, this.z, p.x, p.z)) {
        this.events.push({ type: 'caught' });
        return;
      }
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
    this.calm = calm;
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
