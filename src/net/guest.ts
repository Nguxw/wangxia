/** 加入的人这边：把收到的交给镜像，把自己做的事发给房主。和 host.ts 是一对 */
import type { MirrorSim } from './mirror';
import { decodeSnap, encodeInputs, type ToGuest, type ToHost } from './wire';

/** 每两步发一次，一次带上所有没确认的 */
const EVERY = 2;

export class GuestSync {
  private n = 0;

  constructor(
    readonly sim: MirrorSim,
    private readonly send: (m: ToHost) => void,
    private readonly fast: (b: Uint8Array<ArrayBuffer>) => void,
  ) {}

  message(m: ToGuest): void {
    const { sim } = this;
    if (m.k === 'full') sim.sync(m.full);
    else if (m.k === 'ev') sim.onEvents(m.at, m.e, m.l);
    else if (m.k === 'sh') sim.onShared(m.at, m.s);
    else if (m.k === 'c') for (const op of m.o) sim.chalk.apply(m.by, op);
  }

  binary(b: Uint8Array): void {
    const s = decodeSnap(b);
    if (s) this.sim.onSnap(s);
  }

  /** 每走完一步叫一次 */
  flush(): void {
    const { out } = this.sim;
    for (const id of out.use.splice(0)) this.send({ k: 'use', id });
    if (++this.n % EVERY) return;
    if (out.chalk.length) this.send({ k: 'c', o: out.chalk.splice(0) });
    if (out.walk.length) this.fast(encodeInputs(out.walk));
  }
}
