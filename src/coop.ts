/** 联机这条线：开房、加入、开局、断线重连、再来一局。画面和操作在 game.ts，这里只在合适的时候叫它。 */
import { LAN, canMeet } from './net/lan';
import { GuestRoom, HostRoom, cleanName, isCode, newCode, type Seat } from './net/room';
import { unpackCard } from './net/rtc';
import { GuestSession, HostSession, type Session } from './net/session';
import type { Face, ToGuest } from './net/wire';
import { validate } from './save/save';
import { ChalkBook } from './sim/chalk';
import type { Progress } from './sim/sim';
import { CREW, CREW_SAY } from './story/text';
import { CrewUi } from './ui/crewui';
import type { Ui } from './ui/ui';

const NAME_KEY = 'wangxia:name';
const ROOM_KEY = 'wangxia:room';
const SEAT_KEY = 'wangxia:seat';
/** 房主关掉页面多久之内还能接着开 */
const KEEP = 6 * 3600_000;
/** 这么久没存过，就当那个窗口已经关了 */
const STALE = 12_000;
const LOAD_WAIT = 12_000;
const RELAY_WAIT = 12_000;

/** 游戏那边要给的几件事 */
export interface CoopGame {
  readonly ui: Ui;
  /** 换上这一局的世界，载入好了叫 ready */
  /** 看样子要几个人一起玩了：先把同伴的模型下载起来 */
  expect(): void;
  enter(session: Session, ready: () => void): void;
  /** 载入好了，等别人：黑着屏写一句话 */
  hold(text: string): void;
  begin(card: boolean): void;
  /** 位置和状态整个换过，视线、插值跟着归位 */
  resync(): void;
  /** 断线了，先别动 */
  freeze(on: boolean): void;
  /** 回标题，好了叫 then */
  title(then?: () => void): void;
  tell(text: string): void;
}

interface SavedRoom {
  code: string;
  at: number;
  seed: number;
  progress: Progress;
  chalk: string;
  seats: Pick<Seat, 'slot' | 'token' | 'name'>[];
}

const store = {
  get(s: 'local' | 'session', k: string): string | null {
    try {
      return (s === 'local' ? localStorage : sessionStorage).getItem(k);
    } catch {
      return null;
    }
  },
  set(s: 'local' | 'session', k: string, v: string | null): void {
    try {
      const t = s === 'local' ? localStorage : sessionStorage;
      if (v === null) t.removeItem(k);
      else t.setItem(k, v);
    } catch {
      /* 存不了就算了 */
    }
  },
};

const fill = (t: string, n: string) => t.replace('{n}', n);

export class Coop {
  room: HostRoom | GuestRoom | null = null;
  session: Session | null = null;
  readonly view: CrewUi;
  private name = cleanName(store.get('local', NAME_KEY) ?? '');
  private saved: SavedRoom | null = null;
  /** 世界已经开演（不是在载入、在大厅） */
  private on = false;
  private faces: readonly Face[] = [];
  private openedAt = 0;
  private timer = 0;
  private savedAt = 0;
  /** 页面正在关。之后浏览器还会再报一次“切到后台”，别让那次存档把它盖掉 */
  private closing = false;

  constructor(private readonly game: CoopGame) {
    const { ui } = game;
    this.view = new CrewUi(ui, {
      rename: (n) => {
        this.keepName(n);
        if (this.room instanceof HostRoom) this.room.rename(n);
      },
      start: () => this.start(),
      leave: () => this.leave(),
      invite: async () => `${this.base()}#j=${await (this.room as HostRoom).invite()}`,
      accept: (t) => (this.room as HostRoom).accept(t),
      join: (code, name) => this.join(code, name),
      joinByHand: (t, name) => this.joinByHand(t, name),
      again: () => this.retry(),
    });
    window.addEventListener('pageshow', () => (this.closing = false));
    ui.extraTitle = () => this.titleItems();
    ui.extraPause = () => (this.room && this.session ? this.view.pauseBlock({ code: this.room.code, link: this.link(this.room.code), faces: this.room.faces, me: this.session.stage.slot, host: this.session.host }) : []);
    window.addEventListener('hashchange', () => this.fromLink());
  }

  // ———— 链接 ————

  /** 发给别人的地址。房主自己多半开的是 localhost，得换成别的设备连得到的 */
  private base(): string {
    return LAN ?? location.origin + location.pathname;
  }

  private link(code: string): string {
    return `${this.base()}#r=${code}`;
  }

  private hash(v: string): void {
    try {
      history.replaceState(null, '', v ? `#${v}` : location.pathname + location.search);
    } catch {
      /* 改不了地址栏不影响玩 */
    }
  }

  /** 带着房间号或邀请码打开的页面。标题出来之后叫 */
  fromLink(): boolean {
    // 没进成的那次不算在房间里，换一张邀请接着试
    if (this.room && !(this.room instanceof GuestRoom && this.room.phase === 'fail' && !this.session)) return false;
    const card = /^#j=([\w-]+)/.exec(location.hash)?.[1];
    if (card) {
      this.hash('');
      if (unpackCard(card)) {
        void this.joinByHand(card, this.name);
        return true;
      }
    }
    const code = /^#r=(\d{6})/.exec(location.hash)?.[1];
    if (!code) return false;
    // 这个窗口刚才就是这间房的房主：标题上有“回到房间”，别去加入自己
    if (store.get('session', 'wangxia:host') === code && this.loadRoom()?.code === code) return false;
    this.askCode(code);
    return true;
  }

  // ———— 标题 ————

  private titleItems(): HTMLElement[] {
    const { ui } = this.game;
    const s = this.loadRoom();
    const mine = s && (store.get('session', 'wangxia:host') === s.code || Date.now() - s.at >= STALE);
    return [
      mine ? ui.item(CREW.rejoin.replace('{c}', s.code), () => this.open(s)) : null,
      ui.item(CREW.host, () => this.open(null)),
      ui.item(CREW.join, () => this.askCode(store.get('session', 'wangxia:last') ?? '')),
    ].filter((x) => !!x);
  }

  private askCode(code: string): void {
    this.game.expect();
    this.view.join({ code, name: this.name });
  }

  /** 按了 Esc：在房间里不会一下子就退出去 */
  escape(): boolean {
    const t = this.game.ui.top;
    return t === 'room' || t === 'wait' || t === 'reply';
  }

  private keepName(n: string): void {
    this.name = cleanName(n);
    store.set('local', NAME_KEY, this.name);
  }

  // ———— 房主 ————

  private loadRoom(): SavedRoom | null {
    try {
      const r = JSON.parse(store.get('local', ROOM_KEY) ?? 'null') as SavedRoom | null;
      if (!r || !isCode(r.code) || !(Date.now() - r.at < KEEP) || !Array.isArray(r.seats)) return null;
      const v = validate({ v: 1, level: 1, seed: r.seed, progress: r.progress, chalk: { 1: r.chalk }, finished: [] });
      return v?.progress.introDone ? { ...r, seed: v.seed, progress: v.progress, chalk: v.chalk['1'] ?? '' } : null;
    } catch {
      return null;
    }
  }

  private open(saved: SavedRoom | null): void {
    this.game.expect();
    this.saved = saved;
    const room = new HostRoom(saved?.code ?? newCode(), this.name, saved?.seats);
    this.room = room;
    this.openedAt = performance.now();
    this.faces = room.faces;
    room.onFaces = () => this.hostFaces(room);
    room.onSignal = () => this.lobby();
    room.onGone = (slot) => {
      if (this.session instanceof HostSession) this.session.gone(slot);
    };
    this.hash(`r=${room.code}`);
    store.set('session', 'wangxia:host', room.code);
    this.view.room({ code: room.code, link: this.link(room.code), name: this.name, faces: room.faces, saved: !!saved, lan: LAN?.replace(/^http:\/\/|\/$/g, '') });
    this.lobby();
    window.setTimeout(() => this.lobby(), RELAY_WAIT + 100);
  }

  private hostFaces(room: HostRoom): void {
    for (const f of room.faces) {
      const was = this.faces.find((k) => k.slot === f.slot);
      if (f.slot && f.online && !was?.online) this.view.handDone(f.name);
    }
    this.news(room.faces);
    this.lobby();
  }

  private lobby(): void {
    const { room } = this;
    if (!(room instanceof HostRoom)) return;
    this.view.roomNow(room.faces, !canMeet ? 'insecure' : room.reach > 0 ? 'ok' : performance.now() - this.openedAt > RELAY_WAIT ? 'none' : 'wait');
  }

  private start(): void {
    const { room } = this;
    if (!(room instanceof HostRoom) || this.session) return;
    this.view.closeCamera();
    const s = this.saved;
    const seed = s?.seed ?? crypto.getRandomValues(new Uint32Array(1))[0]! & 0x7fffffff;
    const session = new HostSession(room, seed, s?.progress, s ? ChalkBook.parse(s.chalk) : undefined);
    this.session = session;
    this.on = false;
    room.start(seed);
    this.game.enter(session, () => {
      const until = performance.now() + LOAD_WAIT;
      const wait = () => {
        if (this.session !== session) return;
        // 有人载入得太慢就先开始，他好了自己会进来
        if (!room.allReady && performance.now() < until) {
          this.game.hold(CREW.waiting);
          this.timer = window.setTimeout(wait, 80);
          return;
        }
        session.begin();
        this.on = true;
        this.game.begin(!s);
        this.save(true);
      };
      wait();
    });
  }

  /** 房主那份进度：关掉页面再回来还能接着开。left：页面正在关，下次打开不用怀疑还有一个窗口开着 */
  save(now = false, left = false): void {
    const { room, session } = this;
    if (!(room instanceof HostRoom) || !(session instanceof HostSession) || !this.on || (!now && performance.now() - this.savedAt < 4000)) return;
    this.savedAt = performance.now();
    this.closing ||= left;
    const data: SavedRoom = {
      code: room.code,
      at: Date.now() - (this.closing ? STALE : 0),
      seed: room.seed,
      progress: session.stage.progress,
      chalk: session.stage.chalk.serialize(),
      seats: room.seats.filter((k) => k.slot && k.token).map(({ slot, token, name }) => ({ slot, token, name })),
    };
    store.set('local', ROOM_KEY, JSON.stringify(data));
  }

  // ———— 加入的人 ————

  private token(): string {
    let t = store.get('session', SEAT_KEY);
    if (!t) {
      t = [...crypto.getRandomValues(new Uint8Array(9))].map((x) => x.toString(36).padStart(2, '0')).join('');
      store.set('session', SEAT_KEY, t);
    }
    return t;
  }

  private guest(code: string, name: string): GuestRoom {
    this.keepName(name);
    this.room?.close(false);
    const room = new GuestRoom(code, this.name, this.token());
    this.room = room;
    this.faces = [];
    const show = () => {
      if (this.room === room && !this.on) this.view.waitNow(room.phase, room.why, room.code || code, room.faces, room.slot, room.playing);
    };
    room.onPhase = () => {
      if (this.room !== room) return;
      if (room.phase === 'fail' && this.session) return this.thrown(room);
      show();
    };
    room.onFaces = () => {
      if (this.room !== room) return;
      this.news(room.faces);
      if (this.on) this.view.waitNow('in', null, room.code, room.faces, room.slot, true);
      else show();
    };
    room.onIn = () => {
      this.faces = room.faces;
      this.hash(`r=${room.code}`);
      store.set('session', 'wangxia:last', room.code);
      show();
      if (room.playing) this.enterWorld(room);
    };
    room.onLost = () => {
      if (!(this.session instanceof GuestSession)) return;
      this.session.stage.live = false;
      if (!this.on) return;
      this.view.lost(true);
      this.game.freeze(true);
    };
    room.onMessage = (m) => this.fromHost(room, m);
    return room;
  }

  private join(code: string, name: string): void {
    const room = this.guest(code, name);
    store.set('session', 'wangxia:last', code);
    this.view.wait({ code });
    this.view.waitNow(room.phase, null, code, [], -1, false);
    void room.dial();
  }

  private async joinByHand(text: string, name: string): Promise<boolean> {
    if (unpackCard(text)?.kind !== 'offer') return false;
    const room = this.guest('', name);
    const card = await room.reply(text);
    if (!card || this.room !== room) return false;
    // 房主收下之后，这一页自己会变成“等房主开始”
    room.onPhase = () => {
      if (this.room !== room) return;
      if (room.phase === 'fail' && this.session) return this.thrown(room);
      if (room.phase === 'in' && !this.session && this.game.ui.top === 'reply') this.view.wait({ code: room.code });
      if (!this.on) this.view.waitNow(room.phase, room.why, room.code, room.faces, room.slot, room.playing);
    };
    this.view.reply(card);
    return true;
  }

  private retry(): void {
    if (this.room instanceof GuestRoom && isCode(this.room.code)) void this.room.dial();
    else this.leave();
  }

  /** 房主开局了，或者进来时已经开着 */
  private enterWorld(room: GuestRoom): void {
    const s = this.session;
    if (s instanceof GuestSession && s.room === room && s.seed === room.seed && s.stage.slot === room.slot && s.stage.phase !== 'done') {
      room.send({ k: 'ready' });
      return;
    }
    const session = new GuestSession(room, room.seed);
    this.session = session;
    this.on = false;
    this.view.lost(false);
    this.game.enter(session, () => {
      if (this.session !== session) return;
      this.game.hold(CREW.waiting);
      room.send({ k: 'ready' });
    });
  }

  private fromHost(room: GuestRoom, m: ToGuest): void {
    if (this.room !== room) return;
    if (m.k === 'start') return this.enterWorld(room);
    if (!(this.session instanceof GuestSession)) return;
    this.session.message(m);
    if (m.k !== 'full') return;
    this.view.lost(false);
    if (this.on) {
      this.game.resync();
      this.game.freeze(false);
    } else {
      this.on = true;
      this.game.resync();
      this.game.begin(m.full.shared.phase === 'intro' && !m.full.shared.pressed && m.full.time < 8);
    }
  }

  /** 玩着玩着被请出来：房主关了、位置没了 */
  private thrown(room: GuestRoom): void {
    const { why, code } = room;
    this.drop(false);
    this.game.title(() => {
      this.view.wait({ code });
      this.view.waitNow('fail', why, code, [], -1, false);
      if (why !== 'over' && why !== 'moved') {
        // 还能再试：把房间留着
        this.room = this.guest(code, this.name);
      }
    });
  }

  // ———— 大家都一样 ————

  /** 谁来了、谁走了 */
  private news(faces: readonly Face[]): void {
    const old = this.faces;
    this.faces = faces.map((f) => ({ ...f }));
    if (!this.on || !this.session) return;
    const me = this.session.stage.slot;
    for (const f of faces) {
      if (f.slot === me) continue;
      const was = old.find((k) => k.slot === f.slot);
      if (f.online && !was) this.game.tell(fill(CREW_SAY.came, f.name));
      else if (f.online && !was!.online) this.game.tell(fill(was!.name === f.name ? CREW_SAY.back : CREW_SAY.came, f.name));
      else if (!f.online && was?.online) this.game.tell(fill(CREW_SAY.dropped, f.name));
    }
  }

  /** 房主：玩完一局，回到房间里再开 */
  again(): void {
    if (!(this.room instanceof HostRoom)) return;
    const { room } = this;
    this.session = null;
    this.on = false;
    this.saved = null;
    room.playing = false;
    this.game.title(() => {
      if (this.room !== room) return;
      this.view.room({ code: room.code, link: this.link(room.code), name: this.name, faces: room.faces, saved: false });
      this.lobby();
    });
  }

  /** 这一局打通了，房主那份存档用不着了 */
  finished(): void {
    if (this.room instanceof HostRoom) store.set('local', ROOM_KEY, null);
  }

  private drop(say: boolean): void {
    clearTimeout(this.timer);
    this.view.closeCamera();
    this.view.lost(false);
    const { room } = this;
    this.room = null;
    this.session = null;
    this.on = false;
    room?.close(say);
    this.hash('');
  }

  leave(): void {
    if (this.room instanceof HostRoom) {
      store.set('local', ROOM_KEY, null);
      store.set('session', 'wangxia:host', null);
    }
    const inWorld = !!this.session;
    this.drop(true);
    if (inWorld) this.game.title();
    else this.game.ui.title(this.titleMode());
  }

  titleMode: () => Parameters<Ui['title']>[0] = () => 'new';
}
