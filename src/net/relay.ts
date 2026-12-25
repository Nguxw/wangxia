/**
 * 牵线：两台设备互相找到对方之前，得有个地方捎话。
 *
 * 用的都是不要账号的公共中转，几家同时连，谁先送到用谁，挂掉一两家没有感觉。
 * 捎的话先用房间码加密，中转站看到的只是乱码。连上之后游戏数据不走这里。
 *
 * 这几家是在上海电信的网络下实测挑出来的，见 docs/multiplayer.md。
 *
 * 从局域网主机打开的页面不找他们，话由那台电脑自己捎（server/post.ts）。
 */
import { LAN } from './lan';

export interface RelayHooks {
  /** ip：局域网主机认得寄信的设备，会附上他的真实地址 */
  onBody(body: string, ip?: string[]): void;
  onChange(): void;
}

interface Address {
  /** 20 个字符，由房间码算出来 */
  room: string;
  /** 我是谁：房主固定是 host，别人是随机的 */
  me: string;
}

interface Line {
  readonly url: string;
  readonly up: boolean;
  send(to: string, body: string): void;
  close(): void;
}

abstract class Relay implements Line {
  up = false;
  protected ws: WebSocket | null = null;
  private closed = false;
  private retry = 1200;
  private timer = 0;
  private beat = 0;

  constructor(
    readonly url: string,
    private readonly protocol: string | undefined,
    protected readonly who: Address,
    protected readonly hooks: RelayHooks,
  ) {
    this.dial();
  }

  private dial(): void {
    if (this.closed) return;
    let ws: WebSocket;
    try {
      ws = this.protocol ? new WebSocket(this.url, this.protocol) : new WebSocket(this.url);
    } catch {
      return;
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    const slow = window.setTimeout(() => ws.close(), 10_000);
    const over = () => {
      clearTimeout(slow);
      if (this.ws !== ws) return;
      this.ws = null;
      clearInterval(this.beat);
      if (this.up) this.retry = 1200;
      this.set(false);
      if (this.closed) return;
      this.timer = window.setTimeout(() => this.dial(), this.retry);
      this.retry = Math.min(15_000, this.retry * 1.7);
    };
    ws.onopen = () => {
      clearTimeout(slow);
      this.hello();
    };
    ws.onclose = over;
    ws.onerror = over;
    ws.onmessage = (e) => {
      try {
        this.take(e.data as string | ArrayBuffer);
      } catch {
        /* 别人的消息读不懂就算了 */
      }
    };
  }

  protected set(up: boolean): void {
    if (this.up === up) return;
    this.up = up;
    if (up) {
      clearInterval(this.beat);
      this.beat = window.setInterval(() => this.keep(), 40_000);
    }
    this.hooks.onChange();
  }

  protected write(data: string | Uint8Array<ArrayBuffer>): void {
    if (this.ws?.readyState === 1) this.ws.send(data);
  }

  protected abstract hello(): void;
  protected abstract take(data: string | ArrayBuffer): void;
  protected abstract keep(): void;
  abstract send(to: string, body: string): void;

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.beat);
    this.ws?.close();
    this.ws = null;
    this.up = false;
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** MQTT 3.1.1，只实现用得到的五种包 */
class Mqtt extends Relay {
  constructor(url: string, who: Address, hooks: RelayHooks) {
    super(url, 'mqtt', who, hooks);
  }

  private static text(s: string): number[] {
    const b = enc.encode(s);
    return [b.length >> 8, b.length & 255, ...b];
  }

  private packet(head: number, body: ArrayLike<number>): Uint8Array<ArrayBuffer> {
    const size: number[] = [];
    let n = body.length;
    do {
      const b = n % 128;
      n = Math.floor(n / 128);
      size.push(n ? b | 128 : b);
    } while (n);
    const out = new Uint8Array(1 + size.length + body.length);
    out[0] = head;
    out.set(size, 1);
    out.set(body, 1 + size.length);
    return out;
  }

  private topic(who: string): string {
    return `wx1/${this.who.room}/${who}`;
  }

  protected hello(): void {
    const id = `wx${crypto.getRandomValues(new Uint32Array(2)).join('')}`.slice(0, 22);
    this.write(this.packet(0x10, [...Mqtt.text('MQTT'), 4, 2, 0, 90, ...Mqtt.text(id)]));
  }

  protected take(data: string | ArrayBuffer): void {
    if (typeof data === 'string') return;
    const b = new Uint8Array(data);
    // 一帧里可能挤着好几个包
    for (let at = 0; at < b.length; ) {
      const head = b[at]!;
      let len = 0;
      let mul = 1;
      let i = at + 1;
      for (;;) {
        const x = b[i++]!;
        len += (x & 127) * mul;
        mul *= 128;
        if (!(x & 128)) break;
      }
      const kind = head >> 4;
      if (kind === 2 && b[i + 1] === 0) this.write(this.packet(0x82, [0, 1, ...Mqtt.text(this.topic(this.who.me)), 0]));
      else if (kind === 9) this.set(true);
      else if (kind === 3) {
        const skip = 2 + ((b[i]! << 8) | b[i + 1]!) + ((head >> 1) & 3 ? 2 : 0);
        this.hooks.onBody(dec.decode(b.subarray(i + skip, i + len)));
      }
      at = i + len;
    }
  }

  protected keep(): void {
    this.write(new Uint8Array([0xc0, 0]));
  }

  send(to: string, body: string): void {
    if (this.up) this.write(this.packet(0x30, [...Mqtt.text(this.topic(to)), ...enc.encode(body)]));
  }
}

/** WebTorrent 的中转：本来是帮浏览器互相找到做种的人的，正好也是捎话 */
class Tracker extends Relay {
  constructor(url: string, who: Address, hooks: RelayHooks) {
    super(url, undefined, who, hooks);
  }

  private id(who: string): string {
    return `-WX0001-${who}`.padEnd(20, '0').slice(0, 20);
  }

  private announce(extra: object): void {
    this.write(JSON.stringify({ action: 'announce', info_hash: this.who.room, peer_id: this.id(this.who.me), ...extra }));
  }

  protected hello(): void {
    this.announce({ numwant: 0, offers: [], uploaded: 0, downloaded: 0, left: 1, event: 'started' });
    this.set(true);
  }

  protected take(data: string | ArrayBuffer): void {
    if (typeof data !== 'string') return;
    const m = JSON.parse(data) as { offer?: { sdp?: string }; answer?: { sdp?: string } };
    const body = m.offer?.sdp ?? m.answer?.sdp;
    if (body) this.hooks.onBody(body);
  }

  protected keep(): void {
    this.announce({ numwant: 0, offers: [], uploaded: 0, downloaded: 0, left: 1 });
  }

  send(to: string, body: string): void {
    if (!this.up) return;
    if (to !== 'host') {
      this.announce({ to_peer_id: this.id(to), offer_id: 'wangxia'.padEnd(20, '0'), answer: { type: 'answer', sdp: body } });
      return;
    }
    // 找房主时他可能刚刷新过页面，编号对不上，就给房间里每个人都捎一份
    const offers = Array.from({ length: 6 }, (_, i) => ({ offer_id: `wangxia${i}`.padEnd(20, '0'), offer: { type: 'offer', sdp: body } }));
    this.announce({ numwant: offers.length, offers, uploaded: 0, downloaded: 0, left: 1 });
  }
}

/**
 * 局域网主机：挂着一个请求等信。
 * 不用 WebSocket，因为苹果的浏览器放行了自签证书的页面，不一定放行它的 WebSocket。
 */
export class Local implements Line {
  up = false;
  readonly url: string;
  private readonly over = new AbortController();
  private after = -1;

  constructor(
    base: string,
    private readonly who: Address,
    private readonly hooks: RelayHooks,
  ) {
    this.url = new URL('lan/', base).href;
    void this.listen();
  }

  private at(what: string, who: string): string {
    return `${this.url}${what}?room=${this.who.room}&who=${who}`;
  }

  private set(up: boolean): void {
    if (this.up === up) return;
    this.up = up;
    this.hooks.onChange();
  }

  private async listen(): Promise<void> {
    const { signal } = this.over;
    while (!signal.aborted) {
      try {
        const r = await fetch(`${this.at('hear', this.who.me)}&after=${this.after}`, { signal, cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const got = (await r.json()) as { n: number; mail: { body: string; ip: string[] }[] };
        if (signal.aborted) return;
        this.after = got.n;
        this.set(true);
        for (const m of got.mail) this.hooks.onBody(m.body, m.ip);
      } catch {
        if (signal.aborted) return;
        this.set(false);
        await new Promise((r) => setTimeout(r, 900));
      }
    }
  }

  send(to: string, body: string): void {
    fetch(this.at('say', to), { method: 'POST', body, cache: 'no-store' }).catch(() => {});
  }

  close(): void {
    this.up = false;
    this.over.abort();
  }
}

export const RELAYS: readonly ['mqtt' | 'tracker', string][] = [
  ['mqtt', 'wss://broker.emqx.io:8084/mqtt'],
  ['tracker', 'wss://tracker.openwebtorrent.com'],
  ['tracker', 'wss://tracker.webtorrent.dev'],
  ['tracker', 'wss://tracker.novage.com.ua'],
];

export interface Letter {
  from: string;
  /** 寄信的设备在局域网里的地址；只有局域网主机捎来的信才有 */
  ip?: string[];
  [key: string]: unknown;
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** 用房间码加密，经所有连着的中转一起发；重复送到的只算一次 */
export class Signal {
  private relays: Line[];
  private readonly seen = new Set<string>();
  private closed = false;
  onLetter: (m: Letter) => void = () => {};
  onChange: () => void = () => {};

  private constructor(
    /** 局域网里话不出门，不用加密 */
    private readonly key: CryptoKey | null,
    private readonly me: string,
    private readonly make: (s: Signal) => Line[],
  ) {
    this.relays = make(this);
  }

  static async open(code: string, me: string, list = RELAYS): Promise<Signal> {
    if (LAN) return new Signal(null, me, (s) => [new Local(location.href, { room: code, me }, { onBody: (b, ip) => void s.read(b, ip), onChange: () => s.onChange() })]);
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('wangxia/room/1'), iterations: 200_000 }, base, 384));
    const room = [...bits.subarray(32, 42)].map((x) => x.toString(16).padStart(2, '0')).join('');
    const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return new Signal(key, me, (s) => {
      const hooks: RelayHooks = { onBody: (b) => void s.read(b), onChange: () => s.onChange() };
      return list.map(([kind, url]) => (kind === 'mqtt' ? new Mqtt(url, { room, me }, hooks) : new Tracker(url, { room, me }, hooks)));
    });
  }

  /** 全部挂掉重拨 */
  redial(): void {
    if (this.closed) return;
    for (const r of this.relays) r.close();
    this.relays = this.make(this);
  }

  /** 连着几家 */
  get up(): number {
    return this.relays.filter((r) => r.up).length;
  }

  /** 自动化用：现在通着的是哪几家 */
  get alive(): string[] {
    return this.relays.filter((r) => r.up).map((r) => r.url);
  }

  async send(to: string, m: object): Promise<void> {
    const text = JSON.stringify({ ...m, from: this.me, to, id: b64(crypto.getRandomValues(new Uint8Array(9))) });
    if (!this.key) {
      for (const r of this.relays) r.send(to, text);
      return;
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = enc.encode(text);
    const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, plain));
    const all = new Uint8Array(12 + box.length);
    all.set(iv);
    all.set(box, 12);
    const body = b64(all);
    for (const r of this.relays) r.send(to, body);
  }

  private async unseal(body: string): Promise<string> {
    if (!this.key) return body;
    const all = unb64(body);
    return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, this.key, all.slice(12)));
  }

  private async read(body: string, ip?: string[]): Promise<void> {
    try {
      const m = JSON.parse(await this.unseal(body)) as Letter & { to: string; id: string };
      m.ip = ip;
      if (this.closed || m.to !== this.me || this.seen.has(m.id)) return;
      this.seen.add(m.id);
      if (this.seen.size > 400) this.seen.delete(this.seen.values().next().value!);
      this.onLetter(m);
    } catch {
      /* 不是我们房间的话 */
    }
  }

  close(): void {
    this.closed = true;
    for (const r of this.relays) r.close();
    this.relays = [];
  }
}
