/** 房主这边：把模拟里发生的事发给每个人，把别人发来的交给模拟。不管怎么连上的。 */
import type { CrewSim } from '../sim/crew';
import type { SimEvent } from '../sim/sim';
import type { Link } from './link';
import { decodeInputs, encodeSnap, type Full, type Shared, type Snap, type ToGuest, type ToHost } from './wire';

/** 每几步发一次快照：60 步一秒，发 30 次 */
const EVERY = 2;
/** 只跟自己有关的声音，不用告诉别人 */
const PRIVATE = new Set(['step', 'chalk', 'light']);

const r2 = (v: number) => Math.round(v * 100) / 100;

export function shareOf(sim: CrewSim): Shared {
  const { power, fuse, fuseIn, metLift, omen, introDone, notes, items, caught, chases } = sim.progress;
  return {
    pr: { power, fuse, fuseIn, metLift, omen, introDone, notes, items, caught, chases },
    phase: sim.phase,
    since: r2(sim.time - sim.t),
    clock: r2(sim.progress.clock - sim.time),
    pressed: sim.introPressed,
    calling: sim.calling,
    lifts: [sim.arrival, sim.exit].map((l) => [l.display, l.arrow, l.lit, l.doorTarget]),
    crew: sim.crew.map((m) => [m.slot, m.name, m.online, m.down, m.skew]),
  };
}

export class HostSync {
  private readonly links = new Map<number, Link>();
  private shared = '';
  private n = 0;

  constructor(readonly sim: CrewSim) {}

  has(slot: number): boolean {
    return this.links.has(slot);
  }

  /** 对方载入好了：给他全部状态，从此跟着走 */
  attach(slot: number, link: Link, name: string): void {
    this.links.set(slot, link);
    this.sim.join(slot, name);
    const m = this.sim.crew[slot]!;
    const full: Full = {
      time: this.sim.time,
      shared: shareOf(this.sim),
      chalk: this.sim.chalk.serialize(),
      lamps: this.sim.lamps.dump(),
      you: m.player.save(),
      yaw: m.player.yaw,
      battery: m.kit.battery,
    };
    m.ack = 0;
    this.tell(link, { k: 'full', full });
  }

  detach(slot: number): void {
    if (!this.links.delete(slot)) return;
    this.sim.leave(slot);
  }

  private tell(link: Link, m: ToGuest): void {
    link.send(JSON.stringify(m), true);
  }

  private all(m: ToGuest, but = -1): void {
    const text = JSON.stringify(m);
    for (const [slot, l] of this.links) if (slot !== but) l.send(text, true);
  }

  binary(slot: number, data: Uint8Array): void {
    if (this.links.has(slot)) this.sim.feed(slot, decodeInputs(data));
  }

  message(slot: number, m: ToHost): void {
    if (!this.links.has(slot)) return;
    if (m.k === 'use') this.sim.act(slot, m.id);
    else if (m.k === 'knock') this.sim.knock(slot);
    else if (m.k === 'c') {
      for (const op of m.o) this.sim.chalk.apply(slot, op);
      this.all({ k: 'c', by: slot, o: m.o }, slot);
    }
  }

  /** 每走完一步叫一次，带上这一步发生的事 */
  flush(events: readonly SimEvent[]): void {
    const { sim } = this;
    const e = events.filter((x) => !PRIVATE.has(x.type));
    const l = sim.lamps.log!.splice(0);
    const at = sim.time;
    if (this.links.size && (e.length || l.length)) this.all({ k: 'ev', at, e: e.map(trimPower), l });
    if (++this.n % EVERY) return;
    const o = sim.chalk.log!.splice(0);
    if (!this.links.size) return;
    if (o.length) this.all({ k: 'c', by: 0, o });
    const s = shareOf(sim);
    const text = JSON.stringify(s);
    if (text !== this.shared) {
      this.shared = text;
      this.all({ k: 'sh', at, s });
    }
    const crew = sim.crew.filter((m) => m.online).map((m) => m.show());
    for (const [slot, link] of this.links) {
      // 对方那头堵住了就先不塞，等他缓过来，旧的位置没有用
      if (link.buffered > 32_000) continue;
      const m = sim.crew[slot]!;
      const snap: Snap = {
        time: at,
        ack: m.ack,
        down: m.down,
        you: m.player.save(),
        battery: m.kit.battery,
        crew: crew.filter((c) => c.slot !== slot),
        eater: { state: sim.eater.state, x: sim.eater.present ? sim.eater.x : 0, z: sim.eater.present ? sim.eater.z : 0, steps: sim.eater.steps, prey: sim.eater.prey },
        lifts: [sim.arrival, sim.exit],
      };
      link.send(encodeSnap(snap), false);
    }
  }
}

/** 送电事件带着上百盏灯，对方自己也算得出来，只留几盏给声音用 */
function trimPower(e: SimEvent): SimEvent {
  return e.type === 'power' ? { ...e, lamps: e.lamps.filter((_, i) => i % 3 === 0) } : e;
}
