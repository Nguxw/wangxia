import { describe, expect, it } from 'vitest';
import { distanceField, findPath, passable, type Dir } from '../src/sim/grid';
import { buildLevel1, dumpLevel } from '../src/sim/level1';

const SEEDS = Array.from({ length: 120 }, (_, i) => i * 7919 + 1);

describe('第一层迷宫', () => {
  it('同一个种子生成的地图完全一样', () => {
    for (const s of [1, 42, 987654321]) {
      const a = buildLevel1(s);
      const b = buildLevel1(s);
      expect(dumpLevel(a)).toBe(dumpLevel(b));
      expect(JSON.stringify(a.solids)).toBe(JSON.stringify(b.solids));
      expect(JSON.stringify([a.lamps, a.marks, a.items, a.notes, a.props])).toBe(JSON.stringify([b.lamps, b.marks, b.items, b.notes, b.props]));
    }
  });

  it('不同种子的地图不一样', () => {
    const maps = new Set(SEEDS.slice(0, 20).map((s) => dumpLevel(buildLevel1(s))));
    expect(maps.size).toBe(20);
  });

  it('地图不会因为改代码而悄悄变样（旧存档的粉笔记号靠它对得上）', () => {
    let h = 2166136261;
    for (const c of dumpLevel(buildLevel1(20081114))) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
    expect(h >>> 0).toMatchSnapshot();
  });

  it('每一格都走得到，关键房间都连着', () => {
    for (const s of SEEDS) {
      const l = buildLevel1(s);
      const g = l.grid;
      const f = distanceField(g, l.key.arrivalLobby);
      for (let i = 0; i < f.length; i++) expect(f[i], `种子 ${s} 格 ${g.cx(i)},${g.cy(i)}`).toBeGreaterThanOrEqual(0);
    }
  });

  it('路程在设计范围内', () => {
    for (const s of SEEDS) {
      const l = buildLevel1(s);
      const len = (a: number, b: number) => findPath(l.grid, a, b).length;
      expect(len(l.key.arrivalLobby, l.key.lobby)).toBeGreaterThan(30);
      expect(len(l.key.arrivalLobby, l.key.lobby)).toBeLessThan(75);
      expect(len(l.key.breaker, l.key.lobby)).toBeGreaterThan(18);
      expect(len(l.key.breaker, l.key.lobby)).toBeLessThan(50);
    }
  });

  it('黑区只有三个出口，都是手工留的', () => {
    for (const s of SEEDS.slice(0, 40)) {
      const l = buildLevel1(s);
      const g = l.grid;
      let n = 0;
      for (let y = 0; y < 12; y++) if (passable(g.edge(14, y, 1 as Dir))) n++;
      for (let x = 0; x < 15; x++) if (passable(g.edge(x, 11, 2 as Dir))) n++;
      expect(n).toBe(3);
    }
  });

  it('亮着的灯连成一片，关键房间都在里面；也留了躲的地方', () => {
    for (const s of SEEDS) {
      const l = buildLevel1(s);
      const lit = (c: number) => l.lampAt[c]! >= 0 && l.lamps[l.lampAt[c]!]!.status === 'on';
      const f = distanceField(l.grid, l.key.lobby, lit);
      expect(f[l.key.fuse]).toBeGreaterThan(0);
      expect(f[l.key.arrivalLobby]).toBeGreaterThan(0);
      const dead = l.lamps.filter((x) => x.status === 'dead').length;
      expect(dead, `种子 ${s}`).toBeGreaterThan(24);
      expect(dead).toBeLessThan(120);
    }
  });

  it('字条、保险管、电池都在走得到、够得着的地方', () => {
    for (const s of SEEDS) {
      const l = buildLevel1(s);
      expect(l.notes.map((n) => n.id)).toEqual(['L1-1', 'L1-2', 'L1-3', 'L1-4']);
      expect(l.items.filter((i) => i.kind === 'battery').length).toBeGreaterThanOrEqual(3);
      expect(l.items.filter((i) => i.kind === 'fuse').length).toBe(1);
      for (const it of l.items.filter((i) => i.kind === 'battery')) expect(l.occ.solidAt(it.x, it.z), `种子 ${s} ${it.id}`).toBe(false);
      expect(l.marks.filter((m) => m.kind === 'arrow').length).toBeGreaterThan(5);
      expect(l.marks.filter((m) => m.kind === 'boxArrow').length).toBeGreaterThan(4);
    }
  });
});
