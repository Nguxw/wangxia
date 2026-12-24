import { describe, expect, it } from 'vitest';
import { PREFIX, SAVE_KEY, SETTINGS_KEY, SaveSlot, validate } from '../src/save/save';
import { ChalkBook, raycastWalls } from '../src/sim/chalk';
import { Level1Sim, idleInput } from '../src/sim/sim';

class MemStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe('存档', () => {
  it('写进去什么读出来就是什么，键都带前缀', () => {
    const store = new MemStore();
    const slot = new SaveSlot(store);
    const d = slot.newGame(123);
    d.progress.notes.push('L1-1');
    d.progress.power = true;
    d.progress.battery = 0.4;
    d.chalk['1'] = '2,900,150,120,4,-3;1,300,40,140,5,0';
    slot.write(d);
    expect(slot.load()).toEqual(d);
    slot.writeSettings({ ...slot.loadSettings(), tape: 0, muted: true });
    expect(slot.loadSettings()).toMatchObject({ tape: 0, muted: true });
    expect([...store.m.keys()].every((k) => k.startsWith(PREFIX))).toBe(true);
    expect([...store.m.keys()].sort()).toEqual([SAVE_KEY, SETTINGS_KEY].sort());
  });

  it('坏掉的存档不会让游戏打不开', () => {
    const store = new MemStore();
    const slot = new SaveSlot(store);
    for (const bad of ['', '{', 'null', '[]', '{"v":99}', '{"v":1,"seed":"x","level":1}']) {
      store.setItem(SAVE_KEY, bad);
      expect(slot.load()).toBeNull();
    }
    store.setItem(SETTINGS_KEY, '{oops');
    expect(slot.loadSettings().tape).toBe(2);
    const patched = validate({ v: 1, level: 1, seed: 5, progress: { battery: 7, notes: ['L1-1', 3], power: 'yes' }, chalk: { 1: 'garbage;2,1,1,1,1,1' } })!;
    expect(patched.progress.battery).toBe(1);
    expect(patched.progress.notes).toEqual(['L1-1']);
    expect(patched.progress.power).toBe(false);
    expect(patched.chalk['1']).toBe('2,1,1,1,1,1');
  });

  it('读档之后地图、记号、进度都还在', () => {
    const slot = new SaveSlot(new MemStore());
    const a = new Level1Sim(77);
    a.skipIntro();
    const input = { ...idleInput(), chalk: true, yaw: 0.9, pitch: 0 };
    // 站到梯厅墙边画一道
    a.player.x = 21.5 * 3;
    a.player.z = 5 * 3 + 1.2;
    input.yaw = 0;
    for (let i = 0; i < 40; i++) {
      input.yaw += 0.012;
      a.step(1 / 60, input);
    }
    expect(a.chalk.strokes.length).toBe(1);
    expect(a.chalk.strokes[0]!.pts.length).toBeGreaterThan(10);
    a.progress.fuse = true;
    const d = slot.newGame(77);
    d.progress = a.progress;
    d.chalk['1'] = a.chalk.serialize();
    slot.write(d);
    const l = slot.load()!;
    const b = new Level1Sim(l.seed, l.progress, ChalkBook.parse(l.chalk['1']!));
    expect(JSON.stringify(b.plan.solids)).toBe(JSON.stringify(a.plan.solids));
    expect(b.chalk.strokes).toEqual(a.chalk.strokes);
    expect(b.progress.fuse).toBe(true);
    expect(b.phase).toBe('play');
    expect(b.arrival.inside(b.player.x, b.player.z)).toBe(true);
  });
});

describe('粉笔', () => {
  it('轻点一下画箭头，按住画线', () => {
    const s = new Level1Sim(3);
    s.skipIntro();
    s.player.x = 21.5 * 3;
    s.player.z = 5 * 3 + 1.2;
    const input = { ...idleInput(), chalk: true };
    for (let i = 0; i < 5; i++) s.step(1 / 60, input);
    input.chalk = false;
    s.step(1 / 60, input);
    expect(s.chalk.strokes.length).toBe(2); // 箭杆和箭头
    expect(s.chalk.strokes.every((k) => k.n === 2)).toBe(true);
  });

  it('画在离得最近的那面墙上，朝向正确', () => {
    const wall = { x0: 2, x1: 4, z0: -1, z1: -0.8, y0: 0, y1: 2.7 };
    const hit = raycastWalls([wall], 3, 1.6, 0.5, 0, 0, -1, 3)!;
    expect(hit.normal).toBe(2);
    expect(hit.z).toBeCloseTo(-0.8);
    expect(raycastWalls([wall], 3, 1.6, 0.5, 0, 0, 1, 3)).toBeNull();
    expect(raycastWalls([wall], 3, 1.6, 0.5, 0, 0, -1, 1)).toBeNull();
  });

  it('序列化来回一致，数量有上限', () => {
    const b = new ChalkBook();
    for (let i = 0; i < 900; i++) b.arrow({ x: i * 0.01, y: 1.4, z: 3, normal: 0, dist: 1 }, 1, () => 0.5);
    expect(b.strokes.length).toBeLessThanOrEqual(700);
    const t = b.serialize();
    expect(ChalkBook.parse(t).serialize()).toBe(t);
    expect(t.length).toBeLessThan(200_000);
  });
});
