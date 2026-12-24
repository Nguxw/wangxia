import { describe, expect, it } from 'vitest';
import { runBot } from './bot';

const NORMAL = { reaction: 0.9, wrongTurn: 0.12, careful: true, dawdle: 0.2 };

describe('第一层能玩通', () => {
  it('普通水平的机器人能通关，时长和被抓次数在设计范围内', () => {
    const runs = Array.from({ length: 10 }, (_, i) => runBot(i * 31 + 5, { ...NORMAL, seed: i }, 1500));
    expect(runs.filter((r) => r.done).length).toBe(10);
    const avg = (f: (r: (typeof runs)[0]) => number) => runs.reduce((a, r) => a + f(r), 0) / runs.length;
    expect(avg((r) => r.seconds)).toBeGreaterThan(5 * 60);
    expect(avg((r) => r.seconds)).toBeLessThan(13 * 60);
    expect(avg((r) => r.caught)).toBeLessThan(3);
    // 至少有一次真正的追逐
    for (const r of runs) expect(r.chases).toBeGreaterThanOrEqual(1);
  }, 40_000);
});
