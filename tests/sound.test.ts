import { describe, expect, it } from 'vitest';
import { RECIPES } from '../src/audio/engine';
import { RATE } from '../src/audio/synth';

const LOOPS = new Set(['hum', 'room', 'dread', 'motor']);

describe('合成的声音', () => {
  const made = RECIPES.map(([name, f], i) => ({ name, id: `${name}#${i}`, b: f() }));

  it('没有坏数、没有爆音、不是静音', () => {
    for (const { id, b } of made) {
      let peak = 0;
      let sum = 0;
      let bad = 0;
      let dc = 0;
      for (const v of b) {
        if (!Number.isFinite(v)) bad++;
        peak = Math.max(peak, Math.abs(v));
        sum += v * v;
        dc += v;
      }
      expect(bad, id).toBe(0);
      expect(peak, id).toBeLessThanOrEqual(1);
      expect(Math.sqrt(sum / b.length), id).toBeGreaterThan(0.004);
      expect(Math.abs(dc / b.length), id).toBeLessThan(0.03);
    }
  });

  it('单次音效从零开始、到零结束，不会“啪”一声', () => {
    for (const { name, id, b } of made) {
      if (LOOPS.has(name)) continue;
      expect(Math.abs(b[0]!), id).toBeLessThan(0.02);
      expect(Math.abs(b[b.length - 1]!), id).toBeLessThan(0.02);
    }
  });

  it('循环的接缝不比平时的起伏更大', () => {
    for (const { name, id, b } of made) {
      if (!LOOPS.has(name)) continue;
      let step = 0;
      for (let i = 1; i < b.length; i++) step = Math.max(step, Math.abs(b[i]! - b[i - 1]!));
      expect(Math.abs(b[0]! - b[b.length - 1]!), id).toBeLessThanOrEqual(step);
      expect(b.length / RATE, id).toBeGreaterThan(2);
    }
  });
});
