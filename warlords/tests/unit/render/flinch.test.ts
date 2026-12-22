// How bodies answer a hit (render/anim/flinch.ts) and where the hit came from (render/vfx/hitDir.ts).
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../../src/core/types';
import { FALL_MEMORY, FLINCH_BACK, FLINCH_MAX, FLINCH_OUT, Flinch, HEAD_SNAP, flinchCurve, flinchLean } from '../../../src/render/anim/flinch';
import { hitDirection } from '../../../src/render/vfx/hitDir';

const DEG = 180 / Math.PI;
const FRAME = 1 / 60;

describe('flinch', () => {
  it('leans with the damage: 6° under 25, 12° at 40, 20° from 80', () => {
    expect([10, 24, 40, 80, 300].map((d) => Math.round(flinchLean(d) * DEG))).toEqual([6, 6, 12, 20, 20]);
    expect(flinchLean(30)).toBeGreaterThan(flinchLean(25));
  });

  it('moves the way the shot flew, on the very next frame, and is back after 240 ms', () => {
    const f = new Flinch();
    f.hit(3, 0, 40, false);
    f.update(FRAME);
    expect(f.x * DEG).toBeGreaterThan(4);
    expect(Math.abs(f.z)).toBeLessThan(1e-6);
    let peak = 0;
    for (let t = FRAME; t < FLINCH_OUT + FLINCH_BACK + FRAME; t += FRAME) {
      f.update(FRAME);
      peak = Math.max(peak, f.x);
    }
    expect(peak * DEG).toBeGreaterThan(11);
    expect(peak * DEG).toBeLessThanOrEqual(12.01);
    expect([f.x, f.z, f.headX, f.headZ]).toEqual([0, 0, 0, 0]);
    expect(f.active).toBe(false);
    expect(flinchCurve(FLINCH_OUT)).toBe(1);
  });

  it('a headshot snaps the head 25°', () => {
    const f = new Flinch();
    f.hit(0, -1, 20, true);
    f.update(FLINCH_OUT);
    expect(-f.headZ).toBeCloseTo(HEAD_SNAP, 5);
  });

  it('a fast gun shakes him, never folds him: capped, and settled again soon after', () => {
    const f = new Flinch();
    let max = 0;
    for (let i = 0; i < 60; i++) {
      if (i % 4 === 0) f.hit(0, -1, 45, false);
      f.update(FRAME);
      max = Math.max(max, Math.hypot(f.x, f.z));
    }
    expect(max).toBeLessThanOrEqual(FLINCH_MAX + 1e-9);
    expect(max * DEG).toBeGreaterThan(14);
    for (let i = 0; i < 16; i++) f.update(FRAME);
    expect(f.active).toBe(false);
  });

  it('falls the way of the last shot, four ways; an old shot no longer counts', () => {
    const f = new Flinch();
    expect(f.fall()).toBeNull();
    const ways = [[0, 1], [0, -1], [1, 0.2], [-1, 0.2]].map(([x, z]) => (f.hit(x, z, 50, false), f.fall()));
    expect(ways).toEqual(['front', 'back', 'right', 'left']);
    f.update(FALL_MEMORY + 0.01);
    expect(f.fall()).toBeNull();
  });
});

describe('where a hit came from', () => {
  const at = (id: number): { x: number; z: number } | undefined => ({ 1: { x: 0, z: 0 }, 2: { x: 10, z: 0 } })[id];
  const hit = (p: Partial<Extract<GameEvent, { t: 'hit' }>> = {}): Extract<GameEvent, { t: 'hit' }> =>
    ({ t: 'hit', target: 1, src: 2, amount: 30, head: false, pos: { x: 0, y: 1, z: 0 }, dtype: 'normal', ...p }) as Extract<GameEvent, { t: 'hit' }>;
  const out = { x: 0, z: 0 };

  it('the round that ended on him beats the man it is credited to', () => {
    const shot = { t: 'shot', src: 2, weapon: 'carbine', from: { x: 0, y: 1, z: 8 }, to: { x: 0, y: 1, z: 0 }, hit: 1 } as GameEvent;
    expect(hitDirection(hit(), [shot], at, out)).toEqual({ x: 0, z: -8 });
    expect(hitDirection(hit(), [], at, out)).toEqual({ x: -10, z: 0 });
  });

  it('a blast pushes away from its middle; the zone and a burn push nobody', () => {
    const boom = { t: 'explosion', pos: { x: 0, y: 0, z: -3 }, radius: 5, kind: 'he' } as unknown as GameEvent;
    expect(hitDirection(hit({ dtype: 'explosive' }), [boom], at, out)).toEqual({ x: 0, z: 3 });
    expect(hitDirection(hit({ dtype: 'zone' }), [], at, out)).toBeNull();
    expect(hitDirection(hit({ dtype: 'fire' }), [], at, out)).toBeNull();
  });
});
