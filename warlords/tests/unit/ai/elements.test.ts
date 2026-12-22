// Bots and the elements on the 演武场 (ai/elements.ts): reeds hide, an ambush waits, straw fools, and the
// tricks: the drum, the bridge, the chain.
import { describe, expect, it } from 'vitest';
import type { Entity, RoleId } from '../../../src/core/types';
import { VF_OPENED } from '../../../src/core/types';
import { reedsHide } from '../../../src/sim/ai/elements';
import { HeroBot } from '../../../src/sim/ai/heroBot';
import { RIVER_Z, playground } from '../../../src/sim/react/playground';
import type { Reactions } from '../../../src/sim/react/reactions';
import { createWorld } from '../../../src/sim/world';
import type { World } from '../../../src/sim/world';
import { hero, makeInit, place, stepN } from '../sim/helpers';

const S = 30;
const ROLES: RoleId[] = ['lord', 'loyalist', 'rebel', 'rebel', 'traitor'];
/** in the reeds on the north bank (z ≈ 1) */
const REED = { x: 0, z: 1.5 };

interface Rig {
  w: World;
  r: Reactions;
  me: Entity;
  foe: Entity;
  bot: HeroBot;
}

/** seat 1 (a 忠臣) is a bot when `bot`; seat 2 is a 反贼 with an open card, everybody else is far off */
function rig(o: { bot?: boolean; squads?: boolean; difficulty?: 'easy' | 'normal' | 'hard'; hero?: string } = {}): Rig {
  let bot!: HeroBot;
  const init = makeInit(ROLES, ['liubei', o.hero ?? 'zhangliao', 'guanyu', 'sunquan', 'machao'], {}, o.bot ? [0, 2, 3, 4] : [0, 1, 2, 3, 4]);
  init.settings.botDifficulty = o.difficulty ?? 'hard';
  const w = createWorld(init, { map: playground(), ambient: false, zone: false, airdrops: false, squads: o.squads ?? false, onWarn: () => {}, botFactory: (seat, d, seed) => (bot = new HeroBot(seat, d, seed)) });
  for (const i of [0, 3, 4]) place(w, hero(w, i), 50, 55 - i);
  for (const i of [0, 3, 4]) for (const id of hero(w, i).hero!.squad) place(w, w.get(id)!, 52, 50);
  hero(w, 2).hero!.roleRevealed = true;
  return { w, r: w.react!, me: hero(w, 1), foe: hero(w, 2), bot };
}

const thing = (r: Reactions, id: string) => r.things.byId(id)!;

describe('reeds', () => {
  it('hide whoever stands in them beyond 8 m, 20 m when he runs or has fired; burnt ones hide nobody', () => {
    const { w, r, me, foe } = rig();
    place(w, foe, REED.x, REED.z);
    place(w, me, REED.x, REED.z - 7);
    expect(w.canSee(me, foe)).toBe(true);
    place(w, me, REED.x, REED.z - 15);
    expect(w.canSee(me, foe)).toBe(false);
    expect(reedsHide(w, foe, me)).toBe(false); // he stands in the open
    foe.vel.x = 7;
    expect(w.canSee(me, foe)).toBe(true);
    foe.vel.x = 0;
    w.heroRt(foe.id)!.lastFireAt = w.time;
    expect(w.canSee(me, foe)).toBe(true);
    place(w, me, REED.x, REED.z - 25);
    expect(w.canSee(me, foe)).toBe(false);
    // whom he hits knows where it came from
    w.recordAttack(me.id, foe.id);
    expect(w.canSee(me, foe)).toBe(true);
    stepN(w, 2 * S);
    place(w, foe, REED.x, REED.z);
    expect(w.canSee(me, foe)).toBe(false);
    const i = r.cellAt(REED.x, REED.z);
    r.heatCell(i, 9, undefined);
    for (let k = 0; k < 25 * S && !r.isBurnt(i); k++) w.step();
    place(w, foe, REED.x, REED.z);
    expect(r.isBurnt(i)).toBe(true);
    expect(w.canSee(me, foe)).toBe(true);
  });

  it('伏兵: a squad told to hold in the reeds lies low until its commander shoots', () => {
    const { w, me, foe } = rig({ squads: true });
    const mine = foe.hero!.squad.map((id) => w.get(id)!);
    foe.hero!.roleRevealed = false;
    foe.hero!.order = { kind: 'hold', point: { x: REED.x, y: 0, z: REED.z } };
    place(w, foe, REED.x + 6, REED.z);
    mine.forEach((t, k) => place(w, t, REED.x - 1.5 + k, REED.z));
    for (const id of me.hero!.squad) w.removeEntity(id);
    place(w, me, REED.x, REED.z - 13);
    let shots = 0;
    const run = (s: number): void => {
      for (let i = 0; i < s * S; i++) {
        w.step();
        for (const e of w.drainEvents()) if (e.t === 'shot' && mine.some((t) => t.id === e.src)) shots++;
      }
    };
    // even though there is a feud between them
    w.noteHeroHarm(foe.id, me.id, 90);
    run(2);
    expect(shots).toBe(0);
    const v = w.snapshotFor('p1').ents.filter((e) => mine.some((t) => t.id === e.id));
    expect(v.length).toBeGreaterThan(0);
    expect(v.every((e) => (e.flags & VF_OPENED) !== 0)).toBe(true);
    w.heroRt(foe.id)!.lastFireAt = w.time;
    w.noteHeroHarm(foe.id, me.id, 90);
    run(3);
    expect(shots).toBeGreaterThan(0);
  });
});

describe('a bot', () => {
  it('drums the wind round when that sends a fire at the enemy in the dry grass', () => {
    const { w, r, me, foe, bot } = rig({ bot: true });
    // he stands upwind of the fire (it is blown away from him, to the river); the drum is at (33, −12)
    let warned = false;
    for (let i = 0; i < 14 * S && !warned; i++) {
      foe.hp = foe.maxHp;
      me.hp = me.maxHp;
      place(w, foe, 1, -27);
      if (i === 0) place(w, me, 34, -5);
      if (i === 30) r.heatCell(r.cellAt(8, -18), 5, undefined);
      w.step();
      for (const e of w.drainEvents()) if (e.t === 'react' && e.k === 'windWarn') warned = true;
    }
    expect(bot.tricks.drums).toBeGreaterThan(0);
    expect(warned).toBe(true);
  });

  it('shoots the rope bridge from under an enemy, and runs off it himself at the first rope', () => {
    const a = rig({ bot: true });
    for (let i = 0; i < 25 * S && a.bot.tricks.bridges === 0; i++) {
      a.foe.hp = a.foe.maxHp;
      a.me.hp = a.me.maxHp;
      a.foe.pos = { x: 45, y: 1.6, z: RIVER_Z };
      if (i % 60 === 0) place(a.w, a.me, 12, 36);
      a.w.step();
    }
    expect(a.bot.tricks.bridges).toBeGreaterThan(0);
    const before = thing(a.r, 'bridge').ent.hp;
    for (let i = 0; i < 4 * S; i++) {
      a.foe.pos = { x: 45, y: 1.6, z: RIVER_Z };
      a.w.step();
    }
    expect(thing(a.r, 'bridge').ent.hp).toBeLessThan(before);

    const b = rig({ bot: true });
    const t = thing(b.r, 'bridge');
    b.me.pos = { x: 45, y: 1.6, z: RIVER_Z - 5 };
    b.w.markUnitMoved(b.me.id);
    stepN(b.w, 5);
    // (somebody keeps shooting at it)
    for (let i = 0; i < 3 * S; i++) {
      t.ent.hp = t.ent.maxHp * 0.6 - i;
      b.w.step();
    }
    expect(Math.abs(b.me.pos.z - RIVER_Z)).toBeGreaterThan(14);
  });

  it('cuts the chain of his boat when the next one burns', () => {
    const { w, r, me, bot } = rig({ bot: true });
    place(w, me, -6, RIVER_Z);
    me.pos.y = 1.2;
    r.things.heat(thing(r, 'boat-4'), 9, undefined);
    const chain = thing(r, 'chain:boat-3:boat-4');
    const shots: number[] = [];
    for (let i = 0; i < 6 * S; i++) {
      w.step();
      for (const e of w.drainEvents()) if (e.t === 'shot' && e.src === me.id) shots.push(Math.hypot(e.to.x - e.from.x, e.to.z - e.from.z) < 0.1 ? 9 : Math.abs(Math.atan2(chain.map.z - e.from.z, chain.map.x - e.from.x) - Math.atan2(e.to.z - e.from.z, e.to.x - e.from.x)));
    }
    expect(bot.tricks.chains).toBeGreaterThan(0);
    // (at the chain, not anywhere)
    expect(shots.length).toBeGreaterThan(3);
    expect(Math.min(...shots)).toBeLessThan(0.1);
  });

  it('takes a straw man far off for a person, once', () => {
    const { w, r, me, bot } = rig({ bot: true, difficulty: 'easy' });
    let stuck = 0;
    for (let i = 0; i < 45 * S; i++) {
      if (bot.tricks.fooled === 0 || i % 60 === 0) place(w, me, -2, -4);
      me.yaw = 0;
      w.step();
      for (const e of w.drainEvents()) if (e.t === 'react' && e.k === 'stick') stuck++;
    }
    expect(bot.tricks.fooled).toBeGreaterThan(0);
    expect(bot.tricks.fooled).toBeLessThanOrEqual(3);
    expect(stuck).toBeGreaterThan(0);
    void r;
  });
});
