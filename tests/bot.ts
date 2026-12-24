/** 机器人玩家：用和真人一样的输入去玩，拿来验证能通关、难度合适。 */
import { wrapAngle } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { CELL, Edge, distanceField, findPath } from '../src/sim/grid';
import { idleInput, Level1Sim, type SimEvent, type SimInput, type Stage } from '../src/sim/sim';

export interface BotOptions {
  /** 反应慢多少秒 */
  reaction: number;
  /** 每到一格走错的概率，模拟不认路 */
  wrongTurn: number;
  /** 看到灯闪会不会躲、会不会跑 */
  careful: boolean;
  seed: number;
  /** 走路时停下来看的时间比例 */
  dawdle: number;
  /** 联机时的分工：lift 是先去梯门口等着的那个 */
  role?: 'lift';
}

export class Bot {
  readonly input: SimInput = idleInput();
  private path: number[] = [];
  private detour = -1;
  private repath = 0;
  private dangerFor = 0;
  private hideFor = 0;
  private pause = 0;
  private lastCell = -1;
  private readonly rng: Rng;

  constructor(
    readonly sim: Stage,
    readonly o: BotOptions,
  ) {
    this.rng = new Rng(o.seed, 'bot');
  }

  private goal(): { cell: number; x?: number; y?: number; z?: number } {
    const s = this.sim;
    const pr = s.progress;
    const at = (q: { x: number; y: number; z: number }) => ({ cell: s.plan.grid.cellAt(q.x, q.z), ...q });
    const note = (id: string) => at(s.plan.notes.find((n) => n.id === id)!);
    if (s.scene === 'intro') {
      const w = s.arrival.frame.world(0.86, 0.62);
      return { cell: s.playerCell, x: w.x, y: 1.18, z: w.z };
    }
    if (!pr.notes.includes('L1-1')) return note('L1-1');
    if (!pr.metLift) {
      const w = s.exit.frame.world(-0.9, -0.1);
      return { cell: s.plan.key.lobby + 1, x: w.x, y: 1.15, z: w.z };
    }
    if (!pr.notes.includes('L1-2')) return note('L1-2');
    if (this.o.role === 'lift' && !pr.power) return { cell: s.plan.key.lobby };
    if (!pr.fuse) return at(s.plan.items.find((i) => i.id === 'fuse')!);
    if (!pr.notes.includes('L1-3')) return note('L1-3');
    if (!pr.power) return at(s.plan.props.find((p) => p.kind === 'breaker')!);
    const inCab = s.exit.inside(s.player.x, s.player.z);
    if (inCab) {
      const w = s.exit.frame.world(0.86, 0.62);
      return { cell: s.playerCell, x: w.x, y: 1.18, z: w.z };
    }
    if (s.exit.door > 0.62) {
      const w = s.exit.frame.world(0, 1.1);
      return { cell: s.plan.exit.cell, x: w.x, y: 1.4, z: w.z };
    }
    const w = s.exit.frame.world(-0.9, -0.1);
    return { cell: s.plan.key.lobby + 1, x: w.x, y: 1.15, z: w.z };
  }

  think(dt: number): SimInput {
    const s = this.sim;
    const i = this.input;
    i.interact = false;
    i.toggleLight = false;
    i.forward = i.strafe = 0;
    i.run = i.crouch = false;
    if (s.scene === 'blackout' || s.scene === 'done') return i;
    const g = s.plan.grid;
    const cell = s.playerCell;
    const e = s.eater;
    const dEater = e.present ? Math.hypot(e.x - s.player.x, e.z - s.player.z) : 99;
    const threat = e.present && (e.state === 'chase' || e.state === 'search') && dEater < 22;
    this.dangerFor = threat ? this.dangerFor + dt : 0;
    const fleeing = this.o.careful && this.dangerFor > this.o.reaction;

    // 手电：黑处开，被盯上又在黑处就关
    const dark = !s.lamps.lit(cell) && s.plan.zone[cell] !== 3;
    const nearDark = dark && s.plan.zone[cell] === 1 && !s.progress.power;
    const wantLight = nearDark && s.progress.battery > 0;
    if (s.flashlight !== wantLight) i.toggleLight = true;

    if (this.hideFor > 0) {
      this.hideFor -= dt;
      i.crouch = true;
      if (dEater > 14 || e.state === 'wander' || !e.present) this.hideFor = Math.min(this.hideFor, 0.6);
      return i;
    }
    if (fleeing && dark && !s.flashlight && !s.progress.power) {
      this.hideFor = 12;
      return i;
    }

    const goal = this.goal();
    if (this.pause > 0 && !fleeing) {
      this.pause -= dt;
      return i;
    }
    this.repath -= dt;
    if (cell !== this.lastCell) {
      this.lastCell = cell;
      this.repath = 0;
      if (this.detour === cell) this.detour = -1;
      if (!fleeing && this.rng.chance(this.o.dawdle)) this.pause = this.rng.range(0.6, 2);
      if (this.detour < 0 && s.scene === 'play' && this.rng.chance(this.o.wrongTurn * (fleeing ? 0.5 : 1))) {
        // 走岔：随便挑个两三格外的地方去看看
        const f = distanceField(g, cell);
        const opts: number[] = [];
        for (let k = 0; k < f.length; k++) if (f[k]! >= 2 && f[k]! <= 5) opts.push(k);
        if (opts.length) this.detour = this.rng.pick(opts);
      }
    }
    if (this.repath <= 0) {
      this.repath = 0.4;
      const target = this.detour >= 0 ? this.detour : goal.cell;
      if (fleeing && !s.progress.power) {
        // 逃：优先去最近的、它进不来的黑格子，路上别经过它
        const f = distanceField(g, cell, (c) => Math.hypot(g.centerX(c) - e.x, g.centerZ(c) - e.z) > 3.2);
        let best = -1;
        let bs = 1e9;
        for (let k = 0; k < f.length; k++) {
          if (f[k]! < 0 || s.lamps.lit(k) || s.plan.zone[k] === 3) continue;
          const de = Math.hypot(g.centerX(k) - e.x, g.centerZ(k) - e.z);
          const v = f[k]! - de * 0.25;
          if (v < bs) {
            bs = v;
            best = k;
          }
        }
        this.path = best >= 0 && best !== cell ? findPath(g, cell, best, (c) => Math.hypot(g.centerX(c) - e.x, g.centerZ(c) - e.z) > 3.2) : [];
      } else {
        const avoid = e.present && this.o.careful ? (c: number) => c === target || Math.hypot(g.centerX(c) - e.x, g.centerZ(c) - e.z) > 7 : undefined;
        this.path = findPath(g, cell, target, avoid);
        if (this.path.length === 0) this.path = findPath(g, cell, target);
      }
    }
    let tx = goal.x ?? g.centerX(goal.cell);
    let tz = goal.z ?? g.centerZ(goal.cell);
    const k = this.path.indexOf(cell);
    if (k >= 0 && k + 1 < this.path.length) {
      // 先对准洞口，再穿过去，不会蹭墙角
      const n = this.path[k + 1]!;
      const horizontal = g.cx(n) !== g.cx(cell); // 往东西走
      const gap = opening(s, cell, n);
      const ex = (g.centerX(cell) + g.centerX(n)) / 2 + (horizontal ? 0 : gap.offset);
      const ez = (g.centerZ(cell) + g.centerZ(n)) / 2 + (horizontal ? gap.offset : 0);
      const sx = Math.sign(g.cx(n) - g.cx(cell));
      const sz = Math.sign(g.cy(n) - g.cy(cell));
      const side = horizontal ? Math.abs(s.player.z - ez) : Math.abs(s.player.x - ex);
      const ahead = side < gap.slack ? 0.7 : -0.62;
      tx = ex + sx * ahead;
      tz = ez + sz * ahead;
    } else if (this.path.length > 0 && this.path[this.path.length - 1] !== goal.cell && cell === this.path[this.path.length - 1]) {
      tx = g.centerX(cell);
      tz = g.centerZ(cell);
    }
    const dx = tx - s.player.x;
    const dz = tz - s.player.z;
    const flat = Math.hypot(dx, dz);
    const want = Math.atan2(-dx, -dz);
    const turn = wrapAngle(want - i.yaw);
    i.yaw += Math.max(-7 * dt, Math.min(7 * dt, turn));
    i.pitch = 0;
    const last = cell === goal.cell || flat < 1.6;
    if (last && goal.y !== undefined && this.detour < 0) i.pitch = Math.atan2(goal.y - s.player.eye, Math.max(0.2, flat));
    const pointless = s.focus?.id === 'panel' && ((s.scene === 'intro' && s.sceneT > 3) || (s.scene === 'play' && !s.exit.inside(s.player.x, s.player.z)));
    const press = s.focus && !pointless && !s.focus.label.startsWith('再看') && this.detour < 0;
    if (press && !(fleeing && dEater < 7 && !s.progress.power)) i.interact = true;
    if (flat > 0.25 && Math.abs(turn) < 1.2) i.forward = 1;
    if (s.scene === 'intro' || s.scene === 'leaving') i.forward = 0;
    i.run = fleeing || (s.progress.power && s.eater.relentless);
    return i;
  }
}

/** 两格之间的洞口：中心沿墙偏多少，允许偏离中心多少 */
function opening(s: Stage, a: number, b: number): { offset: number; slack: number } {
  const g = s.plan.grid;
  const ax = g.cx(a);
  const ay = g.cy(a);
  const bx = g.cx(b);
  const by = g.cy(b);
  const e = bx !== ax ? g.getV(Math.max(ax, bx), ay) : g.getH(ax, Math.max(ay, by));
  if (e === Edge.HalfA) return { offset: CELL / 4, slack: 0.3 };
  if (e === Edge.HalfB) return { offset: -CELL / 4, slack: 0.3 };
  if (e === Edge.Door || e === Edge.Lift) return { offset: 0, slack: 0.2 };
  if (e === Edge.Wide) return { offset: 0, slack: 0.7 };
  return { offset: 0, slack: 0.75 };
}

export interface RunResult {
  done: boolean;
  seconds: number;
  caught: number;
  chases: number;
  finalCaught: number;
  minBattery: number;
  events: SimEvent[];
  log: string[];
}

export function runBot(levelSeed: number, o: BotOptions, maxSeconds = 1500): RunResult {
  const sim = new Level1Sim(levelSeed);
  const bot = new Bot(sim, o);
  bot.input.yaw = sim.player.yaw;
  const dt = 1 / 30;
  const kept: SimEvent[] = [];
  const log: string[] = [];
  let finalCaught = 0;
  let minBattery = 1;
  let n = 0;
  for (; n * dt < maxSeconds && sim.phase !== 'done'; n++) {
    sim.step(dt, bot.think(dt));
    minBattery = Math.min(minBattery, sim.progress.battery);
    for (const e of sim.drain()) {
      if (e.type === 'caught') {
        if (sim.progress.power) finalCaught++;
        log.push(`${(n * dt).toFixed(0)}s caught power=${sim.progress.power}`);
      }
      if (e.type === 'wake') bot.input.yaw = sim.player.yaw;
      if (e.type === 'step' || e.type === 'eaterTell' || e.type === 'eaterStep' || e.type === 'eaterStall') continue;
      kept.push(e);
      if (e.type === 'power' || e.type === 'levelDone' || (e.type === 'say' && e.id === 'fuse.got') || (e.type === 'button' && e.where === 'call')) log.push(`${(n * dt).toFixed(0)}s ${e.type}`);
      if (e.type === 'eaterState') log.push(`${(n * dt).toFixed(0)}s ${e.from}>${e.to}`);
    }
  }
  return { done: sim.phase === 'done', seconds: n * dt, caught: sim.progress.caught, chases: sim.progress.chases, finalCaught, minBattery, events: kept, log };
}
