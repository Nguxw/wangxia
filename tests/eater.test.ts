import { beforeEach, describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { EATER, LampEater, type PlayerView } from '../src/sim/eater';
import { distanceField } from '../src/sim/grid';
import { Lamps } from '../src/sim/lamps';
import type { LevelPlan } from '../src/sim/level';
import { buildLevel1 } from '../src/sim/level1';

let plan: LevelPlan;
let lamps: Lamps;
let eater: LampEater;
const DT = 1 / 60;

function view(cell: number, over: Partial<PlayerView> = {}): PlayerView {
  return { x: plan.grid.centerX(cell), z: plan.grid.centerZ(cell), cell, flashlight: false, running: false, moving: false, crouching: false, ...over };
}
function run(seconds: number, p: PlayerView, each?: () => void): void {
  for (let t = 0; t < seconds; t += DT) {
    lamps.update(DT);
    eater.update(DT, p);
    each?.();
  }
}

beforeEach(() => {
  plan = buildLevel1(7);
  lamps = new Lamps(plan);
  eater = new LampEater(plan, lamps, new Rng(7, 'test'));
});

describe('灭灯的', () => {
  it('只在灯闪的那一下移动，一次一格，中间一动不动', () => {
    const p = view(plan.key.lobby);
    eater.place(plan.key.arrivalLobby, 'wander', 0.5);
    eater.startChase(p.cell, 0.5);
    const field = plan.grid;
    let last = eater.cell;
    let still = 0;
    const gaps: number[] = [];
    run(12, p, () => {
      if (eater.cell !== last) {
        expect(field.neighbors(last)).toContain(eater.cell);
        gaps.push(still);
        still = 0;
        last = eater.cell;
      } else still += DT;
    });
    expect(gaps.length).toBeGreaterThan(8);
    for (const g of gaps.slice(1)) expect(g).toBeGreaterThan(0.5);
  });

  it('走到哪一格，哪一格的灯就灭；过一阵才重新亮', () => {
    const p = view(plan.key.lobby);
    eater.place(plan.key.arrivalLobby, 'wander', 0.5);
    eater.startChase(p.cell, 0.5);
    const visited: number[] = [];
    run(6, p, () => {
      if (visited[visited.length - 1] !== eater.cell) visited.push(eater.cell);
      expect(lamps.lit(eater.cell)).toBe(false);
    });
    expect(visited.length).toBeGreaterThan(3);
    for (const c of visited) expect(lamps.taken(c)).toBe(true);
    eater.remove();
    for (let t = 0; t < EATER.relight + 1; t += DT) lamps.update(DT);
    for (const c of visited) expect(lamps.lit(c)).toBe(true);
  });

  it('落脚之前，下一盏灯先闪一下', () => {
    const p = view(plan.key.lobby);
    eater.place(plan.key.arrivalLobby, 'wander', 0.5);
    eater.startChase(p.cell, 0.8);
    run(8, p);
    const ev = eater.events.filter((e) => e.type === 'eaterTell' || e.type === 'eaterStep');
    for (let i = 0; i + 1 < ev.length; i++) {
      const a = ev[i]!;
      const b = ev[i + 1]!;
      if (a.type === 'eaterTell' && b.type === 'eaterStep') expect(b.to).toBe(a.cell);
    }
    expect(ev.filter((e) => e.type === 'eaterStep').length).toBeGreaterThan(5);
  });

  it('不进灯坏了的地方：人躲在黑处、关着手电，它抓不到', () => {
    const g = plan.grid;
    // 找一块坏灯，旁边就是亮的
    const dark = plan.lamps.find((l) => l.status === 'dead' && plan.zone[l.cell] === 0 && g.neighbors(l.cell).some((n) => lamps.lit(n)))!;
    const beside = g.neighbors(dark.cell).find((n) => lamps.lit(n))!;
    const p = view(dark.cell);
    eater.place(beside, 'wander', 0.5);
    eater.startChase(p.cell, 0.5);
    run(12, p, () => expect(eater.cell).not.toBe(dark.cell));
    expect(eater.events.some((e) => e.type === 'caught')).toBe(false);
    expect(eater.events.some((e) => e.type === 'eaterState' && e.to === 'loiter')).toBe(true);
    // 等一会儿就走了
    expect(eater.state).toBe('wander');
  });

  it('手电也是灯：同一个地方开着手电就会被抓', () => {
    const g = plan.grid;
    const dark = plan.lamps.find((l) => l.status === 'dead' && plan.zone[l.cell] === 0 && g.neighbors(l.cell).some((n) => lamps.lit(n)))!;
    const beside = g.neighbors(dark.cell).find((n) => lamps.lit(n) && plan.occ.clear(g.centerX(n), g.centerZ(n), g.centerX(dark.cell), g.centerZ(dark.cell)))!;
    const p = view(dark.cell, { flashlight: true });
    eater.place(beside, 'wander', 0.5);
    eater.startChase(p.cell, 0.5);
    run(4, p);
    expect(eater.events.some((e) => e.type === 'caught')).toBe(true);
  });

  it('它刚走过的黑路它自己回不去，绕到它身后就安全一阵', () => {
    const p = view(plan.key.lobby);
    eater.place(plan.key.arrivalLobby, 'wander', 0.5);
    eater.startChase(p.cell, 0.5);
    let prev = eater.cell;
    let behind = -1;
    run(5, p, () => {
      if (eater.cell !== prev) {
        behind = prev;
        prev = eater.cell;
      }
    });
    expect(behind).toBeGreaterThanOrEqual(0);
    expect(eater.canEnter(behind, view(behind))).toBe(false);
    expect(eater.canEnter(behind, view(behind, { flashlight: true }))).toBe(true);
  });

  it('隔着墙、没声音就发现不了人；蹲着更难被看见', () => {
    const g = plan.grid;
    const at = plan.key.lobby;
    const f = distanceField(g, at);
    const hidden = [...f.keys()].find((i) => f[i]! > 6 && lamps.lit(i) && !plan.occ.clear(g.centerX(at), g.centerZ(at), g.centerX(i), g.centerZ(i)))!;
    eater.place(at, 'wander', 9999);
    run(5, view(hidden));
    expect(eater.alert).toBe(0);
    const seen = [...f.keys()].find((i) => f[i]! >= 4 && lamps.lit(i) && plan.occ.clear(g.centerX(at), g.centerZ(at), g.centerX(i), g.centerZ(i)))!;
    expect(eater.sees(view(seen))).toBe(true);
    expect(eater.sees(view(seen, { crouching: true }))).toBe(false);
  });

  it('只露一面的那次不抓人，走完就不见', () => {
    const g = plan.grid;
    const path = [g.idx(6, 22), g.idx(6, 23), g.idx(6, 24), g.idx(6, 25)];
    eater.omen(path);
    run(6, view(g.idx(6, 26)));
    expect(eater.present).toBe(false);
    expect(eater.events.some((e) => e.type === 'caught')).toBe(false);
  });

  it('送电之前黑区里没有一盏灯是它能走的', () => {
    for (let i = 0; i < plan.zone.length; i++) if (plan.zone[i] === 1) expect(eater.canEnter(i, view(plan.key.lobby))).toBe(false);
  });
});
