import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { ChalkBook, raycastWalls } from '../src/sim/chalk';
import { CrewSim } from '../src/sim/crew';
import { LampEater, type PlayerView } from '../src/sim/eater';
import { distanceField } from '../src/sim/grid';
import { Lamps } from '../src/sim/lamps';
import { buildLevel1 } from '../src/sim/level1';
import { idleInput, type SimEvent } from '../src/sim/sim';
import { Party } from './crewbot';

const DT = 1 / 60;
const NORMAL = { reaction: 0.9, wrongTurn: 0.12, careful: true, dawdle: 0.2 };

function room(size: number, seed = 9): CrewSim {
  const s = new CrewSim(seed);
  for (let i = 1; i < size; i++) s.join(i, `机${i}`);
  s.skipIntro();
  return s;
}
function run(s: CrewSim, seconds: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < seconds; t += DT) {
    s.step(DT, idleInput());
    out.push(...s.drain());
  }
  return out;
}
const put = (s: CrewSim, slot: number, cell: number) => {
  const p = s.crew[slot]!.player;
  p.x = s.plan.grid.centerX(cell);
  p.z = s.plan.grid.centerZ(cell);
};

describe('它追谁', () => {
  const plan = buildLevel1(7);
  const g = plan.grid;
  const look = (id: number, cell: number, extra: Partial<PlayerView> = {}): PlayerView => ({ id, x: g.centerX(cell), z: g.centerZ(cell), cell, flashlight: false, speed: 0, running: false, crouching: false, reachable: true, loud: false, ...extra }) as PlayerView;
  /** 站在一处，两边一样远各有一个人 */
  const setup = () => {
    const lamps = new Lamps(plan);
    const at = plan.key.lobby;
    const f = distanceField(g, at);
    const lit = [...f.keys()].filter((c) => f[c] === 5 && lamps.lit(c));
    const a = lit[0]!;
    const b = lit.find((c) => distanceField(g, a)[c]! >= 6)!;
    const e = new LampEater(plan, lamps, new Rng(1, 'pick'));
    return { e, a, b, at };
  };
  const chase = (e: LampEater, views: PlayerView[], first: number, seconds: number): void => {
    e.startChase(views.find((v) => v.id === first)!.cell, 1, first);
    for (let t = 0; t < seconds; t += DT) e.update(DT, views);
  };

  it('一样远的两个人，开着手电的那个会把它引走', () => {
    const { e, a, b, at } = setup();
    e.place(at, 'wander', 0.5);
    chase(e, [look(1, a), look(2, b, { flashlight: true })], 1, 3);
    expect(e.prey).toBe(2);
    expect(e.events.some((x) => x.type === 'eaterTurn' && x.prey === 2)).toBe(true);
  });

  it('差不多近、谁也不更显眼的时候，它不会来回换人', () => {
    const { e, a, b, at } = setup();
    e.place(at, 'wander', 0.5);
    const views = [look(1, a), look(2, b)];
    chase(e, views, 1, 2.5);
    expect(e.prey).toBe(1);
    expect(e.events.filter((x) => x.type === 'eaterTurn').length).toBe(0);
  });
});

describe('粉笔', () => {
  it('墙和纸箱画得上，货架、椅子这些镂空的画不上，也不会悬在半空', () => {
    const wall = { x0: 0, x1: 4, z0: 0, z1: 0.1, y0: 0, y1: 2.8 };
    const shelf = { x0: 1, x1: 2, z0: 0.2, z1: 0.6, y0: 0, y1: 1.9, hollow: true };
    const from = (x: number, y = 1.5) => raycastWalls([shelf, wall], x, y, 1.6, 0, 0, -1, 2.3);
    expect(from(3)).toMatchObject({ normal: 2 });
    expect(from(1.5)).toBeNull();
    expect(from(1.5, 2.3)).toMatchObject({ normal: 2 });
  });
});

describe('几个人一起时的规矩', () => {
  it('被抓的人自己在梯口醒来，别人不受影响，时间不跳', () => {
    const s = room(3);
    s.progress.omen = true;
    const g = s.plan.grid;
    const at = s.plan.key.lobby;
    put(s, 0, at);
    put(s, 1, g.idx(20, 20));
    put(s, 2, s.plan.key.arrivalLobby);
    const [bx, bz] = [s.crew[1]!.player.x, s.crew[2]!.player.z];
    s.eater.place(at, 'wander', 0.1);
    const ev = run(s, 1);
    expect(ev.find((e) => e.type === 'caught')?.who).toBe(0);
    expect(s.scene).toBe('blackout');
    expect(s.phase).toBe('play');
    const clock = s.progress.clock;
    const later = run(s, 5);
    expect(later.find((e) => e.type === 'wake')?.who).toBe(0);
    expect(s.scene).toBe('play');
    expect(s.arrival.inside(s.player.x, s.player.z)).toBe(true);
    // 别人还在原地，世界的钟照常走，只有被抓的人自己的摄像机时间对不上
    expect(s.crew[1]!.player.x).toBeCloseTo(bx, 1);
    expect(s.crew[2]!.player.z).toBeCloseTo(bz, 1);
    expect(s.progress.clock - clock).toBeLessThan(6);
    expect(s.clock - s.progress.clock).toBeGreaterThan(16 * 60);
  });

  it('电梯等人到齐；掉线的人不用等，回来了又要等', () => {
    const s = room(3);
    s.progress.power = s.progress.fuseIn = s.progress.omen = true;
    s.exit.door = s.exit.doorTarget = 1;
    s.exit.lamp = 1;
    const cab = s.exit.frame.world(0, 1.1);
    const enter = (slot: number) => Object.assign(s.crew[slot]!.player, { x: cab.x, z: cab.z });
    enter(0);
    enter(1);
    put(s, 2, s.plan.key.arrivalLobby);
    const press = () => {
      s.act(1, 'panel');
      return run(s, 0.4);
    };
    const wait = press();
    expect(wait.some((e) => e.type === 'say' && e.id === 'lift.wait' && e.who === 1)).toBe(true);
    expect(s.phase).toBe('play');
    s.leave(2);
    press();
    expect(s.phase).toBe('leaving');
    // 门还没关严，那个人连回来了：门重新打开
    s.join(2, '机2');
    run(s, 0.2);
    expect(s.phase).toBe('play');
    expect(s.exit.doorTarget).toBe(1);
  });

  it('隔着远处按不到东西，倒下的人什么也按不了', () => {
    const s = room(2);
    s.progress.fuse = true;
    const box = s.plan.props.find((p) => p.kind === 'breaker')!;
    s.act(1, 'breaker');
    expect(s.progress.fuseIn).toBe(false);
    Object.assign(s.crew[1]!.player, { x: box.x + 0.9, z: box.z });
    s.crew[1]!.down = true;
    run(s, 0.5);
    s.act(1, 'breaker');
    expect(s.progress.fuseIn).toBe(false);
    s.crew[1]!.down = false;
    s.act(1, 'breaker');
    expect(s.progress.fuseIn).toBe(true);
  });

  it('谁画的一看就知道：箭头尾巴上几道就是几号，存下来也认得', () => {
    const at = { x: 10, y: 1.4, z: 3.1, normal: 2 as const, dist: 1 };
    const b = new ChalkBook();
    b.log = [];
    for (let slot = 0; slot < 4; slot++) b.arrow({ ...at, x: 10 + slot }, 1, () => 0.5, slot);
    for (let slot = 0; slot < 4; slot++) expect(b.strokes.filter((s) => (s.by ?? 0) === slot).length).toBe(2 + slot);
    const back = ChalkBook.parse(b.serialize());
    expect(back.strokes.map((s) => s.by ?? 0)).toEqual(b.strokes.map((s) => s.by ?? 0));
    // 单人画的不带号，存档格式和以前一样
    const solo = new ChalkBook();
    solo.arrow(at, 1, () => 0.5);
    expect(solo.serialize()).not.toContain(':');
  });
});

describe('经过网络一起玩', () => {
  it('两个人和四个人都能通关，丢包抖动也不会各玩各的', () => {
    for (const n of [2, 4]) {
      const p = new Party(36, Array.from({ length: n }, (_, i) => ({ ...NORMAL, seed: 10 + i, ...(i === 1 ? { role: 'lift' as const } : {}) })), { delay: 0.03, jitter: 0.04, loss: 0.05 });
      let worst = 0;
      const drift: number[] = [];
      while (p.t < 1500 && p.sim.phase !== 'done') {
        p.step();
        if (Math.round(p.t * 60) % 30) continue;
        for (const g of p.guests) {
          const m = p.sim.crew[g.slot]!;
          if (m.down || !g.sim.live || g.sim.scene === 'blackout') continue;
          const d = Math.hypot(g.sim.player.x - m.player.x, g.sim.player.z - m.player.z);
          drift.push(d);
          worst = Math.max(worst, d);
        }
      }
      expect(p.sim.phase, `${n} 人`).toBe('done');
      for (let i = 0; i < 90; i++) p.step();
      drift.sort((a, b) => a - b);
      // 自己走的比房主那边早到一小会儿，差的就是这一小会儿走的路
      expect(drift[Math.floor(drift.length * 0.95)]).toBeLessThan(0.8);
      for (const g of p.guests) {
        expect(g.sim.phase).toBe('done');
        expect(g.sim.progress.notes).toEqual(p.sim.progress.notes);
        expect(g.sim.progress.caught).toBe(p.sim.progress.caught);
        const order = (c: ChalkBook) => c.serialize().split(';').sort();
        expect(order(g.sim.chalk)).toEqual(order(p.sim.chalk));
      }
    }
  }, 40_000);

  it('中途掉线：别人接着玩；回来还在原来的地方，记号和进度一样不少', () => {
    const p = new Party(67, [0, 1, 2].map((i) => ({ ...NORMAL, seed: 40 + i })));
    p.run(120, () => false);
    const g = p.guests[1]!;
    const before = { ...p.sim.crew[2]!.player };
    g.drop();
    expect(p.sim.size).toBe(2);
    const notes = p.sim.progress.notes.length;
    p.run(180, () => false);
    expect(p.sim.time).toBeGreaterThan(170);
    expect(p.sim.crew[2]!.player.x).toBeCloseTo(before.x, 2);
    // 它离得远，回来就还在原地
    p.sim.eater.remove();
    g.connect();
    p.run(181, () => false);
    expect(p.sim.size).toBe(3);
    expect(g.sim.live).toBe(true);
    expect(Math.hypot(g.sim.player.x - before.x, g.sim.player.z - before.z)).toBeLessThan(3);
    expect(g.sim.progress.notes.length).toBeGreaterThanOrEqual(notes);
    expect(g.sim.chalk.strokes.length).toBe(p.sim.chalk.strokes.length);
    expect(p.run(1600)).toBe(true);
  }, 40_000);
});
