/** 联机的界面：开房间、加入、抄连接码、断线。只管显示，连接的事在 coop.ts。 */
import { LAN, canMeet } from '../net/lan';
import type { FailWhy, GuestPhase } from '../net/room';
import type { Face } from '../net/wire';
import { CREW_COLORS } from '../render/looks';
import { CREW, CREW_RULES } from '../story/text';
import { h } from './dom';
import { canScan, drawQr, scan } from './qr';
import type { Ui } from './ui';

export interface CrewHooks {
  /** 房主：名字改了 */
  rename(name: string): void;
  start(): void;
  leave(): void;
  /** 房主做一张邀请码；返回整条链接 */
  invite(): Promise<string>;
  /** 房主收回执 */
  accept(text: string): Promise<boolean>;
  join(code: string, name: string): void;
  /** 拿着邀请码进来。false 是读不懂 */
  joinByHand(text: string, name: string): Promise<boolean>;
  again(): void;
}

const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w)\}/g, (_, k: string) => v[k] ?? '');
export const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = h('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    document.body.append(t);
    t.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      /* 那就让他自己选 */
    }
    t.remove();
    return ok;
  }
}

export class CrewUi {
  private seats = new Map<HTMLElement, string>();
  private stopCamera: (() => void) | null = null;

  constructor(
    private readonly ui: Ui,
    private readonly hooks: CrewHooks,
  ) {}

  // ———— 小零件 ————

  private fill(id: 'room' | 'join' | 'wait' | 'hand' | 'reply' | 'rules' | 'lost', ...kids: (Node | string | null | undefined | false)[]): HTMLElement {
    this.closeCamera();
    const box = h('div', 'in', ...kids);
    this.ui.pane(id).replaceChildren(box);
    return box;
  }

  closeCamera(): void {
    this.stopCamera?.();
    this.stopCamera = null;
  }

  private nameBox(name: string, on: (v: string) => void): HTMLElement {
    const i = h('input', 'text');
    i.type = 'text';
    i.maxLength = 8;
    i.value = name;
    i.placeholder = CREW.namePh;
    i.autocomplete = 'off';
    i.setAttribute('aria-label', CREW.name);
    i.addEventListener('input', () => on(i.value));
    return h('label', 'field', h('span', '', CREW.name), i);
  }

  /** 复制按钮：成了换两秒字，不成就把原文摊开让他自己选 */
  private copier(label: string, text: () => string): HTMLElement {
    const raw = h('p', 'raw');
    raw.hidden = true;
    const b = this.ui.item(label, () => {
      void copy(text()).then((ok) => {
        b.textContent = ok ? CREW.copied : CREW.copyFail;
        raw.textContent = text();
        raw.hidden = ok;
        window.setTimeout(() => (b.textContent = label), 2200);
      });
    });
    return h('div', 'copier', b, raw);
  }

  private qr(text: string): HTMLElement {
    const box = h('div', 'qr');
    void drawQr(text).then((svg) => (box.innerHTML = svg));
    return box;
  }

  /** 摄像头扫码：按一下打开，扫到就交出去 */
  private scanner(hit: (text: string) => boolean): HTMLElement {
    const video = h('video');
    video.hidden = true;
    const note = h('p', 'note');
    const b = this.ui.item(CREW.scan, () => {
      if (this.stopCamera) {
        this.closeCamera();
        video.hidden = true;
        b.textContent = CREW.scan;
        return;
      }
      note.textContent = '';
      video.hidden = false;
      b.textContent = CREW.scanStop;
      void scan(video, (t) => {
        const ok = hit(t);
        if (ok) {
          this.stopCamera = null;
          video.hidden = true;
          b.textContent = CREW.scan;
        }
        return ok;
      }).then(
        (stop) => {
          if (video.hidden || !video.isConnected) stop();
          else this.stopCamera = stop;
        },
        () => {
          video.hidden = true;
          b.textContent = CREW.scan;
          note.textContent = CREW.noCamera;
        },
      );
    });
    if (!canScan()) b.hidden = true;
    return h('div', 'menu acts scanner', b, video, note);
  }

  /** 四个座位 */
  private seatList(faces: readonly Face[], me: number): HTMLElement {
    const list = h('ul', 'seats');
    this.drawSeats(list, faces, me);
    return list;
  }

  private drawSeats(list: HTMLElement, faces: readonly Face[], me: number): void {
    const key = JSON.stringify([faces, me]);
    if (this.seats.get(list) === key) return;
    this.seats.set(list, key);
    list.replaceChildren(
      ...CREW_COLORS.map((c, slot) => {
        const f = faces.find((k) => k.slot === slot);
        const li = h('li', f ? (f.online ? 'on' : 'off') : '', h('i'), h('b', '', f?.name ?? CREW.empty), h('span', '', f ? (f.online ? (slot === me ? CREW.me : slot === 0 ? CREW.owner : '') : CREW.off) : ''));
        li.style.setProperty('--c', c.css);
        return li;
      }),
    );
  }

  rules(): void {
    this.fill('rules', this.ui.head(CREW.rules), h('ul', 'ruleset', ...CREW_RULES.map((r) => h('li', '', r))));
    this.ui.open('rules');
  }

  // ———— 房主 ————

  private roomSeats: HTMLElement | null = null;
  private roomState: HTMLElement | null = null;

  room(o: { code: string; link: string; name: string; faces: readonly Face[]; saved: boolean; lan?: string | undefined }): void {
    const seats = this.seatList(o.faces, 0);
    const state = h('p', 'state');
    state.setAttribute('role', 'status');
    const qr = h('div', 'qrbox');
    qr.hidden = true;
    const show = this.ui.item(CREW.showQr, () => {
      qr.hidden = !qr.hidden;
      show.textContent = qr.hidden ? CREW.showQr : CREW.hideQr;
      if (!qr.firstChild) qr.append(this.qr(o.link));
    });
    // 局域网里别人还没打开过页面，码先摊开给他们扫；横着的手机太矮，摊开会把“开始”挤下去
    if (o.lan && innerHeight > 560) show.click();
    this.roomSeats = seats;
    this.roomState = state;
    const code = h('p', 'code', spaced(o.code));
    code.setAttribute('aria-label', [...o.code].join(' '));
    const byHand = this.ui.item(CREW.byHand, () => this.byHand());
    const how = canMeet
      ? [code, o.lan ? h('p', 'lanat', o.lan) : '', h('p', 'note', o.lan ? CREW.tellLan : CREW.tell), h('div', 'menu acts', this.copier(CREW.copyLink, () => o.link), show, byHand), qr]
      : [h('p', 'note', CREW.tellInsecure), h('div', 'menu acts', byHand)];
    this.fill(
      'room',
      this.ui.head(CREW.room, CREW.leave, () => this.hooks.leave()),
      h('div', 'cols', h('div', '', ...how), h('div', '', this.nameBox(o.name, (v) => this.hooks.rename(v)), seats, state)),
      h('div', 'menu go', this.ui.item(o.saved ? CREW.resume : CREW.start, () => this.hooks.start(), 'first'), this.ui.item(CREW.rules, () => this.rules())),
    );
    this.ui.open('room');
  }

  roomNow(faces: readonly Face[], reach: 'wait' | 'ok' | 'none' | 'insecure'): void {
    if (this.roomSeats) this.drawSeats(this.roomSeats, faces, 0);
    if (this.roomState) {
      this.roomState.textContent = CREW.reach[faces.filter((f) => f.online).length === 4 ? 'full' : reach === 'none' && LAN ? 'nolan' : reach];
      this.roomState.classList.toggle('bad', reach === 'none');
    }
    for (const l of this.pauseSeats) if (l.isConnected) this.drawSeats(l, faces, this.me);
  }

  // ———— 房主：抄连接码 ————

  private handState: HTMLElement | null = null;
  private handCard: (() => Promise<void>) | null = null;

  byHand(): void {
    const card = h('div', 'cardbox', h('p', 'note', CREW.hand.making));
    const state = h('p', 'state');
    state.setAttribute('role', 'status');
    this.handState = state;
    const fresh = (this.handCard = async () => {
      const link = await this.hooks.invite();
      if (!card.isConnected) return;
      card.replaceChildren(this.qr(link), h('div', 'menu acts', this.copier(CREW.copyLink, () => link)));
      if (!state.textContent) state.textContent = CREW.hand.wait;
    });
    const take = (text: string): boolean => {
      if (!text.trim()) return false;
      void this.hooks.accept(text).then((ok) => {
        state.textContent = ok ? CREW.hand.got : CREW.hand.bad;
        state.classList.toggle('bad', !ok);
        if (ok) box.value = '';
      });
      return true;
    };
    const box = this.pasteBox(take);
    this.fill(
      'hand',
      this.ui.head(CREW.hand.title),
      h('p', 'note', CREW.hand.why),
      h('div', 'cols', h('div', '', h('p', 'ask', CREW.hand.one), card), h('div', '', h('p', 'ask', CREW.hand.two), box, this.scanner(take), state)),
    );
    this.ui.open('hand');
    void fresh();
  }

  /** 有人用连接码进来了：换一张新的给下一个 */
  handDone(name: string): void {
    if (!this.handState?.isConnected || !this.ui.isOpen('hand')) return;
    this.handState.textContent = fill(CREW.hand.done, { n: name });
    this.handState.classList.remove('bad');
    void this.handCard?.();
  }

  /** 贴进来就算，不用再按按钮 */
  private pasteBox(take: (text: string) => unknown): HTMLTextAreaElement {
    const t = h('textarea', 'text paste');
    t.rows = 3;
    t.placeholder = CREW.pastePh;
    t.spellcheck = false;
    t.setAttribute('aria-label', CREW.pastePh);
    t.addEventListener('input', () => {
      if (t.value.replace(/\s/g, '').length > 60) take(t.value);
    });
    return t;
  }

  // ———— 加入 ————

  join(o: { code: string; name: string; paste?: boolean }): void {
    this.name = o.name;
    let name = o.name;
    const code = h('input', 'text digits');
    code.type = 'text';
    code.inputMode = 'numeric';
    code.maxLength = 7;
    code.placeholder = CREW.codePh;
    code.value = o.code ? spaced(o.code) : '';
    code.autocomplete = 'off';
    code.setAttribute('aria-label', CREW.code);
    const digits = () => code.value.replace(/\D/g, '');
    const go = () => {
      if (digits().length === 6) this.hooks.join(digits(), (this.name = name));
      else code.focus();
    };
    const enter = this.ui.item(CREW.enter, go, 'first');
    const sync = () => {
      const d = digits().slice(0, 6);
      code.value = d.length > 3 ? spaced(d) : d;
      enter.disabled = d.length !== 6;
    };
    code.addEventListener('input', sync);
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    });
    sync();
    const err = h('p', 'state bad');
    const take = (text: string): boolean => {
      void this.hooks.joinByHand(text, name).then((ok) => {
        if (!ok) err.textContent = CREW.fail.code;
      });
      return true;
    };
    const more = h('div', 'more', this.pasteBox(take), this.scanner(take), err);
    more.hidden = !o.paste;
    const open = this.ui.item(CREW.paste, () => {
      more.hidden = !more.hidden;
    });
    this.fill('join', this.ui.head(CREW.join), h('label', 'field', h('span', '', CREW.code), code), this.nameBox(o.name, (v) => (name = v)), h('div', 'menu go', enter, open, this.ui.item(CREW.rules, () => this.rules())), more);
    this.ui.open('join');
    if (!o.code && !o.paste && matchMedia('(hover: hover)').matches) requestAnimationFrame(() => code.focus());
  }

  private waitState: HTMLElement | null = null;
  private waitSeats: HTMLElement | null = null;
  private waitGo: HTMLElement | null = null;
  private name = '';
  me = 0;

  /** 正在找、进来了、进不去，都是这一页 */
  wait(o: { code: string }): void {
    const seats = this.seatList([], -1);
    const state = h('p', 'state big');
    state.setAttribute('role', 'status');
    const go = h('div', 'menu go');
    this.waitSeats = seats;
    this.waitState = state;
    this.waitGo = go;
    this.fill('wait', this.ui.head(CREW.room, CREW.leave, () => this.hooks.leave()), o.code ? h('p', 'code', spaced(o.code)) : false, state, seats, go);
    this.ui.open('wait');
  }

  waitNow(phase: GuestPhase, why: FailWhy | null, code: string, faces: readonly Face[], me: number, playing: boolean): void {
    this.me = me;
    const { waitState: s, waitSeats: l, waitGo: g } = this;
    if (s) {
      s.textContent = phase === 'fail' ? fill(CREW.fail[why === 'norelay' && LAN ? 'nolan' : (why ?? 'noroom')], { c: spaced(code) }) : phase === 'in' && playing ? CREW.playing : fill(CREW.phase[phase], { c: spaced(code) });
      s.classList.toggle('bad', phase === 'fail');
    }
    if (l) {
      l.hidden = phase !== 'in';
      this.drawSeats(l, faces, me);
    }
    if (g) {
      const key = phase === 'fail' && why !== 'moved' && why !== 'over' ? 'again' : phase === 'in' ? 'in' : '';
      // 找不到、连不到一起的时候，抄连接码是另一条路
      const byHand = why === 'insecure' || (why === 'norelay' && !LAN) || why === 'nolink' || why === 'noroom';
      if (g.dataset.k !== key) {
        g.dataset.k = key;
        g.replaceChildren(...(key === 'again' ? [this.ui.item(CREW.again, () => this.hooks.again(), 'first'), byHand && this.ui.item(CREW.paste, () => this.join({ code: '', name: this.name, paste: true }))].filter((x) => !!x) : key === 'in' ? [this.ui.item(CREW.rules, () => this.rules())] : []));
      }
    }
    for (const p of this.pauseSeats) if (p.isConnected) this.drawSeats(p, faces, me);
  }

  /** 用邀请码进来的人：把回执给房主 */
  reply(card: string): void {
    const state = h('p', 'state', CREW.reply.wait);
    state.setAttribute('role', 'status');
    this.waitState = state;
    this.waitSeats = this.seatList([], -1);
    this.waitSeats.hidden = true;
    this.waitGo = null;
    this.fill('reply', this.ui.head(CREW.reply.title, CREW.leave, () => this.hooks.leave()), h('p', 'ask', CREW.reply.how), this.qr(card), h('div', 'menu acts', this.copier(CREW.reply.copy, () => card)), state, this.waitSeats);
    this.ui.open('reply');
  }

  // ———— 玩的时候 ————

  private pauseSeats: HTMLElement[] = [];

  /** 暂停菜单里加的一块：房间号、谁在 */
  pauseBlock(o: { code: string; link: string; faces: readonly Face[]; me: number; host: boolean }): HTMLElement[] {
    const seats = this.seatList(o.faces, o.me);
    this.pauseSeats = [seats];
    return [
      h('p', 'note', CREW.running),
      h('div', 'roomline', o.code ? h('span', 'code small', spaced(o.code)) : false, h('div', 'menu acts', o.code ? this.copier(CREW.copyLink, () => o.link) : false, o.host && this.ui.item(CREW.byHand, () => this.byHand()), this.ui.item(CREW.rules, () => this.rules()))),
      seats,
    ];
  }

  lost(on: boolean, why: string = CREW.lostText): void {
    if (on) {
      this.fill('lost', h('h2', '', CREW.lost), h('p', 'state big', why), h('div', 'menu go', this.ui.item(CREW.leave, () => this.hooks.leave())));
      if (!this.ui.isOpen('lost')) this.ui.show('lost', true);
    } else this.ui.show('lost', false);
  }
}
