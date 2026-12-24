/** 画面之外的一切：标题、菜单、设置、提示、字条、触摸按钮。 */
import type { Settings } from '../save/save';
import type { TouchPads } from '../input/input';
import { CREW, CREW_HINTS, END, HINTS, KEYS, NOTES, OPENING, SHEET, TOUCH_KEYS, UI } from '../story/text';
import { btn, h } from './dom';
import './style.css';

export type TitleMode = 'new' | 'saved' | 'finished';
export type HintId = keyof (typeof HINTS)['desktop'] | keyof (typeof CREW_HINTS)['desktop'];

export interface UiHooks {
  start(): void;
  resumeSave(): void;
  restart(): void;
  resume(): void;
  quit(): void;
  papers(): void;
  readerClosed(): void;
  changed(s: Settings): void;
  fullscreen(): void;
  skip(down: boolean): void;
  click(): void;
  page(): void;
  /** 敲墙 */
  knock(): void;
}

export type PanelId = 'title' | 'pause' | 'settings' | 'controls' | 'confirm' | 'reader' | 'opening' | 'end' | 'load' | 'fatal' | 'room' | 'join' | 'wait' | 'hand' | 'reply' | 'rules' | 'lost';

/** 跟在同伴头顶的名字 */
export interface Tag {
  slot: number;
  name: string;
  color: string;
  /** 0..1，左上角是原点 */
  x: number;
  y: number;
  alpha: number;
}

export class Ui {
  readonly root = h('div', 'ui');
  readonly pads: TouchPads;
  private readonly panels = new Map<PanelId, HTMLElement>();
  private readonly hud = h('div', 'hud off');
  private readonly dot = h('div', 'dot');
  private readonly use = h('div', 'use');
  private readonly say = h('div', 'say');
  private readonly tip = h('div', 'tip');
  private readonly wind = h('div', 'wind', h('i'));
  private readonly skip = h('button', 'skip');
  private readonly skipBar = h('i');
  private readonly page = h('div', 'page');
  private readonly titleMenu = h('div', 'menu');
  private readonly loadBar = h('i');
  private readonly loadText = h('p');
  private readonly tags = new Map<number, HTMLElement>();
  /** 联机界面往标题和暂停菜单里加的东西 */
  extraTitle: () => HTMLElement[] = () => [];
  extraPause: () => HTMLElement[] = () => [];
  /** 房间里还在走，菜单上要说一声 */
  crewed = false;
  private pages: string[] = [];
  private pageAt = 0;
  private stack: PanelId[] = [];
  private sayTimer = 0;
  private tipTimer = 0;
  private useKey = '';
  private settings: Settings;

  constructor(
    host: HTMLElement,
    private readonly hooks: UiHooks,
    settings: Settings,
    private readonly canFullscreen: boolean,
  ) {
    this.settings = settings;
    this.say.setAttribute('role', 'status');
    this.skip.type = 'button';
    this.skip.append(UI.skip, this.skipBar);
    this.skip.hidden = true;
    this.skip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      hooks.skip(true);
    });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) this.skip.addEventListener(t, () => hooks.skip(false));

    const pad = (cls: string, text: string) => {
      const b = h('button', `pad ${cls}`, text);
      b.type = 'button';
      b.tabIndex = -1;
      return b;
    };
    const knob = h('b');
    const stick = h('div', 'stick', knob);
    this.pads = {
      stick,
      knob,
      use: pad('p-use', UI.touch.use),
      light: pad('p-light', UI.touch.light),
      chalk: pad('p-chalk', UI.touch.chalk),
      crouch: pad('p-crouch', UI.touch.crouch),
      back: pad('p-back', UI.touch.back),
    };
    const pause = pad('p-pause', UI.touch.pause);
    const papers = pad('p-papers', UI.touch.papers);
    const knock = pad('p-knock', UI.touch.knock);
    knock.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      hooks.knock();
    });
    // 用 pointerup：摇杆那只手还按着时 click 不一定来
    pause.addEventListener('pointerup', () => this.onPause());
    papers.addEventListener('pointerup', () => hooks.papers());
    const { use, light, chalk, crouch, back } = this.pads;
    this.hud.append(this.dot, this.use, this.wind, h('div', 'pads', stick, h('div', 'ghost'), use, light, chalk, crouch, back, pause, papers, knock, h('div', 'turn', UI.rotate)), this.skip);
    this.root.append(this.hud, this.tip, this.say);

    this.buildTitle();
    this.panel('pause', 'sheet pause');
    this.panel('settings', 'sheet');
    this.panel('controls', 'sheet');
    this.panel('confirm', 'sheet');
    for (const id of ['room', 'join', 'wait', 'hand', 'reply', 'rules'] as const) this.panel(id, `sheet crew c-${id}`);
    const reader = this.panel('reader', 'reader');
    reader.append(this.page);
    reader.addEventListener('pointerdown', (e) => {
      if (e.target === reader) this.closeReader();
    });
    this.panel('opening', 'card').append(h('div', '', ...OPENING.map((t) => h('p', '', t))));
    this.panel('end', 'card end');
    this.panel('lost', 'sheet crew c-lost');
    this.loadText.textContent = UI.loading;
    const load = this.panel('load', 'card load');
    load.append(h('div', '', this.loadText, h('div', 'bar', this.loadBar)));
    load.classList.add('show');
    this.panel('fatal', 'card end').append(h('p', '', UI.noWebgl));
    host.append(this.root);
    this.root.addEventListener('keydown', (e) => this.arrows(e));
  }

  onPause: () => void = () => {};

  // ———— 面板 ————

  pane(id: PanelId): HTMLElement {
    return this.panels.get(id)!;
  }

  private panel(id: PanelId, cls: string): HTMLElement {
    const p = h('section', `panel ${cls}`);
    this.panels.set(id, p);
    this.root.append(p);
    return p;
  }

  show(id: PanelId, on: boolean): void {
    this.panels.get(id)!.classList.toggle('show', on);
  }

  isOpen(id: PanelId): boolean {
    return this.panels.get(id)!.classList.contains('show');
  }

  /** 菜单一层套一层：打开压栈，返回出栈 */
  open(id: PanelId): void {
    const top = this.stack[this.stack.length - 1];
    if (top === id) return;
    if (top) this.show(top, false);
    this.stack.push(id);
    this.show(id, true);
    this.focusFirst(id);
  }

  /** 最上面开着的是哪个 */
  get top(): PanelId | undefined {
    return this.stack[this.stack.length - 1];
  }

  /** 返回 false 表示已经在最外层 */
  back(): boolean {
    if (this.isOpen('reader')) {
      this.closeReader();
      return true;
    }
    if (this.stack.length <= 1) return false;
    this.show(this.stack.pop()!, false);
    const top = this.stack[this.stack.length - 1]!;
    this.show(top, true);
    this.focusFirst(top);
    return true;
  }

  closeAll(): void {
    for (const id of this.stack) this.show(id, false);
    this.stack = [];
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  private focusFirst(id: PanelId): void {
    if (this.root.classList.contains('touch')) return;
    const b = this.panels.get(id)!.querySelector<HTMLElement>('button:not([hidden]):not(:disabled)');
    // 等过渡开始、元素可见之后才能拿到焦点
    requestAnimationFrame(() => b?.focus({ preventScroll: true }));
  }

  private arrows(e: KeyboardEvent): void {
    if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.code !== 'ArrowDown' && e.code !== 'ArrowUp')) return;
    if (e.target instanceof HTMLInputElement && e.target.type === 'range') return;
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      if (this.isOpen('reader')) this.turn(e.code === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (e.code !== 'ArrowDown' && e.code !== 'ArrowUp') return;
    const id = this.stack[this.stack.length - 1];
    if (!id) return;
    const all = [...this.panels.get(id)!.querySelectorAll<HTMLElement>('button:not([hidden]), input')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const n = all[(i + (e.code === 'ArrowDown' ? 1 : -1) + all.length) % all.length];
    n?.focus();
    e.preventDefault();
  }

  item(label: string, on: () => void, cls = ''): HTMLButtonElement {
    const b = btn(
      label,
      () => {
        this.hooks.click();
        on();
      },
      cls,
    );
    // 鼠标移到哪儿，键盘的焦点就跟到哪儿，不会同时亮两个
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') b.focus({ preventScroll: true });
    });
    return b;
  }

  // ———— 标题 ————

  private buildTitle(): void {
    const arrow = h('i');
    arrow.innerHTML =
      '<svg viewBox="0 0 8 20" shape-rendering="crispEdges" aria-hidden="true"><path fill="#ff4a2b" d="M3 0h2v5h3v1H7v1H6v1H5v1H3V8H2V7H1V6H0V5h3zM3 10h2v5h3v1H7v1H6v1H5v1H3v-1H2v-1H1v-1H0v-1h3z"/></svg>';
    const p = this.panel('title', 'title');
    const name = h('h1', 'led', '往下', arrow);
    name.setAttribute('aria-label', '往下');
    p.append(h('div', 'in', name, this.titleMenu, h('p', 'foot', UI.headphones)));
  }

  title(mode: TitleMode): void {
    this.closeAll();
    this.hudOn(false);
    const m = this.titleMenu;
    const k = this.hooks;
    m.replaceChildren();
    if (mode === 'saved') {
      m.append(this.item(UI.continue, () => k.resumeSave(), 'first'), this.item(UI.restart, () => this.confirm(() => k.restart())));
    } else m.append(this.item(mode === 'finished' ? UI.again : UI.start, () => k.start(), 'first'));
    m.append(
      ...this.extraTitle(),
      this.item(UI.controls, () => this.controls()),
      this.item(UI.settings, () => this.openSettings()),
    );
    if (this.canFullscreen) m.append(this.item(UI.fullscreen, () => k.fullscreen(), 'fs'));
    this.stack = ['title'];
    this.show('title', true);
    this.focusFirst('title');
  }

  // ———— 暂停和设置 ————

  pause(): void {
    if (this.isOpen('pause') || this.stack.length) return;
    const p = this.panels.get('pause')!;
    const k = this.hooks;
    const menu = h(
      'div',
      'menu',
      this.item(UI.resume, () => k.resume(), 'first'),
      this.item(UI.papers, () => k.papers()),
      this.item(UI.settings, () => this.openSettings()),
      this.item(UI.controls, () => this.controls()),
      this.canFullscreen && this.item(document.fullscreenElement ? UI.exitFullscreen : UI.fullscreen, () => k.fullscreen(), 'fs'),
      this.item(this.crewed ? CREW.leave : UI.quit, () => k.quit()),
    );
    const room = this.extraPause();
    p.replaceChildren(room.length ? h('div', 'in duo', h('h2', '', UI.paused), h('div', 'room', ...room), menu) : h('div', 'in', h('h2', '', UI.paused), menu));
    this.open('pause');
  }

  closePause(): void {
    this.closeAll();
  }

  syncFullscreen(): void {
    for (const b of this.root.querySelectorAll('.fs')) b.textContent = document.fullscreenElement ? UI.exitFullscreen : UI.fullscreen;
  }

  head(title: string, exit = UI.back, on: () => void = () => void this.back()): HTMLElement {
    return h('div', 'head', h('h2', '', title), h('div', 'menu', this.item(exit, on)));
  }

  private confirm(yes: () => void): void {
    const p = this.panels.get('confirm')!;
    p.replaceChildren(h('div', 'in', h('p', 'ask', UI.confirm), h('div', 'menu', this.item(UI.no, () => this.back(), 'first'), this.item(UI.yes, yes))));
    this.open('confirm');
  }

  private controls(): void {
    const dl = h('dl', 'keys');
    for (const [k, v] of this.root.classList.contains('touch') ? TOUCH_KEYS : KEYS) dl.append(h('dt', '', k), h('dd', '', v));
    this.panels.get('controls')!.replaceChildren(h('div', 'in', this.head(UI.controls), dl));
    this.open('controls');
  }

  private openSettings(): void {
    const s = this.settings;
    const rows = h('div', 'rows');
    const save = () => this.hooks.changed(s);
    const seg = <T>(label: string, opts: [T, string][], get: () => T, set: (v: T) => void) => {
      const box = h('div', 'seg');
      const list = opts.map(([v, text]) => {
        const b = this.item(text, () => {
          set(v);
          sync();
          save();
        });
        box.append(b);
        return [v, b] as const;
      });
      const sync = () => list.forEach(([v, b]) => b.setAttribute('aria-pressed', String(get() === v)));
      sync();
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', label);
      rows.append(h('div', 'row', h('span', '', label), box));
    };
    const range = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
      const r = h('input');
      r.type = 'range';
      r.min = String(min);
      r.max = String(max);
      r.step = String(step);
      r.value = String(get());
      r.setAttribute('aria-label', label);
      r.addEventListener('input', () => {
        set(Number(r.value));
        save();
      });
      rows.append(h('div', 'row', h('span', '', label), r));
    };
    const bool: [boolean, string][] = [
      [false, UI.off],
      [true, UI.on],
    ];
    seg(UI.sound, bool, () => !s.muted, (v) => (s.muted = !v));
    range(UI.volume, 0, 1, 0.05, () => s.volume, (v) => (s.volume = v));
    seg(UI.tape, [[0, UI.tapeLevels[0]!], [1, UI.tapeLevels[1]!], [2, UI.tapeLevels[2]!]] as [0 | 1 | 2, string][], () => s.tape, (v) => (s.tape = v));
    seg(UI.flicker, bool, () => s.softFlicker, (v) => (s.softFlicker = v));
    range(UI.sensitivity, 0.3, 2.5, 0.05, () => s.sensitivity, (v) => (s.sensitivity = v));
    seg(UI.invert, bool, () => s.invertY, (v) => (s.invertY = v));
    seg(UI.quality, Object.entries(UI.qualityLevels) as [Settings['quality'], string][], () => s.quality, (v) => (s.quality = v));
    this.panels.get('settings')!.replaceChildren(h('div', 'in', this.head(UI.settings), rows));
    this.open('settings');
  }

  // ———— 字条 ————

  /** pages 里是字条编号，'sheet' 是维保单正面 */
  read(pages: string[], at = 0): void {
    this.pages = pages;
    this.pageAt = at;
    this.drawPage();
    this.show('reader', true);
    this.hooks.page();
  }

  turn(by: number): void {
    const n = this.pageAt + by;
    if (n < 0 || n >= this.pages.length) return;
    this.pageAt = n;
    this.drawPage();
    this.hooks.page();
  }

  closeReader(): void {
    if (!this.isOpen('reader')) return;
    this.show('reader', false);
    this.hooks.readerClosed();
  }

  private drawPage(): void {
    const id = this.pages[this.pageAt]!;
    const p = this.page;
    p.scrollTop = 0;
    p.classList.toggle('wide', id === 'sheet');
    let body: HTMLElement;
    if (id === 'sheet') {
      const table = h('table');
      const row = (a: string, b: string, tick?: string) => {
        const last = h('td', tick === undefined ? '' : 'tick', tick === undefined ? b : tick);
        const tr = h('tr', '', h('td', '', a), last);
        table.append(tr);
      };
      for (const [a, b] of SHEET.rows) row(a!, b!);
      const checks = h('table');
      for (const [a, b] of SHEET.checks) checks.append(h('tr', '', h('td', '', a!), h('td', 'tick', b!)));
      checks.style.borderTop = '0';
      const last = h('table', '', h('tr', '', h('td', '', SHEET.last[0]!), h('td', '', SHEET.last[1]!)));
      for (const t of [checks, last]) t.style.marginTop = '-1px';
      body = h('div', 'form', h('h3', '', SHEET.title), table, checks, last);
      p.replaceChildren(body);
    } else {
      const n = NOTES[id]!;
      body = h('div', 'hand', ...n.lines.map((l) => h('p', '', l)));
      if (n.sign) body.append(h('p', 'sign', n.sign));
      p.replaceChildren(h('div', 'ghostprint'), body);
    }
    const close = btn(UI.closeNote, () => this.closeReader());
    const bar = h('div', 'pager');
    if (this.pages.length > 1) {
      const prev = btn('◀', () => this.turn(-1));
      const next = btn('▶', () => this.turn(1));
      prev.disabled = this.pageAt === 0;
      next.disabled = this.pageAt === this.pages.length - 1;
      prev.setAttribute('aria-label', '上一张');
      next.setAttribute('aria-label', '下一张');
      bar.append(prev, close, next);
    } else bar.append(h('span'), close, h('span'));
    p.append(bar);
    if (!this.root.classList.contains('touch')) requestAnimationFrame(() => close.focus({ preventScroll: true }));
  }

  // ———— 玩的时候 ————

  hudOn(on: boolean): void {
    this.hud.classList.toggle('off', !on);
    if (!on) {
      this.tip.classList.remove('show');
      this.tipTimer = 0;
    }
  }

  setTouch(on: boolean): void {
    this.root.classList.toggle('touch', on);
    this.useKey = '';
  }

  setFocus(label: string | null): void {
    const key = label ?? '';
    if (key === this.useKey) return;
    this.useKey = key;
    this.dot.classList.toggle('hot', !!label);
    this.use.classList.toggle('show', !!label);
    this.pads.use.classList.toggle('show', !!label);
    if (label) this.use.replaceChildren(h('kbd', '', 'E'), label);
  }

  setWind(v: number, out: boolean): void {
    this.wind.classList.toggle('show', v < 0.985);
    this.wind.classList.toggle('out', out);
    (this.wind.firstElementChild as HTMLElement).style.transform = `scaleX(${v.toFixed(3)})`;
  }

  caption(text: string, seconds = 3.2): void {
    if (!text) return;
    this.say.textContent = text;
    this.say.classList.add('show');
    this.sayTimer = seconds;
  }

  hint(text: string, seconds = 6): void {
    this.tip.textContent = text;
    this.tip.classList.add('show');
    this.tipTimer = seconds;
  }

  hideHint(): void {
    this.tipTimer = Math.min(this.tipTimer, 0.01);
  }

  get hinting(): boolean {
    return this.tipTimer > 0;
  }

  setSkip(visible: boolean, amount: number): void {
    this.skip.hidden = !visible;
    this.skipBar.style.transform = `scaleX(${amount})`;
  }

  tick(dt: number): void {
    if (this.sayTimer > 0 && (this.sayTimer -= dt) <= 0) this.say.classList.remove('show');
    if (this.tipTimer > 0 && (this.tipTimer -= dt) <= 0) this.tip.classList.remove('show');
  }

  clearText(): void {
    this.sayTimer = this.tipTimer = 0;
    this.say.classList.remove('show');
    this.tip.classList.remove('show');
  }

  // ———— 黑场 ————

  loading(on: boolean, amount = 0, text = UI.loading): void {
    this.show('load', on);
    if (this.loadText.textContent !== text) this.loadText.textContent = text;
    this.loadBar.style.transform = `scaleX(${amount})`;
  }

  opening(on: boolean): void {
    this.show('opening', on);
  }

  leaveTitle(): void {
    this.closeAll();
  }

  /** 跟着同伴走的名字 */
  setTags(list: readonly Tag[]): void {
    for (const [slot, e] of this.tags) if (!list.some((t) => t.slot === slot)) e.style.opacity = '0';
    for (const t of list) {
      let e = this.tags.get(t.slot);
      if (!e) {
        e = h('div', 'tag', h('i'), h('span'));
        this.tags.set(t.slot, e);
        this.hud.prepend(e);
      }
      const s = e.lastElementChild!;
      if (s.textContent !== t.name) s.textContent = t.name;
      e.style.setProperty('--c', t.color);
      e.style.opacity = t.alpha.toFixed(2);
      e.style.transform = `translate(-50%, -100%) translate(${(t.x * 100).toFixed(2)}cqw, ${(t.y * 100).toFixed(2)}cqh)`;
    }
  }

  /** crew：联机的结尾，房主能再开一局，别人等着 */
  end(crew: 'host' | 'guest' | null = null): void {
    this.closeAll();
    this.hudOn(false);
    const p = this.panels.get('end')!;
    p.replaceChildren(
      h(
        'div',
        '',
        ...END.lines.map((t) => h('p', '', t)),
        h('small', '', END.note),
        crew === 'guest' && h('small', '', CREW.endGuest),
        h(
          'div',
          'menu',
          crew !== 'guest' && this.item(crew ? CREW.endHost : UI.again, () => this.hooks.start(), 'first'),
          this.item(crew ? CREW.leave : UI.quit, () => this.hooks.quit()),
        ),
      ),
    );
    this.open('end');
  }

  fatal(): void {
    this.loading(false);
    this.show('fatal', true);
  }
}
