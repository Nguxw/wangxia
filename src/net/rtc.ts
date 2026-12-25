/** 浏览器之间直连的那根线，和“怎么把连接信息压成一小段码”。 */
import { LAN } from './lan';
import type { Link } from './link';

/** 只在不同网络之间用得上；同一个 Wi-Fi 里一个都连不上也没关系。国内实测能用的放前面。局域网主机用不着，不去找外网 */
export const STUN: readonly string[] = LAN
  ? []
  : ['stun:stun.miwifi.com:3478', 'stun:stun.hitv.com:3478', 'stun:stun.chat.bilibili.com:3478', 'stun:stun.cloudflare.com:3478'];

const CHUNK = 14_000;
const SILENCE = 7_000;

export type Kind = 'offer' | 'answer';

/** 一头的连接信息。真正有用的只有这几样，完整的 SDP 都是套话 */
export interface Card {
  kind: Kind;
  ufrag: string;
  pwd: string;
  /** 32 字节证书指纹 */
  print: Uint8Array;
  spots: Spot[];
  /** 回执：答的是哪一张邀请（对方 ufrag 的头两个字） */
  to?: string;
}

export interface Spot {
  type: 'host' | 'srflx';
  addr: string;
  port: number;
}

// ———— 连接信息和 SDP 互转 ————

function readSpot(line: string): Spot | null {
  const f = line.replace(/^a=/, '').replace(/^candidate:/, '').split(' ');
  if (f.length < 8 || f[2]!.toLowerCase() !== 'udp') return null;
  const type = f[7];
  if (type !== 'host' && type !== 'srflx') return null;
  return { type, addr: f[4]!, port: Number(f[5]) };
}

const spotLine = (s: Spot, i: number) =>
  `candidate:${i + 1} 1 udp ${(s.type === 'host' ? 2122260223 : 1686052607) - i * 256} ${s.addr} ${s.port} typ ${s.type}${s.type === 'srflx' ? ' raddr 0.0.0.0 rport 0' : ''}`;

export function readCard(kind: Kind, sdp: string): Card {
  const get = (re: RegExp) => re.exec(sdp)?.[1]?.trim() ?? '';
  const print = get(/a=fingerprint:sha-256 (.+)/i).split(':').map((x) => parseInt(x, 16));
  return {
    kind,
    ufrag: get(/a=ice-ufrag:(.+)/),
    pwd: get(/a=ice-pwd:(.+)/),
    print: Uint8Array.from(print),
    spots: sdp.split(/\r?\n/).filter((l) => l.startsWith('a=candidate:')).map(readSpot).filter((s): s is Spot => !!s),
  };
}

export function writeSdp(c: Card): string {
  const print = [...c.print].map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(':');
  return [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${c.ufrag}`,
    `a=ice-pwd:${c.pwd}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${print}`,
    `a=setup:${c.kind === 'offer' ? 'actpass' : 'active'}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    ...c.spots.map((s, i) => `a=${spotLine(s, i)}`),
    '',
  ].join('\r\n');
}

/**
 * 浏览器不肯把自己的局域网地址告诉网页，只给一个随机的 .local 名字，要靠对方在局域网里喊一声才查得到，
 * 有的路由器和系统会把这一声拦掉。局域网主机知道每台设备是从哪儿来的，把真地址补上，就不用喊了。
 */
export function widen(c: Card, ips: readonly string[] = []): Card {
  const more = c.spots.filter((s) => s.type === 'host' && s.addr.endsWith('.local')).flatMap((s) => ips.slice(0, 3).map((addr) => ({ ...s, addr })));
  return more.length ? { ...c, spots: [...more, ...c.spots] } : c;
}

// ———— 压成码：能复制、能做成二维码 ————

const UUID = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i;

function packAddr(addr: string): [number, number[]] | null {
  const u = UUID.exec(addr);
  if (u) return [2, u.slice(1).join('').match(/../g)!.map((x) => parseInt(x, 16))];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(addr)) return [0, addr.split('.').map(Number)];
  if (!addr.includes(':')) return null;
  const [a, b] = addr.split('%')[0]!.split('::');
  const head = a ? a.split(':') : [];
  const tail = b === undefined ? [] : b ? b.split(':') : [];
  const mid = b === undefined ? [] : Array<string>(8 - head.length - tail.length).fill('0');
  const words = [...head, ...mid, ...tail].map((x) => parseInt(x || '0', 16));
  return words.length === 8 && words.every((x) => x >= 0 && x <= 65535) ? [1, words.flatMap((x) => [x >> 8, x & 255])] : null;
}

function unpackAddr(kind: number, b: Uint8Array): string {
  if (kind === 0) return b.join('.');
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  if (kind === 2) return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.local`;
  return hex.match(/..../g)!.map((x) => parseInt(x, 16).toString(16)).join(':');
}

export function packCard(c: Card): string {
  const out: number[] = c.kind === 'offer' ? [1] : [2, ...(c.to ?? '..').padEnd(2, '.').slice(0, 2)].map((x) => (typeof x === 'string' ? x.charCodeAt(0) : x));
  for (const s of [c.ufrag, c.pwd]) out.push(s.length, ...[...s].map((x) => x.charCodeAt(0)));
  out.push(...c.print);
  // 本机地址在前；太多了码会很长，留最有用的几个
  const spots = [...c.spots].sort((a, b) => Number(a.type === 'srflx') - Number(b.type === 'srflx') || a.addr.length - b.addr.length);
  const keep = [...spots.filter((s) => s.type === 'host').slice(0, 4), ...spots.filter((s) => s.type === 'srflx').slice(0, 2)];
  for (const s of keep) {
    const a = packAddr(s.addr);
    if (a) out.push(a[0] | (s.type === 'srflx' ? 4 : 0), ...a[1], s.port >> 8, s.port & 255);
  }
  return btoa(String.fromCharCode(...out)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 读不懂返回 null。前后多复制了空格、换行、整条链接都认 */
export function unpackCard(text: string): Card | null {
  try {
    const code = /(?:#[ja]=)?([\w-]{60,})\s*$/.exec(text.replace(/\s+/g, ''))?.[1];
    if (!code) return null;
    const b = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    let n = 0;
    const take = (k: number) => {
      if (n + k > b.length) throw new Error('short');
      return b.subarray(n, (n += k));
    };
    const kind = take(1)[0];
    if (kind !== 1 && kind !== 2) return null;
    const to = kind === 2 ? String.fromCharCode(...take(2)) : undefined;
    const word = () => String.fromCharCode(...take(take(1)[0]!));
    const ufrag = word();
    const pwd = word();
    const print = take(32).slice();
    const spots: Spot[] = [];
    while (n < b.length) {
      const f = take(1)[0]!;
      const size = [4, 16, 16][f & 3];
      if (!size) return null;
      const addr = unpackAddr(f & 3, take(size));
      const p = take(2);
      spots.push({ type: f & 4 ? 'srflx' : 'host', addr, port: (p[0]! << 8) | p[1]! });
    }
    return ufrag.length >= 4 && pwd.length >= 22 ? { kind: kind === 1 ? 'offer' : 'answer', ufrag, pwd, print, spots, ...(to ? { to } : {}) } : null;
  } catch {
    return null;
  }
}

// ———— 线 ————

/** 关掉或刷新页面时把线挂断，别人那边当场就知道，不用干等七秒 */
const alive = new Set<RtcLink>();
globalThis.addEventListener?.('pagehide', () => {
  for (const l of [...alive]) l.close();
});

export class RtcLink implements Link {
  readonly pc: RTCPeerConnection;
  onText: (text: string) => void = () => {};
  onBinary: (data: Uint8Array) => void = () => {};
  onClose: () => void = () => {};
  /** 两条通道都通了 */
  onOpen: () => void = () => {};
  /** 又找到了一个自己的地址 */
  onSpot: () => void = () => {};
  isOpen = false;
  sent = 0;
  got = 0;
  private readonly sure: RTCDataChannel;
  private readonly fast: RTCDataChannel;
  private readonly known = new Set<string>();
  private kind: Kind | null = null;
  private dead = false;
  private heard = 0;
  private pulse = 0;
  private parts: string[] = [];

  /** patient：对方可能过几分钟才把码抄过来，没接上之前不算失败 */
  constructor(servers: readonly string[] = STUN, patient = false) {
    const pc = new RTCPeerConnection({ iceServers: servers.length ? [{ urls: [...servers] }] : [] });
    this.pc = pc;
    // 两头各自按同样的编号开，不用等对方通知
    this.sure = pc.createDataChannel('sure', { negotiated: true, id: 0 });
    this.fast = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    for (const c of [this.sure, this.fast]) {
      c.binaryType = 'arraybuffer';
      c.onopen = () => this.opened();
      c.onclose = () => this.close();
      c.onmessage = (e) => this.take(e.data as string | ArrayBuffer);
    }
    pc.onicecandidate = (e) => {
      if (e.candidate) this.onSpot();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'closed' || (pc.connectionState === 'failed' && (this.isOpen || !patient))) this.close();
    };
  }

  private opened(): void {
    if (this.isOpen || this.dead || this.sure.readyState !== 'open' || this.fast.readyState !== 'open') return;
    this.isOpen = true;
    alive.add(this);
    this.heard = performance.now();
    this.pulse = window.setInterval(() => {
      if (performance.now() - this.heard > SILENCE) this.close();
      else if (this.sure.readyState === 'open') this.sure.send('.');
    }, 1500);
    this.onOpen();
  }

  private take(data: string | ArrayBuffer): void {
    this.heard = performance.now();
    if (typeof data !== 'string') {
      this.got += data.byteLength;
      this.onBinary(new Uint8Array(data));
      return;
    }
    this.got += data.length;
    if (data === '.') return;
    // 太长的话切成几段送：+ 开头表示后面还有
    this.parts.push(data.slice(1));
    if (data[0] === '+') return;
    const text = this.parts.join('');
    this.parts = [];
    this.onText(text);
  }

  send(data: string | Uint8Array<ArrayBuffer>, reliable: boolean): void {
    if (!this.isOpen || this.dead) return;
    try {
      if (typeof data !== 'string') {
        this.sent += data.byteLength;
        (reliable ? this.sure : this.fast).send(data);
        return;
      }
      this.sent += data.length;
      for (let i = 0; i < data.length || i === 0; i += CHUNK) this.sure.send((i + CHUNK < data.length ? '+' : ' ') + data.slice(i, i + CHUNK));
    } catch {
      this.close();
    }
  }

  get buffered(): number {
    return this.sure.bufferedAmount + this.fast.bufferedAmount;
  }

  // ———— 握手 ————

  async offer(): Promise<void> {
    this.kind = 'offer';
    await this.pc.setLocalDescription(await this.pc.createOffer());
  }

  async answer(c: Card): Promise<void> {
    this.kind = 'answer';
    await this.meet(c);
    await this.pc.setLocalDescription(await this.pc.createAnswer());
  }

  /** 收到对方的名片。再收到一次就只补新的地址 */
  async meet(c: Card): Promise<void> {
    if (!this.pc.remoteDescription) {
      for (const s of c.spots) this.known.add(`${s.addr}:${s.port}`);
      await this.pc.setRemoteDescription({ type: c.kind, sdp: writeSdp(c) });
      return;
    }
    for (const s of c.spots) {
      const k = `${s.addr}:${s.port}`;
      if (this.known.has(k)) continue;
      this.known.add(k);
      await this.pc.addIceCandidate({ candidate: spotLine(s, this.known.size), sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});
    }
  }

  /** 已经有对方的名片了 */
  get met(): boolean {
    return !!this.pc.remoteDescription;
  }

  /** 我这张名片的记号，对方的回执里会带着 */
  get tag(): string {
    return this.card()?.ufrag.slice(0, 2) ?? '';
  }

  /** 我这头现在的名片 */
  card(): Card | null {
    const d = this.pc.localDescription;
    return d && this.kind ? readCard(this.kind, d.sdp) : null;
  }

  /** 等地址找得差不多：全找完，或者最多等这么久 */
  async settled(ms: number): Promise<Card> {
    const { pc } = this;
    if (pc.iceGatheringState !== 'complete')
      await new Promise<void>((done) => {
        const t = window.setTimeout(done, ms);
        pc.addEventListener('icegatheringstatechange', () => {
          if (pc.iceGatheringState !== 'complete') return;
          clearTimeout(t);
          done();
        });
      });
    return this.card()!;
  }

  /** 走的是哪条路：同一个网络，还是绕了外网 */
  async route(): Promise<string> {
    const stats = await this.pc.getStats();
    const by = new Map<string, Record<string, unknown>>();
    stats.forEach((v: Record<string, unknown>, k: string) => by.set(k, v));
    for (const v of by.values()) {
      if (v.type !== 'transport' || !v.selectedCandidatePairId) continue;
      const pair = by.get(v.selectedCandidatePairId as string);
      if (!pair) continue;
      const a = by.get(pair.localCandidateId as string);
      const b = by.get(pair.remoteCandidateId as string);
      return `${String(a?.candidateType)}/${String(b?.candidateType)} ${Math.round(Number(pair.currentRoundTripTime ?? 0) * 1000)}ms`;
    }
    return '';
  }

  close(): void {
    if (this.dead) return;
    this.dead = true;
    alive.delete(this);
    clearInterval(this.pulse);
    this.pc.close();
    this.onClose();
  }
}
