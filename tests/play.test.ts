import { describe, expect, it } from 'vitest';
import { distanceField } from '../src/sim/grid';
import { idleInput, Level1Sim } from '../src/sim/sim';
import { runBot } from './bot';

const NORMAL = { reaction: 0.9, wrongTurn: 0.12, careful: true, dawdle: 0.2 };

describe('第一层的流程', () => {
  it('不躲不跑的人会被抓', () => {
    const runs = Array.from({ length: 5 }, (_, i) => runBot(i * 17 + 3, { reaction: 99, wrongTurn: 0.15, careful: false, dawdle: 0.3, seed: i }, 450));
    expect(runs.reduce((a, r) => a + r.caught, 0)).toBeGreaterThan(3);
  }, 40_000);

  it('送电之后它从身后来，不会堵在去电梯的路上', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const s = new Level1Sim(seed);
      s.skipIntro();
      s.progress.omen = true;
      s.progress.fuse = s.progress.fuseIn = true;
      const box = s.plan.props.find((p) => p.kind === 'breaker')!;
      s.player.x = box.x + 0.9;
      s.player.z = box.z;
      const input = { ...idleInput(), yaw: Math.PI / 2, pitch: -0.2 };
      for (let t = 0; t < 0.5; t += 1 / 60) s.step(1 / 60, input);
      expect(s.focus?.id).toBe('breaker');
      s.step(1 / 60, { ...input, interact: true });
      expect(s.progress.power).toBe(true);
      for (let t = 0; t < 4; t += 1 / 60) s.step(1 / 60, input);
      expect(s.eater.state).toBe('chase');
      expect(s.distanceToExit(s.eater.cell), `种子 ${seed}`).toBeGreaterThan(s.distanceToExit());
      expect(distanceField(s.plan.grid, s.playerCell)[s.eater.cell]).toBeGreaterThanOrEqual(4);
    }
  });

  it('被抓之后在梯口醒来，记号、字条、进度都在，时间往后跳', () => {
    const s = new Level1Sim(9);
    s.skipIntro();
    s.chalk.arrow({ x: 10, y: 1.4, z: 3.1, normal: 2, dist: 1 }, 1, () => 0.5);
    s.progress.notes.push('L1-1');
    s.progress.omen = true;
    s.player.x = 40;
    s.player.z = 50;
    const clock = s.progress.clock;
    s.eater.place(s.playerCell, 'wander', 0.1);
    for (let i = 0; i < 30 && s.phase === 'play'; i++) s.step(1 / 60, idleInput());
    expect(s.phase).toBe('blackout');
    for (let t = 0; t < 6; t += 1 / 60) s.step(1 / 60, idleInput());
    expect(s.phase).toBe('play');
    expect(s.arrival.inside(s.player.x, s.player.z)).toBe(true);
    expect(s.chalk.strokes.length).toBe(2);
    expect(s.progress.notes).toEqual(['L1-1']);
    expect(s.progress.caught).toBe(1);
    expect(s.progress.clock - clock).toBeGreaterThan(17 * 60);
  });

  it('同样的种子和输入，过程完全一样', () => {
    const a = runBot(11, { ...NORMAL, seed: 4 }, 300);
    const b = runBot(11, { ...NORMAL, seed: 4 }, 300);
    expect(a.log).toEqual(b.log);
    expect(a.seconds).toBe(b.seconds);
  });

  it('开场只能按电梯，跑不出去；电梯不停在一楼', () => {
    const s = new Level1Sim(2);
    const input = { ...idleInput(), forward: 1 };
    for (let t = 0; t < 3; t += 1 / 60) s.step(1 / 60, input);
    expect(s.phase).toBe('intro');
    expect(s.arrival.inside(s.player.x, s.player.z)).toBe(true);
    const floors: string[] = [];
    const look = { ...idleInput(), yaw: -1.2, pitch: -0.4, interact: true };
    for (let t = 0; t < 30 && s.phase === 'intro'; t += 1 / 60) {
      s.step(1 / 60, look);
      for (const e of s.drain()) if (e.type === 'floor') floors.push(e.text);
    }
    expect(floors).toEqual(['4', '3', '2', '1', '-1', '']);
    expect(s.phase).toBe('play');
  });
});
