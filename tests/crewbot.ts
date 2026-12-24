/** 几个机器人一起玩：房主跑模拟，别人拿镜像，中间是带延迟、抖动、丢包的假线。 */
import { Rng } from '../src/core/rng';
import { HostSync } from '../src/net/host';
import { LoopWire, type LoopOptions } from '../src/net/link';
import { MirrorSim } from '../src/net/mirror';
import { decodeSnap, encodeInputs, type ToGuest, type ToHost } from '../src/net/wire';
import { CrewSim } from '../src/sim/crew';
import type { SimEvent } from '../src/sim/sim';
import { Bot, type BotOptions } from './bot';

export const LAN: Omit<LoopOptions, 'random'> = { delay: 0.004, jitter: 0.012, loss: 0.01 };
const DT = 1 / 60;

export class FakeGuest {
  sim!: MirrorSim;
  bot!: Bot;
  wire!: LoopWire;
  online = false;
  events: SimEvent[] = [];
  private n = 0;

  constructor(
    readonly party: Party,
    readonly slot: number,
    readonly o: BotOptions,
  ) {}

  connect(): void {
    const { party, slot } = this;
    const wire = new LoopWire({ ...party.net, random: () => party.rng.next() });
    this.wire = wire;
    this.online = true;
    this.sim = new MirrorSim(party.seed, slot);
    this.bot = new Bot(this.sim, this.o);
    wire.b.onText = (t) => {
      const m = JSON.parse(t) as ToGuest;
      if (m.k === 'full') {
        this.sim.sync(m.full);
        this.bot.input.yaw = m.full.yaw;
      } else if (m.k === 'ev') this.sim.onEvents(m.at, m.e, m.l);
      else if (m.k === 'sh') this.sim.onShared(m.at, m.s);
      else if (m.k === 'c') for (const op of m.o) this.sim.chalk.apply(m.by, op);
    };
    wire.b.onBinary = (b) => {
      const s = decodeSnap(b);
      if (s) this.sim.onSnap(s);
    };
    wire.a.onText = (t) => party.host.message(slot, JSON.parse(t) as ToHost);
    wire.a.onBinary = (b) => party.host.binary(slot, b);
    wire.a.onClose = () => party.host.detach(slot);
    party.host.attach(slot, wire.a, `机${slot}`);
  }

  drop(): void {
    this.online = false;
    this.wire.cut();
  }

  step(): void {
    if (!this.online) return;
    const { sim, bot, wire } = this;
    const i = bot.think(DT);
    this.party.tweak?.(i, this.slot, sim);
    sim.step(DT, i);
    for (const e of sim.drain()) {
      if (e.type === 'wake' && e.who === this.slot) bot.input.yaw = sim.player.yaw;
      if (e.type !== 'step') this.events.push(e);
    }
    const o = sim.out;
    for (const id of o.use.splice(0)) wire.b.send(JSON.stringify({ k: 'use', id }), true);
    if (o.chalk.length) wire.b.send(JSON.stringify({ k: 'c', o: o.chalk.splice(0) }), true);
    if (++this.n % 2 === 0 && o.walk.length) wire.b.send(encodeInputs(o.walk), false);
  }
}

export class Party {
  readonly sim: CrewSim;
  readonly host: HostSync;
  readonly bot: Bot;
  readonly guests: FakeGuest[];
  readonly rng: Rng;
  net: Omit<LoopOptions, 'random'>;
  t = 0;
  caught: number[];
  /** 被它盯着的时间，按人 */
  hunted: number[];
  events: SimEvent[] = [];
  tweak?: (i: Bot['input'], slot: number, sim: Bot['sim']) => void;

  constructor(
    readonly seed: number,
    bots: readonly BotOptions[],
    net = LAN,
  ) {
    this.net = net;
    this.rng = new Rng(seed, 'net');
    this.sim = new CrewSim(seed);
    this.host = new HostSync(this.sim);
    this.bot = new Bot(this.sim, bots[0]!);
    this.bot.input.yaw = this.sim.player.yaw;
    this.guests = bots.slice(1).map((o, i) => new FakeGuest(this, i + 1, o));
    this.caught = bots.map(() => 0);
    this.hunted = bots.map(() => 0);
    for (const g of this.guests) g.connect();
  }

  step(): void {
    this.t += DT;
    const i = this.bot.think(DT);
    this.tweak?.(i, 0, this.sim);
    this.sim.step(DT, i);
    const ev = this.sim.drain();
    for (const e of ev) {
      if (e.type === 'wake' && e.who === 0) this.bot.input.yaw = this.sim.player.yaw;
      if (e.type === 'caught') this.caught[e.who!]!++;
      if (e.type !== 'step' && e.type !== 'eaterTell') this.events.push(e);
    }
    const x = this.sim.eater;
    if (x.state === 'chase' || x.state === 'loiter') this.hunted[x.prey]! += DT;
    this.host.flush(ev);
    for (const g of this.guests) {
      if (g.online) g.wire.advance(DT);
      g.step();
    }
  }

  run(max: number, until: () => boolean = () => this.sim.phase === 'done'): boolean {
    while (this.t < max && !until()) this.step();
    return until();
  }
}
