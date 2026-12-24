/** 一局联机：房间和模拟接在一起。游戏那边只管每步叫一次 step，不用知道自己是房主还是客人。 */
import type { ChalkBook } from '../sim/chalk';
import { CrewSim } from '../sim/crew';
import type { Progress, SimEvent, SimInput } from '../sim/sim';
import type { Stage } from '../sim/stage';
import { GuestSync } from './guest';
import { HostSync } from './host';
import { MirrorSim } from './mirror';
import type { GuestRoom, HostRoom } from './room';
import type { ToGuest } from './wire';

export interface Session {
  readonly stage: Stage;
  readonly host: boolean;
  /** 几号叫什么 */
  nameOf(slot: number): string;
  step(dt: number, input: SimInput): SimEvent[];
  knock(): void;
}

export class HostSession implements Session {
  readonly host = true;
  readonly stage: CrewSim;
  private readonly sync: HostSync;
  /** 已经开演了 */
  private on = false;

  constructor(
    readonly room: HostRoom,
    seed: number,
    progress?: Progress,
    chalk?: ChalkBook,
  ) {
    this.stage = new CrewSim(seed, progress, chalk);
    this.stage.crew[0]!.name = room.seats[0]!.name;
    this.sync = new HostSync(this.stage);
    room.onReady = (slot, link, name) => {
      if (this.on) this.sync.attach(slot, link, name);
    };
    // 对方发来的东西再怪，也不能让房主这边停下
    room.onMessage = (slot, m) => {
      try {
        this.sync.message(slot, m);
      } catch (e) {
        console.warn('读不懂的消息', e);
      }
    };
    room.onBinary = (slot, b) => this.sync.binary(slot, b);
  }

  gone(slot: number): void {
    this.sync.detach(slot);
  }

  /** 人齐了，把世界发给每个载入好的人 */
  begin(): void {
    this.on = true;
    for (const s of this.room.seats) {
      const link = this.room.linkOf(s.slot);
      if (link && this.room.isReady(s.slot)) this.sync.attach(s.slot, link, s.name);
    }
  }

  nameOf(slot: number): string {
    return this.room.seats[slot]?.name ?? '';
  }

  step(dt: number, input: SimInput): SimEvent[] {
    this.stage.step(dt, input);
    const e = this.stage.drain();
    this.sync.flush(e);
    return e;
  }

  knock(): void {
    this.stage.knock(0);
  }
}

export class GuestSession implements Session {
  readonly host = false;
  readonly stage: MirrorSim;
  private readonly sync: GuestSync;

  constructor(
    readonly room: GuestRoom,
    readonly seed: number,
  ) {
    this.stage = new MirrorSim(seed, room.slot);
    this.sync = new GuestSync(
      this.stage,
      (m) => room.send(m),
      (b) => room.sendFast(b),
    );
    room.onBinary = (b) => this.sync.binary(b);
  }

  message(m: ToGuest): void {
    this.sync.message(m);
  }

  nameOf(slot: number): string {
    return this.room.faces.find((f) => f.slot === slot)?.name ?? '';
  }

  step(dt: number, input: SimInput): SimEvent[] {
    this.stage.step(dt, input);
    this.sync.flush();
    return this.stage.drain();
  }

  knock(): void {
    this.room.send({ k: 'knock' });
  }
}
