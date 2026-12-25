/**
 * 捎话的：两台设备直连之前，在这儿交换一次地址。
 * 收信的人挂着一个请求等，有信就回，没信过二十秒回个空的。游戏数据不走这里。
 */
export interface Mail {
  body: string;
  /** 寄信的设备在局域网里的地址 */
  ip: string[];
}

interface Box {
  /** 下一封的编号 */
  n: number;
  mail: { n: number; m: Mail }[];
  wake: (() => void) | null;
  seen: number;
}

const KEEP = 40_000;
const LETTERS = 40;
const BOXES = 200;

export class Post {
  private readonly boxes = new Map<string, Box>();
  private readonly hold: number;

  constructor(hold = 20_000) {
    this.hold = hold;
  }

  private sweep(): void {
    const old = Date.now() - KEEP;
    for (const [k, b] of this.boxes) if (!b.wake && b.seen < old) this.boxes.delete(k);
  }

  /** after 是上次收到哪儿了；-1 是刚来，立刻回一次，好让他知道通了 */
  async hear(who: string, after: number, gone: AbortSignal): Promise<{ n: number; mail: Mail[] } | null> {
    this.sweep();
    let b = this.boxes.get(who);
    if (!b) {
      if (this.boxes.size >= BOXES) return null;
      this.boxes.set(who, (b = { n: 0, mail: [], wake: null, seen: 0 }));
    }
    const box = b;
    box.seen = Date.now();
    // 同一个人又挂了一个上来：旧的那个先放走
    box.wake?.();
    // 主机重启过，编号从头来
    if (after > box.n) after = 0;
    if (after >= 0) box.mail = box.mail.filter((x) => x.n > after);
    if (after >= 0 && !box.mail.length)
      await new Promise<void>((done) => {
        const over = () => {
          clearTimeout(t);
          gone.removeEventListener('abort', over);
          if (box.wake === over) box.wake = null;
          done();
        };
        const t = setTimeout(over, this.hold);
        gone.addEventListener('abort', over);
        box.wake = over;
      });
    box.seen = Date.now();
    return { n: box.n, mail: box.mail.map((x) => x.m) };
  }

  /** 没这个人就返回 false */
  say(who: string, m: Mail): boolean {
    const b = this.boxes.get(who);
    if (!b) return false;
    b.mail.push({ n: ++b.n, m });
    if (b.mail.length > LETTERS) b.mail.shift();
    b.wake?.();
    return true;
  }
}
