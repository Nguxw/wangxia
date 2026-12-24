/** 两台设备之间的一根线。真的那根在 rtc.ts，测试用的假线在下面。 */
export interface Link {
  /** reliable：保证送到、保证顺序；否则丢了就丢了 */
  send(data: string | Uint8Array<ArrayBuffer>, reliable: boolean): void;
  onText: (text: string) => void;
  onBinary: (data: Uint8Array) => void;
  /** 断了，只叫一次 */
  onClose: () => void;
  close(): void;
  /** 还没发出去的字节 */
  readonly buffered: number;
}

export interface LoopOptions {
  /** 单程延迟和抖动（秒） */
  delay: number;
  jitter: number;
  /** 不可靠的包丢多少 */
  loss: number;
  random: () => number;
}

/** 一对接在一起的假线，时间由外面推着走。测试用 */
export class LoopWire {
  readonly a: LoopEnd;
  readonly b: LoopEnd;
  now = 0;
  open = true;
  bytes = { a: 0, b: 0 };

  constructor(readonly o: LoopOptions) {
    this.a = new LoopEnd(this, 'a');
    this.b = new LoopEnd(this, 'b');
  }

  advance(dt: number): void {
    this.now += dt;
    this.a.deliver();
    this.b.deliver();
  }

  cut(): void {
    if (!this.open) return;
    this.open = false;
    this.a.onClose();
    this.b.onClose();
  }
}

class LoopEnd implements Link {
  onText: (text: string) => void = () => {};
  onBinary: (data: Uint8Array) => void = () => {};
  onClose: () => void = () => {};
  readonly buffered = 0;
  private inbox: { at: number; data: string | Uint8Array }[] = [];
  private lastReliable = 0;

  constructor(
    private readonly wire: LoopWire,
    private readonly side: 'a' | 'b',
  ) {}

  send(data: string | Uint8Array<ArrayBuffer>, reliable: boolean): void {
    const { wire } = this;
    if (!wire.open) return;
    wire.bytes[this.side] += data.length + 40;
    if (!reliable && wire.o.random() < wire.o.loss) return;
    const other = this.side === 'a' ? wire.b : wire.a;
    let at = wire.now + wire.o.delay + wire.o.random() * wire.o.jitter;
    if (reliable) at = this.lastReliable = Math.max(this.lastReliable, at);
    other.inbox.push({ at, data });
  }

  deliver(): void {
    if (!this.inbox.length) return;
    const now = this.inbox.filter((m) => m.at <= this.wire.now);
    if (!now.length) return;
    this.inbox = this.inbox.filter((m) => m.at > this.wire.now);
    now.sort((p, q) => p.at - q.at);
    for (const m of now) {
      if (!this.wire.open) return;
      if (typeof m.data === 'string') this.onText(m.data);
      else this.onBinary(m.data);
    }
  }

  close(): void {
    this.wire.cut();
  }
}
