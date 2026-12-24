/** 把规则、画面、声音、操作和界面接到一起。 */
import { Sound } from './audio/engine';
import { clamp01, damp, lerp, smoothstep, wrapAngle } from './core/math';
import { Input, type Command } from './input/input';
import { View } from './render/view';
import { SaveSlot, type SaveData, type Settings } from './save/save';
import { ChalkBook } from './sim/chalk';
import { CELL } from './sim/grid';
import { Level1Sim, type SimEvent } from './sim/sim';
import { HINTS, SAY, UI, WOKE_AGAIN } from './story/text';
import { Ui, type HintId, type TitleMode } from './ui/ui';

const STEP = 1 / 60;
const HINT_KEY = 'wangxia:hints';

type Mode = 'boot' | 'title' | 'opening' | 'play' | 'paused' | 'reading' | 'end';

const newSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! & 0x7fffffff;

export class Game {
  readonly canvas = document.createElement('canvas');
  readonly view: View;
  readonly input: Input;
  readonly ui: Ui;
  readonly sound = new Sound();
  readonly slot = new SaveSlot();
  readonly settings: Settings;
  save: SaveData;
  sim!: Level1Sim;
  mode: Mode = 'boot';

  private bake: (() => number) | null = null;
  private onReady: (() => void) | null = null;
  private last = 0;
  private acc = 0;
  private prev = { x: 0, z: 0, eye: 1.6 };
  private fade = 1;
  private fadeTo = 1;
  private fadeRate = 1.4;
  private glitch = 0;
  private backAmt = 0;
  private card = 0;
  private titleTime = 0;
  private titleNext = 9;
  private readFromPause = false;
  private readSince = 0;
  private sinceSave = 0;
  private skipHeld = false;
  private skipAmt = 0;
  private readonly shown = new Set<string>();
  private wokeOnce = false;
  private played = { moved: 0, ran: false, chalked: false, lit: false, looked: false };
  private chaseFor = 0;
  private stale = false;
  private toldDrag = false;
  private grab = { from: 0, to: 0, pitch: 0 };

  constructor(readonly host: HTMLElement) {
    this.settings = this.slot.loadSettings();
    this.canvas.tabIndex = -1;
    host.append(this.canvas);
    this.input = new Input(this.canvas);
    this.view = new View(this.canvas, { tape: this.settings.tape, quality: this.settings.quality, touch: this.input.touch });
    const doc = document as Document & { webkitFullscreenEnabled?: boolean };
    this.ui = new Ui(
      host,
      {
        start: () => this.newGame(),
        resumeSave: () => this.begin(false),
        restart: () => this.newGame(),
        resume: () => void this.resume(),
        quit: () => this.toTitle(),
        papers: () => this.papers(),
        readerClosed: () => this.readerClosed(),
        changed: () => this.applySettings(true),
        fullscreen: () => void this.fullscreen(),
        skip: (d) => (this.skipHeld = d),
        click: () => {
          this.sound.start(this.weak);
          this.applySound();
          this.sound.ui('button');
        },
        page: () => this.sound.ui('paper'),
      },
      this.settings,
      !!(document.fullscreenEnabled || doc.webkitFullscreenEnabled),
    );
    this.input.attach(this.ui.pads);
    this.ui.setTouch(this.input.touch);
    this.ui.onPause = () => this.pause();
    this.input.onModeChange = () => this.ui.setTouch(this.input.touch);
    this.input.onCommand = (c) => this.command(c);
    this.input.onUnlock = () => {
      if (this.mode === 'reading') this.ui.closeReader();
      this.pause();
    };
    // 看字条时鼠标还锁着，点哪儿都算翻过去
    this.canvas.addEventListener('pointerdown', () => {
      if (this.mode === 'reading' && !this.readFromPause) this.ui.closeReader();
      else if (this.mode === 'opening') this.card = Math.min(this.card, 0.4);
    });

    const saved = this.slot.load();
    this.save = saved ?? this.slot.newGame(newSeed());
    for (const k of this.loadHints()) this.shown.add(k);

    new ResizeObserver(() => this.fit()).observe(host);
    window.addEventListener('blur', () => {
      if (this.mode === 'play' && !this.input.isLocked) this.pause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.pause();
        this.store();
      }
      this.sound.suspend(document.hidden);
      this.last = 0;
    });
    window.addEventListener('pagehide', () => this.store());
    document.addEventListener('fullscreenchange', () => this.ui.syncFullscreen());
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.store();
      this.stale = true;
      this.ui.loading(true, 0);
    });
    // 显存被系统收走再还回来：存档在，重新载入最稳
    this.canvas.addEventListener('webglcontextrestored', () => location.reload());

    this.fit();
    this.loadWorld(() => this.enterTitle());
    requestAnimationFrame(this.frame);
  }

  /** 弱一点的手机：立体声算法用简单的 */
  private get weak(): boolean {
    return this.input.touch && (navigator.hardwareConcurrency || 8) <= 4;
  }

  private fit(): void {
    const r = this.host.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    this.view.resize(r.width, r.height, window.devicePixelRatio || 1);
  }

  // ———— 载入 ————

  private loadWorld(ready: () => void): void {
    this.mode = 'boot';
    this.input.active = false;
    this.ui.loading(true, 0);
    this.sim = new Level1Sim(this.save.seed, this.save.progress, ChalkBook.parse(this.save.chalk['1'] ?? ''));
    this.sim.lamps.soft = this.settings.softFlicker;
    this.bake = this.view.load(this.sim);
    this.onReady = ready;
    this.fade = this.fadeTo = 1;
    this.syncPrev();
  }

  private stepLoad(): void {
    const a = this.bake!();
    const b = this.sound.prepare(12);
    this.ui.loading(true, a * 0.7 + b * 0.3);
    if (a < 1 || b < 1) return;
    this.bake = null;
    this.view.warm();
    this.onReady!();
    this.onReady = null;
  }

  // ———— 标题 ————

  private get titleMode(): TitleMode {
    if (this.save.finished.includes(1)) return 'finished';
    return this.save.progress.introDone ? 'saved' : 'new';
  }

  private enterTitle(): void {
    this.mode = 'title';
    this.input.active = false;
    this.input.unlock();
    this.sound.pause(true);
    this.titleTime = 0;
    this.titleNext = 7;
    this.view.osd.visible = false;
    this.ui.clearText();
    this.ui.setFocus(null);
    this.ui.setSkip(false, 0);
    this.ui.title(this.titleMode);
    this.ui.loading(false);
    this.fade = 1;
    this.fadeTo = 0;
    this.fadeRate = 0.9;
  }

  private toTitle(): void {
    this.store();
    this.ui.closePause();
    const s = this.slot.load();
    if (s) this.save = s;
    this.loadWorld(() => this.enterTitle());
  }

  private newGame(): void {
    const finished = this.save.finished;
    const fresh = this.titleMode === 'new' && this.mode === 'title';
    if (!fresh) {
      this.save = this.slot.newGame(newSeed());
      // 通关过的人可以跳过开场
      if (finished.length) this.shown.add('intro');
    }
    if (this.input.touch === false) void this.input.lock();
    if (fresh) this.begin(true);
    else {
      this.ui.leaveTitle();
      this.loadWorld(() => this.begin(true));
    }
  }

  /** 从标题进游戏 */
  private begin(card: boolean): void {
    this.sound.start(this.weak);
    this.applySound();
    if (!this.input.touch) void this.input.lock();
    this.ui.leaveTitle();
    this.sim.lamps.restore();
    this.mode = 'opening';
    this.fadeTo = 1;
    this.fadeRate = this.fade > 0.9 ? 99 : 1.6;
    this.card = card ? 4.6 : 0.9;
    window.setTimeout(() => {
      if (this.mode !== 'opening') return;
      this.ui.loading(false);
      if (card) this.ui.opening(true);
    }, this.fade > 0.9 ? 0 : 750);
  }

  private enterPlay(): void {
    this.ui.opening(false);
    this.view.osd.visible = true;
    this.input.release();
    this.input.reset(this.sim.player.yaw);
    this.input.active = true;
    this.mode = 'play';
    this.sound.pause(false);
    this.ui.hudOn(true);
    this.canvas.focus({ preventScroll: true });
    this.fade = 1;
    this.fadeTo = 0;
    this.fadeRate = 0.75;
    this.syncPrev();
    this.store();
    if (!this.input.touch && !this.input.isLocked && document.hasFocus()) void this.grabMouse();
  }

  // ———— 暂停、字条 ————

  private command(c: Command): void {
    if (c === 'mute') {
      this.settings.muted = !this.settings.muted;
      this.applySettings(true);
      return;
    }
    if (c === 'skipDown' || c === 'skipUp') {
      this.skipHeld = c === 'skipDown';
      return;
    }
    if (c === 'papers') {
      if (this.mode === 'play') this.papers();
      return;
    }
    // Esc / P
    if (this.mode === 'play') this.pause();
    else if (this.ui.isOpen('reader')) this.ui.closeReader();
    else if (this.mode === 'paused') {
      if (!this.ui.back()) void this.resume();
    } else if (this.mode === 'title') this.ui.back();
    else if (this.mode === 'opening') this.card = Math.min(this.card, 0.4);
  }

  pause(): void {
    if (this.mode !== 'play') return;
    this.mode = 'paused';
    this.input.active = false;
    this.input.release();
    this.input.unlock();
    this.sound.pause(true);
    this.ui.hudOn(false);
    this.ui.pause();
    this.store();
  }

  private async resume(): Promise<void> {
    if (this.mode !== 'paused') return;
    this.ui.closePause();
    this.sound.start(this.weak);
    this.sound.pause(false);
    this.ui.hudOn(true);
    this.input.active = true;
    this.canvas.focus({ preventScroll: true });
    this.mode = 'play';
    this.last = 0;
    await this.grabMouse();
  }

  /** 锁鼠标；外层页面不让锁，就告诉玩家改用拖动 */
  private async grabMouse(): Promise<void> {
    if (this.input.touch) return;
    const ok = await this.input.lock();
    if (!ok && this.input.dragLook && !this.toldDrag) {
      this.toldDrag = true;
      this.ui.hint(UI.drag, 7);
    }
  }

  private papers(): void {
    const list = ['sheet', ...this.sim.progress.notes];
    this.read(list, list.length - 1);
  }

  private read(pages: string[], at = 0): void {
    this.readFromPause = this.mode === 'paused';
    this.readSince = performance.now() + 60;
    if (!this.readFromPause) {
      this.mode = 'reading';
      this.input.active = false;
      this.input.release();
      this.ui.hudOn(false);
    }
    this.ui.read(pages, at);
  }

  private readerClosed(): void {
    if (this.readFromPause) {
      this.readFromPause = false;
      return;
    }
    if (this.mode !== 'reading') return;
    this.mode = 'play';
    this.input.active = true;
    this.ui.hudOn(true);
    this.last = 0;
    this.canvas.focus({ preventScroll: true });
  }

  /** 看字条时的键：E 收起，左右翻 */
  private readonly readKeys = (e: KeyboardEvent): void => {
    // 打开它的那一下按键也会走到这里，不能当成关
    if (!this.ui.isOpen('reader') || e.repeat || e.timeStamp <= this.readSince) return;
    if (e.code === 'KeyE' || e.code === 'Tab' || e.code === 'Space') {
      e.preventDefault();
      // 等这一下按键走完再收，免得同一下又去点了一次互动
      window.setTimeout(() => this.ui.closeReader());
    } else if (e.code === 'KeyA') this.ui.turn(-1);
    else if (e.code === 'KeyD') this.ui.turn(1);
  };

  listen(): this {
    window.addEventListener('keydown', this.readKeys);
    return this;
  }

  private async fullscreen(): Promise<void> {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    const doc = document as Document & { webkitExitFullscreen?: () => void };
    try {
      if (document.fullscreenElement) await (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
      else {
        await (el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.());
        const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        if (this.input.touch) await o.lock?.('landscape').catch(() => {});
      }
    } catch {
      /* 外层页面没放行全屏，就照常玩 */
    }
    this.ui.syncFullscreen();
  }

  // ———— 设置和存档 ————

  private applySound(): void {
    this.sound.set(this.settings.muted, this.settings.volume);
  }

  private applySettings(save: boolean): void {
    const s = this.settings;
    this.view.setOptions({ tape: s.tape, quality: s.quality, touch: this.input.touch });
    this.fit();
    this.input.sensitivity = s.sensitivity;
    this.input.invertY = s.invertY;
    if (this.sim) this.sim.lamps.soft = s.softFlicker;
    this.applySound();
    if (save) this.slot.writeSettings(s);
  }

  store(): void {
    if (!this.sim || this.mode === 'boot' || this.mode === 'title' || this.mode === 'end' || this.stale) return;
    this.sinceSave = 0;
    this.save.progress = this.sim.progress;
    this.save.chalk['1'] = this.sim.chalk.serialize();
    this.slot.write(this.save);
  }

  private loadHints(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(HINT_KEY) ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  private mark(id: string): void {
    this.shown.add(id);
    try {
      localStorage.setItem(HINT_KEY, JSON.stringify([...this.shown]));
    } catch {
      /* 不影响玩 */
    }
  }

  // ———— 每帧 ————

  private syncPrev(): void {
    const p = this.sim.player;
    this.prev = { x: p.x, z: p.z, eye: p.eye };
  }

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    if (this.stale) return;
    const ms = this.last ? now - this.last : 16.7;
    this.last = now;
    const dt = Math.min(0.1, ms / 1000);
    if (this.mode === 'boot') {
      this.stepLoad();
      return;
    }
    if (this.mode === 'title') this.drawTitle(dt);
    else if (this.mode === 'end') this.drawStill(dt);
    else this.drawPlay(dt);
    this.ui.tick(this.mode === 'paused' || this.mode === 'reading' ? 0 : dt);
    if (this.mode !== 'paused' && this.view.watch(ms)) this.fit();
  };

  private stepFade(dt: number): void {
    const d = this.fadeTo - this.fade;
    const m = this.fadeRate * dt;
    this.fade = Math.abs(d) <= m ? this.fadeTo : this.fade + Math.sign(d) * m;
  }

  /** 标题后面那间大厅：镜头很慢地往前推，灯隔一阵从远处灭过来几盏 */
  private drawTitle(dt: number): void {
    this.titleTime += dt;
    const { sim, view } = this;
    const t = this.titleTime;
    if (t > this.titleNext) {
      this.titleNext = t + 17;
      const g = sim.plan.grid;
      for (let i = 0; i < 5; i++) {
        const c = g.idx(5 + (i % 2), 19 + i);
        window.setTimeout(() => {
          if (this.mode === 'title') sim.lamps.take(c, 7.5 - i * 0.6);
        }, i * 1150);
      }
    }
    sim.lamps.update(dt);
    this.stepFade(dt);
    const p = sim.player;
    const keep = { x: p.x, z: p.z };
    const push = (1 - Math.exp(-t / 45)) * 3.4;
    p.x = 7.05 * CELL;
    p.z = 27.6 * CELL - push;
    const look = { yaw: 0.13 + Math.sin(t * 0.07) * 0.03, pitch: -0.035 + Math.sin(t * 0.11) * 0.008, back: 0 };
    view.fade = smoothstep(0, 1, this.fade);
    view.glitch = 0;
    view.render(sim, look, { x: p.x, z: p.z, eye: 1.42 }, dt);
    p.x = keep.x;
    p.z = keep.z;
  }

  private drawStill(dt: number): void {
    this.stepFade(dt);
    this.view.fade = 1;
  }

  private drawPlay(dt: number): void {
    const { sim, view, input, ui } = this;
    const live = this.mode === 'play';
    if (this.mode === 'opening') {
      this.card -= dt;
      if (this.card <= 0) this.enterPlay();
    }
    if (live) {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        this.syncPrev();
        sim.step(STEP, input.sample());
        for (const e of sim.drain()) this.event(e);
        if (this.mode !== 'play') {
          this.acc = 0;
          break;
        }
      }
      this.guide(dt);
      this.sinceSave += dt;
      if (this.sinceSave > 12) this.store();
    }
    const p = sim.player;
    const k = live ? this.acc / STEP : 1;
    const at = { x: lerp(this.prev.x, p.x, k), z: lerp(this.prev.z, p.z, k), eye: lerp(this.prev.eye, p.eye, k) };
    this.backAmt = damp(this.backAmt, input.back ? 1 : 0, 15, dt);
    if (this.backAmt < 0.002) this.backAmt = 0;
    const look = { yaw: input.yaw, pitch: input.pitch, back: this.backAmt };
    if (sim.phase === 'blackout') {
      // 被抓的那一下：镜头自己转过去，正好看见它
      const k = 1 - (1 - clamp01(sim.t / 0.42)) ** 3;
      look.yaw = this.grab.from + wrapAngle(this.grab.to - this.grab.from) * k;
      look.pitch = lerp(this.grab.pitch, 0.2, k);
      look.back = 0;
    }

    this.stepFade(dt);
    let black = smoothstep(0, 1, this.fade);
    if (sim.phase === 'blackout') black = Math.max(black, smoothstep(0.95, 1.25, sim.t));
    if (sim.phase === 'leaving') black = Math.max(black, smoothstep(6.6, 9.2, sim.t));
    if (sim.phase === 'done') black = 1;
    this.glitch = Math.max(0, this.glitch - dt * 1.7);
    view.glitch = this.settings.softFlicker ? this.glitch * 0.3 : this.glitch;
    view.fade = black;
    // 暂停和看字条时画面停住，但还要重画（窗口可能在变）
    view.render(sim, look, at, live || this.mode === 'opening' ? dt : 0);

    ui.setFocus(live ? (sim.focus?.label ?? null) : null);
    ui.setWind(sim.phase === 'play' ? p.stamina : 1, p.exhausted);
    this.sound.update(sim, { x: at.x, y: at.eye, z: at.z, yaw: look.yaw + look.back * Math.PI, pitch: look.pitch }, dt, live);

    // 看过开场的人可以按住跳过
    const can = live && sim.phase === 'intro' && this.shown.has('intro');
    this.skipAmt = can && this.skipHeld ? this.skipAmt + dt / 0.9 : Math.max(0, this.skipAmt - dt * 3);
    ui.setSkip(can, clamp01(this.skipAmt));
    if (can && this.skipAmt >= 1) {
      this.skipAmt = 0;
      this.skipHeld = false;
      sim.skipIntro();
      this.fade = 1;
      this.fadeRate = 0.8;
    }
  }

  // ———— 规则层发生了什么 ————

  private event(e: SimEvent): void {
    const { sim, ui } = this;
    this.sound.event(e, sim);
    switch (e.type) {
      case 'say':
        if (e.id === 'woke' && this.wokeOnce) ui.caption(WOKE_AGAIN, 2.4);
        else ui.caption(SAY[e.id], e.id === 'woke' ? 4 : 3.2);
        if (e.id === 'woke') this.wokeOnce = true;
        break;
      case 'note':
        this.read([e.id]);
        break;
      case 'sheet':
        this.read(['sheet']);
        break;
      case 'light':
        this.played.lit = true;
        break;
      case 'chalk':
        this.played.chalked = true;
        break;
      case 'eaterStep':
      case 'eaterTell': {
        const d = sim.eater.present ? Math.hypot(sim.eater.x - sim.player.x, sim.eater.z - sim.player.z) : 99;
        if (e.type === 'eaterStep' && d < 9) {
          this.glitch = Math.max(this.glitch, 0.55 * (1 - d / 9));
          this.buzz(Math.round(14 + 26 * (1 - d / 9)));
        }
        break;
      }
      case 'eaterState':
        if (e.to === 'chase' && e.from !== 'loiter') {
          this.glitch = Math.max(this.glitch, 0.5);
          this.chaseFor = 0;
        }
        break;
      case 'caught':
        this.glitch = 0.7;
        this.buzz(160);
        ui.clearText();
        ui.hudOn(false);
        this.face();
        break;
      case 'wake':
        ui.hudOn(true);
        this.fade = 1;
        this.fadeTo = 0;
        this.fadeRate = 0.5;
        this.input.reset(sim.player.yaw);
        this.syncPrev();
        this.glitch = 0.6;
        break;
      case 'checkpoint':
        this.store();
        if (sim.progress.introDone && !this.shown.has('intro')) this.mark('intro');
        break;
      case 'levelDone':
        this.finish();
        break;
      case 'power':
        ui.clearText();
        break;
      default:
        break;
    }
  }

  /** 只管画面：把它摆到你面前一步多的地方，好让镜头转过去看得见 */
  private face(): void {
    const { sim, input } = this;
    const p = sim.player;
    const e = sim.eater;
    let dx = e.x - p.x;
    let dz = e.z - p.z;
    let d = Math.hypot(dx, dz);
    if (d < 0.4) {
      // 几乎重在一起时，算它从背后来
      dx = Math.sin(input.yaw);
      dz = Math.cos(input.yaw);
      d = 1;
    }
    dx /= d;
    dz /= d;
    const room = Math.max(0.8, Math.min(1.55, sim.plan.occ.raycast(p.x, p.z, dx, dz, 3) - 0.35));
    e.x = p.x + dx * room;
    e.z = p.z + dz * room;
    this.grab = { from: input.yaw + (this.backAmt > 0.5 ? Math.PI : 0), to: Math.atan2(-dx, -dz), pitch: input.pitch };
  }

  private buzz(ms: number): void {
    if (this.input.touch) navigator.vibrate?.(ms);
  }

  private finish(): void {
    this.save.finished = [1];
    this.save.progress = this.sim.progress;
    this.slot.write(this.save);
    this.mode = 'end';
    this.input.active = false;
    this.input.unlock();
    this.sound.pause(true);
    this.ui.clearText();
    this.ui.end();
  }

  // ———— 提示：第一次用得上时才说，做过就不说 ————

  private guide(dt: number): void {
    const { sim, ui, input } = this;
    const pl = this.played;
    if (sim.player.speed > 0.8) pl.moved += dt;
    if (sim.player.running) pl.ran = true;
    if (input.back) pl.looked = true;
    const chasing = sim.eater.present && sim.eater.state === 'chase';
    this.chaseFor = chasing ? this.chaseFor + dt : 0;
    const zone = sim.plan.zone[sim.playerCell];

    const text = HINTS[input.touch ? 'touch' : 'desktop'];
    const tell = (id: HintId, when: boolean, seconds = 6) => {
      if (!when || this.shown.has(id) || ui.hinting) return;
      this.mark(id);
      ui.hint(text[id], seconds);
      this.current = id;
    };
    if (ui.hinting) {
      const done = { move: pl.moved > 1.2, run: pl.ran, chalk: pl.chalked, light: pl.lit, hide: !sim.flashlight, back: pl.looked }[this.current];
      if (done) ui.hideHint();
      return;
    }
    if (sim.phase === 'intro') tell('move', sim.time > 1.4 && pl.moved < 0.3, 7);
    if (sim.phase !== 'play') return;
    tell('run', chasing && !pl.ran, 5);
    tell('back', this.chaseFor > 4 && !pl.looked, 5);
    tell('hide', sim.eater.present && sim.eater.state === 'loiter' && sim.flashlight, 5);
    tell('light', zone === 1 && !sim.progress.power && !sim.flashlight, 6);
    tell('chalk', !chasing && zone !== 3 && sim.t > 9 && !pl.chalked && !!sim.aimWall(input.yaw, input.pitch), 8);
  }

  private current: HintId = 'move';
}
