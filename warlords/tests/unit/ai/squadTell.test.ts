// A squad must not tell what its commander is (hostility.ts hiddenSquadHostile): the soldiers of an idle
// player behave the same whatever card he holds — nobody shoots until he is in a real fight or orders it.
import { describe, expect, it } from 'vitest';
import type { Entity, RoleId } from '../../../src/core/types';
import { createWorld } from '../../../src/sim/world';
import type { World } from '../../../src/sim/world';
import { makeBotInit, realMap } from './harness';

const ROLES: RoleId[] = ['rebel', 'loyalist', 'traitor'];
const SEEDS = 6;

/** two open spots `dist` m apart that see each other */
function spots(w: World, dist: number, k: number): [Entity['pos'], Entity['pos']] {
  for (let i = 0; i < 4000; i++) {
    const a = k * 97 + i * 13.7;
    const r = (k * 31 + i * 7.3) % 110;
    const b = i * 2.399;
    const p = { x: Math.cos(a) * r, y: 0, z: Math.sin(a) * r };
    const q = { x: p.x + Math.cos(b) * dist, y: 0, z: p.z + Math.sin(b) * dist };
    p.y = w.groundHeight(p.x, p.z);
    q.y = w.groundHeight(q.x, q.z);
    if (Math.hypot(q.x, q.z) > 140 || Math.abs(p.y - q.y) > 4) continue;
    const eye = { x: q.x, y: q.y + 1.2, z: q.z };
    if ([-2, 0, 2].every((d) => w.lineOfSight({ x: p.x + d, y: p.y + 1.6, z: p.z }, eye))) return [p, q];
  }
  throw new Error('no open ground');
}

interface Case {
  dist: number;
  /** damage the 主公 does him by hand, once */
  hit?: number;
  /** he marks / orders */
  order?: boolean;
}

/** seeds in which `role`'s squad opened fire on the 主公's side within 6 s */
function fires(role: RoleId, c: Case): number {
  let n = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const init = makeBotInit({ players: 7, mode: 'standard', difficulty: 'normal', seed });
    for (const s of init.seats) Object.assign(s, { isBot: false, playerId: `h${s.seat}` });
    // the same seat, hero and ground for every role: only the card differs
    const seat = init.seats[1];
    const has = init.seats.find((s) => s.role === role)!;
    [seat.role, has.role] = [has.role, seat.role];
    seat.heroId = 'guanyu';
    for (const s of init.seats) if (s !== seat && s.heroId === 'guanyu') s.heroId = 'zhangfei';
    if (init.seats.filter((s) => s.heroId === 'zhangfei').length > 1) init.seats.filter((s) => s.heroId === 'zhangfei')[1].heroId = 'zhaoyun';
    const w = createWorld(init, { map: realMap(), onWarn: () => {}, ambient: false, airdrops: false, zone: false, nav: false });
    const hs = w.heroList();
    const lord = hs.find((h) => h.hero!.role === 'lord')!;
    const me = hs.find((h) => h.hero!.seat === init.seats[1].seat)!;
    const [p, q] = spots(w, c.dist, seed);
    for (const h of hs) if (h !== lord && h !== me) w.teleport(h.id, { x: 150 * Math.cos(h.id), y: 0, z: 150 * Math.sin(h.id) });
    w.teleport(me.id, p);
    w.teleport(lord.id, q);
    for (const h of [me, lord]) for (const id of h.hero!.squad) w.teleport(id, { x: h.pos.x + (id % 5) - 2, y: h.pos.y, z: h.pos.z + (id % 3) - 1 });
    // (past the opening minute's truce)
    (w as unknown as { time: number }).time = 70;
    let fired = false;
    for (let i = 0; i < 180 && !fired; i++) {
      if (i === 30 && c.hit) w.dealDamage({ sourceId: lord.id, targetId: me.id, amount: c.hit, type: 'normal', canDodge: false, pos: me.pos });
      if (i === 30 && c.order) me.hero!.order = { kind: 'attack', targetId: lord.id };
      w.step();
      for (const e of w.drainEvents()) {
        if (e.t !== 'shot') continue;
        const s = w.get(e.src);
        const tg = w.get(s?.troop?.targetId ?? -1);
        if (s?.troop?.commanderId === me.id && tg && (w.commanderOf(tg) ?? tg) === lord) fired = true;
      }
    }
    if (fired) n++;
  }
  return n;
}

describe('an idle player with a hidden card', () => {
  for (const role of ROLES) {
    it(`${role}: his squad leaves the 主公 alone at 15 m, also after one stray hit`, () => {
      expect(fires(role, { dist: 15 })).toBe(0);
      expect(fires(role, { dist: 30 })).toBe(0);
      expect(fires(role, { dist: 15, hit: 5 })).toBe(0);
    }, 60_000);
    it(`${role}: it defends him once he is being shot in earnest, and obeys an order`, () => {
      expect(fires(role, { dist: 15, hit: 120 })).toBe(SEEDS);
      expect(fires(role, { dist: 15, order: true })).toBe(SEEDS);
    }, 60_000);
  }
});
