/**
 * 键盘、鼠标、触摸，全部归成一份 SimInput。
 * 所有监听都挂在自己的 window 上，嵌在 iframe 里不碰外层页面。
 */
import { clamp } from '../core/math';
import type { SimInput } from '../sim/sim';

export type Command = 'pause' | 'papers' | 'mute' | 'skipDown' | 'skipUp' | 'knock';

export interface TouchPads {
  stick: HTMLElement;
  knob: HTMLElement;
  use: HTMLElement;
  light: HTMLElement;
  chalk: HTMLElement;
  crouch: HTMLElement;
  back: HTMLElement;
}

const PITCH_MAX = 1.35;
/** 推到这个比例以外就是跑 */
const RUN_AT = 0.94;
const STICK_R = 56;

export class Input {
  yaw = 0;
  pitch = 0;
  back = false;
  sensitivity = 1;
  invertY = false;
  /** 正在玩（不是菜单、不是看字条） */
  active = false;
  /** 锁不了鼠标时退回到按住拖动来看 */
  dragLook = false;
  /** 等玩家点一下画面，好把鼠标锁上 */
  asking = false;
  onAsk: () => void = () => {};
  /** 最近一次用的是触摸还是键鼠，提示文字跟着变 */
  touch: boolean;
  onCommand: (c: Command) => void = () => {};
  onModeChange: () => void = () => {};
  /** 鼠标锁被系统或 Esc 收回 */
  onUnlock: () => void = () => {};

  private readonly keys = new Set<string>();
  private interactEdge = false;
  private lightEdge = false;
  private mouseChalk = false;
  private mouseLook = false;
  private crouchToggle = false;
  private padChalk = false;
  private padBack = false;
  private stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 };
  /** 正在负责转头的那些手指 */
  private readonly lookers = new Map<number, { x: number; y: number }>();
  private pads: TouchPads | null = null;
  private locked = false;
  private lockWanted = false;

  constructor(private readonly surface: HTMLElement) {
    this.touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
    window.addEventListener('keydown', this.onKey, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.release());
    surface.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    // iOS：别让页面跟着手指滚，也别双击放大
    surface.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    surface.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    document.addEventListener('pointerlockchange', () => {
      const now = document.pointerLockElement === this.surface;
      if (this.locked && !now) {
        this.locked = false;
        this.release();
        if (!this.lockWanted) return;
        this.lockWanted = false;
        this.onUnlock();
      } else this.locked = now;
    });
  }

  // ———— 鼠标锁 ————

  get isLocked(): boolean {
    return this.locked;
  }

  /**
   * 锁鼠标。按 Esc 退出之后浏览器会拒绝一秒多，所以在用户手势有效期内多试几次。
   * 返回 false 就是锁不了，改用拖动。
   */
  async lock(): Promise<boolean> {
    if (this.touch) return true;
    if (this.locked) return true;
    if (!this.surface.requestPointerLock) {
      this.dragLook = true;
      return false;
    }
    this.lockWanted = true;
    const until = performance.now() + 1900;
    while (this.lockWanted && performance.now() < until) {
      const ok = await this.tryLock();
      if (ok) {
        this.dragLook = false;
        return true;
      }
      await new Promise((r) => setTimeout(r, 260));
    }
    if (!this.lockWanted) return false;
    this.lockWanted = false;
    this.dragLook = true;
    return false;
  }

  private tryLock(): Promise<boolean> {
    return new Promise((resolve) => {
      let done = false;
      const end = (v: boolean) => {
        if (done) return;
        done = true;
        document.removeEventListener('pointerlockchange', yes);
        document.removeEventListener('pointerlockerror', no);
        resolve(v);
      };
      const yes = () => end(document.pointerLockElement === this.surface);
      const no = () => end(false);
      document.addEventListener('pointerlockchange', yes);
      document.addEventListener('pointerlockerror', no);
      try {
        const r = this.surface.requestPointerLock({ unadjustedMovement: false }) as Promise<void> | undefined;
        r?.catch?.(no);
      } catch {
        end(false);
      }
      setTimeout(() => end(document.pointerLockElement === this.surface), 700);
    });
  }

  unlock(): void {
    this.lockWanted = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ———— 键盘 ————

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.isComposing || e.metaKey || e.altKey) return;
    const c = e.code;
    // 正在填名字、房间号
    if (c !== 'Escape' && (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type !== 'range'))) return;
    if (this.touch && !e.repeat && /^(Key|Arrow|Shift|Space|Tab)/.test(c)) this.setTouch(false);
    if (!e.repeat) {
      if (c === 'KeyM' && !(e.target instanceof HTMLInputElement)) this.onCommand('mute');
      if (c === 'Escape' || c === 'KeyP') this.onCommand('pause');
      if (c === 'Tab' && this.active) this.onCommand('papers');
      if (c === 'KeyT' && this.active) this.onCommand('knock');
      if (c === 'Space' && this.active) this.onCommand('skipDown');
    }
    if (!this.active) return;
    if (c === 'Tab' || c === 'Space' || c.startsWith('Arrow') || c === 'Slash' || c === 'Quote') e.preventDefault();
    if (e.repeat) return;
    this.keys.add(c);
    if (c === 'KeyE' || c === 'Enter') this.interactEdge = true;
    if (c === 'KeyF') this.lightEdge = true;
    if (c === 'KeyC') this.setCrouch(!this.crouchToggle);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === 'Space') this.onCommand('skipUp');
  };

  private setCrouch(v: boolean): void {
    this.crouchToggle = v;
    this.pads?.crouch.classList.toggle('on', v);
  }

  private setTouch(v: boolean): void {
    if (this.touch === v) return;
    this.touch = v;
    this.onModeChange();
  }

  // ———— 指针 ————

  private readonly onDown = (e: PointerEvent): void => {
    window.focus();
    if (e.pointerType === 'touch') this.setTouch(true);
    else if (e.pointerType === 'mouse') this.setTouch(false);
    if (!this.active) return;
    if (e.pointerType === 'mouse') {
      if (this.asking) return this.onAsk();
      if (this.dragLook) {
        // 拖动模式：左键转头，右键粉笔
        if (e.button === 0) this.mouseLook = true;
        if (e.button === 2) this.mouseChalk = true;
      } else if (e.button === 0) this.mouseChalk = true;
      else if (e.button === 2) this.lightEdge = true;
      return;
    }
    this.finger(e);
  };

  private finger(e: PointerEvent): void {
    const r = this.surface.getBoundingClientRect();
    if (e.clientX - r.left < r.width * 0.42 && this.stick.id < 0) {
      this.stick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0 };
      this.drawStick(e.clientX - r.left, e.clientY - r.top);
    } else this.lookers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.active) return;
    if (e.pointerType === 'mouse') {
      if (this.locked || (this.dragLook && (this.mouseLook || this.mouseChalk))) {
        // 有的浏览器偶尔会报一个巨大的位移，丢掉
        if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
        const k = 0.0021 * this.sensitivity * (this.dragLook ? 1.7 : 1);
        this.turn(e.movementX * k, e.movementY * k);
      }
      return;
    }
    if (e.pointerId === this.stick.id) {
      const s = this.stick;
      let dx = (e.clientX - s.x0) / STICK_R;
      let dy = (e.clientY - s.y0) / STICK_R;
      const l = Math.hypot(dx, dy);
      if (l > 1) {
        // 手指拖远了，摇杆的中心跟过去一点
        const over = (l - 1) * STICK_R;
        if (over > 26) {
          s.x0 += (dx / l) * (over - 26);
          s.y0 += (dy / l) * (over - 26);
        }
        dx /= l;
        dy /= l;
      }
      s.x = dx;
      s.y = dy;
      this.drawStick();
      return;
    }
    const f = this.lookers.get(e.pointerId);
    if (!f) return;
    const k = 0.0052 * this.sensitivity;
    this.turn((e.clientX - f.x) * k, (e.clientY - f.y) * k);
    f.x = e.clientX;
    f.y = e.clientY;
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') {
      if (e.button === 0) {
        this.mouseLook = false;
        if (!this.dragLook) this.mouseChalk = false;
      }
      if (e.button === 2 && this.dragLook) this.mouseChalk = false;
      return;
    }
    if (e.pointerId === this.stick.id) {
      this.stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 };
      this.pads?.stick.classList.remove('on');
    }
    this.lookers.delete(e.pointerId);
  };

  private turn(dx: number, dy: number): void {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - dy * (this.invertY ? -1 : 1), -PITCH_MAX, PITCH_MAX);
  }

  // ———— 触摸按钮 ————

  attach(p: TouchPads): void {
    this.pads = p;
    /** 按下、松开；look 为真时按着还能继续转头 */
    const bind = (el: HTMLElement, down: () => void, up: () => void, look: boolean) => {
      let id = -1;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.pointerType === 'touch') this.setTouch(true);
        if (!this.active || id >= 0) return;
        id = e.pointerId;
        el.classList.add('down');
        if (look) this.lookers.set(id, { x: e.clientX, y: e.clientY });
        down();
      });
      const end = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        id = -1;
        el.classList.remove('down');
        up();
      };
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    const none = () => {};
    bind(p.use, () => (this.interactEdge = true), none, true);
    bind(p.light, () => (this.lightEdge = true), none, true);
    bind(p.crouch, () => this.setCrouch(!this.crouchToggle), none, true);
    bind(p.chalk, () => (this.padChalk = true), () => (this.padChalk = false), true);
    bind(p.back, () => (this.padBack = true), () => (this.padBack = false), false);
  }

  private drawStick(cx?: number, cy?: number): void {
    const p = this.pads;
    if (!p) return;
    const r = this.surface.getBoundingClientRect();
    p.stick.classList.add('on');
    p.stick.style.left = `${cx ?? this.stick.x0 - r.left}px`;
    p.stick.style.top = `${cy ?? this.stick.y0 - r.top}px`;
    p.knob.style.transform = `translate(${this.stick.x * STICK_R}px, ${this.stick.y * STICK_R}px)`;
    p.stick.classList.toggle('run', Math.hypot(this.stick.x, this.stick.y) > RUN_AT && this.stick.y < 0.3);
  }

  // ———— 出口 ————

  /** 松开所有键，暂停、失焦时用 */
  release(): void {
    this.keys.clear();
    this.mouseChalk = this.mouseLook = this.padChalk = this.padBack = false;
    this.interactEdge = this.lightEdge = false;
    this.lookers.clear();
    this.stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 };
    this.pads?.stick.classList.remove('on');
    this.back = false;
  }

  /** 换场景：视线归位，站起来。手指还按着就让它继续按着 */
  reset(yaw: number): void {
    this.setCrouch(false);
    this.yaw = yaw;
    this.pitch = 0;
  }

  /** 是否动过（提示用） */
  get moving(): boolean {
    return this.axis().f !== 0 || this.axis().s !== 0;
  }

  private axis(): { f: number; s: number; run: boolean } {
    const k = this.keys;
    let f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let s = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let run = k.has('ShiftLeft') || k.has('ShiftRight');
    if (this.stick.id >= 0) {
      const l = Math.hypot(this.stick.x, this.stick.y);
      if (l > 0.14) {
        // 中段就给满走速，推到头才跑
        const v = Math.min(1, (l - 0.14) / 0.42) / l;
        s = this.stick.x * v;
        f = -this.stick.y * v;
        run = l > RUN_AT && this.stick.y < 0.3;
      }
    }
    return { f, s, run };
  }

  /** 每个固定步取一次；边沿只算一次 */
  sample(): SimInput {
    const a = this.active ? this.axis() : { f: 0, s: 0, run: false };
    this.back = this.active && (this.padBack || this.keys.has('KeyQ'));
    if (a.run && this.crouchToggle && a.f > 0) this.setCrouch(false);
    const i: SimInput = {
      forward: a.f,
      strafe: a.s,
      yaw: this.yaw,
      pitch: this.pitch,
      run: a.run,
      crouch: this.crouchToggle,
      interact: this.interactEdge,
      toggleLight: this.lightEdge,
      chalk: this.active && (this.mouseChalk || this.padChalk),
      back: this.back,
    };
    this.interactEdge = this.lightEdge = false;
    return i;
  }
}
