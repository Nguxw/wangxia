/** 声音：谁在响、从哪儿响、响多大。声源跟着规则层的状态走。 */
import { clamp01, damp } from '../core/math';
import { distanceField } from '../sim/grid';
import type { SimEvent } from '../sim/sim';
import type { Stage } from '../sim/stage';
import * as S from './synth';

interface Hum {
  gain: GainNode;
  pan: PannerNode;
  src: AudioBufferSourceNode;
  lamp: number;
  level: number;
}

type Bank = Record<string, AudioBuffer[]>;

const HUMS = 7;

const many = (name: string, n: number, f: (i: number) => Float32Array): [string, () => Float32Array][] => Array.from({ length: n }, (_, i) => [name, () => f(i + 1)]);

/** 要算哪些声音。一项一项来，加载时穿插在画面之间 */
export const RECIPES: [string, () => Float32Array][] = [
  ...many('hum', 2, S.lampHum),
  ...many('room', 2, S.roomTone),
  ...many('dread', 1, S.dread),
  ...many('motor', 1, S.liftMotor),
  ...many('carpet', 6, (i) => S.carpetStep(i, 0.5)),
  ...many('metal', 3, S.metalStep),
  ...many('lampOff', 3, S.lampOff),
  ...many('tick', 4, S.starterTick),
  ...many('heavy', 4, S.heavyStep),
  ...many('pant', 3, (i) => S.breath(i, true)),
  ...many('breath', 3, (i) => S.breath(i, false)),
  ...many('clack', 3, S.railClack),
  ...many('doorOpen', 1, () => S.liftDoor(true)),
  ...many('doorClose', 1, () => S.liftDoor(false)),
  ...many('ding', 1, S.ding),
  ...many('brake', 1, S.brake),
  ...many('slam', 1, S.breakerSlam),
  ...many('bank', 3, S.lampBank),
  ...many('chalk', 4, (i) => S.chalkStroke(i, 0.16)),
  ...many('chalkLong', 3, (i) => S.chalkStroke(i + 5, 0.24)),
  ...many('light', 1, () => S.click('light')),
  ...many('button', 1, () => S.click('button')),
  ...many('pickup', 1, () => S.click('pickup')),
  ...many('fuse', 1, () => S.click('fuse')),
  ...many('paper', 2, S.paperRustle),
  ...many('knock', 3, S.wallKnock),
  ...many('swell', 1, S.swell),
  ...many('stop', 1, S.tapeStop),
];

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private world!: GainNode;
  private wet!: GainNode;
  private bank: Bank = {};
  private raw: Record<string, Float32Array[]> = {};
  private made = 0;
  private hums: Hum[] = [];
  private room!: GainNode;
  private dreadGain!: GainNode;
  private motor!: { gain: GainNode; src: AudioBufferSourceNode; pan: PannerNode };
  private humDuck = 1;
  private duckUntil = 0;
  private nextAssign = 0;
  private nextBreath = 0;
  private nextChalk = 0;
  private lastFloor = -1;
  private seq = 0;
  /** 同伴走到第几步、手电开没开，用来在他那边放脚步和开关声 */
  private readonly heard = new Map<number, { step: number; light: boolean; chalk: number }>();
  private muted = false;
  private volume = 0.85;
  private paused = false;
  private flat = false;
  private broken = false;

  /** 必须在用户点击里调用。声音起不来也不能挡住游戏 */
  start(simple: boolean): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    if (this.broken) return;
    try {
      this.boot(simple);
    } catch (e) {
      console.warn('声音没起来', e);
      this.broken = true;
      this.ctx = null;
    }
  }

  private boot(simple: boolean): void {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    // iPhone 静音拨片打开时也要能出声（iOS 17 起支持）
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    const ctx = new Ctor({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.flat = simple;
    void ctx.resume();
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    this.world = ctx.createGain();
    this.world.connect(this.master);
    // 混响
    const rev = ctx.createConvolver();
    // 脉冲必须和设备采样率一致，其他素材浏览器会自己换算
    const ir = ctx.createBuffer(2, Math.floor(1.5 * ctx.sampleRate), ctx.sampleRate);
    for (const [ch, seed] of [3, 8].entries()) {
      const src = S.impulse(1.5, seed);
      const out = ir.getChannelData(ch);
      for (let i = 0; i < out.length; i++) {
        const t = (i * S.RATE) / ctx.sampleRate;
        const k = Math.min(src.length - 2, Math.floor(t));
        out[i] = src[k]! + (src[k + 1]! - src[k]!) * Math.min(1, t - k);
      }
    }
    rev.buffer = ir;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.3;
    this.wet.connect(rev).connect(this.master);

    this.build();
    this.room = ctx.createGain();
    this.room.gain.value = 0.3;
    for (const [i, p] of [-0.9, 0.9].entries()) {
      const s = this.source(this.bank.room![i]!, true);
      const pan = ctx.createStereoPanner?.() ?? null;
      if (pan) {
        pan.pan.value = p;
        s.connect(pan).connect(this.room);
      } else s.connect(this.room);
      s.start(0, i * 2.3);
    }
    this.room.connect(this.master);

    const d = this.source(this.bank.dread![0]!, true);
    this.dreadGain = ctx.createGain();
    this.dreadGain.gain.value = 0;
    d.connect(this.dreadGain).connect(this.master);
    d.start();

    for (let i = 0; i < HUMS; i++) {
      const src = this.source(this.bank.hum![i % 2]!, true);
      src.playbackRate.value = 1 + (i - 3) * 0.0016;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = this.panner(1.4, 1.35);
      src.connect(gain).connect(pan).connect(this.world);
      src.start(0, i * 0.31);
      this.hums.push({ gain, pan, src, lamp: -1, level: 0 });
    }
    const ms = this.source(this.bank.motor![0]!, true);
    const mg = ctx.createGain();
    mg.gain.value = 0;
    const mp = this.panner(2.5, 1);
    ms.connect(mg).connect(mp).connect(this.world);
    mp.connect(this.wet);
    ms.start();
    this.motor = { gain: mg, src: ms, pan: mp };
    this.apply();
  }

  /** 加载时分段把波形算好，不需要用户点击。返回进度 0..1 */
  prepare(budgetMs = 10): number {
    const until = performance.now() + budgetMs;
    while (this.made < RECIPES.length) {
      const [name, f] = RECIPES[this.made++]!;
      (this.raw[name] ??= []).push(f());
      if (performance.now() > until) break;
    }
    return this.made / RECIPES.length;
  }

  private build(): void {
    const ctx = this.ctx!;
    while (this.prepare(1e4) < 1);
    for (const [name, list] of Object.entries(this.raw))
      this.bank[name] = list.map((b) => {
        const a = ctx.createBuffer(1, b.length, S.RATE);
        a.copyToChannel(b as Float32Array<ArrayBuffer>, 0);
        return a;
      });
    this.raw = {};
  }

  private source(b: AudioBuffer, loop = false): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = b;
    s.loop = loop;
    return s;
  }

  private panner(ref: number, rolloff: number): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = this.flat ? 'equalpower' : 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = rolloff;
    p.maxDistance = 60;
    return p;
  }

  /** 播一次。给了坐标就有方向 */
  private play(name: string, vol: number, at?: { x: number; y?: number; z: number }, o: { rate?: number; delay?: number; ref?: number; wet?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || this.paused) return;
    const list = this.bank[name]!;
    const s = this.source(list[this.seq++ % list.length]!);
    s.playbackRate.value = (o.rate ?? 1) * (0.96 + Math.random() * 0.08);
    const g = ctx.createGain();
    g.gain.value = vol;
    s.connect(g);
    let tail: AudioNode = g;
    if (at) {
      const p = this.panner(o.ref ?? 2, 1.1);
      setPos(p, at.x, at.y ?? 1.4, at.z);
      g.connect(p);
      tail = p;
    }
    tail.connect(this.world);
    const w = o.wet ?? (at ? 1 : 0.5);
    if (w > 0) {
      const wg = ctx.createGain();
      wg.gain.value = w;
      tail.connect(wg).connect(this.wet);
    }
    s.start(ctx.currentTime + (o.delay ?? 0));
  }

  ui(name: 'button' | 'paper'): void {
    this.play(name, name === 'paper' ? 0.5 : 0.25, undefined, { wet: 0 });
  }

  /** 别人弄出来的动静：从他站的地方响，不当成自己手上的 */
  private away(e: SimEvent, sim: Stage): boolean {
    if (e.who === undefined || e.who === sim.slot) return false;
    const m = sim.mates.find((k) => k.slot === e.who);
    const from = m ? { x: m.x, y: 1.2, z: m.z } : null;
    switch (e.type) {
      case 'button':
      case 'pickup':
      case 'fuseIn':
      case 'note':
        if (from) this.play({ button: 'button', pickup: 'pickup', fuseIn: 'fuse', note: 'paper' }[e.type], 0.5, from, { ref: 1.6 });
        return true;
      case 'caught':
        // 隔着几条走廊，一声很闷的断带
        if (from) this.play('stop', 0.75, from, { ref: 5, rate: 0.8, wet: 1.4 });
        return true;
      case 'sheet':
      case 'light':
      case 'say':
      case 'wake':
      case 'step':
        return true;
      default:
        return false;
    }
  }

  event(e: SimEvent, sim: Stage): void {
    if (!this.ctx || this.away(e, sim)) return;
    const g = sim.plan.grid;
    const at = (c: number, y = 2.6) => ({ x: g.centerX(c), y, z: g.centerZ(c) });
    const lift = (n: 'arrival' | 'exit') => ({ x: sim[n].frame.x, y: 1.2, z: sim[n].frame.z });
    const inCab = sim.plan.zone[sim.playerCell] === 3;
    switch (e.type) {
      case 'step':
        if (e.surface === 'metal') this.play('metal', e.running ? 0.4 : 0.24);
        else this.play('carpet', e.crouching ? 0.12 : e.running ? 0.62 : 0.32, undefined, { rate: e.running ? 1.08 : 1, wet: 0.35 });
        break;
      case 'eaterTell':
        this.play('tick', 0.55, at(e.cell), { ref: 2.6 });
        break;
      case 'eaterStep':
        this.play('lampOff', 0.95, at(e.to), { ref: 3.6 });
        this.play('heavy', 0.9, at(e.to, 0.3), { ref: 3.2, rate: 0.95, delay: 0.05 });
        break;
      case 'eaterStall':
        this.play('tick', 0.4, at(e.cell), { ref: 2.6 });
        this.play('heavy', 0.3, at(e.cell, 0.3), { ref: 2.6, rate: 0.8 });
        break;
      case 'eaterState':
        // 灯声被抽走的那一下，只给它盯上的人
        if (e.to === 'chase' && e.from !== 'loiter' && this.mine(e.prey, sim)) this.alarm();
        break;
      case 'eaterTurn':
        if (this.mine(e.prey, sim)) this.alarm();
        break;
      case 'knock':
        this.play('knock', 0.8, e.who === sim.slot ? undefined : { x: e.x, y: 1.3, z: e.z }, { ref: 6, wet: e.who === sim.slot ? 0.6 : 1.3 });
        break;
      case 'caught':
        this.play('stop', 0.9, undefined, { wet: 0.2 });
        this.duckUntil = this.ctx.currentTime + 5;
        break;
      case 'light':
        this.play('light', 0.4, undefined, { wet: 0.15 });
        break;
      case 'button':
        this.play('button', 0.5, undefined, { wet: 0.3 });
        break;
      case 'pickup':
        this.play(e.kind === 'fuse' ? 'fuse' : 'pickup', 0.45, undefined, { wet: 0.2 });
        break;
      case 'note':
      case 'sheet':
        this.play('paper', 0.6, undefined, { wet: 0.1 });
        break;
      case 'fuseIn':
        this.play('fuse', 0.6, undefined, { wet: 0.4 });
        break;
      case 'power': {
        const box = sim.plan.props.find((p) => p.kind === 'breaker')!;
        this.play('slam', 1, { x: box.x, y: box.y, z: box.z }, { ref: 4 });
        // 灯一圈一圈亮过去，每圈挑一两盏出声
        const rings = new Map<number, number[]>();
        for (const l of e.lamps) {
          const k = Math.round(l.at * 100);
          rings.set(k, [...(rings.get(k) ?? []), l.cell]);
        }
        for (const [k, cells] of rings) {
          const delay = Math.max(0, k / 100 - sim.lamps.time);
          for (const c of [cells[0]!, cells[Math.floor(cells.length / 2)]!]) this.play('bank', 0.75, at(c), { ref: 5, delay });
        }
        break;
      }
      case 'liftStart':
        if (e.lift === 'exit' && !inCab) this.play('clack', 0.4, lift('exit'), { ref: 3 });
        break;
      case 'floor':
        this.play('clack', 0.5, undefined, { wet: 0.4 });
        break;
      case 'liftFlicker':
        this.play('lampOff', 0.5, undefined, { wet: 0.5 });
        break;
      case 'liftBrake':
        this.play('brake', 0.6, undefined, { wet: 0.5 });
        break;
      case 'liftStop':
        this.play('clack', 0.8, inCab ? undefined : lift('exit'), { rate: 0.8 });
        if (!inCab) this.play('ding', 0.5, lift('exit'), { ref: 5 });
        break;
      case 'door':
        this.play(e.open ? 'doorOpen' : 'doorClose', 0.75, inCab ? undefined : lift(e.lift), { ref: 4 });
        break;
      case 'chalk':
        if (e.tap) for (let i = 0; i < 3; i++) this.play('chalkLong', 0.34, undefined, { delay: i * 0.15, wet: 0.35 });
        else if (this.ctx.currentTime > this.nextChalk) {
          this.nextChalk = this.ctx.currentTime + 0.11;
          this.play('chalk', 0.3, undefined, { wet: 0.3 });
        }
        break;
      default:
        break;
    }
  }

  private mine(prey: number | undefined, sim: Stage): boolean {
    return prey === undefined || prey === sim.slot;
  }

  private alarm(): void {
    this.play('swell', 0.85, undefined, { wet: 0.3 });
    this.duckUntil = this.ctx!.currentTime + 0.7;
  }

  /** 同伴的脚步、开关手电、画粉笔：都从他那儿来 */
  private mates(sim: Stage): void {
    for (const m of sim.mates) {
      const step = Math.floor(m.stride);
      let h = this.heard.get(m.slot);
      if (!h) this.heard.set(m.slot, (h = { step, light: m.light, chalk: 0 }));
      const at = { x: m.x, y: 0.1, z: m.z };
      if (step !== h.step && m.speed > 0.3 && !m.down) {
        const cab = sim.plan.zone[sim.plan.grid.cellAt(m.x, m.z)] === 3;
        const loud = m.crouch > 0.5 ? 0.14 : m.running ? 0.85 : 0.42;
        this.play(cab ? 'metal' : 'carpet', cab ? loud * 0.7 : loud, at, { ref: 2.2, rate: m.running ? 1.06 : 0.97, wet: 0.8 });
      }
      h.step = step;
      if (m.light !== h.light && !m.down) this.play('light', 0.3, { ...at, y: 1.3 }, { ref: 1.6 });
      h.light = m.light;
    }
    const f = sim.chalk.fresh;
    sim.chalk.fresh = null;
    const h = f && this.heard.get(f.by);
    if (!h || this.ctx!.currentTime < h.chalk) return;
    h.chalk = this.ctx!.currentTime + 0.12;
    this.play('chalk', 0.34, f, { ref: 1.6 });
  }

  update(sim: Stage, cam: { x: number; y: number; z: number; yaw: number; pitch: number }, dt: number, live: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    this.listener(cam);
    this.humDuck = damp(this.humDuck, now < this.duckUntil ? 0 : 1, now < this.duckUntil ? 24 : 3, dt);

    // —— 最近的几盏灯在响 ——
    if (now > this.nextAssign) {
      this.nextAssign = now + 0.14;
      this.assign(sim, cam);
    }
    if (sim.mates.length) this.mates(sim);
    const inCab = sim.plan.zone[sim.playerCell] === 3;
    const cabDoor = inCab ? (sim.arrival.inside(sim.player.x, sim.player.z) ? sim.arrival.door : sim.exit.door) : 1;
    for (const h of this.hums) {
      const l = h.lamp >= 0 ? Math.min(1, sim.lamps.level[h.lamp]! * 1.4) : 0;
      h.level = damp(h.level, l, 26, dt);
      h.gain.gain.value = h.level * 0.42 * this.humDuck * (0.12 + 0.88 * cabDoor);
    }
    this.room.gain.value = 0.16 + 0.2 * cabDoor;

    // —— 紧张层：离得越近越满 ——
    const e = sim.eater;
    let want = 0;
    if (live && e.present && (e.state === 'chase' || e.state === 'loiter')) {
      const d = Math.hypot(e.x - cam.x, e.z - cam.z);
      // 追的是别人：离得近才紧张起来
      if (e.state === 'chase') want = sim.hunted ? 0.26 + 0.42 * clamp01(1 - d / 24) : 0.4 * clamp01(1 - d / 18);
      else want = 0.2 * clamp01(1 - d / 16);
    } else if (live && e.present && e.state === 'search') want = 0.1;
    if (sim.scene === 'leaving') want = 0.1;
    this.dreadGain.gain.value = damp(this.dreadGain.gain.value, want, want > this.dreadGain.gain.value ? 2.2 : 0.8, dt);

    // —— 机器 ——
    const near = inCab ? (sim.arrival.inside(sim.player.x, sim.player.z) ? sim.arrival : sim.exit) : sim.exit;
    const m = near.motion;
    setPos(this.motor.pan, inCab ? cam.x : near.frame.x, inCab ? cam.y + 1.5 : 1.5, inCab ? cam.z + 0.01 : near.frame.z);
    this.motor.gain.gain.value = damp(this.motor.gain.gain.value, live ? clamp01(m) * (inCab ? 0.55 : 0.5) : 0, 6, dt);
    this.motor.src.playbackRate.value = 0.6 + 0.42 * Math.min(1.6, m);
    const fl = Math.floor(near.travel * 2);
    if (live && inCab && m > 0.2 && fl !== this.lastFloor) this.play('clack', 0.16 + 0.12 * m, undefined, { wet: 0.5 });
    this.lastFloor = fl;

    // —— 喘 ——
    const p = sim.player;
    if (live && now > this.nextBreath && sim.scene !== 'blackout') {
      const tired = 1 - p.stamina;
      if (tired > 0.4 || p.exhausted) {
        const hard = p.exhausted || p.running;
        this.play(hard ? 'pant' : 'breath', (hard ? 0.2 : 0.1) + 0.24 * tired, undefined, { wet: 0.1 });
        this.nextBreath = now + (hard ? 1.02 : 1.95);
      }
    }
  }

  private assign(sim: Stage, cam: { x: number; z: number }): void {
    const g = sim.plan.grid;
    const cell = sim.playerCell;
    const field = distanceField(g, cell);
    const list: { i: number; d: number }[] = [];
    sim.plan.lamps.forEach((l, i) => {
      if (sim.lamps.level[i]! < 0.05) return;
      const f = field[l.cell]!;
      if (f < 0 || f > 6) return;
      // 隔着墙的灯听起来更远
      list.push({ i, d: Math.hypot(l.x - cam.x, l.z - cam.z) + f * 0.6 });
    });
    list.sort((a, b) => a.d - b.d);
    const want = new Set(list.slice(0, HUMS).map((x) => x.i));
    for (const h of this.hums) if (want.has(h.lamp)) want.delete(h.lamp);
    const free = this.hums.filter((h) => !list.slice(0, HUMS).some((x) => x.i === h.lamp));
    for (const i of want) {
      const h = free.pop();
      if (!h) break;
      if (h.level > 0.05) {
        h.lamp = -1; // 先收声，下一轮再接新的
        continue;
      }
      h.lamp = i;
      const l = sim.plan.lamps[i]!;
      setPos(h.pan, l.x, 2.6, l.z);
    }
  }

  private listener(c: { x: number; y: number; z: number; yaw: number; pitch: number }): void {
    const l = this.ctx!.listener;
    const fx = -Math.sin(c.yaw) * Math.cos(c.pitch);
    const fy = Math.sin(c.pitch);
    const fz = -Math.cos(c.yaw) * Math.cos(c.pitch);
    if (l.positionX) {
      l.positionX.value = c.x;
      l.positionY.value = c.y;
      l.positionZ.value = c.z;
      l.forwardX.value = fx;
      l.forwardY.value = fy;
      l.forwardZ.value = fz;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    } else {
      l.setPosition(c.x, c.y, c.z);
      l.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  set(muted: boolean, volume: number): void {
    this.muted = muted;
    this.volume = volume;
    this.apply();
  }

  /** 暂停时压低，不是突然断掉 */
  pause(on: boolean): void {
    this.paused = on;
    this.apply();
  }

  private apply(): void {
    if (!this.ctx) return;
    const v = this.muted ? 0 : this.volume * (this.paused ? 0.25 : 1);
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.12);
  }

  suspend(on: boolean): void {
    if (!this.ctx) return;
    if (on) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  get state(): string {
    return this.ctx?.state ?? 'none';
  }

  /** 验证用：接一个分析器看有没有真的在响 */
  tap(): AnalyserNode | null {
    if (!this.ctx) return null;
    const a = this.ctx.createAnalyser();
    a.fftSize = 8192;
    this.master.connect(a);
    return a;
  }
}

function setPos(p: PannerNode, x: number, y: number, z: number): void {
  if (p.positionX) {
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
  } else p.setPosition(x, y, z);
}
