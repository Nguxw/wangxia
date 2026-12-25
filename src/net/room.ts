/**
 * 房间：谁在、谁是谁、怎么连上、掉了怎么回来。
 * 这里只管人和线，不管游戏里发生什么；游戏的消息原样交给外面。
 */
import { LAN, canMeet } from './lan';
import { Signal, type Letter } from './relay';
import { RtcLink, STUN, packCard, unpackCard, widen } from './rtc';
import { PROTO, type Face, type ToGuest, type ToHost } from './wire';

export const SEATS = 4;
/** 没填名字的人按座位叫 */
export const SEAT_NAMES = ['甲', '乙', '丙', '丁'] as const;
const NAME_MAX = 8;

/** 去掉看不见的字符，太长的截短 */
export function cleanName(v: unknown): string {
  if (typeof v !== 'string') return '';
  return [...v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim()].slice(0, NAME_MAX).join('');
}

const random = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => 'abcdefghijklmnopqrstuvwxyz012345'[x & 31]).join('');

/** 六位数字，好念好输。第一位不是 0 */
export const newCode = (): string => String(100_000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900_000));
export const isCode = (s: string): boolean => /^[1-9]\d{5}$/.test(s);

export interface Seat {
  slot: number;
  /** 空着就是没人坐过 */
  token: string;
  name: string;
  online: boolean;
  /** 什么时候离开的 */
  leftAt: number;
}

/**
 * 来了一个人，坐哪儿。
 * 拿着原来的口令，回原来的位置；换了个窗口回来的，认名字；都不是就找空位，
 * 没有空位才坐走得最久的人的位置。返回 -1 是满了。
 */
export function pickSeat(seats: readonly Seat[], token: string, name: string): number {
  const mine = seats.find((s) => s.slot > 0 && s.token !== '' && s.token === token);
  if (mine) return mine.slot;
  const rest = seats.filter((s) => s.slot > 0 && !s.online);
  const same = name ? rest.find((s) => s.token && s.name === name) : undefined;
  if (same) return same.slot;
  const free = rest.find((s) => !s.token);
  if (free) return free.slot;
  return rest.sort((a, b) => a.leftAt - b.leftAt)[0]?.slot ?? -1;
}

const parse = <T>(text: string): T | null => {
  try {
    const m = JSON.parse(text) as unknown;
    return m && typeof m === 'object' ? (m as T) : null;
  } catch {
    return null;
  }
};

/** 名片有变化就再送一次，攒一小会儿一起送 */
function soon(ms: number, fn: () => void): { go(): void; stop(): void } {
  let t = 0;
  return {
    go: () => {
      if (!t) t = window.setTimeout(() => ((t = 0), fn()), ms);
    },
    stop: () => clearTimeout(t),
  };
}

// ———— 房主 ————

interface Call {
  nonce: string;
  link: RtcLink;
}

export class HostRoom {
  readonly seats: Seat[] = Array.from({ length: SEATS }, (_, slot) => ({ slot, token: '', name: '', online: false, leftAt: 0 }));
  /** 已经开始玩了；晚来的人直接进场 */
  playing = false;
  seed = 0;
  onFaces: () => void = () => {};
  /** 牵线的服务通了或断了 */
  onSignal: () => void = () => {};
  /** 对方的世界载入好了 */
  onReady: (slot: number, link: RtcLink, name: string) => void = () => {};
  /** back：掉线，不是自己退出 */
  onGone: (slot: number, dropped: boolean) => void = () => {};
  onMessage: (slot: number, m: ToHost) => void = () => {};
  onBinary: (slot: number, data: Uint8Array) => void = () => {};

  private signal: Signal | null = null;
  private readonly links = new Map<number, RtcLink>();
  private readonly ready = new Set<number>();
  /** 正在接的，按来信的人 */
  private readonly calls = new Map<string, Call>();
  private readonly manual: { link: RtcLink; card: string }[] = [];
  private closed = false;

  constructor(
    readonly code: string,
    name: string,
    seats: readonly Pick<Seat, 'slot' | 'token' | 'name'>[] = [],
  ) {
    for (const s of seats) if (s.slot > 0 && s.slot < SEATS) Object.assign(this.seats[s.slot]!, { token: s.token, name: s.name });
    Object.assign(this.seats[0]!, { token: 'host', name: this.fresh(cleanName(name), 0), online: true });
    // 这个页面不给加密用：按房间号找不过来，只能抄连接码
    if (!canMeet) return;
    void Signal.open(code, 'host').then((s) => {
      if (this.closed) return s.close();
      this.signal = s;
      s.onLetter = (m) => void this.letter(m).catch(() => {});
      s.onChange = () => this.onSignal();
      this.onSignal();
    });
  }

  /** 通着几家牵线的 */
  get reach(): number {
    return this.signal?.up ?? 0;
  }

  /** 坐过人的位置 */
  get faces(): Face[] {
    return this.seats.filter((s) => s.token).map(({ slot, name, online }) => ({ slot, name, online }));
  }

  linkOf(slot: number): RtcLink | undefined {
    return this.links.get(slot);
  }

  /** 重名的加个字，免得分不清 */
  private fresh(name: string, slot: number): string {
    const n = name || SEAT_NAMES[slot]!;
    return this.seats.some((s) => s.slot !== slot && s.token && s.name === n) ? `${n}${SEAT_NAMES[slot]!}` : n;
  }

  rename(name: string): void {
    this.seats[0]!.name = this.fresh(cleanName(name), 0);
    this.tellFaces();
  }

  // ———— 有人敲门 ————

  private async letter(m: Letter): Promise<void> {
    if (m.k !== 'hello' || typeof m.n !== 'string' || typeof m.c !== 'string') return;
    const { from, n: nonce } = m;
    const reply = (x: object) => void this.signal?.send(from, { ...x, n: nonce });
    if (m.v !== PROTO) return reply({ k: 'no', why: 'version' });
    const read = unpackCard(m.c);
    if (!read || read.kind !== 'offer') return;
    const card = widen(read, m.ip);
    const had = this.calls.get(from);
    if (had?.nonce === nonce) {
      // 同一次敲门又来一封：可能多了新地址，也可能是没收到回信
      await had.link.meet(card);
      const c = had.link.card();
      if (c) reply({ k: 'card', c: packCard(c) });
      return;
    }
    had?.link.close();
    if (this.calls.size > 8) return;
    const link = new RtcLink();
    const answer = () => {
      const c = link.card();
      if (c && !link.isOpen) reply({ k: 'card', c: packCard(c) });
    };
    const again = soon(160, answer);
    this.calls.set(from, { nonce, link });
    const done = () => {
      again.stop();
      clearTimeout(slow);
      if (this.calls.get(from)?.link === link) this.calls.delete(from);
    };
    const slow = window.setTimeout(() => link.close(), 30_000);
    link.onClose = done;
    link.onSpot = () => again.go();
    link.onOpen = () => {
      done();
      this.greet(link);
    };
    await link.answer(card);
    await link.settled(250);
    answer();
  }

  /** 线通了，等他报名字 */
  private greet(link: RtcLink): void {
    const late = window.setTimeout(() => link.close(), 10_000);
    link.onClose = () => clearTimeout(late);
    link.onText = (text) => {
      const m = parse<ToHost>(text);
      if (m?.k !== 'hi') return;
      clearTimeout(late);
      this.seat(link, m);
    };
  }

  private say(link: RtcLink, m: ToGuest): void {
    link.send(JSON.stringify(m), true);
  }

  private seat(link: RtcLink, hi: Extract<ToHost, { k: 'hi' }>): void {
    const refuse = (why: 'full' | 'version') => {
      this.say(link, { k: 'no', why });
      window.setTimeout(() => link.close(), 800);
    };
    if (hi.v !== PROTO) return refuse('version');
    const token = typeof hi.token === 'string' ? hi.token.slice(0, 24) : '';
    const name = cleanName(hi.name);
    const slot = token ? pickSeat(this.seats, token, name) : -1;
    if (slot < 0) return refuse('full');
    // 同一个人又开了一个窗口：以新的为准，旧的那边别再抢
    const old = this.links.get(slot);
    if (old) {
      this.say(old, { k: 'no', why: 'moved' });
      old.onClose = () => {};
      this.drop(slot, true);
      window.setTimeout(() => old.close(), 300);
    }
    const s = this.seats[slot]!;
    s.token = token;
    s.name = this.fresh(name, slot);
    s.online = true;
    this.links.set(slot, link);
    link.onClose = () => {
      if (this.links.get(slot) === link) this.drop(slot, true);
    };
    link.onBinary = (b) => {
      if (this.links.get(slot) === link) this.onBinary(slot, b);
    };
    link.onText = (text) => {
      if (this.links.get(slot) !== link) return;
      const m = parse<ToHost>(text);
      if (!m) return;
      if (m.k === 'ready') {
        this.ready.add(slot);
        this.onReady(slot, link, s.name);
      } else if (m.k === 'bye') {
        this.drop(slot, false);
        link.close();
      } else if (m.k !== 'hi') this.onMessage(slot, m);
    };
    this.say(link, { k: 'in', slot, code: this.code, faces: this.faces, playing: this.playing, seed: this.seed });
    this.tellFaces();
  }

  private drop(slot: number, dropped: boolean): void {
    if (!this.links.delete(slot)) return;
    this.ready.delete(slot);
    const s = this.seats[slot]!;
    s.online = false;
    s.leftAt = Date.now();
    // 还没开始就走了的，位置让出来
    if (!dropped && !this.playing) s.token = s.name = '';
    this.onGone(slot, dropped);
    this.tellFaces();
  }

  private tellFaces(): void {
    for (const l of this.links.values()) this.say(l, { k: 'faces', faces: this.faces });
    this.onFaces();
  }

  // ———— 开始 ————

  start(seed: number): void {
    this.seed = seed;
    this.playing = true;
    this.ready.clear();
    for (const l of this.links.values()) this.say(l, { k: 'start', seed });
  }

  /** 在线的人是不是都载入好了 */
  get allReady(): boolean {
    return [...this.links.keys()].every((s) => this.ready.has(s));
  }

  isReady(slot: number): boolean {
    return this.ready.has(slot);
  }

  // ———— 不靠任何服务：互相抄连接码 ————

  /** 做一张新的邀请码，一张只能给一个人用 */
  async invite(): Promise<string> {
    const link = new RtcLink(STUN, true);
    await link.offer();
    const card = packCard(await link.settled(1200));
    this.manual.push({ link, card });
    link.onClose = () => this.forget(link);
    link.onOpen = () => {
      this.forget(link);
      this.greet(link);
    };
    // 留最近几张就够了
    if (this.manual.length > 5) this.manual[0]!.link.close();
    return card;
  }

  private forget(link: RtcLink): void {
    const i = this.manual.findIndex((m) => m.link === link);
    if (i >= 0) this.manual.splice(i, 1);
  }

  /** 收到对方的回执码。false：读不懂，或者不是回执 */
  async accept(text: string): Promise<boolean> {
    const card = unpackCard(text);
    if (!card || card.kind !== 'answer') return false;
    // 回执不写明是答哪一张的，多数时候就是最新那张；不对的会自己连不上
    const open = this.manual.filter((m) => !m.link.met);
    const hit = open.find((m) => card.to === m.link.tag) ?? open[open.length - 1];
    if (!hit) return false;
    await hit.link.meet(card);
    return true;
  }

  // ———— 收 ————

  /** 关掉房间。say：告诉大家不回来了 */
  close(say: boolean): void {
    if (this.closed) return;
    this.closed = true;
    const all = [...this.links.values()];
    this.links.clear();
    for (const l of all) {
      if (say) this.say(l, { k: 'bye' });
      window.setTimeout(() => l.close(), say ? 400 : 0);
    }
    for (const c of [...this.calls.values()]) c.link.close();
    for (const m of [...this.manual]) m.link.close();
    this.signal?.close();
  }
}

// ———— 加入的人 ————

/** relay 找牵线的 / seek 找房间 / link 找到了正在接 / in 在房间里 / fail 不行 */
export type GuestPhase = 'relay' | 'seek' | 'link' | 'in' | 'fail';
export type FailWhy = 'norelay' | 'noroom' | 'nolink' | 'full' | 'version' | 'moved' | 'over' | 'code' | 'insecure';

const HELLO_EVERY = 1400;
const REDIAL = 6500;
/** 局域网主机不会丢信，没人应就是真没有，不用等那么久 */
const WAIT = { relay: LAN ? 6_000 : 12_000, room: LAN ? 7_000 : 24_000, link: 13_000, back: 10 * 60_000 };

export class GuestRoom {
  phase: GuestPhase = 'relay';
  why: FailWhy | null = null;
  slot = -1;
  faces: Face[] = [];
  playing = false;
  seed = 0;
  code: string;
  /** 进过房间，现在是在往回连 */
  back = false;
  onPhase: () => void = () => {};
  onFaces: () => void = () => {};
  /** 坐下了；重新连上也会再叫一次 */
  onIn: () => void = () => {};
  /** 线断了，正在自己往回连 */
  onLost: () => void = () => {};
  onMessage: (m: ToGuest) => void = () => {};
  onBinary: (data: Uint8Array) => void = () => {};
  link: RtcLink | null = null;

  private signal: Signal | null = null;
  private readonly me = random(10);
  private run = 0;
  private closed = false;

  constructor(
    code: string,
    private readonly name: string,
    private readonly token: string,
  ) {
    this.code = code;
  }

  private set(phase: GuestPhase, why: FailWhy | null = null): void {
    if (this.closed || (this.phase === phase && this.why === why)) return;
    this.phase = phase;
    this.why = why;
    this.onPhase();
  }

  private fail(why: FailWhy): void {
    this.run++;
    this.signal?.close();
    this.signal = null;
    this.link?.close();
    this.link = null;
    this.set('fail', why);
  }

  /** 按房间码找过去。失败了可以再叫一次 */
  async dial(): Promise<void> {
    if (this.closed) return;
    if (!canMeet) return this.fail('insecure');
    const run = ++this.run;
    const live = () => !this.closed && run === this.run;
    this.signal?.close();
    this.signal = null;
    this.set('relay');
    const t0 = performance.now();
    const signal = await Signal.open(this.code, this.me);
    if (!live()) return signal.close();
    this.signal = signal;

    let call: { nonce: string; link: RtcLink; heard: number; sent: number } | null = null;
    let tries = 0;
    let dialled = t0;
    let upAt = 0;
    let heardAt = 0;

    const hello = () => {
      const c = call?.link.card();
      if (!call || !c || !signal.up) return;
      call.sent = performance.now();
      void signal.send('host', { k: 'hello', v: PROTO, n: call.nonce, c: packCard(c) });
    };
    const again = soon(160, hello);
    const knock = async () => {
      const link = new RtcLink();
      const mine = (call = { nonce: random(8), link, heard: 0, sent: 0 });
      tries++;
      link.onSpot = () => again.go();
      link.onClose = () => {
        if (call === mine) call = null;
      };
      link.onOpen = () => {
        if (!live()) return link.close();
        call = null;
        clearInterval(timer);
        again.stop();
        signal.close();
        if (this.signal === signal) this.signal = null;
        this.settle(link);
      };
      await link.offer();
      await link.settled(250);
      hello();
    };
    signal.onChange = () => {
      if (signal.up && !upAt) upAt = performance.now();
      if (signal.up && live() && this.phase === 'relay') this.set('seek');
      hello();
    };
    signal.onLetter = (m) => {
      if (!live() || !call || m.n !== call.nonce) return;
      if (m.k === 'no') return stop(m.why === 'version' ? 'version' : 'full');
      if (m.k !== 'card' || typeof m.c !== 'string') return;
      const card = unpackCard(m.c);
      if (!card || card.kind !== 'answer') return;
      heardAt ||= performance.now();
      call.heard ||= performance.now();
      this.set('link');
      void call.link.meet(widen(card, m.ip)).catch(() => {});
    };
    const stop = (why: FailWhy) => {
      clearInterval(timer);
      again.stop();
      const l = call?.link;
      call = null;
      l?.close();
      this.fail(why);
    };
    const timer = window.setInterval(() => {
      if (!live()) {
        clearInterval(timer);
        again.stop();
        const l = call?.link;
        call = null;
        l?.close();
        signal.close();
        return;
      }
      const now = performance.now();
      if (this.back) {
        if (now - t0 > WAIT.back) return stop(heardAt ? 'nolink' : 'noroom');
      } else {
        if (!upAt && now - t0 > WAIT.relay) return stop('norelay');
        if (!heardAt && upAt && now - upAt > WAIT.room) return stop('noroom');
      }
      if (!call) {
        if (tries >= 3 && heardAt && !this.back) return stop('nolink');
        void knock().catch(() => {});
        return;
      }
      if (call.heard) {
        // 找到人了却一直接不通：换一条线再试
        if (now - call.heard > WAIT.link) {
          if (tries >= 2 && !this.back) return stop('nolink');
          call.link.close();
        }
        return;
      }
      if (now - call.sent > HELLO_EVERY) hello();
      // 有的牵线服务后面是好几台机器，互相不通气；没人应就换个口再敲
      if (!LAN && now - dialled > REDIAL) {
        dialled = now;
        signal.redial();
      }
    }, 250);
    void knock().catch(() => {});
  }

  /** 拿着邀请码进来，不经过任何服务。返回要给房主的回执码 */
  async reply(text: string): Promise<string | null> {
    const card = unpackCard(text);
    if (!card || card.kind !== 'offer') return null;
    const run = ++this.run;
    const link = new RtcLink(STUN, true);
    link.onOpen = () => {
      if (this.closed || run !== this.run) return link.close();
      this.settle(link);
    };
    this.link?.close();
    this.link = link;
    await link.answer(card);
    return packCard({ ...(await link.settled(1200)), to: card.ufrag.slice(0, 2) });
  }

  /** 线通了：报名字，等座位 */
  private settle(link: RtcLink): void {
    this.link = link;
    link.onClose = () => {
      if (this.closed || this.link !== link) return;
      this.link = null;
      if (this.phase === 'fail') return;
      this.back = this.slot >= 0;
      this.onLost();
      if (isCode(this.code)) void this.dial();
      else this.fail('nolink');
    };
    link.onBinary = (b) => this.onBinary(b);
    link.onText = (t) => {
      const m = parse<ToGuest>(t);
      if (m) this.take(m);
    };
    link.send(JSON.stringify({ k: 'hi', v: PROTO, name: this.name, token: this.token } satisfies ToHost), true);
  }

  private take(m: ToGuest): void {
    switch (m.k) {
      case 'in':
        this.slot = m.slot;
        this.faces = m.faces;
        this.playing = m.playing;
        this.seed = m.seed;
        if (isCode(m.code)) this.code = m.code;
        this.back = false;
        this.set('in');
        this.onIn();
        break;
      case 'no':
        this.fail(m.why);
        break;
      case 'bye':
        this.fail('over');
        break;
      case 'faces':
        this.faces = m.faces;
        this.onFaces();
        break;
      case 'start':
        this.playing = true;
        this.seed = m.seed;
        this.onMessage(m);
        break;
      default:
        this.onMessage(m);
    }
  }

  send(m: ToHost): void {
    this.link?.send(JSON.stringify(m), true);
  }

  sendFast(b: Uint8Array<ArrayBuffer>): void {
    this.link?.send(b, false);
  }

  /** say：告诉房主是自己走的，不是掉线 */
  close(say: boolean): void {
    if (this.closed) return;
    this.run++;
    if (say) this.send({ k: 'bye' });
    this.closed = true;
    this.signal?.close();
    const l = this.link;
    this.link = null;
    window.setTimeout(() => l?.close(), say ? 300 : 0);
  }
}
