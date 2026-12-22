// Whose footsteps you hear (audio/steps.ts): danger first.
import { describe, expect, it } from 'vitest';
import type { ViewEntity } from '../../../src/core/types';
import { VF_ADS, VF_DOWNED } from '../../../src/core/types';
import { AIMED_GAIN, SQUAD_SLOTS, STEP_SLOTS, aimsAt, pickSteps, rankWalker, type Walker } from '../../../src/audio/steps';

const me = { x: 0, y: 1.6, z: 0 };
const ent = (id: number, kind: ViewEntity['kind'], x: number, p: Partial<ViewEntity> = {}): ViewEntity => ({
  id, kind, sub: 'x', x, y: 0, z: 0, yaw: 0, pitch: 0, speed: 5, hp: 1, maxHp: 1, shield: 0, flags: 0, ...p,
});
const rank = (e: ViewEntity, squad: number[] = []): Walker | null => rankWalker(e, Math.abs(e.x), me, new Set(squad));
/** yaw that faces the listener from +x */
const FACING = Math.PI / 2;

describe('footsteps', () => {
  it('a squad of your own at your side never drowns a hero 25 m away', () => {
    const squad = [1, 2, 3, 4, 5, 6, 7];
    const list = [...squad.map((id) => rank(ent(id, 'troop', id * 0.5), squad)!), rank(ent(20, 'hero', 25))!, rank(ent(21, 'troop', 12))!];
    const out = pickSteps(list);
    expect(out[0].e.id).toBe(20);
    expect(out[1].e.id).toBe(21);
    expect(out.filter((w) => w.rank === 3)).toHaveLength(SQUAD_SLOTS);
    expect(out.length).toBeLessThanOrEqual(STEP_SLOTS);
    expect(out.find((w) => w.rank === 3)!.gain).toBeCloseTo(0.2, 5);
  });

  it('whoever holds his gun on you is louder, and heard from further away', () => {
    const at = ent(9, 'hero', 38, { flags: VF_ADS, yaw: FACING });
    expect(aimsAt(at, me)).toBe(true);
    expect(rank(at)).toMatchObject({ rank: 0, gain: AIMED_GAIN });
    expect(rank(ent(9, 'hero', 38, { flags: VF_ADS, yaw: 0 }))).toBeNull();
    expect(rank(ent(9, 'hero', 38, { yaw: FACING }))).toBeNull();
    expect(aimsAt(ent(9, 'hero', 10, { flags: VF_ADS | VF_DOWNED, yaw: FACING }), me)).toBe(false);
  });

  it('knows no roles: a hero is a hero, whatever his card or crown says', () => {
    const a = rank(ent(1, 'hero', 10, { role: 'rebel' }))!;
    const b = rank(ent(2, 'hero', 10, { role: 'loyalist', claim: 'loyalist' }))!;
    expect([a.rank, a.gain]).toEqual([b.rank, b.gain]);
  });
});
