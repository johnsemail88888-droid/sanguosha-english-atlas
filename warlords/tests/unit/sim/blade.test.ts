// 白刃: the blade on every hero's gun (sim/blade.ts).
import { describe, expect, it } from 'vitest';
import type { Entity, GameEvent, InputFrame } from '../../../src/core/types';
import { BTN_FIRE, SIM_HZ, emptyInput } from '../../../src/core/types';
import { WEAPON_BY_ID } from '../../../src/data';
import { sanitizeAction } from '../../../src/net/validate';
import { BLADE_ID, BLADE_REACH, BLADE_TIME, bladeReaches } from '../../../src/sim/blade';
import { playground } from '../../../src/sim/react/playground';
import type { World } from '../../../src/sim/world';
import { createWorld } from '../../../src/sim/world';
import { hero, makeInit, makeWorld, place, stepN } from './helpers';

const DMG = WEAPON_BY_ID[BLADE_ID].damage;
let seq = 1;
function press(w: World, e: Entity, p: Partial<InputFrame>, ticks = 1): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    w.setInput(e.hero!.playerId, { ...emptyInput(++seq), yaw: e.yaw, ...p, actions: i === 0 ? (p.actions ?? []) : [] });
    w.step();
    out.push(...w.drainEvents());
  }
  return out;
}
const swings = (evs: GameEvent[]): number => evs.filter((e) => e.t === 'melee').length;

/** `me` at the origin of the open side of the test ground facing −z, `foe` `d` m in front of him */
function duel(d: number, side = 0): { w: World; me: Entity; foe: Entity } {
  const w = makeWorld(['lord', 'rebel', 'loyalist', 'traitor', 'rebel']);
  const me = hero(w, 1);
  const foe = hero(w, 0);
  for (let i = 2; i < 5; i++) place(w, hero(w, i), -20 + i * 5, 50);
  place(w, me, 0, 30, 0);
  place(w, foe, side, 30 - d, Math.PI);
  stepN(w, 2);
  w.drainEvents();
  return { w, me, foe };
}

describe('the blade', () => {
  it('the trigger swings it when the magazine is empty and somebody is at arm’s length', () => {
    const { w, me, foe } = duel(1.8);
    const gun = me.hero!.weapons[me.hero!.activeSlot]!;
    gun.mag = 0;
    const hp = foe.hp + foe.shield;
    const evs = press(w, me, { buttons: BTN_FIRE }, 3);
    expect(swings(evs)).toBe(1);
    expect(hp - foe.hp - foe.shield).toBeCloseTo(DMG, 5);
    expect(evs.some((e) => e.t === 'shot')).toBe(false);
    // held on: a stroke every BLADE_TIME, and the reload goes on underneath
    expect(me.hero!.reloadUntil).toBeGreaterThan(w.time);
    const more = press(w, me, { buttons: BTN_FIRE }, Math.round(BLADE_TIME * 2 * SIM_HZ));
    expect(swings(more)).toBe(2);
  });

  it('with rounds in the magazine it shoots; with nobody near it reloads', () => {
    const near = duel(1.8);
    expect(swings(press(near.w, near.me, { buttons: BTN_FIRE }, 6))).toBe(0);
    const far = duel(4);
    far.me.hero!.weapons[far.me.hero!.activeSlot]!.mag = 0;
    expect(swings(press(far.w, far.me, { buttons: BTN_FIRE }, 6))).toBe(0);
    expect(far.me.hero!.reloadUntil).toBeGreaterThan(far.w.time);
  });

  it('the key strikes at any time; the gun is back up a moment later', () => {
    const { w, me, foe } = duel(1.8);
    const hp = foe.hp;
    const evs = press(w, me, { actions: [{ a: 'melee' }], buttons: BTN_FIRE }, 6);
    expect(swings(evs)).toBe(1);
    expect(foe.hp).toBe(hp - DMG);
    expect(evs.some((e) => e.t === 'shot')).toBe(false);
    expect(press(w, me, { buttons: 0 }, 4).length).toBeGreaterThanOrEqual(0);
    expect(press(w, me, { buttons: BTN_FIRE }, 6).some((e) => e.t === 'shot')).toBe(true);
  });

  it('knocks down with his name on it, and never while stunned or down', () => {
    const { w, me, foe } = duel(1.8);
    foe.hp = 10;
    foe.shield = 0;
    const evs = press(w, me, { actions: [{ a: 'melee' }] }, 1);
    expect(evs.some((e) => e.t === 'downed' && e.target === foe.id && e.src === me.id)).toBe(true);
    w.applyStatus(me.id, 'stun', 5, {});
    expect(swings(press(w, me, { actions: [{ a: 'melee' }] }, 20))).toBe(0);
  });

  it('cuts and breaks the map’s things', () => {
    const w = createWorld(makeInit(['lord', 'rebel', 'loyalist', 'traitor', 'rebel'], [], {}, [0, 1, 2, 3, 4]), { map: playground(), ambient: false, zone: false, airdrops: false, squads: false, onWarn: () => {} });
    const me = hero(w, 1);
    const jar = w.map.things!.find((t) => t.id === 'water-1')!;
    place(w, me, jar.x, jar.z + 1.7, 0);
    stepN(w, 1);
    press(w, me, { actions: [{ a: 'melee' }] }, 1);
    expect(w.react!.things.byId('water-1')!.dead).toBe(true);
  });

  it('reach: in front, not behind, not beyond', () => {
    const o = { x: 0, y: 0, z: 0 };
    const b = (x: number, z: number, y = 0): { x: number; y: number; z: number; r: number } => ({ x, y, z, r: 0.4 });
    expect(bladeReaches(o, 0, b(0, -BLADE_REACH))).toBe(true);
    expect(bladeReaches(o, 0, b(0, -BLADE_REACH - 0.5))).toBe(false);
    expect(bladeReaches(o, 0, b(0, 1.5))).toBe(false);
    expect(bladeReaches(o, 0, b(1, -1.2))).toBe(true);
    expect(bladeReaches(o, 0, b(0, -1, 3))).toBe(false);
  });

  it('travels to the host', () => {
    expect(sanitizeAction({ a: 'melee' })).toEqual({ a: 'melee' });
  });
});
